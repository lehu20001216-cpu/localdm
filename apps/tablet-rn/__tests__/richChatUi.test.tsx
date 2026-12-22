import React, { act } from 'react';
import { ChatMessageBlocks } from '../src/components/ChatMessageBlocks';
import { AudioProgressPill } from '../src/components/AudioProgressPill';
import { FullscreenCardViewer } from '../src/components/FullscreenCardViewer';
import type { ClueCard } from '../src/data/models';

let mockApp: any;
const mockScrollTo = jest.fn();

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));

const mockAudioPlayerSpies = {
  play: jest.fn(),
  pause: jest.fn(),
  seekTo: jest.fn(async () => {}),
  replace: jest.fn(),
};
const mockAudioRecorder = {
  uri: null as string | null,
  prepareToRecordAsync: jest.fn(async () => {}),
  record: jest.fn(),
  stop: jest.fn(async () => {}),
};
let mockAudioStatus: {
  playing: boolean;
  currentTime: number;
  duration: number;
  didJustFinish: boolean;
  isLoaded?: boolean;
  error?: string | null;
  errorKind?: 'expired' | 'network' | 'unsupported' | 'unknown' | null;
} = { playing: false, currentTime: 0, duration: 12, didJustFinish: false };

jest.mock('expo-audio', () => ({
  IOSOutputFormat: { LINEARPCM: 'lpcm' },
  RecordingPresets: { HIGH_QUALITY: { extension: '.m4a', ios: {} } },
  requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: false })),
  setAudioModeAsync: jest.fn(async () => {}),
  useAudioRecorder: () => mockAudioRecorder,
  useAudioPlayer: () => mockAudioPlayerSpies,
  useAudioPlayerStatus: () => mockAudioStatus,
}));
jest.mock('expo-file-system', () => ({
  File: class {
    exists = false;
    bytes = async () => {
      const wav = new Uint8Array(48);
      wav.set([82, 73, 70, 70], 0);
      wav.set([87, 65, 86, 69], 8);
      return wav;
    };
    delete = jest.fn();
  },
}));
jest.mock('../src/v3/kit', () => require('./helpers/v3KitMock'));
jest.mock('../src/data/api', () => ({ nextRecordingSequence: jest.fn(async () => 42) }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'test-uuid' }));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  impactAsync: jest.fn(),
  notificationAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
}));
jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../src/components/GlassModal', () => ({
  GlassModal: ({ visible, children }: { visible: boolean; children: React.ReactNode }) => (visible ? children : null),
}));
let latestTapOnEnd: ((event: { x: number; y: number }, success: boolean) => void) | undefined;
jest.mock('react-native-gesture-handler', () => {
  const chain = (isTap = false): any => ({
    onUpdate: () => chain(isTap),
    onEnd: (cb: any) => {
      if (isTap) latestTapOnEnd = cb;
      return chain(isTap);
    },
    onStart: () => chain(isTap),
    onFinalize: () => chain(isTap),
    minDuration: () => chain(isTap),
    maxDuration: () => chain(isTap),
    maxDistance: () => chain(isTap),
    numberOfTaps: (n: number) => chain(n === 1),
  });
  return {
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: {
      Pinch: () => chain(false),
      Pan: () => chain(false),
      LongPress: () => chain(false),
      Tap: () => chain(true),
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
    runOnUI: (fn: (...args: any[]) => unknown) => fn,
    Easing: { bezier: () => ({}), inOut: () => ({}), linear: () => ({}) },
    useSharedValue: (v: number) => React.useRef({ value: v }).current,
    useAnimatedReaction: (prepare: () => unknown, react: (value: unknown, old: unknown) => void) => {
      const last = React.useRef(null);
      React.useEffect(() => {
        const now = prepare();
        if (now !== last.current) react(now, last.current);
        last.current = now;
      });
    },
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
    Keyboard: { addListener: () => ({ remove: () => {} }) },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      hairlineWidth: 1,
    },
    View: ({ children, onLayout }: { children?: React.ReactNode; onLayout?: (event: any) => void }) => {
      React.useEffect(() => {
        onLayout?.({ nativeEvent: { layout: { x: 0, y: 100, width: 320, height: 44 } } });
      }, [onLayout]);
      return React.createElement('div', null, children);
    },
    Modal: ({ visible = true, children }: { visible?: boolean; children?: React.ReactNode }) =>
      visible ? React.createElement('div', null, children) : null,
    Text: ({ children }: { children?: React.ReactNode }) => React.createElement('span', null, children),
    ScrollView: React.forwardRef(({ children }: { children?: React.ReactNode }, ref: any) => {
      if (ref && typeof ref === 'object') {
        ref.current = { scrollToEnd: () => {}, scrollTo: mockScrollTo };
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
      onPress, onPressIn, onPressOut,
      disabled,
      accessibilityLabel,
      accessibilityRole,
      hitSlop,
      testID,
    }: {
      children: React.ReactNode;
      onPress?: () => void;
      onPressIn?: () => void;
      onPressOut?: () => void;
      disabled?: boolean;
      accessibilityLabel?: string;
      accessibilityRole?: string;
      hitSlop?: number | { top?: number; bottom?: number; left?: number; right?: number };
      testID?: string;
    }) => React.createElement('button', {
      onClick: onPress, onPointerDown:onPressIn, onPointerUp:onPressOut,
      disabled,
      role: accessibilityRole,
      'aria-label': accessibilityLabel,
      'data-testid': testID,
      'data-hitslop': hitSlop !== undefined ? JSON.stringify(hitSlop) : undefined,
    }, children),
  };
});
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/NightFilterImage', () => ({
  NightFilterImage: ({ onDisplay }: { onDisplay?: () => void }) => {
    require('react').useEffect(() => { onDisplay?.(); }, []);
    return null;
  },
}));
jest.mock('../src/data/fakeAssets', () => ({ resolveImageSource: (src: any) => src?.fakeKey ? { uri: src.fakeKey } : null }));
jest.mock('../src/data/pageImages', () => ({
  ...jest.requireActual('../src/data/pageImages'),
  cardImageSource: () => ({ kind: 'fake', fakeKey: 'card-1_front' }),
}));
jest.mock('../src/data/useAndroidPcmRecorder', () => ({
  useAndroidPcmRecorder: () => null,
}));
jest.mock('../src/components/AppIcon', () => ({
  AppIcon: ({ name }: { name: string }) => {
    const React = require('react');
    return React.createElement('span', { 'data-icon': name });
  },
}));
jest.mock('../src/components/GlassSurface', () => ({
  GlassSurface: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../src/components/SegmentedControl', () => ({
  SegmentedControl: () => null,
}));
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

