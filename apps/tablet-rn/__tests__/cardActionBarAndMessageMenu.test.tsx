import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { JSDOM } = require('jsdom');
import { FullscreenCardViewer } from '../src/components/FullscreenCardViewer';
import { TalkScreen } from '../src/screens/TalkScreen';
import { WhisperScreen } from '../src/screens/WhisperScreen';
import { AppState, formatQuotedComposerDraft } from '../src/data/appState';
import { ReaderNotes } from '../src/data/readerNotes';
import type { ClueCard, PrivateMessage, PublicMessage, Role } from '../src/data/models';

let mockApp: any;
const mockPrefs = new Map<string, string>();
const mockTextInputHandlers = new Map<string, (v: string) => void>();
const gestureHandlers: Array<{
  kind: string;
  minDurationMs?: number;
  onStart?: (...args: any[]) => void;
  onUpdate?: (...args: any[]) => void;
  onEnd?: (...args: any[]) => void;
}> = [];

jest.mock('../src/data/storage', () => ({
  getPref: jest.fn(async (key: string) => mockPrefs.get(key) ?? null),
  setPref: jest.fn(async (key: string, value: string) => {
    mockPrefs.set(key, value);
  }),
  removePref: jest.fn(async (key: string) => {
    mockPrefs.delete(key);
  }),
  getAllPrefKeys: jest.fn(async () => Array.from(mockPrefs.keys())),
}));

jest.mock('../src/data/AppStateContext', () => ({
  useAppState: () => mockApp,
}));

jest.mock('../src/data/useAppSelector', () => {
  const React = require('react');
  return {
    useAppStateRef: () => mockApp,
    useAppSelector: (selector: (s: any) => any) =>
      React.useSyncExternalStore(
        (cb: () => void) => (typeof mockApp?.subscribe === 'function' ? mockApp.subscribe(cb) : () => {}),
        () => selector(mockApp),
      ),
  };
});

jest.mock('expo-audio', () => ({
  IOSOutputFormat: { LINEARPCM: 'lpcm' },
  RecordingPresets: { HIGH_QUALITY: { extension: '.m4a', ios: {} } },
  requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: false })),
  setAudioModeAsync: jest.fn(async () => {}),
  useAudioRecorder: () => ({
    uri: null,
    prepareToRecordAsync: jest.fn(async () => {}),
    record: jest.fn(),
    stop: jest.fn(async () => {}),
  }),
  useAudioPlayer: () => ({
    play: jest.fn(),
    pause: jest.fn(),
    seekTo: jest.fn(async () => {}),
    replace: jest.fn(),
  }),
  useAudioPlayerStatus: () => ({
    playing: false,
    currentTime: 0,
    duration: 10,
    didJustFinish: false,
  }),
  useAudioStream: () => ({ stream: null }),
}));

jest.mock('expo-file-system', () => ({
  File: class {
    exists = false;
    bytes = async () => new Uint8Array(0);
    delete = jest.fn();
  },
}));

jest.mock('../src/data/api', () => ({
  nextRecordingSequence: jest.fn(async () => 1),
}));

jest.mock('expo-crypto', () => ({
  randomUUID: () => 'req-uuid-1',
}));

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(async () => {}),
  impactAsync: jest.fn(async () => {}),
  notificationAsync: jest.fn(async () => {}),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
  NotificationFeedbackType: { Success: 'success' },
}));

jest.mock('expo-blur', () => ({
  BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));

jest.mock('expo-glass-effect', () => ({
  isGlassEffectAPIAvailable: () => false,
}));

jest.mock('expo-symbols', () => ({}));

jest.mock('expo-image', () => {
  const React = require('react');
  return {
    Image: () => React.createElement('img'),
  };
});

jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: false })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true })),
}));

jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));

jest.mock('../src/components/GlassModal', () => ({
  GlassModal: ({ visible, children }: { visible: boolean; children: React.ReactNode }) =>
    visible ? children : null,
}));

jest.mock('../src/components/SecretSubmissionCard', () => ({
  SecretSubmissionCard: () => null,
}));

jest.mock('react-native-gesture-handler', () => {
  const make = (kind: string) => {
    const rec: (typeof gestureHandlers)[number] = { kind };
    gestureHandlers.push(rec);
    const chain: any = {
      minDuration: (ms: number) => {
        rec.minDurationMs = ms;
        return chain;
      },
      maxDuration: () => chain,
      maxDistance: () => chain,
      onStart: (cb: (...args: any[]) => void) => {
        rec.onStart = cb;
        return chain;
      },
      onUpdate: (cb: (...args: any[]) => void) => {
        rec.onUpdate = cb;
        return chain;
      },
      onEnd: (cb: (...args: any[]) => void) => {
        rec.onEnd = cb;
        return chain;
      },
      onFinalize: () => chain,
    };
    return chain;
  };
  return {
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: {
      Pinch: () => make('Pinch'),
      Pan: () => make('Pan'),
      LongPress: () => make('LongPress'),
      Tap: () => make('Tap'),
      Simultaneous: () => ({}),
      Exclusive: () => ({}),
    },
  };
});

jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({
    children,
    pointerEvents,
  }: {
    children?: React.ReactNode;
    pointerEvents?: string;
  }) => React.createElement('div', { 'data-pointer-events': pointerEvents }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView },
    Extrapolation: { CLAMP: 'clamp' },
    interpolate: (v: number) => v,
    runOnJS: (fn: (...args: any[]) => unknown) => fn,
    runOnUI: (fn: (...args: any[]) => unknown) => fn,
    Easing: { bezier: () => ({}), inOut: () => ({}), linear: () => ({}) },
    useSharedValue: (v: any) => React.useRef({ value: v }).current,
    useAnimatedReaction: () => {},
    useAnimatedStyle: () => ({}),
    withDelay: (_d: number, v: number) => v,
    withRepeat: (v: number) => v,
    withSequence: (v: number) => v,
    withSpring: (v: number) => v,
    withTiming: (v: number, _cfg?: unknown, cb?: (finished: boolean) => void) => {
      cb?.(true);
      return v;
    },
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
    AccessibilityInfo: {
      isReduceMotionEnabled: jest.fn(async () => false),
      isReduceTransparencyEnabled: jest.fn(async () => false),
      addEventListener: () => ({ remove: () => {} }),
    },
    Keyboard: { addListener: () => ({ remove: () => {} }) },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      hairlineWidth: 1,
    },
    useWindowDimensions: () => ({ width: 1180, height: 820 }),
    View: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('div', { 'data-testid': testID }, children),
    Modal: ({ visible = true, children }: { visible?: boolean; children?: React.ReactNode }) =>
      visible ? React.createElement('div', null, children) : null,
    Text: ({ children, onPress }: { children?: React.ReactNode; onPress?: () => void }) =>
      React.createElement('span', { onClick: onPress }, children),
    ScrollView: React.forwardRef(({ children }: { children?: React.ReactNode }, ref: any) => {
      if (ref && typeof ref === 'object') ref.current = { scrollToEnd: () => {}, scrollTo: () => {} };
      return React.createElement('div', null, children);
    }),
    FlatList: React.forwardRef(
      (
        {
          data = [],
          renderItem,
          ListHeaderComponent,
          ListFooterComponent,
        }: {
          data?: any[];
          renderItem?: (info: { item: any; index: number }) => React.ReactNode;
          ListHeaderComponent?: React.ReactNode;
          ListFooterComponent?: React.ReactNode;
        },
        ref: any,
      ) => {
        if (ref && typeof ref === 'object') {
          ref.current = { scrollToEnd: () => {}, scrollToOffset: () => {} };
        }
        return React.createElement(
          'div',
          null,
          ListHeaderComponent ?? null,
          data.map((item, index) =>
            React.createElement(React.Fragment, { key: index }, renderItem?.({ item, index })),
          ),
          ListFooterComponent ?? null,
        );
      },
    ),
    TextInput: React.forwardRef(
      (
        {
          value,
          onChangeText,
          placeholder,
          accessibilityLabel,
          testID,
        }: {
          value?: string;
          onChangeText?: (v: string) => void;
          placeholder?: string;
          accessibilityLabel?: string;
          testID?: string;
        },
        ref: any,
      ) => {
        if (ref && typeof ref === 'object') ref.current = { focus: () => {} };
        if (testID && onChangeText) mockTextInputHandlers.set(testID, onChangeText);
        return React.createElement('input', {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          placeholder,
          value: value ?? '',
          onChange: (e: any) => onChangeText?.(e.target.value),
        });
      },
    ),
    Pressable: ({
      children,
      onPress,
      onLongPress,
      disabled,
      accessibilityLabel,
      testID,
    }: {
      children?: React.ReactNode | ((state: { pressed: boolean }) => React.ReactNode);
      onPress?: () => void;
      onLongPress?: () => void;
      disabled?: boolean;
      accessibilityLabel?: string;
      testID?: string;
    }) =>
      React.createElement(
        'button',
        {
          type: 'button',
          disabled,
          'aria-label': accessibilityLabel,
          'data-testid': testID,
          onClick: () => {
            if (!disabled) onPress?.();
          },
          onContextMenu: (e: any) => {
            e.preventDefault();
            if (!disabled) onLongPress?.();
          },
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
    Image: () => React.createElement('img'),
  };
});

function withDom(run: (container: HTMLElement, root: Root) => Promise<void>) {
  return async () => {
    const dom = new JSDOM('<!doctype html><div id="root"></div>');
    const originalWindow = globalThis.window;
    const originalDocument = globalThis.document;
    const originalMouseEvent = (globalThis as any).MouseEvent;
    const originalEvent = (globalThis as any).Event;
    const originalHtmlInputElement = (globalThis as any).HTMLInputElement;
    const actGlobal = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const previousAct = actGlobal.IS_REACT_ACT_ENVIRONMENT;
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    (globalThis as any).MouseEvent = dom.window.MouseEvent;
    (globalThis as any).Event = dom.window.Event;
    (globalThis as any).HTMLInputElement = dom.window.HTMLInputElement;
    actGlobal.IS_REACT_ACT_ENVIRONMENT = true;
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);
    try {
      await run(container, root);
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.window = originalWindow;
      globalThis.document = originalDocument;
      (globalThis as any).MouseEvent = originalMouseEvent;
      (globalThis as any).Event = originalEvent;
      (globalThis as any).HTMLInputElement = originalHtmlInputElement;
      actGlobal.IS_REACT_ACT_ENVIRONMENT = previousAct;
    }
  };
}

