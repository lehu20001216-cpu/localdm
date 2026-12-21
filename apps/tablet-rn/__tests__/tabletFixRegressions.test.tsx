import React, { act } from 'react';
import { AppState as TabletAppState } from '../src/data/appState';
import { AppStateProvider } from '../src/data/AppStateContext';
import { TalkScreen } from '../src/screens/TalkScreen';
import { WhisperScreen } from '../src/screens/WhisperScreen';

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

let latestOnChangeText: ((v: string) => void) | undefined;
let mockPermissionGranted = true;
let mockPrepareError: Error | null = null;
let mockStopMode: 'ok' | 'hang' | 'throw' = 'ok';
let mockRecorderUri: string | null = 'file:///tmp/rec.wav';
let appStateChangeCb: ((state: string) => void) | null = null;

jest.mock('expo-audio', () => ({
  IOSOutputFormat: { LINEARPCM: 'lpcm' },
  RecordingPresets: { HIGH_QUALITY: { extension: '.m4a', ios: {} } },
  requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: mockPermissionGranted })),
  setAudioModeAsync: jest.fn(async () => {}),
  useAudioRecorder: () => ({
    get uri() {
      return mockRecorderUri;
    },
    prepareToRecordAsync: async () => {
      if (mockPrepareError) throw mockPrepareError;
    },
    record: () => {},
    stop: () => {
      if (mockStopMode === 'hang') return new Promise(() => {});
      if (mockStopMode === 'throw') return Promise.reject(new Error('stop failed'));
      return Promise.resolve();
    },
  }),
  useAudioPlayer: () => ({ play: () => {}, pause: () => {}, seekTo: async () => {} }),
  useAudioPlayerStatus: () => ({ playing: false, currentTime: 0, duration: 12, didJustFinish: false }),
}));

jest.mock('expo-file-system', () => ({
  File: class {
    exists = true;
    bytes = async () => new Uint8Array(0);
    delete = () => {};
  },
}));

jest.mock('../src/data/api', () => ({
  ...jest.requireActual('../src/data/api'),
  nextRecordingSequence: jest.fn(async () => 1),
}));

jest.mock('expo-crypto', () => ({ randomUUID: () => 'req-uuid-1' }));
jest.mock('expo-image-picker', () => ({}));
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
jest.mock('expo-image', () => ({
  Image: Object.assign(() => null, { prefetch: jest.fn(async () => true) }),
}));
jest.mock('react-native-gesture-handler', () => {
  const chain = (): any => new Proxy({}, { get: () => () => chain() });
  return {
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: {
      Pinch: chain,
      Pan: chain,
      LongPress: chain,
      Tap: chain,
      Simultaneous: chain,
      Exclusive: chain,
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
    useAnimatedReaction: () => {},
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
  return {
    __esModule: true,
    default: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    Circle: () => null,
    Path: () => null,
    Rect: () => null,
    G: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
  };
});
jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const insets = { top: 0, right: 0, bottom: 0, left: 0 };
  return {
    SafeAreaInsetsContext: React.createContext(insets),
    useSafeAreaInsets: () => insets,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios' },
    AppState: {
      addEventListener: (_evt: string, cb: (s: string) => void) => {
        appStateChangeCb = cb;
        return { remove: () => { appStateChangeCb = null; } };
      },
    },
    Keyboard: { addListener: () => ({ remove: () => {} }) },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      hairlineWidth: 1,
    },
    View: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('div', { 'data-testid': testID }, children),
    Modal: ({ visible = true, children }: { visible?: boolean; children?: React.ReactNode }) =>
      visible ? React.createElement('div', null, children) : null,
    Text: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('span', { 'data-testid': testID }, children),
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
      testID,
    }: {
      children: React.ReactNode;
      onPress?: () => void;
      disabled?: boolean;
      accessibilityLabel?: string;
      testID?: string;
    }) =>
      React.createElement(
        'button',
        { onClick: onPress, disabled, 'aria-label': accessibilityLabel, 'data-testid': testID },
        children,
      ),
  };
});
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/NightFilterImage', () => ({ NightFilterImage: () => null }));
jest.mock('../src/data/fakeAssets', () => ({ resolveImageSource: () => null }));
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
jest.mock('../src/theme/ThemeContext', () => {
  const { NIGHT_PALETTE } = jest.requireActual('../src/theme/tokens');
  return { useTheme: () => NIGHT_PALETTE };
});

function withDom(fn: (container: HTMLElement, root: ReturnType<typeof createRoot>) => Promise<void>) {
  return async () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>');
    const prevDocument = globalThis.document;
    const prevActEnv = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await fn(container, root);
    } finally {
      await act(async () => root.unmount());
      container.remove();
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    }
  };
}

