import React, { act } from 'react';
import {
  DEFAULT_VOICE_BACKGROUND_INTERRUPTED_MESSAGE,
  DEFAULT_VOICE_INACTIVE_INTERRUPTED_MESSAGE,
  isRecordingSaved,
  isValidWavBuffer,
  mapVoiceTranscriptionHttpStatus,
  mergeVoiceDraftText,
  stopRecorderWithTimeout,
  useVoiceRecorderController,
  type VoiceInterruptionReason,
  type VoiceRecorderController,
  type VoiceRecorderControllerApp,
  type VoiceRecorderControllerConfig,
} from '../src/data/useVoiceRecorderController';

const mockAudioRecorder = {
  uri: 'file:///tmp/voice-clip.wav' as string | null,
  prepareToRecordAsync: jest.fn(async () => {}),
  record: jest.fn(),
  stop: jest.fn(async () => {}),
};

const mockRequestPermissions = jest.fn(async () => ({ granted: true }));
const mockSetAudioMode = jest.fn(
  async (_mode?: { allowsRecording?: boolean; playsInSilentMode?: boolean }) => {},
);
const mockFileDelete = jest.fn();
let mockFileBytes: Uint8Array = new Uint8Array(64);
const mockWarmUp = jest.fn(async () => null);
const mockTranscribeWithFallback = jest.fn();
let mockAppStateListener: ((state: string) => void) | null = null;
let mockAppStateCurrentState: string = 'active';

function emitAppState(nextState: string): void {
  mockAppStateCurrentState = nextState;
  mockAppStateListener?.(nextState);
}

jest.mock('expo-audio', () => ({
  __esModule: true,
  IOSOutputFormat: { LINEARPCM: 'lpcm' },
  RecordingPresets: { HIGH_QUALITY: { extension: '.m4a', ios: {} } },
  requestRecordingPermissionsAsync: (...args: unknown[]) => mockRequestPermissions(...(args as [])),
  setAudioModeAsync: (...args: unknown[]) => mockSetAudioMode(...(args as [])),
  useAudioRecorder: () => mockAudioRecorder,
}));

jest.mock('expo-file-system', () => ({
  File: class {
    exists = true;
    constructor(_uri: string) {}
    bytes = async () => mockFileBytes;
    delete = () => mockFileDelete();
  },
}));

jest.mock('../src/data/useAndroidPcmRecorder', () => ({
  useAndroidPcmRecorder: () => null,
}));

jest.mock('../src/data/appleSpeechStrategy', () => ({
  defaultAppleSpeechController: {
    warmUp: (...args: unknown[]) => mockWarmUp(...(args as [])),
    transcribeWithFallback: (...args: unknown[]) => mockTranscribeWithFallback(...(args as [])),
  },
}));

jest.mock('../src/data/nativeBridge', () => ({
  isNativeAppleSpeechAvailable: () => true,
}));

jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: {
    get currentState() {
      return mockAppStateCurrentState;
    },
    addEventListener: (_event: string, listener: (state: string) => void) => {
      mockAppStateListener = listener;
      return {
        remove: () => {
          if (mockAppStateListener === listener) mockAppStateListener = null;
        },
      };
    },
  },
}));

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

function makeValidWav(): Uint8Array {
  const wav = new Uint8Array(64);
  wav.set([82, 73, 70, 70], 0); // RIFF
  wav.set([87, 65, 86, 69], 8); // WAVE
  return wav;
}

function makeApp(overrides: Partial<VoiceRecorderControllerApp> = {}): VoiceRecorderControllerApp {
  return {
    api: {} as VoiceRecorderControllerApp['api'],
    sessionId: 'sess-1',
    generation: 1,
    myRoleId: 'role-1',
    taskIdentityEpoch: 1,
    stopSpeaking: jest.fn(),
    ...overrides,
  };
}

