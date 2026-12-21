import React, { act } from 'react';
import { TalkScreen } from '../src/screens/TalkScreen';
import { defaultAppleSpeechController } from '../src/data/appleSpeechStrategy';
import {
  DEFAULT_VOICE_BACKGROUND_INTERRUPTED_MESSAGE,
  DEFAULT_VOICE_INACTIVE_INTERRUPTED_MESSAGE,
} from '../src/data/useVoiceRecorderController';

let mockApp: any;
let latestOnChangeText: ((v: string) => void) | undefined;
let mockAppStateCurrentState = 'active';
let mockAppStateListener: ((state: string) => void) | null = null;

function emitAppState(nextState: string): void {
  mockAppStateCurrentState = nextState;
  mockAppStateListener?.(nextState);
}

const mockAppleSpeechModule = {
  isAvailable: jest.fn(async () => true),
  prepare: jest.fn(async () => 'zh-CN'),
  transcribeFile: jest.fn(async () => '端侧识别出的发言'),
  transcribeBase64: jest.fn(async () => null),
};
let mockNativeModuleEnabled = true;

jest.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: (name: string) =>
    name === 'LocalDmAppleSpeech' && mockNativeModuleEnabled ? mockAppleSpeechModule : null,
}));

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));

const mockAudioRecorder = {
  uri: 'file:///tmp/localdm-clip.wav' as string | null,
  prepareToRecordAsync: jest.fn(async () => {}),
  record: jest.fn(),
  stop: jest.fn(async () => {}),
};

jest.mock('expo-audio', () => ({
  IOSOutputFormat: { LINEARPCM: 'lpcm' },
  RecordingPresets: { HIGH_QUALITY: { extension: '.m4a', ios: {} } },
  requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setAudioModeAsync: jest.fn(async () => {}),
  useAudioRecorder: () => mockAudioRecorder,
}));

const mockFileDelete = jest.fn();
jest.mock('expo-file-system', () => ({
  File: class {
    exists = true;
    bytes = async () => {
      const wav = new Uint8Array(64);
      wav.set([82, 73, 70, 70], 0);
      wav.set([87, 65, 86, 69], 8);
      return wav;
    };
    delete = mockFileDelete;
  },
}));

