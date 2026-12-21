import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { TalkScreen } from '../src/screens/TalkScreen';
import type { AppState } from '../src/data/appState';

const { createRoot } = require('react-dom/client');

let mockApp: any;
let latestOnChangeText: ((v: string) => void) | undefined;
const mockFocus = jest.fn();
let mockList: any;
const mockScrollToOffset = jest.fn();

function scrollEvent(y: number, height: number) {
  return { nativeEvent: { contentOffset: { y }, contentSize: { height }, layoutMeasurement: { height: 400 } } };
}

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
  impactAsync: jest.fn(async () => {}),
  notificationAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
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
  const AnimatedView = ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
    React.createElement('div', { 'data-testid': testID }, children);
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
  const Svg = ({ children, accessibilityRole, accessibilityLabel }: {
    children?: React.ReactNode; accessibilityRole?: string; accessibilityLabel?: string;
  }) => React.createElement('svg', {
    role: accessibilityRole === 'image' ? 'img' : undefined,
    'aria-label': accessibilityLabel,
  }, children);
  return { __esModule: true, default: Svg, Circle: shape, Path: shape, Rect: shape, G: box };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('../src/components/GlassModal', () => {
  const React = require('react');
  return {
    GlassModal: ({ visible, children }: { visible: boolean; children?: React.ReactNode }) =>
      visible ? React.createElement('div', { 'data-testid': 'glass-modal' }, children) : null,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios' },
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
    Text: ({ children }: { children?: React.ReactNode }) => React.createElement('span', null, children),
    FlatList: React.forwardRef((props: any, ref: any) => {
      mockList = props;
      React.useImperativeHandle(ref, () => ({ scrollToOffset: mockScrollToOffset, scrollToEnd: jest.fn() }), []);
      return React.createElement(
        'div', null, props.ListHeaderComponent,
        props.data.map((item: any, index: number) =>
          React.createElement(React.Fragment, { key: props.keyExtractor(item) }, props.renderItem({ item, index }))),
        props.ListFooterComponent,
      );
    }),
    ScrollView: React.forwardRef(({ children }: { children?: React.ReactNode }, ref: any) => {
      if (ref && typeof ref === 'object') {
        ref.current = { scrollToEnd: () => {}, scrollTo: () => {} };
      }
      return React.createElement('div', null, children);
    }),
    TextInput: React.forwardRef(
      (
        {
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
        },
        ref: any,
      ) => {
        latestOnChangeText = onChangeText;
        if (ref && typeof ref === 'object') {
          ref.current = { focus: mockFocus };
        }
        return React.createElement('input', {
          value: value ?? '',
          placeholder,
          'aria-label': accessibilityLabel,
          disabled: !editable,
          readOnly: true,
        });
      },
    ),
    useWindowDimensions: () => ({ width: 1180, height: 820 }),
    Pressable: ({
      children,
      onPress,
      onLongPress,
      disabled,
      accessibilityLabel,
      testID,
    }: {
      children?: React.ReactNode | ((s: { pressed: boolean }) => React.ReactNode);
      onPress?: () => void;
      onLongPress?: () => void;
      disabled?: boolean;
      accessibilityLabel?: string;
      testID?: string;
    }) => {
      const content = typeof children === 'function' ? children({ pressed: false }) : children;
      return React.createElement(
        'button',
        {
          type: 'button',
          disabled: Boolean(disabled),
          'aria-label': accessibilityLabel,
          'data-testid': testID,
          onClick: () => {
            if (!disabled) onPress?.();
          },
          onContextMenu: (e: Event) => {
            e.preventDefault();
            if (!disabled) onLongPress?.();
          },
        },
        content,
      );
    },
    Image: () => null,
  };
});
jest.mock('../src/utils/sfx', () => ({ playSfx: () => {} }));

