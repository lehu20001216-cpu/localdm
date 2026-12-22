import {
  IOSOutputFormat,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import { File } from 'expo-file-system';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { defaultAppleSpeechController } from './appleSpeechStrategy';
import { isNativeAppleSpeechAvailable } from './nativeBridge';
import {
  captureTaskIdentity,
  isTaskIdentityCurrent,
  type TabletTaskIdentity,
  type TaskIdentitySource,
} from './taskIdentity';
import { useAndroidPcmRecorder } from './useAndroidPcmRecorder';
import { finishVoiceInputTask } from './voiceInputTask';

export const VOICE_STOP_TIMEOUT_MS = 5000;
export const VOICE_MAX_DURATION_SECONDS = 180;
export const VOICE_DRAFT_MAX_LENGTH = 300;

export const PCM_16K_PRESET = {
  ...RecordingPresets.HIGH_QUALITY,
  extension: Platform.OS === 'ios' ? '.wav' : RecordingPresets.HIGH_QUALITY.extension,
  sampleRate: 16000,
  numberOfChannels: 1,
  ios: {
    ...RecordingPresets.HIGH_QUALITY.ios,
    outputFormat: IOSOutputFormat.LINEARPCM,
    sampleRate: 16000,
    numberOfChannels: 1,
    linearPCMBitDepth: 16,
    linearPCMIsBigEndian: false,
    linearPCMIsFloat: false,
  },
};

export async function stopRecorderWithTimeout(
  stopPromise: Promise<unknown>,
  timeoutMs: number = VOICE_STOP_TIMEOUT_MS,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    await Promise.race([
      stopPromise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('录音停止超时')), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function isValidWavBuffer(wav: Uint8Array): boolean {
  return (
    wav.length > 44 &&
    String.fromCharCode(...wav.subarray(0, 4)) === 'RIFF' &&
    String.fromCharCode(...wav.subarray(8, 12)) === 'WAVE'
  );
}

export function mapVoiceTranscriptionHttpStatus(
  status: number,
  options?: { forbiddenMessage?: string },
): string {
  switch (status) {
    case 429:
      return '语音识别队列繁忙，请稍后重新录音';
    case 408:
      return '语音识别等待超时，请重试';
    case 503:
      return '电脑语音模型未就绪，请检查主持端语音设置';
    case 403:
      return options?.forbiddenMessage ?? '请先认领角色，再使用语音';
    case 400:
      return '录音格式无效，请重新按住说话';
    case 413:
      return '录音过长，请缩短后重试';
    default:
      return `识别失败（${status}），请重试`;
  }
}

export function mergeVoiceDraftText(
  before: string,
  recognized: string,
  maxLength: number = VOICE_DRAFT_MAX_LENGTH,
): { before: string; after: string; unchanged: boolean } {
  const separator = /[A-Za-z0-9]$/.test(before) && /^[A-Za-z0-9]/.test(recognized) ? ' ' : '';
  const after = (before + separator + recognized).slice(0, maxLength);
  return { before, after, unchanged: after === before };
}

/** 电脑有没有把这段原声存下来。旧版电脑不回这个字段，当作存了。 */
export function isRecordingSaved(payload: unknown): boolean {
  if (typeof payload !== 'object' || payload === null || !('recordingId' in payload)) return true;
  return typeof payload.recordingId === 'string' && payload.recordingId.trim().length > 0;
}

export type VoiceMode = 'idle' | 'preparing' | 'recording' | 'transcribing';
export type VoiceCaptureIntent = 'transcribe' | 'direct';
export type VoiceInterruptionReason = 'inactive' | 'background' | 'error';

export const DEFAULT_VOICE_INACTIVE_INTERRUPTED_MESSAGE = '已离开当前页面，录音已中断，返回后可重新录音';
export const DEFAULT_VOICE_BACKGROUND_INTERRUPTED_MESSAGE = '应用进入后台或熄屏，录音已中断，请重新录音';

export interface VoiceUploadResponse {
  status: number;
  text: () => Promise<string>;
}

export interface VoiceRecorderMessages {
  webUnsupported: string;
  requireRole: string;
  emptyRecording: string;
  invalidWav: string;
  forbidden?: string;
  emptyRecognition: string;
  emptyFallback?: string;
  inactiveInterrupted?: string;
  backgroundInterrupted?: string;
}

export interface VoiceRecorderControllerApp extends TaskIdentitySource {
  stopSpeaking: () => void;
}

export interface VoiceCommitPayload {
  before: string;
  after: string;
  serverRecordingSaved: boolean;
  identity: TabletTaskIdentity;
}

export interface VoiceDirectCommitPayload {
  recordingId: string | null;
  wav: Uint8Array;
  contentType: string | undefined;
  durationSeconds: number;
  identity: TabletTaskIdentity;
}

export interface VoiceRecorderControllerConfig<TBefore = void> {
  app: VoiceRecorderControllerApp;
  hostBusy: boolean;
  hostSpeaking: boolean;
  isActive?: boolean;
  canStart?: () => boolean;
  getDraft: () => string;
  maxDraftLength?: number;
  messages: VoiceRecorderMessages;
  onError: (message: string) => void;
  onInterrupted?: (reason: VoiceInterruptionReason, message: string) => void;
  onStartAttempt?: () => void;
  onBeforeRecord?: (identity: TabletTaskIdentity) => Promise<TBefore>;
  onRecordStarted?: (identity: TabletTaskIdentity, beforeResult: TBefore) => void;
  onSessionEnded?: (identity: TabletTaskIdentity | null) => Promise<void> | void;
  uploadAudio: (params: {
    identity: TabletTaskIdentity;
    wav: Uint8Array;
    contentType: string | undefined;
    direct?: boolean;
    isCurrent: () => boolean;
  }) => Promise<VoiceUploadResponse | null>;
  extractServerRecordingSaved?: (payload: unknown) => boolean;
  /** 要留下原声给大家听时，交给电脑识别，不走本机识别 */
  keepRecording?: () => boolean;
  reveal?: (params: { before: string; after: string; isCurrent: () => boolean }) => Promise<void>;
  onCommit: (payload: VoiceCommitPayload) => void;
  onDirectVoiceCommit?: (payload: VoiceDirectCommitPayload) => Promise<void> | void;
  onFinally?: () => void;
}

export interface VoiceCancelOptions {
  reason?: VoiceInterruptionReason;
  message?: string;
}

export interface VoiceRecorderController {
  voiceMode: VoiceMode;
  voiceIntent: VoiceCaptureIntent;
  voiceActive: boolean;
  voiceBusy: boolean;
  secs: number;
  interruptionReason: VoiceInterruptionReason | null;
  interruptionMessage: string | null;
  clearInterruption: () => void;
  startVoice: () => Promise<void>;
  startDirectVoice: () => Promise<void>;
  stopVoice: () => Promise<void>;
  cancelVoice: (options?: VoiceCancelOptions) => Promise<void>;
  toggleVoice: () => void;
  toggleDirectVoice: () => void;
}

type InternalPhase = 'idle' | 'preparing' | 'recording' | 'stopping';

function isAppStateForeground(): boolean {
  return !AppState?.currentState || AppState.currentState === 'active';
}

function resetAudioModeBestEffort(): Promise<void> {
  return setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false }).catch(() => {});
}

function deleteTempFileBestEffort(uri: string | null | undefined): void {
  if (!uri) return;
  try {
    new File(uri).delete();
  } catch {
    // Best-effort cleanup of temporary recording file.
  }
}

export function useVoiceRecorderController<TBefore = void>(
  config: VoiceRecorderControllerConfig<TBefore>,
): VoiceRecorderController {
  const { app } = config;
  const isActive = config.isActive ?? true;
  const configRef = useRef(config);
  configRef.current = config;

  const [voiceMode, setVoiceMode] = useState<VoiceMode>('idle');
  const [voiceIntent, setVoiceIntent] = useState<VoiceCaptureIntent>('transcribe');
  const [cancelling, setCancelling] = useState(false);
  const [secs, setSecs] = useState(0);
  const [interruptionReason, setInterruptionReason] = useState<VoiceInterruptionReason | null>(null);
  const [interruptionMessage, setInterruptionMessage] = useState<string | null>(null);

  const expoRecorder = useAudioRecorder(PCM_16K_PRESET);
  const androidRecorder = useAndroidPcmRecorder();
  const recorder = androidRecorder ?? expoRecorder;
  const recorderRef = useRef(recorder);
  recorderRef.current = recorder;
  const androidRecorderRef = useRef(androidRecorder);
  androidRecorderRef.current = androidRecorder;

  const phaseRef = useRef<InternalPhase>('idle');
  const voiceModeRef = useRef<VoiceMode>('idle');
  const intentRef = useRef<VoiceCaptureIntent>('transcribe');
  const secsRef = useRef(0);
  const recordingIdentityRef = useRef<TabletTaskIdentity | null>(null);
  const preparedRecorderRef = useRef<typeof recorder | null>(null);
  const attemptIdRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  const mountedRef = useRef(true);
  const stopRef = useRef<() => Promise<void>>(async () => {});

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const updateVoiceMode = useCallback((next: VoiceMode) => {
    voiceModeRef.current = next;
    if (mountedRef.current) setVoiceMode(next);
  }, []);

  const updateVoiceIntent = useCallback((next: VoiceCaptureIntent) => {
    intentRef.current = next;
    if (mountedRef.current) setVoiceIntent(next);
  }, []);

  const clearInterruption = useCallback(() => {
    if (!mountedRef.current) return;
    setInterruptionReason(null);
    setInterruptionMessage(null);
  }, []);

  const reportInterruption = useCallback((reason: VoiceInterruptionReason, message: string) => {
    if (mountedRef.current) {
      setInterruptionReason(reason);
      setInterruptionMessage(message);
    }
    configRef.current.onInterrupted?.(reason, message);
    configRef.current.onError(message);
  }, []);

  const notifySessionEndedBestEffort = useCallback(async (identity: TabletTaskIdentity | null) => {
    try {
      await configRef.current.onSessionEnded?.(identity);
    } catch {
      // Best-effort server session cleanup; never wedge local recorder locks.
    }
  }, []);

  useEffect(() => {
    if (Platform.OS === 'ios' && isNativeAppleSpeechAvailable()) {
      void defaultAppleSpeechController.warmUp();
    }
  }, []);

  const cancelVoice = useCallback(async (options?: VoiceCancelOptions): Promise<void> => {
    const mode = phaseRef.current;
    if (mode !== 'preparing' && mode !== 'recording') {
      return;
    }
    attemptIdRef.current += 1;
    clearTimer();
    if (mountedRef.current) setSecs(0);

    if (mode === 'preparing') {
      phaseRef.current = 'stopping';
      if (mountedRef.current) setCancelling(true);
      recordingIdentityRef.current = null;
      const prepared = preparedRecorderRef.current;
      preparedRecorderRef.current = null;
      updateVoiceIntent('transcribe');
      updateVoiceMode('idle');
      if (options?.reason && options?.message) {
        reportInterruption(options.reason, options.message);
      }
      try {
        if (prepared) {
          try {
            await stopRecorderWithTimeout(prepared.stop());
          } catch {
            // ignore
          }
          deleteTempFileBestEffort(prepared.uri);
        }
        await resetAudioModeBestEffort();
      } finally {
        preparedRecorderRef.current = null;
        if (phaseRef.current === 'stopping') {
          phaseRef.current = 'idle';
        }
        if (mountedRef.current) setCancelling(false);
      }
      return;
    }

    phaseRef.current = 'stopping';
    if (mountedRef.current) setCancelling(true);
    const oldIdentity = recordingIdentityRef.current;
    recordingIdentityRef.current = null;
    const activeRecorder = preparedRecorderRef.current ?? recorderRef.current;
    preparedRecorderRef.current = null;
    updateVoiceIntent('transcribe');
    updateVoiceMode('idle');
    if (options?.reason && options?.message) {
      reportInterruption(options.reason, options.message);
    }
    void notifySessionEndedBestEffort(oldIdentity);
    try {
      await stopRecorderWithTimeout(activeRecorder.stop());
      deleteTempFileBestEffort(activeRecorder.uri);
    } catch {
      deleteTempFileBestEffort(activeRecorder.uri);
    } finally {
      try {
        await resetAudioModeBestEffort();
      } finally {
        preparedRecorderRef.current = null;
        if (phaseRef.current === 'stopping') {
          phaseRef.current = 'idle';
        }
        if (mountedRef.current) setCancelling(false);
      }
    }
  }, [clearTimer, notifySessionEndedBestEffort, reportInterruption, updateVoiceIntent, updateVoiceMode]);

  const startVoiceWithIntent = useCallback(async (intent: VoiceCaptureIntent): Promise<void> => {
    const cfg = configRef.current;
    if (Platform.OS === 'web') {
      cfg.onError(cfg.messages.webUnsupported);
      return;
    }
    if (phaseRef.current !== 'idle' || voiceModeRef.current === 'transcribing') return;
    if (!isActiveRef.current || !isAppStateForeground()) return;
    if (cfg.canStart && !cfg.canStart()) return;
    if (cfg.hostBusy && !cfg.hostSpeaking) {
      cfg.onError('主持人正在回应，请稍后再试');
      return;
    }
    if (cfg.hostSpeaking) {
      cfg.app.stopSpeaking();
    }
    const identity = captureTaskIdentity(cfg.app);
    if (!identity || !identity.sessionId || identity.generation === null || !identity.roleId) {
      cfg.onError(cfg.messages.requireRole);
      return;
    }

    clearInterruption();
    const attemptId = ++attemptIdRef.current;
    recordingIdentityRef.current = identity;
    const isCurrentAttempt = () =>
      mountedRef.current &&
      attemptIdRef.current === attemptId &&
      phaseRef.current === 'preparing' &&
      isActiveRef.current &&
      isAppStateForeground() &&
      recordingIdentityRef.current === identity &&
      isTaskIdentityCurrent(configRef.current.app, identity);

    const isPhaseIdle = () => phaseRef.current === 'idle';

    const finishPreparation = () => {
      if (attemptIdRef.current !== attemptId) return;
      void resetAudioModeBestEffort();
      phaseRef.current = 'idle';
      recordingIdentityRef.current = null;
      preparedRecorderRef.current = null;
      updateVoiceIntent('transcribe');
      updateVoiceMode('idle');
    };

    const cleanupStalePreparedRecorder = async (activeRecorder: typeof recorder) => {
      if (preparedRecorderRef.current === activeRecorder) {
        preparedRecorderRef.current = null;
      }
      // Only stop the shared recorder if no newer recording attempt has taken ownership.
      if (attemptIdRef.current === attemptId || phaseRef.current === 'idle') {
        try {
          await stopRecorderWithTimeout(activeRecorder.stop());
        } catch {
          // ignore
        }
        deleteTempFileBestEffort(activeRecorder.uri);
        await resetAudioModeBestEffort();
      }
    };

    phaseRef.current = 'preparing';
    updateVoiceIntent(intent);
    updateVoiceMode('preparing');
    cfg.onStartAttempt?.();

    let preparedRecorder: typeof recorder | null = null;
    let audioModeEnabled = false;
    try {
      const permission = await requestRecordingPermissionsAsync();
      const granted = Boolean(permission?.granted);
      if (!granted || !isCurrentAttempt()) {
        if (!granted && mountedRef.current && attemptIdRef.current === attemptId && isTaskIdentityCurrent(configRef.current.app, identity)) {
          const deniedPermanently =
            typeof permission === 'object' &&
            permission !== null &&
            'canAskAgain' in permission &&
            (permission as { canAskAgain?: boolean }).canAskAgain === false;
          reportInterruption(
            'error',
            deniedPermanently ? '麦克风权限已被拒绝，请在系统设置中开启麦克风权限' : '请允许使用麦克风',
          );
        }
        finishPreparation();
        return;
      }

      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      audioModeEnabled = true;
      if (!isCurrentAttempt()) {
        if (attemptIdRef.current !== attemptId) {
          if (isPhaseIdle()) {
            await resetAudioModeBestEffort();
          }
        } else {
          finishPreparation();
        }
        return;
      }

      if (Platform.OS === 'android' && !androidRecorderRef.current) {
        throw new Error('安卓 PCM 录音模块不可用');
      }

      const activeRecorder = recorderRef.current;
      await activeRecorder.prepareToRecordAsync();
      preparedRecorder = activeRecorder;
      if (!isCurrentAttempt()) {
        await cleanupStalePreparedRecorder(activeRecorder);
        finishPreparation();
        return;
      }
      preparedRecorderRef.current = activeRecorder;

      const beforeResult = configRef.current.onBeforeRecord
        ? await configRef.current.onBeforeRecord(identity)
        : (undefined as TBefore);
      if (!isCurrentAttempt()) {
        await cleanupStalePreparedRecorder(activeRecorder);
        finishPreparation();
        return;
      }

      activeRecorder.record();
      phaseRef.current = 'recording';
      updateVoiceMode('recording');
      configRef.current.onRecordStarted?.(identity, beforeResult);
    } catch (e) {
      const wasCurrent =
        mountedRef.current &&
        attemptIdRef.current === attemptId &&
        isActiveRef.current &&
        isAppStateForeground() &&
        recordingIdentityRef.current === identity &&
        isTaskIdentityCurrent(configRef.current.app, identity);
      if (preparedRecorder) {
        await cleanupStalePreparedRecorder(preparedRecorder);
      } else if (audioModeEnabled && attemptIdRef.current !== attemptId && isPhaseIdle()) {
        await resetAudioModeBestEffort();
      }
      finishPreparation();
      if (wasCurrent) {
        const detail = e instanceof Error ? e.message : String(e);
        reportInterruption('error', `录音失败：${detail}`);
      }
    }
  }, [clearInterruption, reportInterruption, updateVoiceIntent, updateVoiceMode]);

  const startVoice = useCallback(() => startVoiceWithIntent('transcribe'), [startVoiceWithIntent]);
  const startDirectVoice = useCallback(() => startVoiceWithIntent('direct'), [startVoiceWithIntent]);

  const stopVoice = useCallback(async (): Promise<void> => {
    if (phaseRef.current === 'preparing') {
      await cancelVoice();
      return;
    }
    if (phaseRef.current !== 'recording') return;
    clearTimer();
    phaseRef.current = 'stopping';
    const identity = recordingIdentityRef.current;
    const captureIntent = intentRef.current;
    const capturedSecs = secsRef.current;
    const isCurrent = () =>
      mountedRef.current &&
      identity !== null &&
      recordingIdentityRef.current === identity &&
      isTaskIdentityCurrent(configRef.current.app, identity);

    updateVoiceMode('transcribing');
    const clipCleanup: { current: (() => void) | null } = { current: null };
    const activeRecorder = preparedRecorderRef.current ?? recorderRef.current;
    preparedRecorderRef.current = null;

    try {
      await finishVoiceInputTask<
        { wav: Uint8Array; fileUri: string; cleanup: () => void },
        {
          before: string;
          after: string;
          serverRecordingSaved: boolean;
          direct?: Omit<VoiceDirectCommitPayload, 'identity'>;
        }
      >({
        isCurrent,
        stopAndRead: async () => {
          let stopped = false;
          try {
            await stopRecorderWithTimeout(activeRecorder.stop());
            stopped = true;
          } finally {
            await resetAudioModeBestEffort();
            if (!stopped && activeRecorder.uri) {
              deleteTempFileBestEffort(activeRecorder.uri);
            }
          }
          const uri = activeRecorder.uri;
          if (!uri) {
            if (isCurrent()) configRef.current.onError(configRef.current.messages.emptyRecording);
            return null;
          }
          const file = new File(uri);
          let cleaned = false;
          const cleanup = () => {
            if (cleaned) return;
            cleaned = true;
            try {
              file.delete();
            } catch {
              // Best-effort cleanup.
            }
          };
          if (!isCurrent()) {
            cleanup();
            return null;
          }
          try {
            const wav = await file.bytes();
            if (!isCurrent()) {
              cleanup();
              return null;
            }
            clipCleanup.current = cleanup;
            return { wav, fileUri: uri, cleanup };
          } catch (error) {
            cleanup();
            throw error;
          }
        },
        transcribe: async (recording) => {
          try {
            const { wav, fileUri } = recording;
            if (!identity || !isCurrent()) return null;
            const isWav = isValidWavBuffer(wav);
            if (Platform.OS === 'ios' && !isWav) {
              configRef.current.onError(configRef.current.messages.invalidWav);
              return null;
            }
            if (captureIntent === 'direct') {
              const contentType = isWav ? 'audio/wav' : undefined;
              const resp = await configRef.current.uploadAudio({
                identity,
                wav,
                contentType,
                direct: true,
                isCurrent,
              });
              if (!resp || !isCurrent()) return null;
              if (resp.status !== 200) {
                configRef.current.onError(
                  mapVoiceTranscriptionHttpStatus(resp.status, {
                    forbiddenMessage: configRef.current.messages.forbidden,
                  }),
                );
                return null;
              }
              let recordingId: string | null = null;
              try {
                const payload: unknown = JSON.parse(await resp.text());
                if (
                  typeof payload === 'object' &&
                  payload !== null &&
                  'recordingId' in payload &&
                  typeof (payload as { recordingId?: unknown }).recordingId === 'string'
                ) {
                  const trimmed = (payload as { recordingId: string }).recordingId.trim();
                  recordingId = trimmed.length > 0 ? trimmed : null;
                }
              } catch {
                recordingId = null;
              }
              if (!isCurrent()) return null;
              return {
                before: '',
                after: '',
                serverRecordingSaved: recordingId !== null,
                direct: {
                  recordingId,
                  wav,
                  contentType,
                  durationSeconds: capturedSecs,
                },
              };
            }
            let reportedError = false;
            const onServer = async () => {
              const resp = await configRef.current.uploadAudio({
                identity,
                wav,
                contentType: isWav ? 'audio/wav' : undefined,
                isCurrent,
              });
              if (!resp || !isCurrent()) return null;
              if (resp.status !== 200) {
                reportedError = true;
                configRef.current.onError(
                  mapVoiceTranscriptionHttpStatus(resp.status, {
                    forbiddenMessage: configRef.current.messages.forbidden,
                  }),
                );
                return null;
              }
              const payload: unknown = JSON.parse(await resp.text());
              if (!isCurrent()) return null;
              const recognized =
                typeof payload === 'object' &&
                payload !== null &&
                'text' in payload &&
                typeof payload.text === 'string'
                  ? payload.text.trim()
                  : '';
              if (!recognized) {
                reportedError = true;
                configRef.current.onError(configRef.current.messages.emptyRecognition);
                return null;
              }
              const serverRecordingSaved = configRef.current.extractServerRecordingSaved
                ? configRef.current.extractServerRecordingSaved(payload)
                : false;
              return { text: recognized, serverRecordingSaved };
            };
            const result = configRef.current.keepRecording?.()
              ? await onServer()
              : await defaultAppleSpeechController.transcribeWithFallback({ fileUri, wavBytes: wav, isCurrent, fallbackToServer: onServer });
            if (!isCurrent()) return null;
            if (!result) {
              if (!reportedError && configRef.current.messages.emptyFallback) {
                configRef.current.onError(configRef.current.messages.emptyFallback);
              }
              return null;
            }
            const draftMaxLength = configRef.current.maxDraftLength ?? VOICE_DRAFT_MAX_LENGTH;
            const merged = mergeVoiceDraftText(configRef.current.getDraft(), result.text, draftMaxLength);
            if (merged.unchanged) {
              configRef.current.onError(
                merged.before.length >= draftMaxLength
                  ? '输入框已满，先编辑或发送当前内容'
                  : '未识别到有效语音',
              );
              return null;
            }
            return {
              before: merged.before,
              after: merged.after,
              serverRecordingSaved: result.serverRecordingSaved,
            };
          } finally {
            recording.cleanup();
          }
        },
        reveal: async ({ before, after, direct }) => {
          if (!direct && configRef.current.reveal) {
            await configRef.current.reveal({ before, after, isCurrent });
          }
        },
        commit: ({ before, after, serverRecordingSaved, direct }) => {
          if (!identity) return;
          if (direct) {
            void configRef.current.onDirectVoiceCommit?.({ ...direct, identity });
            return;
          }
          configRef.current.onCommit({ before, after, serverRecordingSaved, identity });
        },
      });
    } catch (e) {
      if (isCurrent()) {
        const detail = e instanceof Error ? e.message : String(e);
        reportInterruption('error', `语音识别失败：${detail}`);
      }
    } finally {
      clipCleanup.current?.();
      await notifySessionEndedBestEffort(identity);
      phaseRef.current = 'idle';
      recordingIdentityRef.current = null;
      preparedRecorderRef.current = null;
      clearTimer();
      configRef.current.onFinally?.();
      updateVoiceIntent('transcribe');
      updateVoiceMode('idle');
    }
  }, [cancelVoice, clearTimer, notifySessionEndedBestEffort, reportInterruption, updateVoiceIntent, updateVoiceMode]);

  stopRef.current = stopVoice;

  const toggleVoice = useCallback(() => {
    if (phaseRef.current === 'idle') {
      void startVoice();
    } else if (phaseRef.current === 'preparing' || phaseRef.current === 'recording') {
      void stopVoice();
    }
  }, [startVoice, stopVoice]);

  const toggleDirectVoice = useCallback(() => {
    if (phaseRef.current === 'idle') {
      void startDirectVoice();
    } else if (phaseRef.current === 'preparing' || phaseRef.current === 'recording') {
      void stopVoice();
    }
  }, [startDirectVoice, stopVoice]);

  useEffect(() => {
    isActiveRef.current = isActive;
    if (!isActive && (phaseRef.current === 'preparing' || phaseRef.current === 'recording')) {
      void cancelVoice({
        reason: 'inactive',
        message: configRef.current.messages.inactiveInterrupted ?? DEFAULT_VOICE_INACTIVE_INTERRUPTED_MESSAGE,
      });
    }
  }, [isActive, cancelVoice]);

  useEffect(() => {
    if (typeof AppState?.addEventListener !== 'function') return;
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active' && (phaseRef.current === 'preparing' || phaseRef.current === 'recording')) {
        void cancelVoice({
          reason: 'background',
          message: configRef.current.messages.backgroundInterrupted ?? DEFAULT_VOICE_BACKGROUND_INTERRUPTED_MESSAGE,
        });
      }
    });
    return () => {
      sub?.remove?.();
    };
  }, [cancelVoice]);

  useEffect(() => {
    const identity = recordingIdentityRef.current;
    if (!identity || phaseRef.current === 'stopping' || isTaskIdentityCurrent(app, identity)) return;
    void cancelVoice();
  }, [app, app.api, app.sessionId, app.generation, app.myRoleId, app.taskIdentityEpoch, cancelVoice]);

  useEffect(() => {
    clearTimer();
    if (voiceMode !== 'preparing' && voiceMode !== 'recording') {
      secsRef.current = 0;
      setSecs(0);
      return;
    }
    const t0 = Date.now();
    const id = setInterval(() => {
      const s = Math.floor((Date.now() - t0) / 1000);
      secsRef.current = s;
      if (mountedRef.current) setSecs(s);
      if (s >= VOICE_MAX_DURATION_SECONDS) {
        clearTimer();
        void stopRef.current();
      }
    }, 250);
    timerRef.current = id;
    return () => {
      if (timerRef.current === id) {
        clearInterval(id);
        timerRef.current = null;
      } else {
        clearInterval(id);
      }
    };
  }, [voiceMode, clearTimer]);

  useEffect(
    () => () => {
      mountedRef.current = false;
      attemptIdRef.current += 1;
      clearTimer();
      const mode = phaseRef.current;
      if (mode === 'preparing') {
        phaseRef.current = 'idle';
        const prepared = preparedRecorderRef.current;
        preparedRecorderRef.current = null;
        if (prepared) {
          void stopRecorderWithTimeout(prepared.stop())
            .then(() => {
              deleteTempFileBestEffort(prepared.uri);
            })
            .catch(() => {
              deleteTempFileBestEffort(prepared.uri);
            })
            .finally(() => {
              void resetAudioModeBestEffort();
            });
        } else {
          void resetAudioModeBestEffort();
        }
      } else if (mode === 'recording') {
        phaseRef.current = 'stopping';
        const oldIdentity = recordingIdentityRef.current;
        recordingIdentityRef.current = null;
        void notifySessionEndedBestEffort(oldIdentity);
        const activeRecorder = preparedRecorderRef.current ?? recorderRef.current;
        preparedRecorderRef.current = null;
        void stopRecorderWithTimeout(activeRecorder.stop())
          .then(() => {
            deleteTempFileBestEffort(activeRecorder.uri);
          })
          .catch(() => {
            deleteTempFileBestEffort(activeRecorder.uri);
          })
          .finally(() => {
            void resetAudioModeBestEffort();
          });
      }
    },
    [clearTimer, notifySessionEndedBestEffort],
  );

  return {
    voiceMode,
    voiceIntent,
    voiceActive: voiceMode === 'preparing' || voiceMode === 'recording',
    voiceBusy: voiceMode === 'transcribing' || cancelling,
    secs,
    interruptionReason,
    interruptionMessage,
    clearInterruption,
    startVoice,
    startDirectVoice,
    stopVoice,
    cancelVoice,
    toggleVoice,
    toggleDirectVoice,
  };
}