function withDom(fn: (root: { render: (el: React.ReactNode) => void; unmount: () => void }) => Promise<void>) {
  return async () => {
    const dom = new JSDOM('<!doctype html><div id="root"></div>');
    const originalWindow = globalThis.window;
    const originalDocument = globalThis.document;
    const actGlobal = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const previousAct = actGlobal.IS_REACT_ACT_ENVIRONMENT;
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    actGlobal.IS_REACT_ACT_ENVIRONMENT = true;
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);
    try {
      await fn(root);
    } finally {
      await act(async () => root.unmount());
      globalThis.window = originalWindow;
      globalThis.document = originalDocument;
      actGlobal.IS_REACT_ACT_ENVIRONMENT = previousAct;
    }
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAudioRecorder.uri = 'file:///tmp/voice-clip.wav';
  mockAudioRecorder.prepareToRecordAsync.mockResolvedValue(undefined);
  mockAudioRecorder.stop.mockResolvedValue(undefined);
  mockRequestPermissions.mockResolvedValue({ granted: true });
  mockSetAudioMode.mockResolvedValue(undefined);
  mockFileBytes = makeValidWav();
  mockAppStateListener = null;
  mockAppStateCurrentState = 'active';
  mockTranscribeWithFallback.mockImplementation(async ({ fallbackToServer }: { fallbackToServer: () => Promise<unknown> }) => {
    const res = await fallbackToServer();
    return res ? { ...(res as object), source: 'server' } : null;
  });
});