const SAMPLE_CARDS: ClueCard[] = [
  { cardId: 'card-1', displayName: '书房记事', groupName: '地点', sourceOrder: 1, isAvailable: true, hasBack: true },
  { cardId: 'card-2', displayName: '窗台水迹', groupName: '地点', sourceOrder: 2, isAvailable: true, hasBack: false },
  { cardId: 'card-7', displayName: '未分发卡', groupName: '二轮', sourceOrder: 7, isAvailable: false, hasBack: false },
];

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
    talkMode: 'hold',
    catalog: { cards: SAMPLE_CARDS, roles: [{ roleId: 'role-1', displayName: '角色1' }], devices: [] },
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
      hostActions: {
        opening: false,
        askStatus: false,
        askRules: false,
        replay: false,
        confirmCorrection: true,
        dismissCorrection: true,
        correctionId: 'corr-1',
        correctionText: '推进下一环节',
      },
    },
    messages: [],
    whisperMessages: [],
    cardView: () => ({ seen: false, showBack: false, version: 0 }),
    toggleImmersive: jest.fn(),
    recordCardView: jest.fn(async () => {}),
    inspectCard: jest.fn(async () => {}),
    jumpToCard: jest.fn(),
    jumpToPage: jest.fn(),
    adminActionContext: jest.fn(() => ({
      sessionId: 's1',
      contentGeneration: 1,
      phaseId: 'p1',
      expectedRevision: 1,
      correctionId: 'corr-1',
    })),
    adminAction: jest.fn(async () => ({ ok: true, message: '已执行' })),
    say: jest.fn(async () => ({ ok: true, message: '已发送' })),
    executeFlow: jest.fn(async () => ({ ok: true, message: '' })),
    requestHint: jest.fn(async () => ({ ok: true, message: '已请求提示' })),
    whisper: jest.fn(async () => ({ ok: true, message: '已发送私聊' })),
    setSpeakerAll: jest.fn(),
    stopSpeaking: jest.fn(),
    ...overrides,
  };
}

