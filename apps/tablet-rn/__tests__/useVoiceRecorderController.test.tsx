import React, { act } from 'react';
import {
  isValidWavBuffer,
  mapVoiceTranscriptionHttpStatus,
  mergeVoiceDraftText,
  stopRecorderWithTimeout,
  useVoiceRecorderController,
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
const mockSetAudioMode = jest.fn(async () => {});
const mockFileDelete = jest.fn();
let mockFileBytes: Uint8Array = new Uint8Array(64);
const mockWarmUp = jest.fn(async () => null);
const mockTranscribeWithFallback = jest.fn();
let mockAppStateListener: ((state: string) => void) | null = null;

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

  test('mergeVoiceDraftText inserts ASCII space, preserves Chinese join, and clamps at 300 chars', () => {
    expect(mergeVoiceDraftText('', '你好')).toEqual({ before: '', after: '你好', unchanged: false });
    expect(mergeVoiceDraftText('你好', '世界')).toEqual({ before: '你好', after: '你好世界', unchanged: false });
    expect(mergeVoiceDraftText('hello', 'world')).toEqual({ before: 'hello', after: 'hello world', unchanged: false });

    const full = 'a'.repeat(300);
    expect(mergeVoiceDraftText(full, 'more')).toEqual({ before: full, after: full, unchanged: true });

    const nearFull = '中'.repeat(298);
    const clamped = mergeVoiceDraftText(nearFull, '一二三四');
    expect(clamped.after).toHaveLength(300);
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
});