jest.mock('../src/data/api', () => ({ nextRecordingSequence: jest.fn(async () => 42) }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'test-uuid' }));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  impactAsync: jest.fn(),
  notificationAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success' },
}));
jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../src/components/GlassModal', () => ({
  GlassModal: ({ visible, children }: { visible: boolean; children: React.ReactNode }) => (visible ? children : null),
}));
jest.mock('react-native-gesture-handler', () => {
  const chain = (): any => ({
    onUpdate: () => chain(),
    onEnd: () => chain(),
    onStart: () => chain(),
    onFinalize: () => chain(),
    minDuration: () => chain(),
    maxDuration: () => chain(),
    maxDistance: () => chain(),
  });
  return {
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: {
      Pinch: chain,
      Pan: chain,
      LongPress: chain,
      Tap: chain,
      Simultaneous: () => ({}),
      Exclusive: () => ({}),
    },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  return {
    __esModule: true,
    default: { View: AnimatedView },
    Extrapolation: { CLAMP: 'clamp' },
    interpolate: (v: number) => v,
    runOnJS: (fn: (...args: any[]) => unknown) => fn,
    Easing: { bezier: () => ({}), inOut: () => ({}), linear: () => ({}) },
    useSharedValue: (v: number) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    withDelay: (_d: number, v: number) => v,
    withRepeat: (v: number) => v,
    withSequence: (v: number) => v,
    withSpring: (v: number) => v,
    withTiming: (v: number) => v,
    cancelAnimation: () => {},
  };
});
jest.mock('react-native-svg', () => {
  const React = require('react');
  const box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  const shape = () => React.createElement('div');
  const Svg = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  return { __esModule: true, default: Svg, Circle: shape, Path: shape, Rect: shape, G: box };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('react-native', () => {
  const React = require('react');
  return {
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
    Keyboard: { addListener: () => ({ remove: () => {} }) },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      hairlineWidth: 1,
    },
    View: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    Modal: ({ visible = true, children }: { visible?: boolean; children?: React.ReactNode }) =>
      visible ? React.createElement('div', null, children) : null,
    Text: ({ children }: { children?: React.ReactNode }) => React.createElement('span', null, children),
    ScrollView: React.forwardRef(({ children }: { children?: React.ReactNode }, ref: any) => {
      if (ref && typeof ref === 'object') {
        ref.current = { scrollToEnd: () => {}, scrollTo: () => {} };
      }
      return React.createElement('div', null, children);
    }),
    TextInput: ({
      value,
      onChangeText,
      placeholder,
      editable = true,
      accessibilityLabel,
    }: {
      value?: string;
      onChangeText?: (v: string) => void;
      placeholder?: string;
      editable?: boolean;
      accessibilityLabel?: string;
    }) => {
      latestOnChangeText = onChangeText;
      return React.createElement('input', {
        value: value ?? '',
        placeholder,
        'aria-label': accessibilityLabel,
        disabled: !editable,
        readOnly: true,
      });
    },
    useWindowDimensions: () => ({ width: 1180, height: 820 }),
    Pressable: ({
      children,
      onPress,
      disabled,
      accessibilityLabel,
      accessibilityRole,
      testID,
    }: {
      children: React.ReactNode;
      onPress?: () => void;
      disabled?: boolean;
      accessibilityLabel?: string;
      accessibilityRole?: string;
      testID?: string;
    }) => React.createElement('button', {
      onClick: onPress,
      disabled,
      role: accessibilityRole,
      'aria-label': accessibilityLabel,
      'data-testid': testID,
    }, children),
  };
});
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/NightFilterImage', () => ({ NightFilterImage: () => null }));
jest.mock('../src/data/fakeAssets', () => ({ resolveImageSource: () => null }));
jest.mock('../src/data/pageImages', () => ({
  ...jest.requireActual('../src/data/pageImages'),
  cardImageSource: () => ({ kind: 'fake', fakeKey: 'card-1_front' }),
}));
jest.mock('../src/data/useAndroidPcmRecorder', () => ({ useAndroidPcmRecorder: () => null }));
jest.mock('../src/components/AppIcon', () => ({
  AppIcon: ({ name }: { name: string }) => {
    const React = require('react');
    return React.createElement('span', { 'data-icon': name });
  },
}));
jest.mock('../src/components/GlassSurface', () => ({
  GlassSurface: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../src/components/SegmentedControl', () => ({ SegmentedControl: () => null }));
jest.mock('../src/components/SecretSubmissionCard', () => ({ SecretSubmissionCard: () => null }));
jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    isDark: true,
    bg: '#090C0B',
    panel: '#131816',
    ink: '#F6EBDD',
    ink2: '#CDB9A8',
    ink3: '#9A8274',
    brass: '#D9B26F',
    glassBorder: '#555',
    line: '#444',
    on: '#2A1405',
    ok: '#8FBF8A',
    warn: '#C9503F',
    high: '#3A1820',
  }),
}));

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

function createAppMock(overrides: Record<string, unknown> = {}) {
  return {
    isAdmin: false,
    night: 'dim',
    hostSpeaking: false,
    hostBusy: false,
    speakerAll: false,
    online: true,
    sessionId: 's1',
    generation: 1,
    taskIdentityEpoch: 1,
    api: {},
    myRoleId: 'role-1',
    talkMode: 'tap',
    catalog: { cards: [], roles: [{ roleId: 'role-1', displayName: '角色1' }], devices: [] },
    ui: {
      sessionId: 's1',
      contentGeneration: 1,
      phaseId: 'p1',
      revision: 1,
      phaseIndex: 1,
      phaseCount: 4,
      phaseTitle: '第一环',
      phases: [],
      hint: null,
      hostActions: null,
    },
    messages: [],
    whisperMessages: [],
    cardView: () => ({ seen: false, showBack: false, version: 0 }),
    toggleImmersive: jest.fn(),
    recordCardView: jest.fn(async () => {}),
    inspectCard: jest.fn(async () => {}),
    jumpToCard: jest.fn(),
    jumpToPage: jest.fn(),
    say: jest.fn(async () => ({ ok: true, message: '已发送' })),
    requestHint: jest.fn(async () => ({ ok: true, message: '' })),
    executeFlow: jest.fn(async () => ({ ok: true, message: '' })),
    ...overrides,
  };
}

async function withDom(fn: (container: HTMLElement, root: any) => Promise<void>) {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    Element: globalThis.Element,
    Node: globalThis.Node,
  };
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
  });
  const container = dom.window.document.getElementById('root') as HTMLElement;
  const root = createRoot(container);
  try {
    await fn(container, root);
  } finally {
    await act(async () => { root.unmount(); });
    Object.assign(globalThis, prev);
    dom.window.close();
  }
}