describe('useVoiceRecorderController pure helpers', () => {
  test('isValidWavBuffer validates RIFF/WAVE header and minimum length', () => {
    expect(isValidWavBuffer(makeValidWav())).toBe(true);
    expect(isValidWavBuffer(new Uint8Array(44))).toBe(false);
    const badRiff = makeValidWav();
    badRiff[0] = 0;
    expect(isValidWavBuffer(badRiff)).toBe(false);
    const badWave = makeValidWav();
    badWave[8] = 0;
    expect(isValidWavBuffer(badWave)).toBe(false);
  });

  test('电脑没留下原声时，不当成有录音', () => {
    expect(isRecordingSaved({ recordingId: null })).toBe(false);
    expect(isRecordingSaved({ recordingId: 'x' })).toBe(true);
    expect(isRecordingSaved({})).toBe(true);
  });

  test('mapVoiceTranscriptionHttpStatus maps 429/408/503/403/400/413 and fallback status', () => {
    expect(mapVoiceTranscriptionHttpStatus(429)).toBe('语音识别队列繁忙，请稍后重新录音');
    expect(mapVoiceTranscriptionHttpStatus(408)).toBe('语音识别等待超时，请重试');
    expect(mapVoiceTranscriptionHttpStatus(503)).toBe('电脑语音模型未就绪，请检查主持端语音设置');
    expect(mapVoiceTranscriptionHttpStatus(403)).toBe('请先认领角色，再使用语音');
    expect(mapVoiceTranscriptionHttpStatus(403, { forbiddenMessage: '请先认领角色，再使用私聊语音' })).toBe(
      '请先认领角色，再使用私聊语音',
    );
    expect(mapVoiceTranscriptionHttpStatus(400)).toBe('录音格式无效，请重新按住说话');
    expect(mapVoiceTranscriptionHttpStatus(413)).toBe('录音过长，请缩短后重试');
    expect(mapVoiceTranscriptionHttpStatus(502)).toBe('识别失败（502），请重试');
  });

  test('mergeVoiceDraftText inserts ASCII space, preserves Chinese join, and clamps at the message limit', () => {
    expect(mergeVoiceDraftText('', '你好')).toEqual({ before: '', after: '你好', unchanged: false });
    expect(mergeVoiceDraftText('你好', '世界')).toEqual({ before: '你好', after: '你好世界', unchanged: false });
    expect(mergeVoiceDraftText('hello', 'world')).toEqual({ before: 'hello', after: 'hello world', unchanged: false });

    const full = 'a'.repeat(1000);
    expect(mergeVoiceDraftText(full, 'more')).toEqual({ before: full, after: full, unchanged: true });

    const nearFull = '中'.repeat(998);
    const clamped = mergeVoiceDraftText(nearFull, '一二三四');
    expect(clamped.after).toHaveLength(1000);
    expect(clamped.unchanged).toBe(false);
  });

  test('stopRecorderWithTimeout resolves promptly and rejects on timeout', async () => {
    await expect(stopRecorderWithTimeout(Promise.resolve(), 50)).resolves.toBeUndefined();
    jest.useFakeTimers();
    try {
      const hung = new Promise<void>(() => {});
      const race = stopRecorderWithTimeout(hung, 5000);
      jest.advanceTimersByTime(5000);
      await expect(race).rejects.toThrow('录音停止超时');
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('useVoiceRecorderController hook lifecycle', () => {
  function createHarness(
    appRef: { current: VoiceRecorderControllerApp },
    overrides: Partial<VoiceRecorderControllerConfig> = {},
  ) {
    let controller!: VoiceRecorderController;
    const errors: string[] = [];
    const commits: Array<{ before: string; after: string; serverRecordingSaved: boolean }> = [];
    const onSessionEnded = jest.fn();

    function Harness({ tick }: { tick?: number }) {
      void tick;
      controller = useVoiceRecorderController({
        app: appRef.current,
        hostBusy: false,
        hostSpeaking: false,
        getDraft: () => '',
        messages: {
          webUnsupported: 'web unsupported',
          requireRole: 'need role',
          emptyRecording: 'empty',
          invalidWav: 'invalid wav',
          forbidden: 'forbidden',
          emptyRecognition: 'empty recognition',
          emptyFallback: 'empty fallback',
        },
        onError: (msg) => errors.push(msg),
        onSessionEnded,
        uploadAudio: async () => ({ status: 200, text: async () => JSON.stringify({ text: '测试识别' }) }),
        onCommit: (payload) => commits.push(payload),
        ...overrides,
      });
      return null;
    }

    return {
      Harness,
      getController: () => controller,
      errors,
      commits,
      onSessionEnded,
    };
  }

  test('stale preparation abort stops recorder, deletes temp file, and resets audio mode', withDom(async (root) => {
    let resolvePrepare!: () => void;
    mockAudioRecorder.prepareToRecordAsync.mockImplementation(
      () => new Promise<void>((resolve) => { resolvePrepare = resolve; }),
    );
    const appRef = { current: makeApp() };
    const { Harness, getController } = createHarness(appRef);

    await act(async () => {
      root.render(<Harness tick={0} />);
    });

    let startPromise!: Promise<void>;
    await act(async () => {
      startPromise = getController().startVoice();
    });

    // Mutate task identity while prepareToRecordAsync is in flight
    appRef.current = makeApp({ generation: 2 });
    await act(async () => {
      root.render(<Harness tick={1} />);
    });

    await act(async () => {
      resolvePrepare();
      await startPromise;
    });

    expect(mockAudioRecorder.record).not.toHaveBeenCalled();
    expect(mockAudioRecorder.stop).toHaveBeenCalled();
    expect(mockFileDelete).toHaveBeenCalled();
    expect(mockSetAudioMode).toHaveBeenLastCalledWith({ allowsRecording: false, playsInSilentMode: false });
    expect(getController().voiceMode).toBe('idle');
  }));

  test('要留原声时交给电脑识别，不走本机', withDom(async (root) => {
    const uploadAudio = jest.fn(async () => ({ status: 200, text: async () => JSON.stringify({ text: '测试识别', recordingId: 'r' }) }));
    const { Harness, getController, commits } = createHarness({ current: makeApp() }, { uploadAudio, extractServerRecordingSaved: isRecordingSaved, keepRecording: () => true });
    await act(async () => { root.render(<Harness />); });
    mockTranscribeWithFallback.mockClear();
    await act(async () => { await getController().startVoice(); });
    await act(async () => { await getController().stopVoice(); });
    expect(mockTranscribeWithFallback).not.toHaveBeenCalled();
    expect(uploadAudio).toHaveBeenCalledTimes(1);
    expect(commits).toEqual([expect.objectContaining({ after: '测试识别', serverRecordingSaved: true })]);
  }));

  test('reports HTTP 400 and 413 status messages consistently via onError', withDom(async (root) => {
    const appRef = { current: makeApp() };
    let nextStatus = 400;
    const { Harness, getController, errors, commits } = createHarness(appRef, {
      uploadAudio: async () => ({ status: nextStatus, text: async () => '' }),
    });

    await act(async () => {
      root.render(<Harness />);
    });

    await act(async () => {
      await getController().startVoice();
    });
    await act(async () => {
      await getController().stopVoice();
    });

    nextStatus = 413;
    await act(async () => {
      await getController().startVoice();
    });
    await act(async () => {
      await getController().stopVoice();
    });

    expect(errors).toEqual(['录音格式无效，请重新按住说话', '录音过长，请缩短后重试']);
    expect(commits).toEqual([]);
  }));

  test('drops late transcription result when task identity changes mid-upload', withDom(async (root) => {
    let resolveUpload!: (resp: { status: number; text: () => Promise<string> }) => void;
    const appRef = { current: makeApp() };
    const { Harness, getController, commits, errors } = createHarness(appRef, {
      uploadAudio: () =>
        new Promise((resolve) => {
          resolveUpload = resolve;
        }),
    });

    await act(async () => {
      root.render(<Harness tick={0} />);
    });
    await act(async () => {
      await getController().startVoice();
    });

    let stopPromise!: Promise<void>;
    await act(async () => {
      stopPromise = getController().stopVoice();
    });

    // Change identity while transcription upload is in flight
    appRef.current = makeApp({ myRoleId: 'role-2' });
    await act(async () => {
      root.render(<Harness tick={1} />);
    });

    await act(async () => {
      resolveUpload({ status: 200, text: async () => JSON.stringify({ text: '过期内容' }) });
      await stopPromise;
    });

    expect(commits).toEqual([]);
    expect(errors).toEqual([]);
    expect(getController().voiceMode).toBe('idle');
  }));

  test('unmount cleanup during active recording uses timeout-guarded stop and resets audio mode', withDom(async (root) => {
    jest.useFakeTimers();
    try {
      mockAudioRecorder.stop.mockImplementation(() => new Promise<void>(() => {}));
      const appRef = { current: makeApp() };
      const { Harness, getController, onSessionEnded } = createHarness(appRef);

      await act(async () => {
        root.render(<Harness />);
      });
      await act(async () => {
        await getController().startVoice();
      });
      expect(getController().voiceMode).toBe('recording');

      await act(async () => {
        root.unmount();
      });

      expect(onSessionEnded).toHaveBeenCalledTimes(1);
      expect(mockAudioRecorder.stop).toHaveBeenCalledTimes(1);

      await act(async () => {
        jest.advanceTimersByTime(5000);
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(mockSetAudioMode).toHaveBeenLastCalledWith({ allowsRecording: false, playsInSilentMode: false });
      expect(mockFileDelete).toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  }));

  test('isActive turning false stops active recording, releases mic/timer, reports interruption, and allows clean re-record', withDom(async (root) => {
    jest.useFakeTimers();
    try {
      const appRef = { current: makeApp() };
      const interruptions: Array<{ reason: VoiceInterruptionReason; message: string }> = [];
      let controller!: VoiceRecorderController;
      const errors: string[] = [];
      const commits: Array<{ before: string; after: string; serverRecordingSaved: boolean }> = [];
      const onSessionEnded = jest.fn();

      function ActiveHarness({ isActive }: { isActive: boolean }) {
        controller = useVoiceRecorderController({
          app: appRef.current,
          hostBusy: false,
          hostSpeaking: false,
          isActive,
          getDraft: () => '',
          messages: {
            webUnsupported: 'web unsupported',
            requireRole: 'need role',
            emptyRecording: 'empty',
            invalidWav: 'invalid wav',
            forbidden: 'forbidden',
            emptyRecognition: 'empty recognition',
            emptyFallback: 'empty fallback',
          },
          onError: (msg) => errors.push(msg),
          onInterrupted: (reason, message) => interruptions.push({ reason, message }),
          onSessionEnded,
          uploadAudio: async () => ({ status: 200, text: async () => JSON.stringify({ text: '恢复后识别' }) }),
          onCommit: (payload) => commits.push(payload),
        });
        return null;
      }

      await act(async () => {
        root.render(<ActiveHarness isActive={true} />);
      });
      await act(async () => {
        await controller.startVoice();
      });
      expect(controller.voiceMode).toBe('recording');

      await act(async () => {
        jest.advanceTimersByTime(1200);
      });
      expect(controller.secs).toBeGreaterThanOrEqual(1);

      // Leave page / hide tab while recording
      await act(async () => {
        root.render(<ActiveHarness isActive={false} />);
        await Promise.resolve();
      });

      expect(controller.voiceMode).toBe('idle');
      expect(controller.voiceActive).toBe(false);
      expect(controller.secs).toBe(0);
      expect(controller.interruptionReason).toBe('inactive');
      expect(controller.interruptionMessage).toBe(DEFAULT_VOICE_INACTIVE_INTERRUPTED_MESSAGE);
      expect(interruptions).toEqual([{ reason: 'inactive', message: DEFAULT_VOICE_INACTIVE_INTERRUPTED_MESSAGE }]);
      expect(errors).toEqual([DEFAULT_VOICE_INACTIVE_INTERRUPTED_MESSAGE]);
      expect(onSessionEnded).toHaveBeenCalledTimes(1);
      expect(mockAudioRecorder.stop).toHaveBeenCalledTimes(1);
      expect(mockFileDelete).toHaveBeenCalledTimes(1);
      expect(mockSetAudioMode).toHaveBeenLastCalledWith({ allowsRecording: false, playsInSilentMode: false });

      // While inactive, startVoice must refuse to acquire mic and timers must not tick.
      await act(async () => {
        await controller.startVoice();
      });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(3000);
      });
      expect(controller.voiceMode).toBe('idle');
      expect(controller.secs).toBe(0);
      expect(mockAudioRecorder.record).toHaveBeenCalledTimes(1);

      // Return to active page: can immediately record and commit cleanly.
      await act(async () => {
        root.render(<ActiveHarness isActive={true} />);
      });
      await act(async () => {
        await controller.startVoice();
      });
      expect(controller.voiceMode).toBe('recording');
      expect(controller.interruptionReason).toBeNull();
      expect(controller.interruptionMessage).toBeNull();

      await act(async () => {
        await controller.stopVoice();
      });
      expect(controller.voiceMode).toBe('idle');
      expect(commits).toHaveLength(1);
      expect(commits[0]!.after).toBe('恢复后识别');
    } finally {
      jest.clearAllTimers();
      jest.useRealTimers();
    }
  }));

  test('AppState inactive (screen-off) and background immediately stop mic without duplicate notices and recover on active', withDom(async (root) => {
    const appRef = { current: makeApp() };
    const interruptions: Array<{ reason: VoiceInterruptionReason; message: string }> = [];
    const { Harness, getController, errors, commits, onSessionEnded } = createHarness(appRef, {
      onInterrupted: (reason, message) => interruptions.push({ reason, message }),
    });

    await act(async () => {
      root.render(<Harness />);
    });
    await act(async () => {
      await getController().startVoice();
    });
    expect(getController().voiceMode).toBe('recording');
    expect(mockAppStateListener).not.toBeNull();

    // Simulate iOS screen-off / app switcher: inactive followed by background.
    await act(async () => {
      emitAppState('inactive');
      await Promise.resolve();
      emitAppState('background');
      await Promise.resolve();
    });

    expect(getController().voiceMode).toBe('idle');
    expect(getController().interruptionReason).toBe('background');
    expect(getController().interruptionMessage).toBe(DEFAULT_VOICE_BACKGROUND_INTERRUPTED_MESSAGE);
    // Must only emit once across inactive -> background transition.
    expect(interruptions).toEqual([{ reason: 'background', message: DEFAULT_VOICE_BACKGROUND_INTERRUPTED_MESSAGE }]);
    expect(errors).toEqual([DEFAULT_VOICE_BACKGROUND_INTERRUPTED_MESSAGE]);
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
    expect(mockAudioRecorder.stop).toHaveBeenCalledTimes(1);
    expect(mockSetAudioMode).toHaveBeenLastCalledWith({ allowsRecording: false, playsInSilentMode: false });

    // Refuses to start while still in background.
    await act(async () => {
      await getController().startVoice();
    });
    expect(getController().voiceMode).toBe('idle');
    expect(mockAudioRecorder.record).toHaveBeenCalledTimes(1);

    // Return to foreground ('active'): can immediately start and complete a new recording.
    await act(async () => {
      emitAppState('active');
    });
    await act(async () => {
      await getController().startVoice();
    });
    expect(getController().voiceMode).toBe('recording');
    expect(getController().interruptionReason).toBeNull();

    await act(async () => {
      await getController().stopVoice();
    });
    expect(getController().voiceMode).toBe('idle');
    expect(commits).toHaveLength(1);
    expect(commits[0]!.after).toBe('测试识别');
  }));

  test('backgrounding during preparing does not wedge startVoice when returning to foreground', withDom(async (root) => {
    let resolveFirstPrepare!: () => void;
    mockAudioRecorder.prepareToRecordAsync
      .mockImplementationOnce(() => new Promise<void>((resolve) => { resolveFirstPrepare = resolve; }))
      .mockResolvedValueOnce(undefined);

    const appRef = { current: makeApp() };
    const { Harness, getController, errors } = createHarness(appRef);

    await act(async () => {
      root.render(<Harness />);
    });

    let firstStart!: Promise<void>;
    await act(async () => {
      firstStart = getController().startVoice();
    });
    expect(getController().voiceMode).toBe('preparing');

    // Background while prepareToRecordAsync is still pending.
    await act(async () => {
      emitAppState('background');
      await Promise.resolve();
    });
    expect(getController().voiceMode).toBe('idle');
    expect(errors).toEqual([DEFAULT_VOICE_BACKGROUND_INTERRUPTED_MESSAGE]);

    // Return to foreground and start a fresh recording BEFORE the stale prepare resolves.
    await act(async () => {
      emitAppState('active');
      await getController().startVoice();
    });
    expect(getController().voiceMode).toBe('recording');
    expect(mockAudioRecorder.record).toHaveBeenCalledTimes(1);

    // Resolving the stale preparation must NOT clobber or stop the active new recording.
    await act(async () => {
      resolveFirstPrepare();
      await firstStart;
    });
    expect(getController().voiceMode).toBe('recording');
    expect(mockAudioRecorder.stop).not.toHaveBeenCalled();
  }));

  test('recovers cleanly from record() throw, upload network disconnect, and onSessionEnded rejection', withDom(async (root) => {
    const appRef = { current: makeApp() };
    let failUploadOnce = true;
    const onSessionEnded = jest
      .fn()
      .mockRejectedValueOnce(new Error('network down on session end'))
      .mockResolvedValue(undefined);

    const { Harness, getController, errors, commits } = createHarness(appRef, {
      onSessionEnded,
      uploadAudio: async () => {
        if (failUploadOnce) {
          failUploadOnce = false;
          throw new Error('Network request failed');
        }
        return { status: 200, text: async () => JSON.stringify({ text: '重连后成功' }) };
      },
    });

    await act(async () => {
      root.render(<Harness />);
    });

    // 1. Synchronous record() failure after prepareToRecordAsync must clean up recorder & audio mode.
    mockAudioRecorder.record.mockImplementationOnce(() => {
      throw new Error('audio session interrupted');
    });
    await act(async () => {
      await getController().startVoice();
    });
    expect(getController().voiceMode).toBe('idle');
    expect(getController().interruptionReason).toBe('error');
    expect(mockAudioRecorder.stop).toHaveBeenCalledTimes(1);
    expect(mockFileDelete).toHaveBeenCalledTimes(1);
    expect(mockSetAudioMode).toHaveBeenLastCalledWith({ allowsRecording: false, playsInSilentMode: false });

    // 2. Network disconnect during upload + rejecting onSessionEnded must NOT wedge controller in transcribing/stopping.
    await act(async () => {
      await getController().startVoice();
    });
    expect(getController().voiceMode).toBe('recording');
    await act(async () => {
      await getController().stopVoice();
    });
    expect(getController().voiceMode).toBe('idle');
    expect(getController().voiceBusy).toBe(false);
    expect(getController().interruptionReason).toBe('error');
    expect(errors.some((e) => e.includes('Network request failed'))).toBe(true);

    // 3. Subsequent recording succeeds cleanly.
    await act(async () => {
      await getController().startVoice();
    });
    expect(getController().voiceMode).toBe('recording');
    await act(async () => {
      await getController().stopVoice();
    });
    expect(getController().voiceMode).toBe('idle');
    expect(commits).toHaveLength(1);
    expect(commits[0]!.after).toBe('重连后成功');
  }));

  test('resets audio mode when stale setAudioModeAsync({ allowsRecording: true }) resolves after background cancellation', withDom(async (root) => {
    const appRef = { current: makeApp() };
    let resolveEnableAudio!: () => void;
    const enableAudioPromise = new Promise<void>((resolve) => {
      resolveEnableAudio = resolve;
    });

    mockSetAudioMode.mockImplementation((mode?: { allowsRecording?: boolean }) => {
      if (mode?.allowsRecording) {
        return enableAudioPromise;
      }
      return Promise.resolve();
    });

    const { Harness, getController, errors } = createHarness(appRef);

    await act(async () => {
      root.render(<Harness />);
    });

    let startPromise!: Promise<void>;
    await act(async () => {
      startPromise = getController().startVoice();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getController().voiceMode).toBe('preparing');

    // Background while setAudioModeAsync({ allowsRecording: true }) is still in flight.
    await act(async () => {
      emitAppState('background');
      await Promise.resolve();
    });
    expect(getController().voiceMode).toBe('idle');
    expect(errors).toEqual([DEFAULT_VOICE_BACKGROUND_INTERRUPTED_MESSAGE]);

    // Late resolution of setAudioModeAsync({ allowsRecording: true }) must restore audio mode to false.
    await act(async () => {
      resolveEnableAudio();
      await startPromise;
    });

    expect(mockSetAudioMode).toHaveBeenLastCalledWith({
      allowsRecording: false,
      playsInSilentMode: false,
    });
    expect(mockAudioRecorder.prepareToRecordAsync).not.toHaveBeenCalled();
    expect(mockAudioRecorder.record).not.toHaveBeenCalled();
  }));

  test('exposes voiceBusy=true while cancelVoice awaits underlying recorder stop', withDom(async (root) => {
    const appRef = { current: makeApp() };
    let resolveStop!: () => void;
    mockAudioRecorder.stop.mockImplementationOnce(
      () => new Promise<void>((resolve) => {
        resolveStop = resolve;
      }),
    );

    const { Harness, getController } = createHarness(appRef);

    await act(async () => {
      root.render(<Harness />);
    });

    await act(async () => {
      await getController().startVoice();
    });
    expect(getController().voiceMode).toBe('recording');

    // Trigger background cancellation while stop() stays pending.
    await act(async () => {
      emitAppState('background');
      await Promise.resolve();
    });
    expect(getController().voiceMode).toBe('idle');
    expect(getController().voiceActive).toBe(false);
    expect(getController().voiceBusy).toBe(true);

    // Once stop() resolves, voiceBusy returns to false and recording can resume in foreground.
    await act(async () => {
      resolveStop();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getController().voiceBusy).toBe(false);

    await act(async () => {
      emitAppState('active');
      await getController().startVoice();
    });
    expect(getController().voiceMode).toBe('recording');
  }));

  test('blocks startVoice and keeps voiceBusy=true while recording cancel awaits resetAudioModeBestEffort', withDom(async (root) => {
    const appRef = { current: makeApp() };
    let resolveResetAudio!: () => void;
    mockSetAudioMode.mockImplementation((mode?: { allowsRecording?: boolean }) => {
      if (mode?.allowsRecording === false) {
        return new Promise<void>((resolve) => {
          resolveResetAudio = resolve;
        });
      }
      return Promise.resolve();
    });

    const { Harness, getController } = createHarness(appRef);

    await act(async () => {
      root.render(<Harness />);
    });

    await act(async () => {
      await getController().startVoice();
    });
    expect(getController().voiceMode).toBe('recording');
    expect(mockAudioRecorder.record).toHaveBeenCalledTimes(1);

    // Cancel recording; stop() resolves immediately, but resetAudioModeBestEffort stays pending.
    await act(async () => {
      emitAppState('background');
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockAudioRecorder.stop).toHaveBeenCalledTimes(1);
    expect(getController().voiceMode).toBe('idle');
    expect(getController().voiceBusy).toBe(true);

    // Returning to foreground and immediately pressing record must be blocked until audio mode reset finishes.
    await act(async () => {
      emitAppState('active');
      await getController().startVoice();
    });
    expect(getController().voiceMode).toBe('idle');
    expect(getController().voiceBusy).toBe(true);
    expect(mockAudioRecorder.record).toHaveBeenCalledTimes(1);
    expect(
      mockSetAudioMode.mock.calls.filter((call) => call[0]?.allowsRecording === true),
    ).toHaveLength(1);

    // Once resetAudioModeBestEffort resolves, voiceBusy clears and a new recording starts cleanly.
    await act(async () => {
      resolveResetAudio();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getController().voiceBusy).toBe(false);

    await act(async () => {
      await getController().startVoice();
    });
    expect(getController().voiceMode).toBe('recording');
    expect(mockAudioRecorder.record).toHaveBeenCalledTimes(2);
  }));

  test('blocks startVoice and keeps voiceBusy=true while preparing cancel awaits prepared.stop() and resetAudioModeBestEffort', withDom(async (root) => {
    const appRef = { current: makeApp() };
    let resolveBeforeRecord!: () => void;
    let firstAttempt = true;
    let resolvePreparedStop!: () => void;
    let resolveResetAudio!: () => void;
    let deferResetAudio = true;

    mockAudioRecorder.stop.mockImplementationOnce(
      () => new Promise<void>((resolve) => {
        resolvePreparedStop = resolve;
      }),
    );
    mockSetAudioMode.mockImplementation((mode?: { allowsRecording?: boolean }) => {
      if (mode?.allowsRecording === false && deferResetAudio) {
        deferResetAudio = false;
        return new Promise<void>((resolve) => {
          resolveResetAudio = resolve;
        });
      }
      return Promise.resolve();
    });

    const { Harness, getController } = createHarness(appRef, {
      onBeforeRecord: async () => {
        if (firstAttempt) {
          firstAttempt = false;
          await new Promise<void>((resolve) => {
            resolveBeforeRecord = resolve;
          });
        }
      },
    });

    await act(async () => {
      root.render(<Harness />);
    });

    // Start recording and pause in preparing after prepareToRecordAsync has populated preparedRecorderRef.
    let firstStart!: Promise<void>;
    await act(async () => {
      firstStart = getController().startVoice();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getController().voiceMode).toBe('preparing');
    expect(mockAudioRecorder.prepareToRecordAsync).toHaveBeenCalledTimes(1);
    expect(mockAudioRecorder.record).not.toHaveBeenCalled();

    // Cancel during preparing while prepared.stop() hangs.
    await act(async () => {
      emitAppState('background');
      await Promise.resolve();
    });
    expect(getController().voiceMode).toBe('idle');
    expect(getController().voiceBusy).toBe(true);
    expect(mockAudioRecorder.stop).toHaveBeenCalledTimes(1);

    // Returning to foreground and immediately calling startVoice() must be blocked while prepared.stop() is pending.
    await act(async () => {
      emitAppState('active');
      await getController().startVoice();
    });
    expect(getController().voiceMode).toBe('idle');
    expect(getController().voiceBusy).toBe(true);
    expect(mockAudioRecorder.prepareToRecordAsync).toHaveBeenCalledTimes(1);
    expect(mockAudioRecorder.record).not.toHaveBeenCalled();

    // Resolve prepared.stop(); resetAudioModeBestEffort is still pending so startVoice() must remain blocked.
    await act(async () => {
      resolvePreparedStop();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getController().voiceBusy).toBe(true);
    await act(async () => {
      await getController().startVoice();
    });
    expect(getController().voiceMode).toBe('idle');
    expect(mockAudioRecorder.prepareToRecordAsync).toHaveBeenCalledTimes(1);

    // Resolve resetAudioModeBestEffort (and stale onBeforeRecord); lock releases and re-record succeeds.
    await act(async () => {
      resolveResetAudio();
      resolveBeforeRecord();
      await firstStart;
      await Promise.resolve();
    });
    expect(getController().voiceBusy).toBe(false);

    await act(async () => {
      await getController().startVoice();
    });
    expect(getController().voiceMode).toBe('recording');
    expect(mockAudioRecorder.prepareToRecordAsync).toHaveBeenCalledTimes(2);
    expect(mockAudioRecorder.record).toHaveBeenCalledTimes(1);
  }));
});