function setupInGameApp(): TabletAppState {
  const app = new TabletAppState();
  app.stage = 'inGame';
  app.online = true;
  (app as any)._sessionId = 'sess-1';
  (app as any)._generation = 1;
  app.myRoleId = 'role-1';
  app.api = {
    base: 'http://127.0.0.1:5188',
    device: 'dev-1',
    secret: null,
    post: jest.fn(async () => ({ status: 200, text: async () => '{"ok":true}' })),
    pauseSpeaking: jest.fn(async () => ({ status: 200, text: async () => '{"ok":true,"paused":true}' })),
    resumeSpeaking: jest.fn(async () => ({ status: 200, text: async () => '{"ok":true,"paused":false}' })),
    replayMessage: jest.fn(async () => ({ status: 404, text: async () => 'Not Found' })),
    notifySpeechStarted: jest.fn(async () => ({ status: 200, text: async () => '{}' })),
    notifySpeechEnded: jest.fn(async () => ({ status: 200, text: async () => '{}' })),
    whisper: jest.fn(async () => ({
      status: 200,
      text: async () =>
        JSON.stringify({
          ok: true,
          reply: { sequence: 2, role: 'assistant', text: '权威回复', createdAt: new Date().toISOString() },
        }),
    })),
  } as any;
  return app;
}