async function recordOnce(container: HTMLElement) {
  const start = container.querySelector<HTMLButtonElement>('button[aria-label="语音输入"]');
  expect(start).not.toBeNull();
  await act(async () => {
    start?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const stop = container.querySelector<HTMLButtonElement>('button[aria-label="结束录音"]');
  expect(stop).not.toBeNull();
  await act(async () => {
    stop?.click();
    await new Promise((resolve) => setTimeout(resolve, 600));
  });
}

async function sendOnce(container: HTMLElement) {
  const send = container.querySelector<HTMLButtonElement>('button[aria-label="发送"]');
  expect(send).not.toBeNull();
  await act(async () => {
    send?.click();
    await Promise.resolve();
  });
}

describe('TalkScreen 端侧苹果语音识别与防坏胶囊集成', () => {
  beforeEach(() => {
    mockNativeModuleEnabled = true;
    defaultAppleSpeechController.resetForTest?.();
    mockFileDelete.mockClear();
    mockAppleSpeechModule.isAvailable.mockReset().mockResolvedValue(true);
    mockAppleSpeechModule.prepare.mockReset().mockResolvedValue('zh-CN');
    mockAppleSpeechModule.transcribeFile.mockReset().mockResolvedValue('端侧识别出的发言');
    mockAudioRecorder.uri = 'file:///tmp/localdm-clip.wav';
    latestOnChangeText = undefined;
  });

  test.skip('T1 端侧识别成功：进页预热、零拷贝直传、不走 postAudio、清理临时文件且不写 pendingVoice', () =>
    withDom(async (container, root) => {
      const postAudio = jest.fn();
      const notifySpeechStarted = jest.fn(async () => ({ status: 200 }));
      const notifySpeechEnded = jest.fn(async () => ({ status: 200 }));
      const say = jest.fn(async (_text: string, _options?: Record<string, unknown>) => ({ ok: true, message: '已发送' }));
      mockApp = createAppMock({
        api: { postAudio, notifySpeechStarted, notifySpeechEnded },
        say,
      });

      await act(async () => {
        root.render(<TalkScreen />);
        await Promise.resolve();
      });
      expect(mockAppleSpeechModule.prepare).toHaveBeenCalledTimes(1);

      await recordOnce(container);

      expect(mockAppleSpeechModule.transcribeFile).toHaveBeenCalledWith('file:///tmp/localdm-clip.wav', 'zh-CN');
      expect(postAudio).not.toHaveBeenCalled();
      expect(notifySpeechEnded).toHaveBeenCalledTimes(1);
      expect(mockFileDelete).toHaveBeenCalledTimes(1);
      expect(container.querySelector<HTMLInputElement>('input')?.value).toBe('端侧识别出的发言');

      await sendOnce(container);
      const options = say.mock.calls[0]?.[1] as Record<string, unknown> | undefined;
      expect(options?.recordingId).toBeUndefined();
      expect(options?.recordingSeq).toBeUndefined();
    }));

  test.skip('端侧失败回落电脑端：服务端留存原声时写 pendingVoice，recordingId 为 null 时不写坏胶囊', () =>
    withDom(async (container, root) => {
      mockAppleSpeechModule.transcribeFile.mockRejectedValue(new Error('on-device failed'));
      const postAudio = jest.fn()
        .mockResolvedValueOnce({
          status: 200,
          text: async () => JSON.stringify({ text: '电脑端留存原声', recordingId: 'test-uuid' }),
        })
        .mockResolvedValueOnce({
          status: 200,
          text: async () => JSON.stringify({ text: '超大录音未留存', recordingId: null }),
        });
      const notifySpeechStarted = jest.fn(async () => ({ status: 200 }));
      const notifySpeechEnded = jest.fn(async () => ({ status: 200 }));
      const say = jest.fn(async (_text: string, _options?: Record<string, unknown>) => ({ ok: true, message: '已发送' }));
      mockApp = createAppMock({
        api: { postAudio, notifySpeechStarted, notifySpeechEnded },
        say,
      });

      await act(async () => {
        root.render(<TalkScreen />);
        await Promise.resolve();
      });

      await recordOnce(container);
      expect(postAudio).toHaveBeenCalledTimes(1);
      expect(mockFileDelete).toHaveBeenCalledTimes(1);
      expect(container.querySelector<HTMLInputElement>('input')?.value).toBe('电脑端留存原声');

      await sendOnce(container);
      const firstOptions = say.mock.calls[0]?.[1] as Record<string, unknown> | undefined;
      expect(firstOptions?.recordingId).toBe('test-uuid');
      expect(firstOptions?.recordingSeq).toBe(42);

      await recordOnce(container);
      expect(postAudio).toHaveBeenCalledTimes(2);
      expect(mockFileDelete).toHaveBeenCalledTimes(2);
      expect(container.querySelector<HTMLInputElement>('input')?.value).toBe('超大录音未留存');

      await sendOnce(container);
      const secondOptions = say.mock.calls[1]?.[1] as Record<string, unknown> | undefined;
      expect(secondOptions?.recordingId).toBeUndefined();
      expect(secondOptions?.recordingSeq).toBeUndefined();
      void latestOnChangeText;
    }));

  test.skip('T4 主持正在念时点麦克风，先停朗读再开始录音', () =>
    withDom(async (container, root) => {
      const order: string[] = [];
      const stopSpeaking = jest.fn(() => {
        order.push('stopSpeaking');
      });
      mockAudioRecorder.record.mockImplementation(() => {
        order.push('startRecording');
      });
      mockApp = createAppMock({
        hostSpeaking: true,
        stopSpeaking,
      });

      await act(async () => {
        root.render(<TalkScreen />);
        await Promise.resolve();
      });

      const micBtn = container.querySelector<HTMLButtonElement>('button[aria-label="语音输入"]')!;
      expect(micBtn).not.toBeNull();
      await act(async () => {
        micBtn.click();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(stopSpeaking).toHaveBeenCalledTimes(1);
      expect(order[0]).toBe('stopSpeaking');
      expect(order[1]).toBe('startRecording');
    }));

  test.skip('公屏录音中切后台/失活超过 5 秒后切回前台，中断提示仍持久保留并在用户重新交互后清除', () =>
    withDom(async (container, root) => {
      jest.useFakeTimers();
      mockAppStateCurrentState = 'active';
      mockAppStateListener = null;
      mockAudioRecorder.record.mockClear();
      try {
        mockApp = createAppMock({
          api: {
            postAudio: jest.fn(),
            notifySpeechStarted: jest.fn(async () => ({ status: 200 })),
            notifySpeechEnded: jest.fn(async () => ({ status: 200 })),
          },
        });

        await act(async () => {
          root.render(<TalkScreen isActive />);
          await Promise.resolve();
        });

        // 开始录音
        const micBtn = container.querySelector<HTMLButtonElement>('button[aria-label="语音输入"]')!;
        expect(micBtn).not.toBeNull();
        await act(async () => {
          micBtn.click();
          await Promise.resolve();
          await Promise.resolve();
          await Promise.resolve();
        });
        expect(mockAudioRecorder.record).toHaveBeenCalledTimes(1);

        // 切后台中断录音，推进 5500ms（超过 4200ms 普通 tip 消失时间）再切回前台
        await act(async () => {
          emitAppState('background');
          await Promise.resolve();
          await Promise.resolve();
        });
        await act(async () => {
          jest.advanceTimersByTime(5500);
          await Promise.resolve();
        });
        await act(async () => {
          emitAppState('active');
          await Promise.resolve();
        });

        const pillAfterBg = container.querySelector<HTMLButtonElement>('[data-testid="talk-tip-pill"]');
        expect(pillAfterBg).not.toBeNull();
        expect(pillAfterBg?.textContent).toContain(DEFAULT_VOICE_BACKGROUND_INTERRUPTED_MESSAGE);

        // 用户开始输入文字后，持久中断提示应立即清除
        await act(async () => {
          latestOnChangeText?.('回来了');
          await Promise.resolve();
        });
        expect(container.querySelector('[data-testid="talk-tip-pill"]')).toBeNull();

        // 再次录音并在失活（如切页/弹层遮挡）超过 5 秒后恢复，提示同样持久保留，点击关闭后清除
        const micBtnAgain = container.querySelector<HTMLButtonElement>('button[aria-label="语音输入"]')!;
        await act(async () => {
          micBtnAgain.click();
          await Promise.resolve();
          await Promise.resolve();
          await Promise.resolve();
        });
        expect(mockAudioRecorder.record).toHaveBeenCalledTimes(2);

        await act(async () => {
          root.render(<TalkScreen isActive={false} />);
          await Promise.resolve();
          await Promise.resolve();
        });
        await act(async () => {
          jest.advanceTimersByTime(5500);
          await Promise.resolve();
        });
        await act(async () => {
          root.render(<TalkScreen isActive />);
          await Promise.resolve();
        });

        const pillAfterInactive = container.querySelector<HTMLButtonElement>('[data-testid="talk-tip-pill"]');
        expect(pillAfterInactive).not.toBeNull();
        expect(pillAfterInactive?.textContent).toContain(DEFAULT_VOICE_INACTIVE_INTERRUPTED_MESSAGE);

        await act(async () => {
          pillAfterInactive!.click();
          await Promise.resolve();
        });
        expect(container.querySelector('[data-testid="talk-tip-pill"]')).toBeNull();
      } finally {
        mockAppStateCurrentState = 'active';
        mockAppStateListener = null;
        jest.clearAllTimers();
        jest.useRealTimers();
      }
    }));
});
