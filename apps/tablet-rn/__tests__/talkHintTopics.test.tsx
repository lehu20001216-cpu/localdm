import React, { act } from 'react';
import { TalkScreen } from '../src/screens/TalkScreen';

let mockApp: any;

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'test-uuid' }));
jest.mock('expo-blur', () => ({ BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => {} }));
jest.mock('expo-navigation-bar', () => ({ NavigationBar: () => null }));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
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
jest.mock('expo-audio', () => ({
  IOSOutputFormat: { LINEARPCM: 'lpcm' },
  RecordingPresets: { HIGH_QUALITY: { extension: '.m4a', ios: {} } },
  requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: false })),
  setAudioModeAsync: jest.fn(async () => {}),
  useAudioRecorder: () => ({ uri: null, prepareToRecordAsync: jest.fn(), record: jest.fn(), stop: jest.fn() }),
}));
jest.mock('expo-file-system', () => ({
  File: class { exists = false; bytes = async () => new Uint8Array(); delete = () => {}; },
}));
jest.mock('../src/data/useAndroidPcmRecorder', () => ({ useAndroidPcmRecorder: () => null }));
jest.mock('../src/data/appleSpeechStrategy', () => ({
  defaultAppleSpeechController: { warmUp: jest.fn(), transcribeWithFallback: jest.fn() },
}));
jest.mock('../src/data/nativeBridge', () => ({
  isNativeAppleSpeechAvailable: () => false,
  isNativePencilKitAvailable: () => false,
  getNativeImageViewerModule: () => null,
  PencilKitBridge: new Proxy({}, { get: () => jest.fn() }),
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
      Pinch: chain, Pan: chain, LongPress: chain, Tap: chain,
      Simultaneous: () => ({}), Exclusive: () => ({}),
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
jest.mock('../src/components/GlassModal', () => {
  const React = require('react');
  return {
    GlassModal: ({ visible, children }: { visible: boolean; children: React.ReactNode }) =>
      visible ? React.createElement('div', { 'data-testid': 'hint-topic-modal' }, children) : null,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  const box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  return {
    Platform: { OS: 'ios' },
    Keyboard: { addListener: () => ({ remove: () => {} }) },
    StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {}, hairlineWidth: 1 },
    Animated: { View: box, Value: class { constructor() {} }, timing: () => ({ start: () => {} }), loop: () => ({ start: () => {}, stop: () => {} }) },
    Dimensions: { get: () => ({ width: 1024, height: 768 }) },
    useWindowDimensions: () => ({ width: 1024, height: 768 }),
    View: box,
    ScrollView: box,
    FlatList: ({ data = [], renderItem }: { data?: any[]; renderItem: (info: { item: any; index: number }) => React.ReactNode }) =>
      React.createElement('div', null, data.map((item, index) => renderItem({ item, index }))),
    Text: ({ children }: { children?: React.ReactNode }) => React.createElement('span', null, children),
    TextInput: (props: Record<string, unknown>) => React.createElement('input', { 'aria-label': props.accessibilityLabel as string }),
    Pressable: ({ children, onPress, accessibilityLabel, disabled, testID }: any) =>
      React.createElement('button', {
        type: 'button',
        disabled: Boolean(disabled),
        'aria-label': accessibilityLabel,
        'data-testid': testID,
        onClick: () => { if (!disabled) onPress?.(); },
      }, children),
    Image: () => null,
    AppState: { addEventListener: () => ({ remove: () => {} }) },
  };
});

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

function createAppMock(hintTopics: string[], requestHint = jest.fn(async () => ({ ok: true, message: '已请求提示' }))) {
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
    catalog: { cards: [], roles: [{ roleId: 'role-1', displayName: '侦探' }], devices: [] },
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
      hintTopics,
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
    requestHint,
    executeFlow: jest.fn(async () => ({ ok: true, message: '' })),
  };
}

function mountTalk(app: any) {
  mockApp = app;
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  act(() => {
    root.render(<TalkScreen />);
  });
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      dom.window.close();
    },
  };
}