const ROLES: Role[] = [
  { roleId: 'role-a', displayName: '林小姐' },
  { roleId: 'role-b', displayName: '顾先生' },
  { roleId: 'role-c', displayName: '苏医生' },
];

const CARDS: ClueCard[] = [
  {
    cardId: 'card-1',
    displayName: '书房字条',
    groupName: '书房',
    sourceOrder: 1,
    isAvailable: true,
    hasBack: true,
    frontWidth: 1500,
    frontHeight: 1000,
  },
  {
    cardId: 'card-2',
    displayName: '客厅钥匙',
    groupName: '客厅',
    sourceOrder: 2,
    isAvailable: true,
    hasBack: false,
    frontWidth: 1500,
    frontHeight: 1000,
  },
  {
    cardId: 'card-3',
    displayName: '厨房药瓶',
    groupName: '厨房',
    sourceOrder: 3,
    isAvailable: true,
    hasBack: false,
    frontWidth: 1500,
    frontHeight: 1000,
  },
  {
    cardId: 'card-4',
    displayName: '花房日记',
    groupName: '花房',
    sourceOrder: 4,
    isAvailable: true,
    hasBack: false,
    frontWidth: 1500,
    frontHeight: 1000,
  },
];

function makeMockApp(overrides: Partial<any> = {}) {
  const notes = new ReaderNotes();
  notes.setShowcaseInMemory(true);
  const views = new Map<string, { seen: boolean; showBack: boolean }>();
  const listeners = new Set<() => void>();
  let prefillSeq = 0;
  const app: any = {
    subscribe: (cb: () => void) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    notify: () => {
      for (const l of listeners) l();
    },
    night: true,
    online: true,
    networkImageVersion: 0,
    sessionId: 'sess-1',
    generation: 2,
    myRoleId: 'role-a',
    isAdmin: false,
    hostBusy: false,
    hostSpeaking: false,
    hostPaused: false,
    hostMentionOnly: true,
    taskIdentityEpoch: 1,
    talkReadSignal: 1,
    section: 'talk',
    pendingComposerPrefill: null,
    catalog: {
      storyTitle: '测试剧本',
      storyState: 'Ready',
      generation: 2,
      sessionId: 'sess-1',
      roles: ROLES,
      cards: CARDS,
      claimedRoles: new Set(['role-a']),
      mine: 'role-a',
      isAdmin: false,
      hasCardViews: false,
      cardViews: {},
    },
    ui: {
      sessionId: 'sess-1',
      contentGeneration: 2,
      phaseId: 'p1',
      phaseTitle: '第一轮搜证',
      revision: 1,
      controls: [],
      hintTopics: [],
      hintTopicStates: [],
    },
    messages: [] as PublicMessage[],
    streamingPublicMessage: null,
    whisperMessages: [] as PrivateMessage[],
    pendingWhisper: null,
    streamingWhisper: null,
    readerAuthorizationPending: false,
    readerNotes: notes,
    effectiveMeAvatar: { kind: 'default' },
    effectiveHostAvatar: { kind: 'default' },
    cardView: (id: string) => views.get(id) ?? { seen: false, showBack: false },
    toggleCardSeen: jest.fn((id: string) => {
      const prev = views.get(id) ?? { seen: false, showBack: false };
      views.set(id, { ...prev, seen: !prev.seen });
    }),
    recordCardView: jest.fn((id: string, patch: { showBack?: boolean }) => {
      const prev = views.get(id) ?? { seen: false, showBack: false };
      views.set(id, { ...prev, ...patch });
    }),
    select: jest.fn((sec: string) => {
      app.section = sec;
    }),
    jumpToCard: jest.fn(),
    inspectCard: jest.fn(),
    setCardViewerOpen: jest.fn(),
    clearAvatarError: jest.fn(),
    replayMessage: jest.fn(async () => ({ ok: true })),
    askHostWithCard: jest.fn((cardId: string) => {
      app.pendingComposerPrefill = { id: ++prefillSeq, target: 'talk', cardId, mentionHost: true };
      app.select('talk');
      app.notify();
    }),
    prefillComposer: jest.fn((prefill: any) => {
      app.pendingComposerPrefill = { ...prefill, id: ++prefillSeq };
      app.notify();
    }),
    consumeComposerPrefill: jest.fn((target: 'talk' | 'whisper') => {
      const cur = app.pendingComposerPrefill;
      if (!cur || cur.target !== target) return null;
      app.pendingComposerPrefill = null;
      app.notify();
      return cur;
    }),
    pendingFocusMessage: null as { channel: 'talk' | 'whisper'; sequence: number } | null,
    jumpToMessage: jest.fn((channel: 'talk' | 'whisper', sequence?: number) => {
      app.pendingFocusMessage = typeof sequence === 'number' ? { channel, sequence } : null;
      app.select(channel);
    }),
    consumePendingFocusMessage: jest.fn((channel: 'talk' | 'whisper') => {
      const cur = app.pendingFocusMessage;
      if (!cur || cur.channel !== channel) return null;
      app.pendingFocusMessage = null;
      return cur.sequence;
    }),
    showDemoMode: false,
    api: {
      device: 'dev-1',
      whisper: jest.fn(async () => ({
        status: 500,
        text: async () => 'MUST NOT CALL AI WHISPER',
      })),
      shareCardWhisper: jest.fn(async (payload: any) => ({
        status: 200,
        text: async () =>
          JSON.stringify({
            ok: true,
            code: 'OK',
            message: `已通过私聊发给 ${ROLES.find((r) => r.roleId === payload.targetRoleId)?.displayName ?? payload.targetRoleId}`,
            sentMessage: {
              sequence: 99,
              role: 'user',
              text: `我给 ${ROLES.find((r) => r.roleId === payload.targetRoleId)?.displayName ?? payload.targetRoleId} 看了线索「书房字条」`,
              createdAt: new Date(5000).toISOString(),
              blocks: [
                { kind: 'text', text: '我给 顾先生 看了线索「书房字条」' },
                { kind: 'clue_card', cards: [{ cardId: payload.cardId, label: '书房字条' }] },
              ],
            },
          }),
      })),
    },
    shareCardViaWhisper(card: ClueCard, role: Role) {
      return AppState.prototype.shareCardViaWhisper.call(app, card, role);
    },
    relatedMessagesForCard: jest.fn((cardId: string) => {
      const out: any[] = [];
      for (const m of app.messages as PublicMessage[]) {
        if (m.author === 'Player' && m.blocks?.some((b) => b.kind === 'clue_card' && b.cards.some((c) => c.cardId === cardId))) {
          out.push({ id: `talk:${m.sequence}`, channel: 'talk', sequence: m.sequence, text: m.text, createdAt: m.createdAt });
        }
      }
      for (const m of app.whisperMessages as PrivateMessage[]) {
        if (m.role === 'user' && m.blocks?.some((b) => b.kind === 'clue_card' && b.cards.some((c) => c.cardId === cardId))) {
          out.push({ id: `whisper:${m.sequence}`, channel: 'whisper', sequence: m.sequence, text: m.text, createdAt: m.createdAt });
        }
      }
      return out;
    }),
    ...overrides,
  };
  return app;
}