function makeApp(overrides: Record<string, unknown> = {}) {
  const say = jest.fn(async () => ({ ok: true, message: '已发送' }));
  return {
    isAdmin: false,
    night: 'dim',
    hostSpeaking: false,
    hostBusy: false,
    hostMentionOnly: true,
    speakerAll: false,
    online: true,
    sessionId: 's1',
    generation: 1,
    taskIdentityEpoch: 1,
    api: {},
    myRoleId: 'r1',
    talkMode: 'tap',
    catalog: {
      cards: [],
      roles: [
        { roleId: 'r1', displayName: '林晚' },
        { roleId: 'r2', displayName: '沈秋' },
        { roleId: 'r3', displayName: '周行' },
      ],
      devices: [],
    },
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
      hintTopics: [],
    },
    messages: [
      {
        sequence: 1,
        messageId: 'm1',
        author: 'Host',
        kind: 'HostReply',
        text: '请各位自由交流。',
        createdAt: new Date(1000),
      },
      {
        sequence: 2,
        messageId: 'm2',
        author: 'Player',
        kind: 'PlayerSpeech',
        text: '【沈秋】@林晚 你怎么看？',
        createdAt: new Date(2000),
      },
    ],
    whisperMessages: [],
    cardView: () => ({ seen: false, showBack: false, version: 0 }),
    toggleImmersive: jest.fn(),
    recordCardView: jest.fn(async () => {}),
    inspectCard: jest.fn(async () => {}),
    jumpToCard: jest.fn(),
    jumpToPage: jest.fn(),
    say,
    requestHint: jest.fn(async () => ({ ok: true, message: '已请求提示' })),
    executeFlow: jest.fn(async () => ({ ok: true, message: '' })),
    subscribe: () => () => {},
    ...overrides,
  };
}

function mountTalk(app: any) {
  mockApp = app;
  latestOnChangeText = undefined;
  mockFocus.mockClear();
  mockScrollToOffset.mockClear();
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
    render: () => act(() => { root.render(<TalkScreen />); }),
    unmount: () => {
      act(() => root.unmount());
      dom.window.close();
    },
  };
}

