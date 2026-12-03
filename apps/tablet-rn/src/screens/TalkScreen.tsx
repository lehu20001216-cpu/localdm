import {
  IOSOutputFormat,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import { File } from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import * as Crypto from 'expo-crypto';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { AppIcon } from '../components/AppIcon';
import { ChatMessageBlocks, type ChatClueAlbum } from '../components/ChatMessageBlocks';
import { ClueAttachButton, ClueAttachmentTray } from '../components/ClueAttachmentControl';
import { FullscreenCardViewer } from '../components/FullscreenCardViewer';
import { GlassSurface } from '../components/GlassSurface';
import { SecretSubmissionCard } from '../components/SecretSubmissionCard';
import { renderMarkdownBold } from '../components/markdownText';
import { SegmentedControl } from '../components/SegmentedControl';
import { useAndroidBack } from '../components/androidSystemUi';
import { useKeyboardInset } from '../components/useKeyboardInset';
import { talkInputBottom } from '../components/androidLayout';
import { useAppState } from '../data/AppStateContext';
import { nextRecordingSequence } from '../data/api';
import type { PublicMessage } from '../data/models';
import { captureTaskIdentity, isTaskIdentityCurrent, type TabletTaskIdentity } from '../data/taskIdentity';
import { finishVoiceInputTask } from '../data/voiceInputTask';
import { useAndroidPcmRecorder } from '../data/useAndroidPcmRecorder';
import { useTheme } from '../theme/ThemeContext';
import { MOTION, SHAPE } from '../theme/tokens';

export interface PendingVoiceRecording {
  identity: TabletTaskIdentity;
  recordingId: string;
  recordingSeq: number;
}

export interface TalkDraftState {
  text: string;
  attachedCardId: string | null;
  voiceInsertion: { before: string; after: string } | null;
  pendingVoice: PendingVoiceRecording | null;
}

const EMPTY_TALK_DRAFT: TalkDraftState = {
  text: '',
  attachedCardId: null,
  voiceInsertion: null,
  pendingVoice: null,
};

const PCM_16K_PRESET = {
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

/**
 * 公开对话页（对照 a-glass/12.png、13.png）：
 * 剧场大字幕式主持人回应、输入框旁同尺寸麦克风按钮。
 */
export function TalkScreen({
  draftState: sharedDraftState,
  onDraftStateChange: onSharedDraftStateChange,
}: {
  draftState?: TalkDraftState;
  onDraftStateChange?: React.Dispatch<React.SetStateAction<TalkDraftState>>;
} = {}) {
  const app = useAppState();
  const [localDraftState, setLocalDraftState] = useState<TalkDraftState>(EMPTY_TALK_DRAFT);
  const draftState = sharedDraftState ?? localDraftState;
  const setDraftState = onSharedDraftStateChange ?? setLocalDraftState;
  const isDraftControlled = sharedDraftState !== undefined && onSharedDraftStateChange !== undefined;
  const keyboardInset = useKeyboardInset();
  const [androidKeyboardVisible, setAndroidKeyboardVisible] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', () => setAndroidKeyboardVisible(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setAndroidKeyboardVisible(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  // 输入栏默认在底部胶囊上方 94；键盘起来时抬到键盘上方 12
  const inputLiftStyle = useAnimatedStyle(() => ({
    bottom: talkInputBottom(androidKeyboardVisible, keyboardInset.value),
  }));
  const palette = useTheme();
  const { width } = useWindowDimensions();
  const horizontalPad = Math.max(24, (width - 860) / 2);
  const scrollRef = useRef<{
    scrollToEnd: (options?: { animated?: boolean }) => void;
    scrollTo: (options: { x?: number; y?: number; animated?: boolean }) => void;
  } | null>(null);
  const isNearBottomRef = useRef(true);
  const [hasPrivateSubmissions, setHasPrivateSubmissions] = useState(false);
  const [privateSubmissionY, setPrivateSubmissionY] = useState<number | null>(null);

  const draft = draftState.text;
  const [sending, setSending] = useState(false);
  const [requestingHint, setRequestingHint] = useState(false);
  const attachedCardId = draftState.attachedCardId;
  const [pickerOpen, setPickerOpen] = useState(false);
  const [viewerState, setViewerState] = useState<ChatClueAlbum | null>(null);
  const [voiceActive, setVoiceActive] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const voiceInsertion = draftState.voiceInsertion;
  const [statusTip, setStatusTip] = useState<string | null>(null);
  const [secs, setSecs] = useState(0);
  const [fieldW, setFieldW] = useState(0);
  const [reveal, setReveal] = useState<{ before: string; added: string; count: number } | null>(null);
  const tapMode = app.talkMode === 'tap';
  const stopRef = useRef<() => Promise<void>>(async () => {});
  const onSubmissionAvailabilityChange = useCallback((available: boolean) => {
    setHasPrivateSubmissions(available);
  }, []);
  const onSubmissionLayout = useCallback((y: number) => {
    setPrivateSubmissionY(y);
  }, []);

  const expoRecorder = useAudioRecorder(PCM_16K_PRESET);
  const androidRecorder = useAndroidPcmRecorder();
  const recorder = androidRecorder ?? expoRecorder;
  const recorderRef = useRef(recorder);
  recorderRef.current = recorder;
  const recordingRef = useRef<'idle' | 'preparing' | 'cancelled' | 'recording' | 'stopping'>('idle');
  const recordingIdentityRef = useRef<TabletTaskIdentity | null>(null);
  const recordingIdRef = useRef<string | null>(null);
  const recordingSeqRef = useRef<number | null>(null);
  const recordingStartSignalRef = useRef<Promise<unknown> | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const tipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const isPreparing = () => recordingRef.current === 'preparing';
  const wasCancelled = () => recordingRef.current === 'cancelled';
  const updateDraft = (value: string) => {
    draftRef.current = value;
    setDraftState((previous) => ({
      ...previous,
      text: value,
      ...(value.trim().length === 0 ? { voiceInsertion: null, pendingVoice: null } : {}),
    }));
  };
  const updateAttachedCardId = (cardId: string | null) => {
    setDraftState((previous) => ({ ...previous, attachedCardId: cardId }));
  };
  const finishServerRecording = async (identity: TabletTaskIdentity | null) => {
    const recordingId = recordingIdRef.current;
    if (!identity || !recordingId) return;
    const recordingSeq = recordingSeqRef.current;
    const started = recordingStartSignalRef.current;
    if (started) await started;
    try { await identity.api.notifySpeechEnded(recordingId, recordingSeq ?? undefined); } catch { /* 录音租期会自动过期。 */ }
    if (recordingStartSignalRef.current === started) recordingStartSignalRef.current = null;
    if (recordingIdRef.current === recordingId) {
      recordingIdRef.current = null;
      recordingSeqRef.current = null;
    }
  };
  useEffect(() => () => {
    mountedRef.current = false;
    if (tipTimer.current) clearTimeout(tipTimer.current);
    if (recordingRef.current === 'preparing') recordingRef.current = 'cancelled';
    if (recordingRef.current === 'recording') {
      recordingRef.current = 'stopping';
      void finishServerRecording(recordingIdentityRef.current);
      const activeRecorder = recorderRef.current;
      void activeRecorder.stop().then(() => {
        if (activeRecorder.uri) {
          try {
            new File(activeRecorder.uri).delete();
          } catch {
            // The temporary recording is best-effort cleanup during navigation.
          }
        }
      }).catch(() => {}).finally(() => { void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false }).catch(() => {}); });
    }
  }, []);

  const locked = app.hostBusy || sending || requestingHint;
  const inputLocked = sending || requestingHint || voiceBusy;
  const hintDisabled = !app.myRoleId || locked || voiceActive || voiceBusy;
  const availableCards = useMemo(
    () => (app.catalog.cards ?? []).filter((c) => c.isAvailable),
    [app.catalog.cards],
  );
  const canAttachCard = Boolean(app.myRoleId) && availableCards.length > 0;
  const selectedCard = useMemo(
    () => (attachedCardId ? availableCards.find((c) => c.cardId === attachedCardId) ?? null : null),
    [attachedCardId, availableCards],
  );

  useAndroidBack(50, pickerOpen, () => {
    setPickerOpen(false);
    return true;
  });

  useEffect(() => {
    if (!isDraftControlled) setDraftState(EMPTY_TALK_DRAFT);
    setPickerOpen(false);
    setHasPrivateSubmissions(false);
    setPrivateSubmissionY(null);
  }, [app.sessionId, app.generation, app.myRoleId]);

  useEffect(() => {
    if (attachedCardId && !selectedCard) {
      updateAttachedCardId(null);
    }
  }, [attachedCardId, selectedCard]);

  useEffect(() => {
    if (isNearBottomRef.current) {
      scrollRef.current?.scrollToEnd({ animated: true });
    }
  }, [app.messages.length]);

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
    const distanceFromBottom = contentSize.height - (contentOffset.y + layoutMeasurement.height);
    isNearBottomRef.current = distanceFromBottom <= 80;
  };

  const showTip = (msg: string) => {
    if (!mountedRef.current) return;
    setStatusTip(msg);
    if (tipTimer.current) clearTimeout(tipTimer.current);
    tipTimer.current = setTimeout(() => {
      if (mountedRef.current) setStatusTip(null);
    }, 4200);
  };

  const handleSend = async () => {
    const trimmed = draft.trim();
    if (!trimmed || !app.online || locked || voiceActive || voiceBusy) return;
    const identity = captureTaskIdentity(app);
    setSending(true);
    const voiceRecording = draftState.pendingVoice;
    const recordingId = voiceRecording && isTaskIdentityCurrent(app, voiceRecording.identity)
      ? voiceRecording.recordingId
      : undefined;
    const recordingSeq = voiceRecording && isTaskIdentityCurrent(app, voiceRecording.identity)
      ? voiceRecording.recordingSeq
      : undefined;
    const res = await app.say(trimmed, {
      asAll: app.isAdmin && app.speakerAll,
      ...(selectedCard ? { attachedCardId: selectedCard.cardId } : {}),
      recordingId,
      recordingSeq,
    });
    setSending(false);
    if (!mountedRef.current || (identity && !isTaskIdentityCurrent(app, identity))) return;
    if (res.ok) {
      if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      draftRef.current = '';
      setDraftState(EMPTY_TALK_DRAFT);
      setPickerOpen(false);
      isNearBottomRef.current = true;
      scrollRef.current?.scrollToEnd({ animated: true });
    } else {
      showTip(res.message);
    }
  };

  const handleRequestHint = async () => {
    if (hintDisabled) return;
    const identity = captureTaskIdentity(app);
    setRequestingHint(true);
    const res = await app.requestHint();
    setRequestingHint(false);
    if (!mountedRef.current || (identity && !isTaskIdentityCurrent(app, identity))) return;
    if (res.ok && Platform.OS !== 'web') {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    showTip(res.message || (res.ok ? '已请求提示' : '暂时无法要提示'));
  };

  const startHoldToTalk = async () => {
    if (locked || recordingRef.current !== 'idle') return;
    const identity = captureTaskIdentity(app);
    if (!identity || !identity.sessionId || identity.generation === null || !identity.roleId) {
      showTip('连上主持电脑并认领角色后可使用按住说话');
      return;
    }
    // 录音权限申请之前固定身份，绝不能在松手时重新取当前局。
    recordingIdentityRef.current = identity;
    const current = () => mountedRef.current && recordingIdentityRef.current === identity &&
      isTaskIdentityCurrent(app, identity);
    const finishPreparation = () => {
      void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false }).catch(() => {});
      recordingRef.current = 'idle';
      recordingIdentityRef.current = null;
      if (mountedRef.current) setVoiceActive(false);
    };
    recordingRef.current = 'preparing';
    setVoiceActive(true);
    try {
      const { granted } = await requestRecordingPermissionsAsync();
      if (!granted || !isPreparing() || !current()) {
        if (!granted && current()) showTip('请允许使用麦克风');
        finishPreparation();
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      if (!isPreparing() || !current()) {
        finishPreparation();
        return;
      }
      if (Platform.OS === 'android' && !androidRecorder) {
        throw new Error('安卓 PCM 录音模块不可用');
      }
      await recorder.prepareToRecordAsync();
      if (!isPreparing() || !current()) {
        await recorder.stop();
        if (recorder.uri) {
          try { new File(recorder.uri).delete(); } catch { /* 临时文件尽力清理。 */ }
        }
        finishPreparation();
        return;
      }
      const recordingSeq = await nextRecordingSequence();
      if (!isPreparing() || !current()) {
        finishPreparation();
        return;
      }
      recorder.record();
      recordingRef.current = 'recording';
      const recordingId = Crypto.randomUUID();
      recordingIdRef.current = recordingId;
      recordingSeqRef.current = recordingSeq;
      recordingStartSignalRef.current = identity.api.notifySpeechStarted({
        sessionId: identity.sessionId,
        generation: identity.generation,
        roleId: identity.roleId,
        recordingId,
        recordingSeq,
      }).catch(() => undefined);
      if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch (e) {
      const cancelled = wasCancelled() || !current();
      finishPreparation();
      if (!cancelled) showTip(`录音失败：${String(e)}`);
    }
  };

  const stopHoldToTalk = async () => {
    if (recordingRef.current === 'preparing') {
      recordingRef.current = 'cancelled';
      setVoiceActive(false);
      showTip('请按住麦克风，看到录音提示后再说话');
      return;
    }
    if (recordingRef.current !== 'recording') return;
    recordingRef.current = 'stopping';
    const identity = recordingIdentityRef.current;
    const current = () => mountedRef.current && identity !== null &&
      recordingIdentityRef.current === identity && isTaskIdentityCurrent(app, identity);
    setVoiceActive(false);
    setVoiceBusy(true);
    try {
      await finishVoiceInputTask({
        isCurrent: current,
        stopAndRead: async () => {
          // 过期也必须停录音、删临时文件；过期录音不再读入内存或上传。
          try { await recorder.stop(); } finally { await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false }); }
          const uri = recorder.uri;
          if (!uri) {
            if (current()) showTip('未录到声音，请按住后再说话');
            return null;
          }
          const file = new File(uri);
          try {
            return current() ? await file.bytes() : null;
          } finally {
            try { file.delete(); } catch { /* 临时文件尽力清理。 */ }
          }
        },
        transcribe: async (wav) => {
          if (!identity || !current()) return null;
          await recordingStartSignalRef.current;
          const isWav = wav.length > 44 && String.fromCharCode(...wav.subarray(0, 4)) === 'RIFF' &&
            String.fromCharCode(...wav.subarray(8, 12)) === 'WAVE';
          if (Platform.OS === 'ios' && !isWav) {
            showTip('没有收到有效的 WAV 录音，请重新按住说话');
            return null;
          }
          const resp = await identity.api.postAudio(
            wav,
            isWav ? 'audio/wav' : undefined,
            recordingIdRef.current ?? undefined,
            recordingSeqRef.current ?? undefined,
          );
          if (!current()) return null;
          if (resp.status !== 200) {
            const message = resp.status === 429
              ? '语音识别队列繁忙，请稍后重新录音'
              : resp.status === 408
                ? '语音识别等待超时，请重试'
                : resp.status === 503
              ? '电脑语音模型未就绪，请检查主持端语音设置'
              : resp.status === 403
                ? '请先认领角色，再使用语音'
                : resp.status === 400
                  ? '录音格式无效，请重新按住说话'
                  : resp.status === 413
                    ? '录音过长，请缩短后重试'
                    : `识别失败（${resp.status}），请重试`;
            showTip(message);
            return null;
          }
          const payload: unknown = JSON.parse(await resp.text());
          if (!current()) return null;
          const recognized = typeof payload === 'object' && payload !== null &&
            'text' in payload && typeof payload.text === 'string' ? payload.text.trim() : '';
          if (!recognized) {
            showTip('未识别到有效语音');
            return null;
          }
          const before = draftRef.current;
          const separator = /[A-Za-z0-9]$/.test(before) && /^[A-Za-z0-9]/.test(recognized) ? ' ' : '';
          const after = (before + separator + recognized).slice(0, 300);
          if (after === before) {
            showTip('输入框已满，先编辑或发送当前内容');
            return null;
          }
          return { before, after };
        },
        reveal: ({ before, after }) => playReveal(before, after.slice(before.length), current),
        commit: ({ before, after }) => {
          setReveal(null);
          draftRef.current = after;
          const recordingId = recordingIdRef.current;
          const recordingSeq = recordingSeqRef.current;
          setDraftState((previous) => ({
            ...previous,
            text: after,
            voiceInsertion: { before, after },
            ...(identity && recordingId && recordingSeq !== null
              ? { pendingVoice: { identity, recordingId, recordingSeq } }
              : {}),
          }));
          if (Platform.OS !== 'web') {
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          }
        },
      });
    } catch (e) {
      if (current()) showTip(`语音识别失败：${String(e)}`);
    } finally {
      await finishServerRecording(identity);
      recordingRef.current = 'idle';
      recordingIdentityRef.current = null;
      if (mountedRef.current) {
        setReveal(null);
        setVoiceBusy(false);
      }
    }
  };

  stopRef.current = stopHoldToTalk;

  // 换局或解除认领时主动结束旧录音；正在识别的任务由统一身份校验丢弃结果。
  useEffect(() => {
    const identity = recordingIdentityRef.current;
    if (!identity || isTaskIdentityCurrent(app, identity)) return;
    if (recordingRef.current === 'preparing') {
      recordingRef.current = 'cancelled';
      setVoiceActive(false);
    } else if (recordingRef.current === 'recording') {
      void stopRef.current();
    }
  }, [app, app.api, app.sessionId, app.generation, app.myRoleId, app.taskIdentityEpoch]);

  // 所有录音模式：满 60 秒自动结束（不超过服务端 70s 租期与 60s 字节上限）；点按模式同时展示读秒
  useEffect(() => {
    if (!voiceActive) {
      setSecs(0);
      return;
    }
    const t0 = Date.now();
    const id = setInterval(() => {
      const s = Math.floor((Date.now() - t0) / 1000);
      setSecs(s);
      if (s >= 60) {
        clearInterval(id);
        void stopRef.current();
      }
    }, 250);
    return () => clearInterval(id);
  }, [voiceActive]);

  // 识别结果逐字淡入（约 20ms/字），播完再落进草稿
  const playReveal = (before: string, added: string, current: () => boolean) =>
    new Promise<void>((resolve) => {
      if (!current()) { resolve(); return; }
      let n = 0;
      setReveal({ before, added, count: 0 });
      const id = setInterval(() => {
        n += 1;
        if (!current() || n > added.length + 4) {
          clearInterval(id);
          resolve();
          return;
        }
        setReveal({ before, added, count: n });
      }, 20);
    });

  // 流光：识别中从左往右循环扫过输入框
  const sweep = useSharedValue(0);
  useEffect(() => {
    if (voiceBusy) {
      sweep.value = 0;
      sweep.value = withRepeat(withTiming(1, { duration: 1100, easing: Easing.linear }), -1, false);
    } else {
      cancelAnimation(sweep);
    }
  }, [voiceBusy, sweep]);
  const sweepStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -120 + sweep.value * (fieldW + 120) }],
  }));

  const retractVoice = () => {
    const text = voiceInsertion && draftRef.current === voiceInsertion.after
      ? voiceInsertion.before
      : draftRef.current;
    draftRef.current = text;
    setDraftState((previous) => ({
      ...previous,
      text,
      voiceInsertion: null,
      pendingVoice: null,
    }));
  };

  return (
    <View style={styles.root}>
      {/* 消息流 */}
      <ScrollView
        ref={scrollRef as never}
        style={styles.talkScroll}
        contentContainerStyle={[styles.talkContent, { paddingHorizontal: horizontalPad }]}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
      >
        <SecretSubmissionCard
          key={JSON.stringify([app.ui.sessionId, app.ui.contentGeneration, app.ui.phaseId, app.myRoleId])}
          api={app.api}
          online={app.online}
          sessionId={app.ui.sessionId}
          generation={app.ui.contentGeneration}
          phaseId={app.ui.phaseId}
          revision={app.ui.revision}
          roleId={app.myRoleId}
          onAvailabilityChange={onSubmissionAvailabilityChange}
          onLayout={onSubmissionLayout}
        />
        {app.messages.map((m) => (
          <MessageRow
            key={`${m.sequence}-${m.text.slice(0, 8)}`}
            message={m}
            onOpenCards={setViewerState}
          />
        ))}
      </ScrollView>

      {statusTip ? (
        <View style={[styles.tipPill, { backgroundColor: palette.ink }]}>
          <Text style={{ color: palette.bg, fontSize: 13 }}>{statusTip}</Text>
        </View>
      ) : null}

      {/* 输入栏（在底部胶囊正上方） */}
      <Animated.View style={[styles.inputWrap, inputLiftStyle]}>
        {hasPrivateSubmissions && privateSubmissionY !== null ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="跳转到私密提交"
            onPress={() => scrollRef.current?.scrollTo({ y: Math.max(0, privateSubmissionY - 12), animated: true })}
            style={styles.submissionShortcut}
          >
            <GlassSurface borderRadius={16} style={[styles.submissionShortcutGlass, { borderColor: palette.line }]}>
              <AppIcon name="seal" size={13} color={palette.brass} />
              <Text style={{ color: palette.ink, fontSize: 12, fontWeight: '600' }}>私密提交</Text>
            </GlassSurface>
          </Pressable>
        ) : null}
        {canAttachCard ? (
          <ClueAttachmentTray
            cards={availableCards}
            selectedCard={selectedCard}
            pickerOpen={pickerOpen}
            onSelectCard={updateAttachedCardId}
            onClearCard={() => updateAttachedCardId(null)}
            onClosePicker={() => setPickerOpen(false)}
          />
        ) : null}

        <View style={styles.inputRow}>
          {app.isAdmin ? (
            <GlassSurface borderRadius={22} style={{ padding: 2 }}>
              <SegmentedControl
                compact
                options={[
                  { value: 'self', label: '本人' },
                  { value: 'all', label: '全体' },
                ]}
                value={app.speakerAll ? 'all' : 'self'}
                onChange={(v) => app.setSpeakerAll(v === 'all')}
              />
            </GlassSurface>
          ) : null}

          {canAttachCard ? (
            <ClueAttachButton
              active={pickerOpen || selectedCard !== null}
              disabled={locked || voiceActive || voiceBusy}
              onPress={() => setPickerOpen((v) => !v)}
            />
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="要提示"
            disabled={hintDisabled}
            onPress={() => void handleRequestHint()}
            style={hintDisabled ? { opacity: 0.45 } : undefined}
          >
            <GlassSurface borderRadius={22} style={styles.hintBtn}>
              <Text style={[styles.hintBtnText, { color: palette.ink }]}>要提示</Text>
            </GlassSurface>
          </Pressable>

          <GlassSurface borderRadius={26} style={styles.fieldGlass}>
            <View style={styles.fieldInner} onLayout={(e) => setFieldW(e.nativeEvent.layout.width)}>
              <TextInput
                value={draft}
                onChangeText={updateDraft}
                editable={!inputLocked}
                maxLength={300}
                placeholder={
                  voiceActive
                    ? tapMode ? '正在听… 再点一下结束' : '正在听… 松开识别'
                    : voiceBusy
                      ? '正在识别语音…'
                      : !app.online
                        ? '离线草稿，连接恢复后发送…'
                        : app.hostBusy
                          ? '主持正在回应，可先起草…'
                        : app.isAdmin && app.speakerAll
                          ? '以「全体」身份对大家说…'
                          : '对大家说…'
                }
                placeholderTextColor={palette.ink3}
                returnKeyType="send"
                onSubmitEditing={() => void handleSend()}
                style={[styles.textInput, { color: palette.ink }, reveal && { opacity: 0 }]}
              />
              {reveal ? (
                <View style={styles.revealLayer} pointerEvents="none">
                  <Text style={[styles.revealText, { color: palette.ink }]} numberOfLines={1}>
                    {reveal.before}
                    {Array.from(reveal.added).map((ch, i) => (
                      <Text key={i} style={{ opacity: Math.min(1, Math.max(0, (reveal.count - i) / 4)) }}>
                        {ch}
                      </Text>
                    ))}
                  </Text>
                </View>
              ) : null}
              {voiceInsertion ? (
                <Pressable onPress={retractVoice} style={styles.retractBtn}>
                  <Text style={{ color: palette.brass, fontSize: 13 }}>撤回</Text>
                </Pressable>
              ) : null}
            </View>
            {voiceBusy ? (
              <View style={styles.sweepClip} pointerEvents="none">
                <Animated.View style={[styles.sweepBar, sweepStyle]}>
                  <LinearGradient
                    colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.35)', 'rgba(255,255,255,0)']}
                    start={{ x: 0, y: 0.5 }}
                    end={{ x: 1, y: 0.5 }}
                    style={StyleSheet.absoluteFill}
                  />
                </Animated.View>
              </View>
            ) : null}
          </GlassSurface>

          {/* 麦克风按钮：只在输入框旁，与发送键一样大 (44x44) */}
          {tapMode && voiceActive ? (
            <Text style={{ color: palette.warn, fontSize: 14, fontVariant: ['tabular-nums'] }}>{secs}s</Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={voiceActive ? '结束录音' : '按住说话'}
            {...(tapMode
              ? {
                  onPress: () => {
                    if (recordingRef.current === 'idle') void startHoldToTalk();
                    else if (recordingRef.current === 'recording') void stopHoldToTalk();
                  },
                }
              : {
                  onPressIn: () => void startHoldToTalk(),
                  onPressOut: () => void stopHoldToTalk(),
                })}
          >
            <GlassSurface
              borderRadius={22}
              tintColor={voiceActive ? (tapMode ? palette.warn : palette.brass) : undefined}
              style={styles.circleBtn}
            >
              {voiceActive ? (
                <WaveBars color={palette.on} />
              ) : (
                <AppIcon name="mic" size={19} color={palette.ink} />
              )}
            </GlassSurface>
          </Pressable>

          {/* 发送 / 停止朗读按钮 (44x44) */}
          {app.hostSpeaking ? (
            <Pressable
              onPress={() => app.stopSpeaking()}
              style={[styles.circleBtn, { backgroundColor: palette.high, borderRadius: 22 }]}
            >
              <AppIcon name="stop" size={18} color={palette.ink} />
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="发送"
              disabled={!app.online || locked || voiceActive || voiceBusy || draft.trim().length === 0}
              onPress={() => void handleSend()}
              style={[
                styles.circleBtn,
                {
                  backgroundColor: palette.brass,
                  borderRadius: 22,
                  opacity: !app.online || locked || draft.trim().length === 0 ? 0.5 : 1,
                },
              ]}
            >
              <AppIcon name="send" size={18} color={palette.on} />
            </Pressable>
          )}
        </View>
      </Animated.View>

      {viewerState ? (
        <FullscreenCardViewer
          cards={viewerState.cards}
          initialSides={viewerState.initialSides}
          onClose={() => setViewerState(null)}
          onJumpToCard={(cardId) => {
            setViewerState(null);
            app.jumpToCard(cardId);
          }}
          onCardViewed={(cardId) => {
            void app.inspectCard(cardId, 'chat');
          }}
        />
      ) : null}
    </View>
  );
}

const WAVE_PEAKS = [0.55, 1, 0.7, 0.9];

function WaveBars({ color }: { color: string }) {
  return (
    <View style={styles.waveRow}>
      {WAVE_PEAKS.map((peak, i) => (
        <WaveBar key={i} peak={peak} delay={i * 90} color={color} />
      ))}
    </View>
  );
}

// 没有音量值：各条错开节奏起伏
function WaveBar({ peak, delay, color }: { peak: number; delay: number; color: string }) {
  const h = useSharedValue(0.25);
  useEffect(() => {
    h.value = withDelay(
      delay,
      withRepeat(
        withSequence(
          withTiming(peak, { duration: 260 + delay, easing: Easing.inOut(Easing.quad) }),
          withTiming(0.25, { duration: 300, easing: Easing.inOut(Easing.quad) }),
        ),
        -1,
      ),
    );
    return () => cancelAnimation(h);
  }, [h, peak, delay]);
  const style = useAnimatedStyle(() => ({ height: 20 * h.value }));
  return <Animated.View style={[styles.waveBar, { backgroundColor: color }, style]} />;
}

function MessageRow({
  message,
  onOpenCards,
}: {
  message: PublicMessage;
  onOpenCards: (album: ChatClueAlbum) => void;
}) {
  const palette = useTheme();
  const enter = useSharedValue(0);

  useEffect(() => {
    enter.value = withTiming(1, { duration: 420, easing: MOTION.easeIos });
  }, [enter]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: enter.value,
    transform: [{ translateY: (1 - enter.value) * 14 }],
  }));

  if (message.kind === 'FlowEvent') {
    return (
      <Animated.View style={[styles.flowRow, animStyle]}>
        <View style={[styles.flowLine, { backgroundColor: palette.line }]} />
        <Text style={[styles.flowLabel, { color: palette.ink3 }]}>{message.text}</Text>
        <View style={[styles.flowLine, { backgroundColor: palette.line }]} />
      </Animated.View>
    );
  }

  const hasBlocks = Boolean(message.blocks && message.blocks.length > 0);
  const isHost = message.author === 'Host';
  if (isHost) {
    return (
      <Animated.View style={[styles.hostMsgWrap, animStyle]}>
        <Text style={[styles.msgMeta, { color: palette.brass }]}>主持人</Text>
        {hasBlocks ? (
          <ChatMessageBlocks
            blocks={message.blocks!}
            source="chat"
            isHost
            textStyle={[styles.hostMsgText, { color: palette.ink }]}
            textColor={palette.ink}
            onOpenCards={onOpenCards}
          />
        ) : (
          <Text style={[styles.hostMsgText, { color: palette.ink }]}>
            {renderMarkdownBold(message.text, palette.ink)}
          </Text>
        )}
      </Animated.View>
    );
  }

  return (
    <Animated.View style={[styles.meMsgWrap, animStyle]}>
      <Text style={[styles.msgMeta, { color: palette.ink3, textAlign: 'right' }]}>我</Text>
      <View style={[styles.meBubble, { backgroundColor: palette.high }]}>
        {hasBlocks ? (
          <ChatMessageBlocks
            blocks={message.blocks!}
            source="chat"
            isHost={false}
            textStyle={[styles.meText, { color: palette.ink }]}
            textColor={palette.ink}
            onOpenCards={onOpenCards}
          />
        ) : (
          <Text style={[styles.meText, { color: palette.ink }]}>{message.text}</Text>
        )}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  talkScroll: {
    flex: 1,
    marginTop: 70,
    marginBottom: 162,
  },
  talkContent: {
    flexGrow: 1,
    justifyContent: 'flex-end',
    gap: 18,
    paddingBottom: 24,
  },
  flowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    width: '100%',
  },
  flowLine: {
    flex: 1,
    height: 1,
  },
  flowLabel: {
    fontSize: 12,
    letterSpacing: 2,
  },
  hostMsgWrap: {
    width: '100%',
  },
  msgMeta: {
    fontSize: 12,
    letterSpacing: 1,
    marginBottom: 4,
  },
  hostMsgText: {
    fontSize: 19,
    lineHeight: 30,
  },
  meMsgWrap: {
    width: '100%',
    alignItems: 'flex-end',
  },
  meBubble: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderBottomLeftRadius: 18,
    borderBottomRightRadius: 4,
    maxWidth: '75%',
  },
  meText: {
    fontSize: 17,
    lineHeight: 26,
  },
  tipPill: {
    position: 'absolute',
    bottom: 160,
    alignSelf: 'center',
    height: 36,
    paddingHorizontal: 16,
    borderRadius: 18,
    justifyContent: 'center',
  },
  inputWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  submissionShortcut: {
    alignSelf: 'flex-start',
    marginBottom: 8,
  },
  submissionShortcutGlass: {
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  inputRow: {
    width: '100%',
    maxWidth: 860,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  fieldGlass: {
    flex: 1,
    height: 52,
    justifyContent: 'center',
  },
  fieldInner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    gap: 8,
  },
  textInput: {
    flex: 1,
    fontSize: 15,
    height: 44,
  },
  retractBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  revealLayer: {
    ...StyleSheet.absoluteFill,
    left: 18,
    right: 18,
    justifyContent: 'center',
  },
  revealText: {
    fontSize: 15,
  },
  sweepClip: {
    ...StyleSheet.absoluteFill,
    overflow: 'hidden',
    borderRadius: 26,
  },
  sweepBar: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 120,
  },
  waveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  waveBar: {
    width: 3,
    borderRadius: 1.5,
  },
  circleBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hintBtn: {
    height: 44,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hintBtnText: {
    fontSize: 13,
    fontWeight: '500',
  },
});
