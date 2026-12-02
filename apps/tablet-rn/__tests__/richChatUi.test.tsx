import React, { act } from 'react';
import { ChatMessageBlocks } from '../src/components/ChatMessageBlocks';
import { FullscreenCardViewer } from '../src/components/FullscreenCardViewer';
import { TalkScreen } from '../src/screens/TalkScreen';
import { WhisperScreen } from '../src/screens/WhisperScreen';
import type { ClueCard } from '../src/data/models';

let mockApp: any;
let latestOnChangeText: ((v: string) => void) | undefined;

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));

const mockAudioPlayerSpies = {
  play: jest.fn(),
  pause: jest.fn(),
  seekTo: jest.fn(async () => {}),
};
let mockAudioStatus = { playing: false, currentTime: 0, duration: 12, didJustFinish: false };

jest.mock('expo-audio', () => ({
  IOSOutputFormat: { LINEARPCM: 'lpcm' },
  RecordingPresets: { HIGH_QUALITY: { extension: '.m4a', ios: {} } },
  requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: false })),
  setAudioModeAsync: jest.fn(async () => {}),
  useAudioRecorder: () => ({ uri: null, prepareToRecordAsync: jest.fn(), record: jest.fn(), stop: jest.fn() }),
  useAudioPlayer: () => mockAudioPlayerSpies,
  useAudioPlayerStatus: () => mockAudioStatus,
}));
jest.mock('expo-file-system', () => ({ File: class { exists = false; } }));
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
    View: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    Modal: ({ visible = true, children }: { visible?: boolean; children?: React.ReactNode }) =>
      visible ? React.createElement('div', null, children) : null,
    Text: ({ children }: { children?: React.ReactNode }) => React.createElement('span', null, children),
    ScrollView: React.forwardRef(({ children }: { children?: React.ReactNode }, ref: any) => {
      if (ref && typeof ref === 'object') {
        ref.current = { scrollToEnd: () => {} };
      }
      return React.createElement('div', null, children);
    }),
    TextInput: ({
      value,
      onChangeText,
      placeholder,
      editable = true,
    }: {
      value?: string;
      onChangeText?: (v: string) => void;
      placeholder?: string;
      editable?: boolean;
    }) => {
      latestOnChangeText = onChangeText;
      return React.createElement('input', {
        value: value ?? '',
        placeholder,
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
    }: {
      children: React.ReactNode;
      onPress?: () => void;
      disabled?: boolean;
      accessibilityLabel?: string;
    }) => React.createElement('button', { onClick: onPress, disabled, 'aria-label': accessibilityLabel }, children),
  };
});
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/NightFilterImage', () => ({
  NightFilterImage: () => null,
}));
jest.mock('../src/data/fakeAssets', () => ({ resolveImageSource: () => null }));
jest.mock('../src/data/pageImages', () => ({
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
    bg: '#1B0A0E',
    panel: '#2A1016',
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
      latestOnChangeText = undefined;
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
    expect(container.textContent).toContain('请戴耳机收听');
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
    mockApp = createAppMock({
      api: { audioSource: (path: string) => ({ uri: `http://pc${path}`, headers: {} }), post },
    });
    mockAudioStatus = { playing: false, currentTime: 12, duration: 12, didJustFinish: true };
    await act(async () => {
      root.render(
        <ChatMessageBlocks
          blocks={[{ kind: 'audio_clip', cueId: 'cue-a', label: '只给甲的录音', url: '/tablet/audio/cue-a' }]}
          source="whisper"
          isHost={false}
          textColor="#F6EBDD"
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]?.[0]).toBe('/tablet/audio/cue-a/played');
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
    expect(container.textContent).not.toContain('请戴耳机收听');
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
          onClose={() => {}}
          onCardViewed={(id) => viewed.push(id)}
        />,
      );
    });

    expect(container.textContent).toContain('1 / 2');
    expect(container.textContent).toContain('书房记事');
    expect(viewed).toEqual(['card-1']);

    const nextBtn = container.querySelector('button[aria-label="下一张"]') as HTMLButtonElement;
    await act(async () => {
      nextBtn.click();
    });

    expect(container.textContent).toContain('2 / 2');
    expect(container.textContent).toContain('窗台水迹');
    expect(viewed).toEqual(['card-1', 'card-2']);

    const prevBtn = container.querySelector('button[aria-label="上一张"]') as HTMLButtonElement;
    await act(async () => {
      prevBtn.click();
    });
    expect(container.textContent).toContain('1 / 2');
    expect(viewed).toEqual(['card-1', 'card-2', 'card-1']);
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
    expect(container.textContent).toContain('仅管理员可确认');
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

  test('TalkScreen 支持点击线索卡片打开多图看图器上报 inspectCard，以及玩家引用线索发送', withDom(async (container, root) => {
    mockApp = createAppMock({
      messages: [
        {
          sequence: 1,
          author: 'Host',
          kind: 'HostReply',
          text: '请看这两张卡',
          createdAt: new Date(),
          blocks: [
            { kind: 'text', text: '请看这两张卡' },
            {
              kind: 'clue_card',
              cards: [
                { cardId: 'card-1', label: '书房记事', side: 'back' },
                { cardId: 'card-2', label: '窗台水迹' },
              ],
            },
            { kind: 'entity_link', targetType: 'role_page', targetId: 'role-1', label: '角色本第2页', page: 2 },
          ],
        },
      ],
    });

    await act(async () => {
      root.render(<TalkScreen />);
    });

    // 点实体链接跳页
    const linkBtn = container.querySelector('button[aria-label="跳转引用 角色本第2页"]') as HTMLButtonElement;
    await act(async () => {
      linkBtn.click();
    });
    expect(mockApp.jumpToPage).toHaveBeenCalledWith('role', 2);

    // 点缩略图打开多图看图器并上报 inspectCard('card-1', 'chat')
    const cardBtn = container.querySelector('button[aria-label="查看 2 张公开线索"]') as HTMLButtonElement;
    await act(async () => {
      cardBtn.click();
    });
    expect(mockApp.inspectCard).toHaveBeenCalledWith('card-1', 'chat');
    expect(container.textContent).toContain('1 / 2');
    const showFront = container.querySelector<HTMLButtonElement>('button[aria-label="看正面"]');
    expect(showFront).not.toBeNull();
    await act(async () => { showFront?.click(); });
    expect(mockApp.recordCardView).toHaveBeenCalledWith('card-1', { showBack: false });
    expect(container.querySelector('button[aria-label="翻面"]')).not.toBeNull();

    // 关闭看图器
    const closeViewerBtn = container.querySelector('button[aria-label="关闭看图"]') as HTMLButtonElement;
    await act(async () => {
      closeViewerBtn.click();
    });

    // 打开线索引用选择器（只含可用线索，不含未分发卡）
    const attachBtn = container.querySelector('button[aria-label="引用线索"]') as HTMLButtonElement;
    await act(async () => {
      attachBtn.click();
    });
    expect(container.textContent).toContain('书房记事');
    expect(container.textContent).not.toContain('未分发卡');

    const pickCard2 = container.querySelector('button[aria-label="引用 窗台水迹"]') as HTMLButtonElement;
    await act(async () => {
      pickCard2.click();
    });
    expect(container.textContent).toContain('引用：窗台水迹');

    await act(async () => {
      latestOnChangeText?.('这处水迹怎么解释？');
    });
    const sendBtn = container.querySelector('button[aria-label="发送"]') as HTMLButtonElement;
    await act(async () => {
      sendBtn.click();
    });

    expect(mockApp.say).toHaveBeenCalledWith('这处水迹怎么解释？', {
      asAll: false,
      attachedCardId: 'card-2',
    });
    expect(container.textContent).not.toContain('引用：窗台水迹');
  }));

  test('私聊 8 张线索合并成一组，只统计已发放卡，最后一张也可查看和回到线索页', withDom(async (container, root) => {
    const cards: ClueCard[] = Array.from({ length: 8 }, (_, i) => ({
      cardId: `received-${i}`, displayName: `便笺 ${i + 1}`, groupName: '地点', sourceOrder: i + 1,
      isAvailable: true, hasBack: false,
    }));
    const locked = SAMPLE_CARDS[2]!;
    const refs = cards.map(({ cardId, displayName }) => ({ cardId, label: displayName }));
    mockApp = createAppMock({
      catalog: { cards: [...cards, locked], roles: [] },
      whisperMessages: [{
        sequence: 1, role: 'assistant', text: '找到一组留给你的线索。', createdAt: new Date(),
        blocks: [
          { kind: 'text', text: '找到一组留给你的线索。' },
          { kind: 'clue_card', cards: refs.slice(0, 3) },
          { kind: 'clue_card', cards: [...refs.slice(3), refs[0], { cardId: locked.cardId, label: locked.displayName }] },
        ],
      }],
    });
    await act(async () => { root.render(<WhisperScreen />); });

    const albums = container.querySelectorAll<HTMLButtonElement>('button[aria-label="查看 8 张私聊线索"]');
    expect(albums).toHaveLength(1);
    expect(albums[0]?.textContent).toContain('+5');
    expect(albums[0]?.textContent).toContain('8 张');
    expect(container.textContent).not.toContain(locked.displayName);
    await act(async () => { albums[0]?.click(); });
    expect(mockApp.inspectCard).toHaveBeenLastCalledWith('received-0', 'whisper');
    expect(container.textContent).toContain('1 / 8');

    for (let i = 1; i < 8; i++) {
      const next = container.querySelector<HTMLButtonElement>('button[aria-label="下一张"]');
      expect(next?.disabled).toBe(false);
      await act(async () => { next?.click(); });
      expect(mockApp.inspectCard).toHaveBeenLastCalledWith(`received-${i}`, 'whisper');
    }
    expect(container.textContent).toContain('8 / 8');
    expect(container.querySelector<HTMLButtonElement>('button[aria-label="下一张"]')?.disabled).toBe(true);
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="去线索页 便笺 8"]')?.click();
    });
    expect(mockApp.jumpToCard).toHaveBeenCalledWith('received-7');
    expect(container.textContent).not.toContain('8 / 8');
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

  test('WhisperScreen 支持引用线索提问并在发送成功后清空胶囊', withDom(async (container, root) => {
    mockApp = createAppMock();
    await act(async () => {
      root.render(<WhisperScreen />);
    });

    const attachBtn = container.querySelector('button[aria-label="引用线索"]') as HTMLButtonElement;
    await act(async () => {
      attachBtn.click();
    });
    const pickCard1 = container.querySelector('button[aria-label="引用 书房记事"]') as HTMLButtonElement;
    await act(async () => {
      pickCard1.click();
    });
    expect(container.textContent).toContain('引用：书房记事');

    await act(async () => {
      latestOnChangeText?.('这张记事对我有什么含义？');
    });
    const sendBtn = container.querySelector('button[aria-label="发送私聊"]') as HTMLButtonElement;
    await act(async () => {
      sendBtn.click();
    });

    expect(mockApp.whisper).toHaveBeenCalledWith('这张记事对我有什么含义？', {
      attachedCardId: 'card-1',
    });
    expect(container.textContent).not.toContain('引用：书房记事');
  }));

  test('TalkScreen 「要提示」按钮在认领且空闲时触发并提示反馈，忙碌或未认领时禁用', withDom(async (container, root) => {
    mockApp = createAppMock({ myRoleId: 'role-1', hostBusy: false });
    await act(async () => {
      root.render(<TalkScreen />);
    });

    const hintBtn = container.querySelector('button[aria-label="要提示"]') as HTMLButtonElement;
    expect(hintBtn).not.toBeNull();
    expect(hintBtn.disabled).toBe(false);

    await act(async () => {
      hintBtn.click();
    });
    expect(mockApp.requestHint).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('已请求提示');

    // 忙碌时禁用
    mockApp = createAppMock({ myRoleId: 'role-1', hostBusy: true });
    await act(async () => {
      root.render(<TalkScreen />);
    });
    const busyHintBtn = container.querySelector('button[aria-label="要提示"]') as HTMLButtonElement;
    expect(busyHintBtn.disabled).toBe(true);

    // 未认领角色时禁用
    mockApp = createAppMock({ myRoleId: null, hostBusy: false });
    await act(async () => {
      root.render(<TalkScreen />);
    });
    const unClaimedHintBtn = container.querySelector('button[aria-label="要提示"]') as HTMLButtonElement;
    expect(unClaimedHintBtn.disabled).toBe(true);
  }));
});