describe('tablet-fix 回归测试', () => {
  beforeEach(() => {
    mockPermissionGranted = true;
    mockPrepareError = null;
    mockStopMode = 'ok';
    mockRecorderUri = 'file:///tmp/rec.wav';
    appStateChangeCb = null;
  });

  test.skip('hostBusy 变 false 后输入栏立即恢复且不靠本地状态变化', withDom(async (container, root) => {
    const app = setupInGameApp();
    app.hostBusy = true;

    await act(async () => {
      root.render(
        <AppStateProvider state={app}>
          <TalkScreen />
        </AppStateProvider>,
      );
    });

    const input = container.querySelector('input')!;
    expect(input.getAttribute('placeholder')).toBe('主持正在回应，可先起草…');

    await act(async () => {
      app.hostBusy = false;
      app.notify();
    });

    expect(container.querySelector('input')!.getAttribute('placeholder')).toBe('对大家说…');
  }));

  test.skip('T2 播放控制：hostPaused 切换、404 路由提示、每条主持人消息的重播按钮', withDom(async (container, root) => {
    const app = setupInGameApp();
    app.hostSpeaking = true;
    app.hostPaused = false;
    app.messages = [
      {
        messageId: 'm-host-1',
        sequence: 1,
        author: 'Host',
        kind: 'HostReply',
        text: '请各位查看大厅线索。',
        createdAt: new Date(1000),
      },
    ];

    await act(async () => {
      root.render(
        <AppStateProvider state={app}>
          <TalkScreen />
        </AppStateProvider>,
      );
    });

    expect(container.textContent).toContain('主持人正在说');

    const toggleBtn = container.querySelector<HTMLButtonElement>('[data-testid="talk-playback-toggle"]')!;
    await act(async () => {
      toggleBtn.click();
    });
    expect(app.hostPaused).toBe(true);
    expect(container.textContent).toContain('已暂停');
    expect(container.querySelectorAll('button[aria-label="继续播报"]')).toHaveLength(1);
    await act(async () => { toggleBtn.click(); });
    expect(app.hostPaused).toBe(false);
    expect(container.querySelectorAll('button[aria-label="暂停播报"]')).toHaveLength(1);
    const stops = container.querySelectorAll<HTMLButtonElement>('button[aria-label="停止播报"]');
    expect(stops).toHaveLength(1);
    await act(async () => { stops[0]!.click(); });
    expect(app.api?.post).toHaveBeenCalledWith('/tablet/say/stop');


    // 停掉播报后重播按钮可用，点重播遇 404 提示「请先更新电脑端」
    await act(async () => {
      app.hostSpeaking = false;
      app.hostPaused = false;
      app.hostBusy = false;
      app.notify();
    });
    const replayBtn = container.querySelector<HTMLButtonElement>('[data-testid="talk-replay-m-host-1"]')!;
    expect(replayBtn.disabled).toBe(false);
    await act(async () => {
      replayBtn.click();
    });
    expect(container.querySelector('[data-testid="talk-tip-pill"]')?.textContent).toContain('请先更新电脑端');
  }));

  test.skip('录音失败路径（权限拒绝、抛错、stop 超时、退后台）均回到空闲并清掉正在听', withDom(async (container, root) => {
    jest.useFakeTimers();
    try {
      const app = setupInGameApp();
      await act(async () => {
        root.render(
          <AppStateProvider state={app}>
            <TalkScreen />
          </AppStateProvider>,
        );
      });

      const micBtn = () => container.querySelector<HTMLButtonElement>('[data-testid="talk-mic-btn"]')!;
      const inputPh = () => container.querySelector('input')!.getAttribute('placeholder');

      // 1. 权限拒绝
      mockPermissionGranted = false;
      await act(async () => { micBtn().click(); });
      expect(inputPh()).toBe('对大家说…');

      // 2. prepare 抛错
      mockPermissionGranted = true;
      mockPrepareError = new Error('mic busy');
      await act(async () => { micBtn().click(); });
      expect(inputPh()).toBe('对大家说…');

      // 3. 退后台取消正在听
      mockPrepareError = null;
      await act(async () => { micBtn().click(); });
      expect(inputPh()).toBe('正在听… 再点一下结束');
      await act(async () => { appStateChangeCb?.('background'); });
      expect(inputPh()).toBe('对大家说…');

      // 4. stop 卡住超过 5 秒超时回到空闲
      mockStopMode = 'hang';
      await act(async () => { micBtn().click(); });
      expect(inputPh()).toBe('正在听… 再点一下结束');
      await act(async () => { micBtn().click(); });
      expect(inputPh()).toBe('正在识别语音…');
      await act(async () => {
        jest.advanceTimersByTime(5100);
      });
      expect(inputPh()).toBe('对大家说…');
    } finally {
      jest.useRealTimers();
    }
  }));

  test.skip('T3 私聊发送：立即出现本地待确认气泡与逐字预览，权威 reply 到达后替换不重复', withDom(async (container, root) => {
    const app = setupInGameApp();
    let resolveWhisper!: (res: any) => void;
    (app.api as any).whisper = jest.fn(
      () =>
        new Promise((resolve) => {
          resolveWhisper = resolve;
        }),
    );

    await act(async () => {
      root.render(
        <AppStateProvider state={app}>
          <WhisperScreen />
        </AppStateProvider>,
      );
    });

    await act(async () => {
      latestOnChangeText?.('门后是谁？');
    });
    const sendBtn = container.querySelector<HTMLButtonElement>('button[aria-label="发送私聊"]')!;
    await act(async () => { sendBtn.click(); });

    // 输入框立即清空，待确认气泡与等待状态出现
    expect(container.querySelector('input')!.value).toBe('');
    expect(container.querySelector('[data-testid="whisper-pending-bubble"]')?.textContent).toContain('门后是谁？');
    expect(container.querySelector('[data-testid="whisper-waiting-status"]')?.textContent).toContain('正在回应');

    // 权威 reply 到达后，待确认气泡消失，只保留一条用户消息和一条回复
    await act(async () => {
      resolveWhisper({
        status: 200,
        text: async () =>
          JSON.stringify({
            ok: true,
            reply: { sequence: 2, role: 'assistant', text: '门后是管家。', createdAt: new Date().toISOString() },
          }),
      });
    });

    expect(container.querySelector('[data-testid="whisper-pending-bubble"]')).toBeNull();
    expect(app.whisperMessages.filter((m) => m.role === 'user')).toHaveLength(1);
    expect(app.whisperMessages.filter((m) => m.role === 'assistant')).toHaveLength(1);
    expect(container.textContent).toContain('门后是管家。');
  }));

  test('私聊推送先于发送结果到达：自己的话不消失；主持主动私发不误清待确认', () => {
    const app = setupInGameApp();
    const push = (sequence: number, text: string) => (app as any).onLiveEvent({
      type: 'whisper',
      data: JSON.stringify({
        type: 'whisper', roleId: app.myRoleId, sessionId: app.sessionId, generation: app.generation,
        messages: [{ sequence, role: 'assistant', text, createdAt: new Date().toISOString() }],
      }),
    });

    app.pendingWhisper = { requestId: 'r1', text: '门后是谁？', attachedCardIds: [], createdAt: new Date() } as any;
    push(1, '主动提醒');
    expect(app.pendingWhisper).not.toBeNull();
    push(2, '又一条主动提醒');
    expect(app.pendingWhisper).not.toBeNull();

    push(4, '门后是管家。');
    expect(app.pendingWhisper).toBeNull();
    expect(app.whisperMessages.map((m) => `${m.sequence}${m.role}`)).toEqual(['1assistant', '2assistant', '3user', '4assistant']);
  });
});
