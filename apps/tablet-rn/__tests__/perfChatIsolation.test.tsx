import React, { act } from 'react';
import { Image } from 'expo-image';
import { BookView } from '../src/screens/BookView';
import { TalkScreen } from '../src/screens/TalkScreen';
import { WhisperScreen } from '../src/screens/WhisperScreen';
import type { ClueCard, PrivateMessage, PublicMessage } from '../src/data/models';

let mockApp: any;
let latestOnChangeText: ((v: string) => void) | undefined;
let chatMessageBlocksRenderCount = 0;

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));

jest.mock('../src/components/ChatMessageBlocks', () => {
  const actual = jest.requireActual('../src/components/ChatMessageBlocks');
  return {
    ...actual,
    ChatMessageBlocks: (props: any) => {
      chatMessageBlocksRenderCount += 1;
      return actual.ChatMessageBlocks(props);
    },
  };
});

jest.mock('expo-audio', () => ({
  IOSOutputFormat: { LINEARPCM: 'lpcm' },
  RecordingPresets: { HIGH_QUALITY: { extension: '.m4a', ios: {} } },
  requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: false })),
  setAudioModeAsync: jest.fn(async () => {}),
  useAudioRecorder: () => ({ uri: null, prepareToRecordAsync: async () => {}, record: () => {}, stop: async () => {} }),
  useAudioPlayer: () => ({ play: () => {}, pause: () => {}, seekTo: async () => {} }),
  useAudioPlayerStatus: () => ({ playing: false, currentTime: 0, duration: 12, didJustFinish: false }),
}));
jest.mock('expo-file-system', () => ({
  File: class { exists = false; bytes = async () => new Uint8Array(0); delete = () => {}; },
}));
jest.mock('../src/data/api', () => ({ nextRecordingSequence: jest.fn(async () => 1) }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'uuid-perf' }));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  impactAsync: jest.fn(),
  notificationAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
}));
jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('expo-image', () => ({
  Image: Object.assign(
    ({ source }: { source?: { uri?: string } }) => {
      const React = require('react');
      return React.createElement('img', { src: source?.uri ?? '' });
    },
    {
      prefetch: jest.fn(async () => true),
    },
  ),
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
  const box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  const shape = () => React.createElement('div');
  const Svg = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  return { __esModule: true, default: Svg, Circle: shape, Path: shape, Rect: shape, G: box };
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
      testID,
    }: {
      children: React.ReactNode;
      onPress?: () => void;
      disabled?: boolean;
      accessibilityLabel?: string;
      testID?: string;
    }) => React.createElement('button', { onClick: onPress, disabled, 'aria-label': accessibilityLabel, 'data-testid': testID }, children),
  };
});
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/NightFilterImage', () => ({ NightFilterImage: () => null }));
jest.mock('../src/data/fakeAssets', () => ({
  resolveImageSource: (desc: any) => (desc?.kind === 'uri' ? { uri: desc.uri, headers: desc.headers } : null),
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
jest.mock('../src/theme/ThemeContext', () => {
  const { NIGHT_PALETTE } = jest.requireActual('../src/theme/tokens');
  return { useTheme: () => NIGHT_PALETTE };
});

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

const SAMPLE_CARDS: ClueCard[] = [
  { cardId: 'card-1', displayName: '书房记事', groupName: '地点', sourceOrder: 1, isAvailable: true, hasBack: false },
  { cardId: 'card-2', displayName: '窗台水迹', groupName: '地点', sourceOrder: 2, isAvailable: true, hasBack: false },
  { cardId: 'card-3', displayName: '密室钥匙', groupName: '人物', sourceOrder: 3, isAvailable: true, hasBack: false },
  { cardId: 'card-4', displayName: '残留药瓶', groupName: '人物', sourceOrder: 4, isAvailable: true, hasBack: false },
];

function createAppMock(overrides: Record<string, unknown> = {}) {
  return {
    isAdmin: false,
    night: 'dim',
    hostSpeaking: false,
    hostBusy: false,
    speakerAll: false,
    online: true,
    sessionId: 's-perf',
    generation: 1,
    taskIdentityEpoch: 1,
    talkMode: 'hold',
    myRoleId: 'role-a',
    api: null,
    showDemoMode: false,
    networkImageVersion: 'v1',
    readerAuthorizationPending: false,
    readerCache: { fileUrl: () => null, dataUri: () => null },
    catalog: {
      storyTitle: '夜雨山庄',
      storyState: 'Ready',
      generation: 1,
      sessionId: 's-perf',
      roles: [],
      cards: SAMPLE_CARDS,
      claimedRoles: new Set(['role-a']),
      mine: 'role-a',
      isAdmin: false,
      hasCardViews: false,
      cardViews: {},
    },
    ui: {
      sessionId: 's-perf',
      contentGeneration: 1,
      phaseId: 'p1',
      revision: 1,
      voteRoundId: null,
      phaseTitle: '搜证',
      phaseIndex: 0,
      phaseCount: 4,
      hint: null,
      phases: [],
      controls: [],
      controlsNote: '',
      pendingMaterialCount: 0,
      releasedMaterialCount: 0,
      previousPhaseTitle: null,
      voteProgress: null,
      reviewUnlocked: false,
      reviewPageCount: 0,
      hostActions: null,
    },
    messages: [],
    whisperMessages: [],
    cardView: () => ({ seen: true, showBack: false, version: 1 }),
    say: jest.fn(async () => ({ ok: true, message: '已发送' })),
    whisper: jest.fn(async () => ({ ok: true, message: '已发送私聊' })),
    requestHint: jest.fn(async () => ({ ok: true, message: '已请求提示' })),
    setCardViewerOpen: jest.fn(),
    inspectCard: jest.fn(async () => {}),
    jumpToCard: jest.fn(),
    jumpToPage: jest.fn(),
    ...overrides,
  };
}

function withDom(run: (container: HTMLElement, root: ReturnType<typeof createRoot>) => Promise<void>) {
  return async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    globalThis.window = dom.window as unknown as Window & typeof globalThis;
    globalThis.document = dom.window.document;
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);
    try {
      await run(container, root);
    } finally {
      await act(async () => { root.unmount(); });
      dom.window.close();
      globalThis.window = prevWindow;
      globalThis.document = prevDocument;
    }
  };
}

describe('平板长局输入隔离、3 卡上限与翻页预加载性能测试', () => {
  beforeEach(() => {
    latestOnChangeText = undefined;
    chatMessageBlocksRenderCount = 0;
    jest.clearAllMocks();
  });

  test('TalkScreen 输入框连续打字 10 次时，已渲染 200 条消息气泡重渲染次数严格等于 0', withDom(async (_container, root) => {
    const messages: PublicMessage[] = Array.from({ length: 200 }, (_, i) => ({
      sequence: i + 1,
      author: i % 2 === 0 ? 'Host' : 'Player',
      kind: i % 2 === 0 ? 'HostReply' : 'PlayerSpeech',
      text: `第 ${i + 1} 条长局对话`,
      createdAt: new Date(),
      blocks: [{ kind: 'text', text: `第 ${i + 1} 条长局对话` }],
    }));
    mockApp = createAppMock({ messages });

    await act(async () => {
      root.render(<TalkScreen />);
    });
    const baseline = chatMessageBlocksRenderCount;
    expect(baseline).toBe(200);

    for (let i = 1; i <= 10; i++) {
      await act(async () => {
        latestOnChangeText?.('连续打字隔离测试'.slice(0, i));
      });
    }

    expect(chatMessageBlocksRenderCount - baseline).toBe(0);
  }));

  test('WhisperScreen 输入框连续打字 10 次时，已渲染 200 条消息气泡重渲染次数严格等于 0', withDom(async (_container, root) => {
    const whisperMessages: PrivateMessage[] = Array.from({ length: 200 }, (_, i) => ({
      sequence: i + 1,
      role: i % 2 === 0 ? 'assistant' : 'user',
      text: `第 ${i + 1} 条私聊消息`,
      createdAt: new Date(),
      blocks: [{ kind: 'text', text: `第 ${i + 1} 条私聊消息` }],
    }));
    mockApp = createAppMock({ whisperMessages });

    await act(async () => {
      root.render(<WhisperScreen />);
    });
    const baseline = chatMessageBlocksRenderCount;
    expect(baseline).toBe(200);

    for (let i = 1; i <= 10; i++) {
      await act(async () => {
        latestOnChangeText?.('私聊连续打字隔离'.slice(0, i));
      });
    }

    expect(chatMessageBlocksRenderCount - baseline).toBe(0);
  }));

  test('TalkScreen 与 WhisperScreen 支持最多 3 张线索卡选择与移除，拦截第 4 张并展示 403 错误原因', withDom(async (container, root) => {
    const say = jest.fn(async () => ({ ok: false, message: '没有权限附带其中一张线索卡（403）' }));
    mockApp = createAppMock({ say });

    await act(async () => { root.render(<TalkScreen />); });
    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="更多操作"]')?.click(); });
    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="引用线索"]')?.click(); });

    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="引用 书房记事"]')?.click(); });
    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="引用 窗台水迹"]')?.click(); });
    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="引用 密室钥匙"]')?.click(); });
    expect(container.textContent).toContain('已选 3/3 张');

    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="引用 残留药瓶"]')?.click(); });
    expect(container.textContent).toContain('已选 3/3 张');
    expect(container.textContent).toContain('一次最多附带 3 张线索卡');

    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="附上"]')?.click(); });
    expect(container.querySelector('button[aria-label="移除引用 书房记事"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="移除引用 窗台水迹"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="移除引用 密室钥匙"]')).not.toBeNull();

    await act(async () => { latestOnChangeText?.('结合三张卡推理'); });
    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="发送"]')?.click(); });
    expect(say).toHaveBeenCalledWith('结合三张卡推理', expect.objectContaining({
      attachedCardIds: ['card-1', 'card-2', 'card-3'],
    }));
    expect(container.textContent).toContain('没有权限附带其中一张线索卡（403）');

    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="移除引用 窗台水迹"]')?.click(); });
    expect(container.querySelector('button[aria-label="移除引用 窗台水迹"]')).toBeNull();
    expect(container.querySelector('button[aria-label="移除引用 书房记事"]')).not.toBeNull();

    const whisper = jest.fn(async () => ({ ok: false, message: '参数无效（400）' }));
    mockApp = createAppMock({ whisper });
    await act(async () => { root.render(<WhisperScreen />); });
    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="引用线索"]')?.click(); });
    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="引用 书房记事"]')?.click(); });
    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="引用 窗台水迹"]')?.click(); });
    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="引用 密室钥匙"]')?.click(); });
    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="引用 残留药瓶"]')?.click(); });
    expect(container.textContent).toContain('已选 3/3 张');
    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="附上"]')?.click(); });

    await act(async () => { latestOnChangeText?.('私聊三卡测试'); });
    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="发送私聊"]')?.click(); });
    expect(whisper).toHaveBeenCalledWith('私聊三卡测试', {
      attachedCardIds: ['card-1', 'card-2', 'card-3'],
      requestId: 'uuid-perf',
    });
    expect(container.textContent).toContain('参数无效（400）');
  }));

  test('BookView 翻页时后台静默预加载相邻页并携带鉴权头', withDom(async (_container, root) => {
    const prefetchSpy = Image.prefetch as jest.Mock;
    mockApp = createAppMock({
      api: {
        imageSource: (path: string) => ({
          uri: `http://pc:5188${path}`,
          headers: { 'X-LocalDm-Device': 'dev-1' },
        }),
      },
    });

    await act(async () => {
      root.render(
        <BookView
          page={2}
          pageCount={8}
          opened={8}
          isRole
          pageKind="role"
          width={1180}
          height={820}
          setPage={() => {}}
          onExit={() => {}}
        />,
      );
    });

    const calledUris = prefetchSpy.mock.calls.map((c) => String(c[0]));
    expect(calledUris.some((u) => u.includes('/tablet/role/source/1'))).toBe(true);
    expect(calledUris.some((u) => u.includes('/tablet/role/source/3'))).toBe(true);
    expect(calledUris.some((u) => u.includes('/tablet/role/source/4'))).toBe(true);
    expect(prefetchSpy.mock.calls[0]?.[1]).toEqual({
      cachePolicy: 'memory-disk',
      headers: { 'X-LocalDm-Device': 'dev-1' },
    });
  }));
});