function withDom(fn: (container: HTMLElement, root: any) => Promise<void>) {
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
      await fn(container, root);
    } finally {
      await act(async () => root.unmount());
      mockApp = undefined;
      mockAudioRecorder.uri = null;
      mockAudioRecorder.prepareToRecordAsync.mockClear();
      mockAudioRecorder.record.mockClear();
      mockAudioRecorder.stop.mockClear();
      (jest.requireMock('expo-audio').requestRecordingPermissionsAsync as jest.Mock)
        .mockResolvedValue({ granted: false });
      globalThis.window = originalWindow;
      globalThis.document = originalDocument;
      actGlobal.IS_REACT_ACT_ENVIRONMENT = previousAct;
    }
  };
}

describe('Rich Chat UI 组件与页面', () => {
  test('私聊专属音频卡显示标签与戴耳机提示，点击播放调用播放器', withDom(async (container, root) => {
    const post = jest.fn(async (_path: string) => ({ status: 200, headers: { get: () => null }, text: async () => '{}' }));
    mockApp = createAppMock({
      api: { audioSource: (path: string) => ({ uri: `http://pc${path}`, headers: {} }), post },
    });
    mockAudioStatus = { playing: false, currentTime: 0, duration: 12, didJustFinish: false };
    mockAudioPlayerSpies.play.mockClear();
    await act(async () => {
      root.render(
        <ChatMessageBlocks
          blocks={[
            {
              kind: 'audio_clip',
              cueId: 'cue-a',
              label: '只给甲的录音',
              url: '/tablet/audio/cue-a',
              durationSeconds: 12,
              targetRoleId: 'role-1',
            },
          ]}
          source="whisper"
          isHost={false}
          textColor="#F6EBDD"
        />,
      );
    });

    expect(container.textContent).toContain('只给甲的录音');
    expect(container.textContent).toContain('戴上耳机');
    const play = container.querySelector('button[aria-label="播放这段音频"]') as HTMLButtonElement | null;
    expect(play).not.toBeNull();
    await act(async () => {
      play!.click();
    });
    expect(mockAudioPlayerSpies.play).toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  }));

  test('听完后回报一次已听完，重复渲染不重复回报', withDom(async (container, root) => {
    const post = jest.fn(async (_path: string) => ({ status: 200, headers: { get: () => null }, text: async () => '{}' }));
    const audioSource = jest.fn((path: string) => ({ uri: `http://pc${path}`, headers: {} }));
    mockApp = createAppMock({
      api: { audioSource, post },
    });
    const blocks = [{ kind: 'audio_clip' as const, cueId: 'cue-a', label: '只给甲的录音', url: '/tablet/audio/cue-a', targetRoleId: 'role-a' }];
    mockAudioStatus = { playing: false, currentTime: 11.9, duration: 12, didJustFinish: false, isLoaded: true };
    await act(async () => {
      root.render(
        <ChatMessageBlocks
          blocks={blocks}
          source="whisper"
          deliveryId={42}
          isHost={false}
          textColor="#F6EBDD"
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(post).not.toHaveBeenCalled();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="播放这段音频"]')?.click();
    });
    expect(post).not.toHaveBeenCalled();

    mockAudioStatus = { playing: false, currentTime: 12, duration: 12, didJustFinish: true, isLoaded: true };
    await act(async () => {
      root.render(<ChatMessageBlocks blocks={blocks} source="whisper" deliveryId={42} isHost={false} textColor="#F6EBDD" />);
      await Promise.resolve();
    });
    expect(post).toHaveBeenCalledTimes(1);
    expect(audioSource).toHaveBeenCalledWith('/tablet/audio/cue-a?deliveryId=42');
    expect(post.mock.calls[0]?.[0]).toBe('/tablet/audio/cue-a/played?deliveryId=42');

    await act(async () => {
      root.render(<ChatMessageBlocks blocks={blocks} source="whisper" deliveryId={42} isHost={false} textColor="#F6EBDD" />);
    });
    expect(post).toHaveBeenCalledTimes(1);
  }));

  test('音频回执检查 HTTP 成功状态，并在失败后提供补报入口', withDom(async (container, root) => {
    const post = jest.fn()
      .mockResolvedValueOnce({ status: 503, headers: { get: () => null }, text: async () => '' })
      .mockResolvedValueOnce({ status: 200, headers: { get: () => null }, text: async () => '' });
    const blocks = [{ kind: 'audio_clip' as const, cueId: 'cue-retry', label: '阶段语音', url: '/tablet/audio/cue-retry' }];
    mockApp = createAppMock({
      api: { audioSource: (path: string) => ({ uri: `http://pc${path}`, headers: {} }), post },
    });
    mockAudioStatus = { playing: false, currentTime: 0, duration: 12, didJustFinish: false, isLoaded: true };
    await act(async () => {
      root.render(<ChatMessageBlocks blocks={blocks} source="whisper" isHost={false} textColor="#F6EBDD" />);
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="播放这段音频"]')?.click();
    });
    mockAudioStatus = { playing: false, currentTime: 12, duration: 12, didJustFinish: true, isLoaded: true };
    await act(async () => {
      root.render(<ChatMessageBlocks blocks={blocks} source="whisper" isHost={false} textColor="#F6EBDD" />);
      await Promise.resolve();
    });
    expect(post).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('电脑那边还不知道');
    const retry = container.querySelector<HTMLButtonElement>('button[aria-label="重新发送收听回执"]');
    expect(retry).not.toBeNull();
    await act(async () => {
      retry?.click();
      await Promise.resolve();
    });
    expect(post).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain('电脑那边还不知道');
  }));

  test('音频加载失败或链接过期时显示可读状态', withDom(async (container, root) => {
    mockApp = createAppMock({ api: null });
    mockAudioStatus = { playing: false, currentTime: 0, duration: 0, didJustFinish: false, isLoaded: false, error: 'HTTP 404 Not Found' };
    await act(async () => {
      root.render(
        <ChatMessageBlocks
          blocks={[{ kind: 'audio_clip', cueId: 'expired', label: '过期语音', url: '/tablet/audio/expired' }]}
          source="chat"
          isHost={false}
          textColor="#F6EBDD"
        />,
      );
    });
    expect(container.textContent).toContain('语音已过期');
  }));

  test('公屏玩家原声渲染同款胶囊，但不提示戴耳机也不回报已听完', withDom(async (container, root) => {
    const post = jest.fn(async (_path: string) => ({ status: 200, headers: { get: () => null }, text: async () => '{}' }));
    mockApp = createAppMock({
      api: { audioSource: (path: string) => ({ uri: `http://pc${path}`, headers: {} }), post },
    });
    mockAudioStatus = { playing: false, currentTime: 13, duration: 13, didJustFinish: true };
    await act(async () => {
      root.render(
        <ChatMessageBlocks
          blocks={[
            { kind: 'audio_clip', cueId: 'rec-1', label: '甲 的原声', url: '/tablet/audio/recording/rec-1', durationSeconds: 13 },
            { kind: 'text', text: '【甲】我先说一句' },
          ]}
          source="chat"
          isHost={false}
          textColor="#F6EBDD"
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(container.textContent).toContain('甲 的原声');
    expect(container.textContent).toContain('【甲】我先说一句');
    expect(container.textContent).toContain('0:13');
    expect(container.textContent).not.toContain('戴上耳机');
    expect(container.textContent).not.toContain('仅你可听');
    expect(post).not.toHaveBeenCalled();
  }));

  test('FullscreenCardViewer 多图画廊显示 1 / N、左右切换并触发 onCardViewed 回执', withDom(async (container, root) => {
    mockApp = createAppMock();
    const viewed: string[] = [];
    const cards = SAMPLE_CARDS.slice(0, 2);

    await act(async () => {
      root.render(
        <FullscreenCardViewer
          cards={cards}
          initialIndex={0}
          initialSides={new Map([['card-1', 'front'], ['card-2', 'front']])}
          onClose={() => {}}
          onCardViewed={(id) => viewed.push(id)}
        />,
      );
    });

    expect(container.textContent).toContain('1 / 2');
    expect(container.textContent).toContain('书房记事');
    expect(viewed).toEqual([]);
    await act(async () => { latestTapOnEnd?.({ x: 590, y: 410 }, true); });
    expect(viewed).toEqual(['card-1']);

    const nextBtn = container.querySelector('button[aria-label="下一张"]') as HTMLButtonElement;
    await act(async () => {
      nextBtn.click();
    });

    expect(container.textContent).toContain('2 / 2');
    expect(container.textContent).toContain('窗台水迹');
    expect(viewed).toEqual(['card-1']);
    await act(async () => { latestTapOnEnd?.({ x: 590, y: 410 }, true); });
    expect(viewed).toEqual(['card-1', 'card-2']);

    const prevBtn = container.querySelector('button[aria-label="上一张"]') as HTMLButtonElement;
    await act(async () => {
      prevBtn.click();
    });
    expect(container.textContent).toContain('1 / 2');
    expect(viewed).toEqual(['card-1', 'card-2']);
  }));

  test('action_card 仅对管理员显示操作按钮，非管理员只读显示', withDom(async (container, root) => {
    const blocks = [{ kind: 'action_card' as const, proposalKind: 'AdvancePhase', label: '推进到集中讨论' }];

    mockApp = createAppMock({ isAdmin: false });
    await act(async () => {
      root.render(
        <ChatMessageBlocks blocks={blocks} source="chat" isHost textColor="#F6EBDD" />,
      );
    });
    expect(container.textContent).toContain('推进到集中讨论');
    expect(container.textContent).toContain('等管理员点头');
    expect(container.querySelector('button[aria-label="确认提案"]')).toBeNull();
    expect(container.querySelector('button[aria-label="忽略提案"]')).toBeNull();

    mockApp = createAppMock({ isAdmin: true });
    await act(async () => {
      root.render(
        <ChatMessageBlocks blocks={blocks} source="chat" isHost textColor="#F6EBDD" />,
      );
    });
    const confirmBtn = container.querySelector('button[aria-label="确认提案"]') as HTMLButtonElement;
    const dismissBtn = container.querySelector('button[aria-label="忽略提案"]') as HTMLButtonElement;
    expect(confirmBtn).not.toBeNull();
    expect(dismissBtn).not.toBeNull();

    await act(async () => {
      confirmBtn.click();
    });
    expect(mockApp.adminAction).toHaveBeenCalledWith('confirm-correction', undefined, expect.objectContaining({ correctionId: 'corr-1' }));
  }));

  test('单张线索是带缩略图的消息内引用，不显示相册计数', withDom(async (container, root) => {
    mockApp = createAppMock();
    const open = jest.fn();
    await act(async () => {
      root.render(<ChatMessageBlocks
        blocks={[{ kind: 'clue_card', cards: [{ cardId: 'card-1', label: '随手记', side: 'back' }] }]}
        source="chat" isHost={false} textColor="#F6EBDD" onOpenCards={open}
      />);
    });
    expect(container.textContent).toContain('随手记 · 背面');
    expect(container.textContent).not.toContain('1 张');
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="查看线索卡 随手记"]')?.click();
    });
    expect(open).toHaveBeenCalledWith({ cards: [SAMPLE_CARDS[0]], initialSides: new Map([['card-1', 'back']]) });
  }));

  test('测试音源仍展示由元数据提供的标题', withDom(async (container, root) => {
    await act(async () => {
      root.render(<AudioProgressPill title="阶段语音标题" source="/tablet/audio/sample" durationSeconds={13} accessibilityLabel="阶段语音" />);
    });
    expect(container.textContent).toContain('阶段语音标题');
  }));

  test('AudioProgressPill 瞬时网络错误保持可重试并先 reload 再 play；明确 expired 错误或 isExpired 才锁定过期', withDom(async (container, root) => {
    const prevStatus = mockAudioStatus;
    try {
      mockAudioPlayerSpies.play.mockClear();
      mockAudioPlayerSpies.replace.mockClear();
      mockAudioStatus = {
        playing: false,
        currentTime: 0,
        duration: 12,
        didJustFinish: false,
        isLoaded: false,
        error: '音频加载失败',
        errorKind: 'network',
      };

      const source = { uri: 'http://pc:5188/tablet/audio/cue-1', headers: { 'X-Device': 'dev-1' } };
      await act(async () => {
        root.render(
          <AudioProgressPill
            testId="pill-net"
            title="线索语音"
            source={source}
            durationSeconds={12}
            accessibilityLabel="线索语音"
          />,
        );
      });

      // 瞬时网络错误不得显示为已过期，播放按钮保持启用，并展示内联「重试」按钮
      expect(container.textContent).not.toContain('语音已过期');
      expect(container.textContent).toContain('音频加载失败，请检查连接后重试。');
      const playBtn = container.querySelector<HTMLButtonElement>('[data-testid="pill-net-play"]')!;
      const retryBtn = container.querySelector<HTMLButtonElement>('[data-testid="pill-net-retry"]')!;
      expect(playBtn).not.toBeNull();
      expect(playBtn.disabled).toBe(false);
      expect(retryBtn).not.toBeNull();
      expect(retryBtn.textContent).toContain('再试一次');

      // 点「重试」先 reload（原生调 replace(source)）再 play
      const callOrder: string[] = [];
      mockAudioPlayerSpies.replace.mockImplementation(() => callOrder.push('replace'));
      mockAudioPlayerSpies.play.mockImplementation(() => callOrder.push('play'));
      await act(async () => {
        retryBtn.click();
      });
      expect(mockAudioPlayerSpies.replace).toHaveBeenCalledWith(source);
      expect(callOrder).toEqual(['replace', 'play']);

      // 点播放键同样先 reload 再 play
      callOrder.length = 0;
      await act(async () => {
        playBtn.click();
      });
      expect(callOrder).toEqual(['replace', 'play']);

      // errorKind === 'expired' 锁定为已过期，禁用播放钮且不显示重试按钮
      mockAudioStatus = {
        playing: false,
        currentTime: 0,
        duration: 12,
        didJustFinish: false,
        isLoaded: false,
        error: '音频已过期 (404)',
        errorKind: 'expired',
      };
      await act(async () => {
        root.render(
          <AudioProgressPill
            testId="pill-net"
            title="线索语音"
            source={source}
            durationSeconds={12}
            accessibilityLabel="线索语音"
          />,
        );
      });
      expect(container.textContent).toContain('语音已过期');
      expect(container.querySelector<HTMLButtonElement>('[data-testid="pill-net-play"]')?.disabled).toBe(true);
      expect(container.querySelector('[data-testid="pill-net-retry"]')).toBeNull();
    } finally {
      mockAudioPlayerSpies.replace.mockReset();
      mockAudioPlayerSpies.play.mockReset();
      mockAudioStatus = prevStatus;
    }
  }));
});