function triggerLongPress(el: Element) {
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
}

describe('ReaderNotes 扩展 NotebookEntry 与隔离键', () => {
  beforeEach(() => {
    mockPrefs.clear();
  });

  test('支持保存消息引文/说话人/卡片与角色关联，并兼容旧格式 JSON 恢复', async () => {
    mockPrefs.set(
      'localdm.notebook.v1.sess-legacy::role-a',
      JSON.stringify([{ id: 'old-1', page: 3, text: '旧版文字笔记', createdAt: '10:00' }]),
    );
    const legacyNotes = new ReaderNotes();
    await legacyNotes.bind('sess-legacy', 'role-a');
    expect(legacyNotes.entries).toHaveLength(1);
    expect(legacyNotes.entries[0]?.text).toBe('旧版文字笔记');
    expect(legacyNotes.entries[0]?.page).toBe(3);

    const notes = new ReaderNotes();
    await notes.bind('sess-1', 'role-a', 'dev-1', 1);
    const msgEntry = notes.addMessageNote({
      quote: '昨晚十点我在书房听到脚步声',
      speakerName: '顾先生',
      phaseTitle: '第一轮搜证',
      sourceMessageId: 'talk:7',
      sourceChannel: 'talk',
      roleId: 'role-b',
      cardId: 'card-1',
    });
    const cardEntry = notes.addCardNote('card-1', '字条上的字迹像左手写的', {
      phaseTitle: '第一轮搜证',
    });
    await notes.flush();

    expect(msgEntry).not.toBeNull();
    expect(cardEntry).not.toBeNull();
    expect(notes.entriesForCard('card-1')).toHaveLength(2);
    expect(notes.entriesForRole('role-b')).toHaveLength(1);
    expect(notes.annotatedPages().has(0)).toBe(false);

    // 切到不同代数（generation 2）时隔离不可见
    await notes.bind('sess-1', 'role-a', 'dev-1', 2);
    expect(notes.entries).toHaveLength(0);

    // 切回 generation 1 时完整恢复扩展字段
    await notes.bind('sess-1', 'role-a', 'dev-1', 1);
    expect(notes.entries).toHaveLength(2);
    const restoredMsg = notes.entries.find((e) => e.sourceMessageId === 'talk:7');
    expect(restoredMsg?.quote).toBe('昨晚十点我在书房听到脚步声');
    expect(restoredMsg?.speakerName).toBe('顾先生');
    expect(restoredMsg?.phaseTitle).toBe('第一轮搜证');
    expect(restoredMsg?.roleId).toBe('role-b');
    expect(restoredMsg?.cardId).toBe('card-1');
    expect(restoredMsg?.page).toBe(0);
  });

  test('P0-2：进行中对局升级到带 generation 隔离键时无缝恢复旧无代数据，换代后不串入旧数据', async () => {
    // 升级前：旧无代键中已有笔记、草稿、书签、笔迹、草稿纸
    mockPrefs.set(
      'localdm.notebook.v1.sess-upgrade::role-a',
      JSON.stringify([{ id: 'old-note', page: 2, text: '升级前的推理笔记', createdAt: '10:00' }]),
    );
    mockPrefs.set('localdm.notebook-draft.v1.sess-upgrade::role-a', '升级前的草稿内容');
    mockPrefs.set('localdm.bookmarks.v1.sess-upgrade::role-a', JSON.stringify([2, 5]));
    mockPrefs.set(
      'localdm.ink.v1.sess-upgrade::role-a.page.2',
      JSON.stringify([{ tool: 'pen', color: '#111', width: 0.004, points: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }] }]),
    );
    mockPrefs.set(
      'localdm.scratch.v1.sess-upgrade::role-a::dev-1.page.1',
      JSON.stringify([{ tool: 'pen', color: '#222', width: 0.0045, points: [{ x: 0.2, y: 0.2 }, { x: 0.5, y: 0.5 }] }]),
    );

    const notes = new ReaderNotes();
    // 首次升级到 generation=1：应无缝恢复并迁移到 ::g1:: 新键
    await notes.bind('sess-upgrade', 'role-a', 'dev-1', 1);
    await notes.flush();
    expect(notes.entries).toHaveLength(1);
    expect(notes.entries[0]?.text).toBe('升级前的推理笔记');
    expect(notes.draftText).toBe('升级前的草稿内容');
    expect(notes.isBookmarked(2)).toBe(true);
    expect(notes.isBookmarked(5)).toBe(true);
    expect(notes.committedStrokesFor(2)).toHaveLength(1);
    expect(notes.scratchStrokesFor(1)).toHaveLength(1);
    expect(mockPrefs.get('localdm.notebook.v1.sess-upgrade::g1::role-a')).toContain('升级前的推理笔记');

    // 换代/重开局（generation=2）：旧无代键已被 generation=1 认领，绝不能串入 generation=2
    await notes.bind('sess-upgrade', 'role-a', 'dev-1', 2);
    expect(notes.entries).toHaveLength(0);
    expect(notes.draftText).toBe('');
    expect(notes.bookmarkedPages.size).toBe(0);
    expect(notes.committedStrokesFor(2)).toHaveLength(0);
    expect(notes.scratchStrokesFor(1)).toHaveLength(0);

    // 切回 generation=1：迁移后的新键数据仍在
    await notes.bind('sess-upgrade', 'role-a', 'dev-1', 1);
    expect(notes.entries).toHaveLength(1);
    expect(notes.draftText).toBe('升级前的草稿内容');
  });

  test('formatQuotedComposerDraft 生成追问与普通回复草稿且保持 @主持人 在最前面', () => {
    expect(
      formatQuotedComposerDraft('', {
        mentionHost: true,
        quote: { speakerName: '顾先生', text: '我当时没进书房' },
      }),
    ).toBe('@主持人 「顾先生：我当时没进书房」 ');

    expect(
      formatQuotedComposerDraft('', {
        mentionHost: false,
        quote: { speakerName: '主持人', text: '窗台上有泥印' },
      }),
    ).toBe('「主持人：窗台上有泥印」 ');

    expect(
      formatQuotedComposerDraft('@主持人 请确认时间', { mentionHost: true }),
    ).toBe('@主持人 请确认时间');

    // 已有 @主持人 的草稿再引用消息时，@主持人 保持在最前面
    expect(
      formatQuotedComposerDraft('@主持人 请确认时间', {
        mentionHost: true,
        quote: { speakerName: '顾先生', text: '钥匙在书房' },
      }),
    ).toBe('@主持人 「顾先生：钥匙在书房」 请确认时间');
  });
});