describe('TalkScreen 议题提示选择', () => {
  it.skip.each([
    { topics: [], recent: '', expected: undefined },
    { topics: ['动机'], recent: '', expected: '动机' },
    { topics: ['动机'], recent: '时间线的三档提示都已经看完了。', expected: '动机' },
  ])('直接请求：剩余 $topics，最近提到的已耗尽议题不应干扰选择（$recent）', async ({ topics, recent, expected }) => {
    const requestHint = jest.fn(async () => ({ ok: true, message: '已请求提示' }));
    const app = createAppMock(topics, requestHint);
    const messages = recent ? [{
      sequence: 1, messageId: 'earlier-topic', text: recent, author: 'Host',
      kind: 'HostReply', createdAt: '2026-12-13T10:00:00Z',
    }] : [];
    const mounted = mountTalk({ ...app, messages });
    try {
      if (recent) expect(mounted.container.textContent).toContain(recent);
      const moreBtn = mounted.container.querySelector('[data-testid="talk-more-btn"]') as HTMLButtonElement;
      await act(async () => { moreBtn.click(); });
      const hintBtn = mounted.container.querySelector('[aria-label="要提示"]') as HTMLButtonElement;
      await act(async () => { hintBtn.click(); });

      expect(requestHint).toHaveBeenCalledTimes(1);
      expect(requestHint).toHaveBeenCalledWith(expected);
      expect(mounted.container.querySelector('[data-testid="hint-topic-modal"]')).toBeNull();
    } finally {
      mounted.unmount();
    }
  });

  it.skip('议题有 2 个以上时先弹选择层，点选议题后带 topic 请求并关闭', async () => {
    const requestHint = jest.fn(async () => ({ ok: true, message: '已请求提示' }));
    const mounted = mountTalk(createAppMock(['动机', '凶器'], requestHint));
    try {
      const moreBtn = mounted.container.querySelector('[data-testid="talk-more-btn"]') as HTMLButtonElement;
      await act(async () => { moreBtn.click(); });
      const hintBtn = mounted.container.querySelector('[aria-label="要提示"]') as HTMLButtonElement;
      await act(async () => { hintBtn.click(); });

      expect(requestHint).not.toHaveBeenCalled();
      const modal = mounted.container.querySelector('[data-testid="hint-topic-modal"]')!;
      expect(modal).not.toBeNull();
      expect(modal.textContent).toContain('哪一项卡住了？');

      const topicBtn = modal.querySelector('[aria-label="凶器"]') as HTMLButtonElement;
      await act(async () => { topicBtn.click(); });

      expect(requestHint).toHaveBeenCalledWith('凶器');
      expect(mounted.container.querySelector('[data-testid="hint-topic-modal"]')).toBeNull();
    } finally {
      mounted.unmount();
    }
  });

  it('confirmAdvance 在 advanceKey 失配（局面刚更新）时提示重新确认而非静默吞掉', async () => {
    const app = createAppMock([]);
    app.isAdmin = true;
    (app.ui as any).controls = [{ kind: 'Advance', label: '推进到下一环', visible: true, enabled: true }];
    mockApp = app;

    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    (globalThis as any).window = dom.window;
    (globalThis as any).document = dom.window.document;
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    let capturedOnConfirm: (() => void) | undefined;
    try {
      act(() => {
        root.render(
          <TalkScreen
            renderChat={(binding) => {
              capturedOnConfirm = binding.advance?.onConfirm;
              return React.createElement('div', { 'data-testid': 'talk-tip' }, binding.tip ?? '');
            }}
          />,
        );
      });

      expect(typeof capturedOnConfirm).toBe('function');
      // 模拟渲染后局面 revision 刚发生变化，导致 advanceKey 失配
      app.ui.revision = 2;

      act(() => {
        capturedOnConfirm?.();
      });

      expect(app.executeFlow).not.toHaveBeenCalled();
      expect(container.querySelector('[data-testid="talk-tip"]')?.textContent).toBe('局面已更新，请重新确认');
    } finally {
      act(() => root.unmount());
      dom.window.close();
    }
  });
});