describe('TalkScreen 群聊 @ 选人条与长按', () => {
  test.skip('T5 连续主持发言按各自实际模型标识，旧消息不借用默认模型', () => {
    const reply = (sequence: number, text: string, hostModelLabel?: string) => ({
      sequence, text, author: 'Host', kind: 'HostReply',
      messageId: String(sequence), createdAt: new Date(sequence * 1000), hostModelLabel,
    });
    const app = makeApp({
      messages: [
        reply(1, '旧端回复'),
        reply(2, '按轮展示', 'Gemini 3.1 Pro'),
        reply(3, '另一轮回复', 'Claude Opus 5.5'),
      ],
    });
    const ui = app.ui as typeof app.ui & { hostModelLabel?: string };
    ui.hostModelLabel = 'GPT 6.2 Sol';
    const { container, render, unmount } = mountTalk(app);
    const marks = () => container.querySelectorAll('[aria-label="模型图标"][role="img"]');
    try {
      expect(marks()).toHaveLength(3);
      expect(container.textContent).toContain('默认模型GPT 6.2 Sol');
      expect(container.textContent).toContain('主持人旧端回复');
      expect(container.textContent).toContain('Gemini 3.1 Pro按轮展示');
      expect(container.textContent).toContain('Claude Opus 5.5另一轮回复');
      delete ui.hostModelLabel;
      render();
      expect(marks()).toHaveLength(2);
      expect(container.textContent).not.toContain('GPT 6.2 Sol');
      expect(container.textContent).toContain('Gemini 3.1 Pro按轮展示');
      expect(container.textContent).toContain('Claude Opus 5.5另一轮回复');
    } finally { unmount(); }
  });

  test.skip('T5 对话页显示当前公开模型及其图标，切换及旧端缺字段时不残留', () => {
    const app = makeApp({ messages: [] });
    const ui = app.ui as typeof app.ui & { hostModelLabel?: string };
    const { container, render, unmount } = mountTalk(app);
    const icon = () => container.querySelector('[aria-label="模型图标"][role="img"]');
    try {
      expect(icon()).toBeNull();
      for (const label of ['GPT 6.2 Sol', 'GPT 6 Luna', 'O3', 'GPT 5.4', 'Claude Opus 5.5']) {
        ui.hostModelLabel = label;
        render();
        expect(container.textContent).toContain(label);
        expect(container.textContent).toContain('默认模型');
        expect(icon()).not.toBeNull();
      }
      delete ui.hostModelLabel;
      render();
      expect(container.textContent).not.toContain('Claude Opus 5.5');
      expect(icon()).toBeNull();
    } finally { unmount(); }
  });
  test.skip.each([true, false])('问主持人常驻、保留草稿和输入焦点，不重复提及、不自动发送，提及模式=%s', (hostMentionOnly) => {
    const app = makeApp({ hostMentionOnly, messages: [] });
    const { container, unmount } = mountTalk(app);
    try {
      const input = container.querySelector('input')!;
      const ask = container.querySelector<HTMLButtonElement>('button[aria-label="问主持人"]');
      expect(ask?.textContent).toBe('问主持人');
      act(() => latestOnChangeText?.('能否再解释一下'));
      act(() => ask!.click());
      expect(input.value).toBe('能否再解释一下 @主持人 ');
      act(() => ask!.click());
      expect(input.value).toBe('能否再解释一下 @主持人 ');
      expect(mockFocus).toHaveBeenCalled();
      expect(app.say).not.toHaveBeenCalled();
      act(() => latestOnChangeText?.('＠主'));
      act(() => ask!.click());
      expect(input.value).toBe('@主持人 ');
      act(() => latestOnChangeText?.('问'.repeat(300)));
      act(() => ask!.click());
      expect(input.value).toBe('问'.repeat(300));
      expect(container.textContent).toContain('内容已达 300 字上限');
      expect(container.querySelector('[data-testid="talk-mic-btn"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="talk-more-btn"]')).not.toBeNull();
    } finally {
      unmount();
    }
  });

  test.skip('公聊按实际高度跟到流式末句与最终消息，短距离上翻时不抢，点按后恢复', () => {
    const app: ReturnType<typeof makeApp> & Pick<AppState, 'streamingPublicMessage'> = {
      ...makeApp({ messages: [] }),
      streamingPublicMessage: { messageId: 'live', text: '开始' },
    };
    const { container, render, unmount } = mountTalk(app);
    const latest = () => container.querySelector<HTMLButtonElement>('button[aria-label="回到最新"]');
    try {
      act(() => {
        mockList.onLayout({ nativeEvent: { layout: { height: 400 } } });
        mockList.onContentSizeChange(640, 800);
      });
      expect(mockScrollToOffset).toHaveBeenLastCalledWith({ offset: 400, animated: false });
      act(() => mockList.onScroll(scrollEvent(400, 800)));
      app.streamingPublicMessage = { messageId: 'live', text: '句子越来越长' };
      render();
      act(() => {
        mockList.onScroll(scrollEvent(395, 960));
        mockList.onContentSizeChange(640, 960);
      });
      expect(mockScrollToOffset).toHaveBeenLastCalledWith({ offset: 560, animated: false });
      expect(latest()).toBeNull();
      app.streamingPublicMessage = null;
      app.messages = [{
        sequence: 1, messageId: 'live', author: 'Host', kind: 'HostReply',
        text: '最终内容', createdAt: new Date(1000),
      }];
      render();
      act(() => mockList.onContentSizeChange(640, 1000));
      expect(mockScrollToOffset).toHaveBeenLastCalledWith({ offset: 600, animated: false });
      mockScrollToOffset.mockClear();
      act(() => {
        mockList.onScrollBeginDrag(scrollEvent(600, 1000));
        mockList.onContentSizeChange(640, 1020);
        mockList.onScroll(scrollEvent(581, 1020));
        mockList.onScrollEndDrag(scrollEvent(581, 1020));
      });
      expect(latest()).not.toBeNull();
      app.streamingPublicMessage = { messageId: 'next', text: '下一句' };
      render();
      act(() => mockList.onContentSizeChange(640, 1350));
      expect(mockScrollToOffset).not.toHaveBeenCalled();
      act(() => latest()!.click());
      expect(mockScrollToOffset).toHaveBeenLastCalledWith({ offset: 950, animated: false });
      expect(latest()).toBeNull();
      act(() => mockList.onLayout({ nativeEvent: { layout: { height: 310 } } }));
      expect(mockScrollToOffset).toHaveBeenLastCalledWith({ offset: 1040, animated: false });
      const { friction } = require('../src/data/friction') as typeof import('../src/data/friction');
      const conflicts = () => friction.report().ranked.find(r => r.event === 'scroll_fight')?.count ?? 0;
      const before = conflicts();
      act(() => {
        mockList.onContentSizeChange(640, 1360);
        mockList.onScroll(scrollEvent(950, 1360));
        mockList.onScroll(scrollEvent(920, 1360));
      });
      expect(conflicts()).toBe(before + 1);
      expect(latest()).not.toBeNull();
      act(() => mockList.onScroll(scrollEvent(960, 1360)));
      expect(latest()).toBeNull();
    } finally {
      unmount();
    }
  });

  test.skip('输入 @ 弹出选人条，支持过滤与点击插入，不包含自己', () => {
    const app = makeApp();
    const { container, unmount } = mountTalk(app);
    try {
      const input = container.querySelector('input')!;
      expect(input.getAttribute('placeholder')).toBe('聊点什么，@主持人 才会回应');
      expect(container.querySelector('[data-testid="talk-mention-bar"]')).toBeNull();

      act(() => {
        latestOnChangeText?.('@');
      });
      expect(container.querySelector('[data-testid="talk-mention-bar"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="mention-item-host"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="mention-item-r2"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="mention-item-r3"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="mention-item-r1"]')).toBeNull();

      act(() => {
        latestOnChangeText?.('@沈');
      });
      expect(container.querySelector('[data-testid="mention-item-host"]')).toBeNull();
      expect(container.querySelector('[data-testid="mention-item-r2"]')).not.toBeNull();

      act(() => {
        (container.querySelector('[data-testid="mention-item-r2"]') as HTMLElement).click();
      });
      expect(input.value).toBe('@沈秋 ');

      act(() => {
        latestOnChangeText?.('@不存在');
      });
      expect(container.querySelectorAll('[data-testid^="mention-item-"]').length).toBe(0);
    } finally {
      unmount();
    }
  });

  test.skip('长按主持人或玩家头像插入 @名字 并聚焦输入框', () => {
    const app = makeApp();
    const { container, unmount } = mountTalk(app);
    try {
      const input = container.querySelector('input')!;
      const peerAvatar = container.querySelector('button[aria-label="沈秋，长按提及"]')!;
      act(() => {
        peerAvatar.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      });
      expect(input.value).toBe('@沈秋 ');
      expect(mockFocus).toHaveBeenCalled();

      const hostAvatar = container.querySelector('[data-testid="talk-host-avatar"]')!;
      act(() => {
        hostAvatar.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      });
      expect(input.value).toBe('@沈秋 @主持人 ');
    } finally {
      unmount();
    }
  });

  test.skip('hostMentionOnly 开启且主持忙时，普通发言可发，@主持人 提示等待并保留草稿', async () => {
    const app = makeApp({ hostBusy: true, hostMentionOnly: true });
    const { container, unmount } = mountTalk(app);
    try {
      const input = container.querySelector('input')!;
      expect(input.getAttribute('placeholder')).toBe('聊点什么，@主持人 才会回应');

      act(() => {
        latestOnChangeText?.('普通聊天');
      });
      await act(async () => {
        (container.querySelector('[data-testid="talk-send-btn"]') as HTMLElement).click();
      });
      expect(app.say).toHaveBeenCalledWith('普通聊天', expect.any(Object));

      act(() => {
        latestOnChangeText?.('@主持人 救命');
      });
      await act(async () => {
        (container.querySelector('[data-testid="talk-send-btn"]') as HTMLElement).click();
      });
      expect(app.say).toHaveBeenCalledTimes(1);
      expect(input.value).toBe('@主持人 救命');
      expect(container.querySelector('[data-testid="talk-tip-pill"]')?.textContent).toContain(
        '主持人还在回应，等一下再 @',
      );
    } finally {
      unmount();
    }
  });
});