describe('卡片大图操作栏（FullscreenCardViewer + CardActionBar + 相关记录）', () => {
  beforeEach(() => {
    gestureHandlers.length = 0;
  });

  test(
    '问主持人、给某某看、相关记录（含跳转与快速记笔记）均工作且保留 C1 原有翻面/关闭/缩放手势',
    withDom(async (container, root) => {
      const onClose = jest.fn();
      const onFlip = jest.fn();
      mockApp = makeMockApp({
        messages: [
          {
            sequence: 11,
            author: 'Player',
            kind: 'PlayerSpeech',
            text: '大家看这张书房字条',
            createdAt: new Date(1000),
            blocks: [
              { kind: 'text', text: '大家看这张书房字条' },
              { kind: 'clue_card', cards: [{ cardId: 'card-1', label: '书房字条' }] },
            ],
          },
        ],
        whisperMessages: [
          {
            sequence: 3,
            role: 'user',
            text: '私聊核对书房字条',
            createdAt: new Date(2000),
            blocks: [
              { kind: 'text', text: '私聊核对书房字条' },
              { kind: 'clue_card', cards: [{ cardId: 'card-1', label: '书房字条' }] },
            ],
          },
        ],
      });
      mockApp.readerNotes.addCardNote('card-1', '墨水还没干', { phaseTitle: '第一轮搜证' });

      await act(async () => {
        root.render(<FullscreenCardViewer card={CARDS[0]} onFlip={onFlip} onClose={onClose} />);
      });

      // 旧行为 C1 核对：420ms 长按翻面、点卡片翻面、点空白关闭、双指缩放禁用底栏
      const longPress = [...gestureHandlers].reverse().find((g) => g.kind === 'LongPress');
      expect(longPress?.minDurationMs).toBe(420);
      await act(async () => {
        longPress?.onStart?.();
      });
      expect(onFlip).toHaveBeenCalledTimes(1);

      const tap = [...gestureHandlers].reverse().find((g) => g.kind === 'Tap');
      await act(async () => {
        tap?.onEnd?.({ x: 590, y: 410 }, true);
      });
      expect(onFlip).toHaveBeenCalledTimes(2);

      // 给某某看：走真实 AppState.shareCardViaWhisper -> /tablet/whisper/share-card，绝不调 AI whisper
      const shareBtn = container.querySelector<HTMLButtonElement>('[data-testid="card-action-share-role"]')!;
      await act(async () => shareBtn.click());
      expect(container.querySelector('[data-testid="card-share-role-role-a"]')).toBeNull();
      const roleBBtn = container.querySelector<HTMLButtonElement>('[data-testid="card-share-role-role-b"]')!;
      expect(roleBBtn).not.toBeNull();
      await act(async () => roleBBtn.click());
      expect(mockApp.api.shareCardWhisper).toHaveBeenCalledWith({
        targetRoleId: 'role-b',
        cardId: 'card-1',
        sessionId: 'sess-1',
        generation: 2,
        roleId: 'role-a',
      });
      expect(mockApp.api.whisper).not.toHaveBeenCalled();
      expect(container.querySelector('[data-testid="card-action-feedback"]')?.textContent).toContain('已通过私聊发给 顾先生');

      // 相关记录：列出公聊 + 私聊附卡消息 + 挂在卡上的笔记，支持新增笔记与跳对话
      const relatedBtn = container.querySelector<HTMLButtonElement>('[data-testid="card-action-related"]')!;
      await act(async () => relatedBtn.click());
      expect(container.querySelector('[data-testid="card-related-records-sheet"]')).not.toBeNull();
      expect(container.textContent).toContain('大家看这张书房字条');
      expect(container.textContent).toContain('私聊核对书房字条');
      expect(container.textContent).toContain('墨水还没干');

      // 面板内快速新增挂在这张卡上的笔记
      await act(async () => {
        mockTextInputHandlers.get('card-related-note-input')?.('签名少了一笔');
      });
      const noteSubmit = container.querySelector<HTMLButtonElement>('[data-testid="card-related-note-submit"]')!;
      await act(async () => noteSubmit.click());
      expect(mockApp.readerNotes.entriesForCard('card-1').some((e: any) => e.text === '签名少了一笔')).toBe(true);

      // 点击私聊相关记录 -> 传 sequence 跳到私聊并关闭大图
      const whisperRec = container.querySelector<HTMLButtonElement>('[data-testid="related-msg-whisper:3"]')!;
      await act(async () => whisperRec.click());
      expect(mockApp.jumpToMessage).toHaveBeenCalledWith('whisper', 3);
      expect(mockApp.select).toHaveBeenCalledWith('whisper');
      expect(onClose).toHaveBeenCalledTimes(1);

      // 问主持人 -> 跳公聊并附带当前卡 + @主持人
      const askHostBtn = container.querySelector<HTMLButtonElement>('[data-testid="card-action-ask-host"]')!;
      await act(async () => askHostBtn.click());
      expect(mockApp.askHostWithCard).toHaveBeenCalledWith('card-1');
    }),
  );

  test(
    'P1-1：展开「相关记录」或「给某某看」浮层时，点外部空白或卡面只先收起浮层，不关大图不翻面',
    withDom(async (container, root) => {
      const onClose = jest.fn();
      const onFlip = jest.fn();
      mockApp = makeMockApp();
      await act(async () => {
        root.render(<FullscreenCardViewer card={CARDS[0]} onFlip={onFlip} onClose={onClose} />);
      });
      const tap = [...gestureHandlers].reverse().find((g) => g.kind === 'Tap');

      // 展开「相关记录」，点空白区域 -> 仅收起浮层，不关闭大图
      const relatedBtn = container.querySelector<HTMLButtonElement>('[data-testid="card-action-related"]')!;
      await act(async () => relatedBtn.click());
      expect(container.querySelector('[data-testid="card-related-records-sheet"]')).not.toBeNull();
      await act(async () => {
        tap?.onEnd?.({ x: 10, y: 10 }, true);
      });
      expect(container.querySelector('[data-testid="card-related-records-sheet"]')).toBeNull();
      expect(onClose).not.toHaveBeenCalled();

      // 展开「给某某看」，点卡面区域 -> 仅收起浮层，不翻面
      const shareBtn = container.querySelector<HTMLButtonElement>('[data-testid="card-action-share-role"]')!;
      await act(async () => shareBtn.click());
      expect(container.querySelector('[data-testid="card-share-role-popover"]')).not.toBeNull();
      await act(async () => {
        tap?.onEnd?.({ x: 590, y: 410 }, true);
      });
      expect(container.querySelector('[data-testid="card-share-role-popover"]')).toBeNull();
      expect(onFlip).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    }),
  );

  test(
    'P1-3：已收回线索卡显示「已收回」状态不崩溃，禁用问主持人与给某某看，且禁止点击/长按翻面',
    withDom(async (container, root) => {
      const onFlip = jest.fn();
      const recalledCard: ClueCard = { ...CARDS[0]!, isAvailable: false };
      mockApp = makeMockApp({
        catalog: {
          ...makeMockApp().catalog,
          cards: [recalledCard],
        },
      });
      await act(async () => {
        root.render(<FullscreenCardViewer card={recalledCard} onFlip={onFlip} onClose={jest.fn()} />);
      });
      expect(container.querySelector('[data-testid="viewer-recalled-state"]')?.textContent).toContain('已收回');
      expect(container.querySelector<HTMLButtonElement>('[data-testid="card-action-ask-host"]')?.disabled).toBe(true);
      expect(container.querySelector<HTMLButtonElement>('[data-testid="card-action-share-role"]')?.disabled).toBe(true);
      expect(container.querySelector<HTMLButtonElement>('[data-testid="card-action-related"]')?.disabled).toBe(false);

      // 点击卡面与 420ms 长按均不得翻面或上报服务端
      const tap = [...gestureHandlers].reverse().find((g) => g.kind === 'Tap');
      const longPress = [...gestureHandlers].reverse().find((g) => g.kind === 'LongPress');
      await act(async () => {
        tap?.onEnd?.({ x: 590, y: 410 }, true);
        longPress?.onStart?.();
      });
      expect(onFlip).not.toHaveBeenCalled();
      expect(mockApp.recordCardView).not.toHaveBeenCalled();
    }),
  );

  test('P0-1：真实 AppState.shareCardViaWhisper 在接口失败时返回清晰中文错误且不调 AI whisper', async () => {
    mockApp = makeMockApp({
      api: {
        device: 'dev-1',
        whisper: jest.fn(),
        shareCardWhisper: jest.fn(async () => ({
          status: 403,
          text: async () =>
            JSON.stringify({ ok: false, code: 'CARD_NOT_ALLOWED', message: '当前还不能出示这张线索卡。' }),
        })),
      },
    });
    const res = await mockApp.shareCardViaWhisper(CARDS[0]!, ROLES[1]!);
    expect(res.ok).toBe(false);
    expect(res.message).toBe('当前还不能出示这张线索卡。');
    expect(mockApp.api.whisper).not.toHaveBeenCalled();

    const selfRes = await mockApp.shareCardViaWhisper(CARDS[0]!, ROLES[0]!);
    expect(selfRes.ok).toBe(false);
    expect(selfRes.message).toContain('自己');
  });
});

describe('消息正文长按菜单（公聊 + 私聊）与旧手势防回退', () => {
  test(
    '公聊：长按正文弹出「追问 · 回复 · 记下」，长按头像仍触发 @ 人，点附卡仍打开大图',
    withDom(async (container, root) => {
      mockApp = makeMockApp({
        messages: [
          {
            sequence: 1,
            messageId: 'host-1',
            author: 'Host',
            kind: 'HostReply',
            text: '书房里发现了一张字条',
            createdAt: new Date(1000),
          },
          {
            sequence: 2,
            author: 'Player',
            kind: 'PlayerSpeech',
            isPeer: true,
            speakerRoleId: 'role-b',
            speakerName: '顾先生',
            text: '这张卡有问题',
            createdAt: new Date(2000),
            blocks: [
              { kind: 'text', text: '这张卡有问题' },
              { kind: 'clue_card', cards: [{ cardId: 'card-1', label: '书房字条' }] },
            ],
          },
        ],
      });

      const rerender = async () => {
        await act(async () => {
          root.render(<TalkScreen />);
        });
      };
      await rerender();

      // 1）长按主持人消息正文 -> 弹出「追问 · 回复 · 记下」
      const hostBody = container.querySelector('[data-testid="talk-msg-text-1"]')!;
      expect(hostBody).not.toBeNull();
      await act(async () => triggerLongPress(hostBody));
      expect(container.querySelector('[data-testid="message-body-menu"]')).not.toBeNull();
      expect(container.textContent).toContain('追问');
      expect(container.textContent).toContain('回复');
      expect(container.textContent).toContain('记下');

      // 点「记下」写入 NotebookEntry 并给轻量提示
      const noteBtn = container.querySelector<HTMLButtonElement>('[data-testid="message-menu-note"]')!;
      await act(async () => noteBtn.click());
      expect(mockApp.readerNotes.entries).toHaveLength(1);
      expect(mockApp.readerNotes.entries[0]?.quote).toBe('书房里发现了一张字条');
      expect(mockApp.readerNotes.entries[0]?.speakerName).toBe('主持人');
      expect(mockApp.readerNotes.entries[0]?.sourceMessageId).toBe('host-1');
      expect(container.querySelector('[data-testid="talk-tip-pill"]')?.textContent).toContain('已记入笔记');

      // 2）长按同伴消息正文 -> 点「追问」填充 @主持人 + 引文（testID 带消息唯一标识）
      const peerTextBody = container.querySelector('[data-testid="chat-msg-text-body-2-text-0"]')!;
      expect(peerTextBody).not.toBeNull();
      await act(async () => triggerLongPress(peerTextBody));
      const followUpBtn = container.querySelector<HTMLButtonElement>('[data-testid="message-menu-followup"]')!;
      await act(async () => followUpBtn.click());
      await rerender();
      const input = container.querySelector<HTMLInputElement>('input[aria-label="输入对话内容"]')!;
      expect(input.value).toContain('@主持人');
      expect(input.value).toContain('顾先生：这张卡有问题');

      // 3）旧行为防回退：长按头像仍触发 @ 人，不弹消息菜单
      const peerAvatar = container.querySelector<HTMLButtonElement>('button[aria-label="顾先生，长按提及"]')!;
      expect(peerAvatar).not.toBeNull();
      await act(async () => triggerLongPress(peerAvatar));
      expect(container.querySelector('[data-testid="message-body-menu"]')).toBeNull();
      expect(input.value).toContain('@顾先生');

      // 4）旧行为防回退：点附卡仍打开大图，不弹消息菜单
      const clueBtn = container.querySelector<HTMLButtonElement>('[data-testid="whisper-single-clue"]')!;
      expect(clueBtn).not.toBeNull();
      await act(async () => clueBtn.click());
      expect(container.querySelector('[data-testid="message-body-menu"]')).toBeNull();
      expect(container.querySelector('[data-testid="card-action-ask-host"]')).not.toBeNull();
    }),
  );

  test(
    '公聊输入栏消费「问主持人」预填：自动附卡 + @主持人，防重复且遵守 3 张上限',
    withDom(async (container, root) => {
      mockApp = makeMockApp();
      const rerender = async () => {
        await act(async () => {
          root.render(<TalkScreen />);
        });
      };

      // 第 1 次附带 card-1
      await act(async () => {
        mockApp.askHostWithCard('card-1');
      });
      await rerender();
      const input = container.querySelector<HTMLInputElement>('input[aria-label="输入对话内容"]')!;
      expect(input.value).toBe('@主持人 ');

      // 重复附带 card-1 -> 提示已在附件里
      await act(async () => {
        mockApp.askHostWithCard('card-1');
      });
      await rerender();
      expect(container.querySelector('[data-testid="talk-tip-pill"]')?.textContent).toContain('已在附件里');

      // 再附带 card-2、card-3 -> 达到 3 张上限；再附带 card-4 -> 清晰提示已满
      await act(async () => {
        mockApp.askHostWithCard('card-2');
      });
      await rerender();
      await act(async () => {
        mockApp.askHostWithCard('card-3');
      });
      await rerender();
      await act(async () => {
        mockApp.askHostWithCard('card-4');
      });
      await rerender();
      expect(container.querySelector('[data-testid="talk-tip-pill"]')?.textContent).toContain('最多附带 3 张');
    }),
  );

  test(
    '私聊：长按正文支持「追问」「回复」「记下」',
    withDom(async (container, root) => {
      mockApp = makeMockApp({
        whisperMessages: [
          {
            sequence: 5,
            role: 'assistant',
            text: '只有你知道地下室钥匙的位置',
            createdAt: new Date(1000),
          },
        ],
      });
      const rerender = async () => {
        await act(async () => {
          root.render(<WhisperScreen />);
        });
      };
      await rerender();

      const body = container.querySelector('[data-testid="whisper-msg-text-5"]')!;
      expect(body).not.toBeNull();

      // 追问 -> 私聊不强拼 @主持人
      await act(async () => triggerLongPress(body));
      const followUpBtn = container.querySelector<HTMLButtonElement>('[data-testid="message-menu-followup"]')!;
      await act(async () => followUpBtn.click());
      await rerender();
      const input = container.querySelector<HTMLInputElement>('input[aria-label="输入私聊内容"]')!;
      expect(input.value).toBe('「主持人：只有你知道地下室钥匙的位置」 ');
      expect(input.value).not.toContain('@主持人');

      // 记下 -> 写入 NotebookEntry（sourceChannel = whisper）并显示轻量提示
      await act(async () => triggerLongPress(body));
      const noteBtn = container.querySelector<HTMLButtonElement>('[data-testid="message-menu-note"]')!;
      await act(async () => noteBtn.click());
      expect(mockApp.readerNotes.entries).toHaveLength(1);
      expect(mockApp.readerNotes.entries[0]?.sourceChannel).toBe('whisper');
      expect(mockApp.readerNotes.entries[0]?.sourceMessageId).toBe('whisper:5');
      expect(container.querySelector('[data-testid="whisper-tip-pill"]')?.textContent).toContain('已记入笔记');
    }),
  );
});
