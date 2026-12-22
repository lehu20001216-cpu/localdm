import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { JSDOM } = require('jsdom');
import { CardActionBar } from '../src/components/CardActionBar';
import { ChatMessageBlocks } from '../src/components/ChatMessageBlocks';
import { FullscreenCardViewer } from '../src/components/FullscreenCardViewer';
import { TalkScreen } from '../src/screens/TalkScreen';
import { WhisperScreen } from '../src/screens/WhisperScreen';
import { PrivateChatPort, PublicChatPort } from '../src/screens/ChatPort';
import { useClueZoomCardActions } from '../src/screens/utils/useClueZoomCardActions';
import type { V2Clue } from '../src/v2/ClueCard';
import { CluesView } from '../src/v2/CluesView';
import { ClueZoom, type ClueZoomCardActions } from '../src/v2/ClueZoom';
import { V2Provider } from '../src/v2/theme';
import { ChatCore } from '../src/v2-pages/ChatCore';
import { AppState, formatQuotedComposerDraft } from '../src/data/appState';
import { ReaderNotes } from '../src/data/readerNotes';
import type { ClueCard, PrivateMessage, PublicMessage, Role } from '../src/data/models';

let mockApp: any;
const mockPrefs = new Map<string, string>();
const mockTextInputHandlers = new Map<string, (v: string) => void>();
const mockLayoutHandlers = new Map<string, (e: { nativeEvent: { layout: { y: number } } }) => void>();
const mockContentSizeHandlers = new Map<string, (w: number, h: number) => void>();
const mockScrollToSpy = jest.fn();
const mockScrollToEndSpy = jest.fn();
const gestureHandlers: Array<{
  kind: string;
  minDurationMs?: number;
  numberOfTaps?: number;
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

jest.mock('expo-glass-effect', () => {
  const React = require('react');
  return {
    GlassView: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    isGlassEffectAPIAvailable: () => false,
    isLiquidGlassAvailable: () => false,
  };
});

jest.mock('expo-symbols', () => {
  const React = require('react');
  return {
    SymbolView: () => React.createElement('span'),
  };
});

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
      numberOfTaps: (n: number) => {
        rec.numberOfTaps = n;
        return chain;
      },
      maxDistance: () => chain,
      maxPointers: () => chain,
      minDistance: () => chain,
      activeOffsetX: () => chain,
      failOffsetY: () => chain,
      onTouchesDown: () => chain,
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
    testID,
  }: {
    children?: React.ReactNode;
    pointerEvents?: string;
    testID?: string;
  }) => React.createElement('div', { 'data-pointer-events': pointerEvents, 'data-testid': testID }, children);
  return {
    __esModule: true,
    default: {
      View: AnimatedView,
      createAnimatedComponent: (Comp: any) => Comp,
    },
    Extrapolation: { CLAMP: 'clamp' },
    interpolate: (v: number) => v,
    runOnJS: (fn: (...args: any[]) => unknown) => fn,
    runOnUI: (fn: (...args: any[]) => unknown) => fn,
    Easing: { bezier: () => ({}), inOut: () => ({}), linear: () => ({}) },
    useSharedValue: (v: any) => React.useRef({ value: v }).current,
    useAnimatedReaction: () => {},
    useAnimatedProps: () => ({}),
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

jest.mock('../src/v2/FadeMask', () => {
  const React = require('react');
  return {
    FadeMask: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
  };
});

jest.mock('react-native-svg', () => {
  const React = require('react');
  const box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  const shape = () => React.createElement('div');
  const Svg = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  return {
    __esModule: true,
    default: Svg,
    Circle: shape,
    Path: shape,
    Rect: shape,
    G: box,
    Defs: box,
    LinearGradient: box,
    RadialGradient: box,
    Stop: shape,
    Line: shape,
    Polyline: shape,
    Polygon: shape,
    Ellipse: shape,
  };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios' },
    PanResponder: { create: () => ({ panHandlers: {} }) },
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
    View: ({
      children,
      testID,
      onLayout,
    }: {
      children?: React.ReactNode;
      testID?: string;
      onLayout?: (e: { nativeEvent: { layout: { y: number } } }) => void;
    }) => {
      if (testID && onLayout) mockLayoutHandlers.set(testID, onLayout);
      return React.createElement('div', { 'data-testid': testID }, children);
    },
    Modal: ({ visible = true, children }: { visible?: boolean; children?: React.ReactNode }) =>
      visible ? React.createElement('div', null, children) : null,
    Text: ({
      children,
      onPress,
      onLongPress,
      accessibilityRole,
      testID,
    }: {
      children?: React.ReactNode;
      onPress?: (e?: any) => void;
      onLongPress?: (e?: any) => void;
      accessibilityRole?: string;
      testID?: string;
    }) =>
      React.createElement(
        'span',
        {
          onClick: onPress,
          onContextMenu: onLongPress
            ? (e: any) => {
                e.preventDefault?.();
                onLongPress(e);
              }
            : undefined,
          role: accessibilityRole,
          'data-testid': testID,
        },
        children,
      ),
    ScrollView: React.forwardRef(
      (
        {
          children,
          testID,
          onContentSizeChange,
        }: {
          children?: React.ReactNode;
          testID?: string;
          onContentSizeChange?: (w: number, h: number) => void;
        },
        ref: any,
      ) => {
        if (ref && typeof ref === 'object') {
          ref.current = { scrollToEnd: mockScrollToEndSpy, scrollTo: mockScrollToSpy };
        }
        if (testID && onContentSizeChange) {
          mockContentSizeHandlers.set(testID, onContentSizeChange);
        }
        return React.createElement('div', { 'data-testid': testID }, children);
      },
    ),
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

      const tap = [...gestureHandlers].reverse().find((g) => g.kind === 'Tap' && g.numberOfTaps !== 2);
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
      expect(container.querySelector('[data-testid="card-action-feedback"]')?.textContent).toBe('已私聊给 顾先生');

      // 2 秒轻提示消失后，从「更多」菜单打开「相关记录」
      await act(async () => {
        await new Promise((r) => setTimeout(r, 2100));
      });
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="card-action-more"]')!.click();
      });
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
      const tap = [...gestureHandlers].reverse().find((g) => g.kind === 'Tap' && g.numberOfTaps !== 2);

      // 展开「相关记录」（从更多菜单进入），点空白区域 -> 仅收起浮层，不关闭大图
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="card-action-more"]')!.click();
      });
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
      expect(container.querySelector<HTMLButtonElement>('[data-testid="card-action-more"]')?.disabled).toBe(false);

      // 点击卡面与 420ms 长按均不得翻面或上报服务端
      const tap = [...gestureHandlers].reverse().find((g) => g.kind === 'Tap' && g.numberOfTaps !== 2);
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
  test.skip(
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

  test.skip(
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

  test.skip(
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

  test.skip(
    '私聊长按正文优先提取 message.blocks 中的 text 块再回退 message.text',
    withDom(async (container, root) => {
      mockApp = makeMockApp({
        whisperMessages: [
          {
            sequence: 8,
            role: 'assistant',
            text: '旧纯文本回退内容',
            blocks: [{ kind: 'text', text: '来自 blocks 的正式正文' }],
            createdAt: new Date(2000),
          },
        ],
      });
      await act(async () => {
        root.render(<WhisperScreen />);
      });
      const body = container.querySelector('[data-testid^="chat-msg-text-body-"]')!;
      expect(body).not.toBeNull();
      await act(async () => triggerLongPress(body));
      const noteBtn = container.querySelector<HTMLButtonElement>('[data-testid="message-menu-note"]')!;
      await act(async () => noteBtn.click());
      expect(mockApp.readerNotes.entries[0]?.quote).toBe('来自 blocks 的正式正文');
    }),
  );

  test(
    'ChatMessageBlocks 内联线索链接长按防冒泡：直接打开卡片，不触发外层正文菜单',
    withDom(async (container, root) => {
      mockApp = makeMockApp();
      const onOpenCards = jest.fn();
      const onLongPressText = jest.fn();
      await act(async () => {
        root.render(
          <ChatMessageBlocks
            blocks={[{ kind: 'text', text: '请重点核对 书房 1 的笔迹' }]}
            source="chat"
            isHost
            textColor="#e8efe9"
            onOpenCards={onOpenCards}
            onLongPressText={onLongPressText}
          />,
        );
      });
      const link = container.querySelector('[role="link"]')!;
      expect(link).not.toBeNull();
      await act(async () => triggerLongPress(link));
      expect(onOpenCards).toHaveBeenCalledTimes(1);
      expect(onLongPressText).not.toHaveBeenCalled();
    }),
  );
});

describe('V2 真实入口接入（ClueZoom + ChatCore）与边界稳健性', () => {
  test(
    'V2 ClueZoom 接入 CardActionBar、CardRelatedRecordsSheet 与已收回态',
    withDom(async (container, root) => {
      mockApp = makeMockApp();
      const onAskHost = jest.fn();
      const onClose = jest.fn();
      const onJumpToChannel = jest.fn();
      const onAddCardNote = jest.fn(() => true);
      const onShareToRole = jest.fn(async () => ({ ok: true, message: '已私聊发给顾先生' }));
      let recalled = false;
      const makeActions = (): ClueZoomCardActions => ({
        resolveCard: (id) => mockApp.catalog.cards.find((c: ClueCard) => c.cardId === id),
        isRecalled: () => recalled,
        otherRoles: mockApp.catalog.roles.filter((r: Role) => r.roleId !== 'r-lin'),
        relatedMessagesForCard: () => [
          { id: 'talk:1', channel: 'talk', sequence: 1, text: '我附过这张卡', createdAt: new Date(1000) },
        ],
        relatedNotesForCard: () => [],
        notesRevision: 0,
        onAskHost,
        onShareToRole,
        onJumpToChannel,
        onAddCardNote,
      });
      const v2Clue = {
        id: 'card-1',
        group: '书房',
        order: 1,
        ratio: 0.72,
        backRatio: 0.72,
        hasBack: true,
        showBack: false,
        opened: true,
        seen: false,
        fresh: false,
        bookmarked: false,
      };
      const renderZoom = async () => {
        await act(async () => {
          root.render(
            <V2Provider dark glass="regular" reduced>
              <ClueZoom
                album={[v2Clue]}
                index={0}
                from={null}
                total={1}
                positionOf={() => 1}
                image={() => null}
                groupName={(g) => g}
                onFlip={jest.fn()}
                onToggleSeen={jest.fn()}
                onShown={jest.fn()}
                onStep={jest.fn()}
                onClose={onClose}
                cardActions={makeActions()}
              />
            </V2Provider>,
          );
        });
      };
      await renderZoom();

      // 操作栏完整展示（含兼容的 cards-focus-seen-btn，相关记录收进更多菜单）
      expect(container.querySelector('[data-testid="cards-focus-seen-btn"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="card-action-ask-host"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="card-action-share-role"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="card-action-more"]')).not.toBeNull();

      // 从更多菜单点相关记录展开并跳转
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="card-action-more"]')!.click();
      });
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="card-action-related"]')!.click();
      });
      expect(container.querySelector('[data-testid="card-related-records-sheet"]')).not.toBeNull();
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="related-msg-talk:1"]')!.click();
      });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onJumpToChannel).toHaveBeenCalledWith('talk', 1);

      // 点问主持人关闭大图并回调
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="card-action-ask-host"]')!.click();
      });
      expect(onAskHost).toHaveBeenCalledWith('card-1');

      // 切换为已收回态 -> 展示 viewer-recalled-state 且禁用问主持人/给某某看
      recalled = true;
      await renderZoom();
      expect(container.querySelector('[data-testid="viewer-recalled-state"]')).not.toBeNull();
      expect(container.querySelector<HTMLButtonElement>('[data-testid="card-action-ask-host"]')?.disabled).toBe(true);
      expect(container.querySelector<HTMLButtonElement>('[data-testid="card-action-share-role"]')?.disabled).toBe(true);
    }),
  );

  test(
    'V2 ChatCore 长按正文触发消息菜单，长按内联线索链接打开大图不冒泡',
    withDom(async (container, root) => {
      mockApp = makeMockApp();
      const onLongPressMessageText = jest.fn();
      const v2Clue = {
        id: 'card-1',
        group: '书房',
        order: 1,
        ratio: 0.72,
        backRatio: 0.72,
        hasBack: true,
        showBack: false,
        opened: true,
        seen: false,
        fresh: false,
        bookmarked: false,
      };
      await act(async () => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <ChatCore
              section="talk"
              frame={{
                onSection: jest.fn(),
                fresh: [],
                seat: { name: '林大小姐', avatar: null, admin: false },
                onSeat: jest.fn(),
                onDevices: jest.fn(),
                phase: { number: 1, name: '一搜' },
                onPhase: jest.fn(),
                network: 'online',
                onReconnect: jest.fn(),
                onSettings: jest.fn(),
              }}
              isAdmin={false}
              online
              hostBusy={false}
              playback="idle"
              onTogglePlayback={jest.fn()}
              onStopPlayback={jest.fn()}
              hostAvatar={{ kind: 'initials', name: '主持' }}
              meAvatar={{ kind: 'initials', name: '林' }}
              myRoleName="林大小姐"
              roles={[{ id: 'r-gu', name: '顾先生', avatar: { kind: 'initials', name: '顾' } }]}
              messages={[
                {
                  id: 'm-host',
                  kind: 'host',
                  text: '请仔细看 [[card-1|书房 1]] 的痕迹',
                  showHeader: true,
                  isLatest: true,
                },
                {
                  id: 'm-peer',
                  kind: 'peer',
                  speakerId: 'r-gu',
                  speakerName: '顾先生',
                  avatar: { kind: 'initials', name: '顾' },
                  showHeader: true,
                  text: '我当时在花园里',
                  sendState: 'sent',
                },
              ]}
              draft=""
              onDraftChange={jest.fn()}
              attachedCardIds={[]}
              availableCards={[v2Clue]}
              clueImage={() => null}
              groupName={(g) => g}
              onAttachCardsChange={jest.fn()}
              onSend={jest.fn()}
              voiceState="idle"
              onMicPress={jest.fn()}
              onFlipClue={jest.fn()}
              onToggleClueSeen={jest.fn()}
              onClueShown={jest.fn()}
              onLongPressMessageText={onLongPressMessageText}
            />
          </V2Provider>,
        );
      });

      // 长按内联线索链接 -> 直接打开大图，不冒泡到正文菜单
      const inlineLink = container.querySelector('[role="link"]')!;
      expect(inlineLink).not.toBeNull();
      await act(async () => triggerLongPress(inlineLink));
      expect(onLongPressMessageText).not.toHaveBeenCalled();
      expect(container.querySelector('[data-testid="clue-zoom-bar"]')).not.toBeNull();

      // 长按玩家消息正文 -> 触发 onLongPressMessageText
      const peerBody = container.querySelector('[data-testid="chat-msg-text-body-m-peer"]')!;
      expect(peerBody).not.toBeNull();
      await act(async () => triggerLongPress(peerBody));
      expect(onLongPressMessageText).toHaveBeenCalledTimes(1);
      expect(onLongPressMessageText.mock.calls[0]?.[0]?.id).toBe('m-peer');
    }),
  );

  test(
    'CardActionBar.handleSelectRole：异常时不卡死按钮，切卡时不串卡提示',
    withDom(async (container, root) => {
      mockApp = makeMockApp();
      const cardA = mockApp.catalog.cards[0] as ClueCard;
      const cardB = mockApp.catalog.cards[1] as ClueCard;
      const peerRole = mockApp.catalog.roles[1] as Role;

      // 1）接口抛错：按钮不卡死且展示错误提示
      const throwingShare = jest.fn(async () => {
        throw new Error('boom');
      });
      await act(async () => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <CardActionBar
              card={cardA}
              seen={false}
              isRecalled={false}
              otherRoles={[peerRole]}
              relatedCount={0}
              relatedOpen={false}
              shareOpen
              onToggleSeen={jest.fn()}
              onAskHost={jest.fn()}
              onShareToRole={throwingShare}
              onToggleRelated={jest.fn()}
            />
          </V2Provider>,
        );
      });
      const shareBtnSel = `[data-testid="card-share-role-${peerRole.roleId}"]`;
      await act(async () => {
        container.querySelector<HTMLButtonElement>(shareBtnSel)!.click();
      });
      expect(container.querySelector('[data-testid="card-action-feedback"]')?.textContent).toContain('发送失败');

      // 2）切卡守卫：cardA 请求进行中切到 cardB，cardA 返回后不弹串卡提示
      let resolveShare!: (v: { ok: boolean; message: string }) => void;
      const slowShare = jest.fn(
        () => new Promise<{ ok: boolean; message: string }>((r) => { resolveShare = r; }),
      );
      const renderCard = async (card: ClueCard) => {
        await act(async () => {
          root.render(
            <V2Provider dark glass="regular" reduced>
              <CardActionBar
                card={card}
                seen={false}
                isRecalled={false}
                otherRoles={[peerRole]}
                relatedCount={0}
                relatedOpen={false}
                shareOpen
                onToggleSeen={jest.fn()}
                onAskHost={jest.fn()}
                onShareToRole={slowShare}
                onToggleRelated={jest.fn()}
              />
            </V2Provider>,
          );
        });
      };
      await renderCard(cardA);
      await act(async () => {
        container.querySelector<HTMLButtonElement>(shareBtnSel)!.click();
      });
      await renderCard(cardB);
      await act(async () => {
        resolveShare({ ok: true, message: '旧卡已发送' });
      });
      expect(container.querySelector('[data-testid="card-action-feedback"]')).toBeNull();
    }),
  );

  test('AppState：disconnect/clearSeatState 清空 pendingComposerPrefill，relatedMessagesForCard 严格排除其他玩家公聊', async () => {
    const state = new AppState();
    state.myRoleId = 'r-lin';
    state.online = true;
    state.catalog = {
      ...state.catalog,
      mine: 'r-lin',
      roles: [
        { roleId: 'r-lin', displayName: '林大小姐' },
        { roleId: 'r-gu', displayName: '顾先生' },
      ],
    };
    state.messages = [
      {
        sequence: 1,
        messageId: 'pub-me',
        kind: 'Text',
        author: 'Player',
        speakerRoleId: 'r-lin',
        speakerName: '林大小姐',
        isPeer: false,
        text: '我附的卡',
        blocks: [{ kind: 'clue_card', cards: [{ cardId: 'card-1', label: '书房 1' }] }],
        createdAt: new Date(1000),
      },
      // 即使后端未显式标 isPeer=true，resolvePublicSpeaker 也必须识别为 peer
      {
        sequence: 2,
        messageId: 'pub-other',
        kind: 'Text',
        author: 'Player',
        speakerRoleId: 'r-gu',
        speakerName: '顾先生',
        isPeer: false,
        text: '顾先生附的卡',
        blocks: [{ kind: 'clue_card', cards: [{ cardId: 'card-1', label: '书房 1' }] }],
        createdAt: new Date(2000),
      },
      {
        sequence: 3,
        messageId: 'pub-other-bracket',
        kind: 'Text',
        author: 'Player',
        isPeer: false,
        text: '[顾先生] 我也附了这张卡',
        blocks: [{ kind: 'clue_card', cards: [{ cardId: 'card-1', label: '书房 1' }] }],
        createdAt: new Date(3000),
      },
      {
        sequence: 4,
        messageId: 'pub-other-seat',
        kind: 'Text',
        author: 'Player',
        isPeer: false,
        speakerSeat: 2,
        text: '另一位玩家附的卡',
        blocks: [{ kind: 'clue_card', cards: [{ cardId: 'card-1', label: '书房 1' }] }],
        createdAt: new Date(4000),
      },
    ];

    const related = state.relatedMessagesForCard('card-1');
    expect(related.map((m) => m.id)).toEqual(['talk:pub-me']);

    // 第三版「谁提过这张卡」：连别人在公聊里说的一起给，每条带说话的人；自己的不带
    const everyone = state.relatedMessagesForCard('card-1', true);
    expect(everyone.map((m) => m.id)).toContain('talk:pub-me');
    expect(everyone.find((m) => m.id === 'talk:pub-other')?.speaker).toEqual({ roleId: 'r-gu', name: '顾先生' });
    expect(everyone.find((m) => m.id === 'talk:pub-me')?.speaker).toBeUndefined();

    // 当 mine 为空（即便离线）时，不得把任何公聊消息算作「我附过这张卡的消息」
    state.myRoleId = null;
    state.catalog = { ...state.catalog, mine: null };
    state.online = false;
    expect(state.relatedMessagesForCard('card-1')).toEqual([]);

    // pendingComposerPrefill 与 pendingFocusMessage 在 disconnect / leaveRole / clearSeatState / syncSessionId / requestTableResync 时均清空
    state.prefillComposer({ target: 'whisper', quote: { speakerName: '主持人', text: '私密引文' } });
    state.jumpToMessage('whisper', 9);
    expect(state.pendingComposerPrefill).not.toBeNull();
    expect(state.pendingFocusMessage).toEqual({ channel: 'whisper', sequence: 9 });
    await state.disconnect(true);
    expect(state.pendingComposerPrefill).toBeNull();
    expect(state.pendingFocusMessage).toBeNull();

    state.prefillComposer({ target: 'talk', cardId: 'card-1', mentionHost: true });
    state.jumpToMessage('talk', 3);
    (state as unknown as { clearSeatState: () => void }).clearSeatState();
    expect(state.pendingComposerPrefill).toBeNull();
    expect(state.pendingFocusMessage).toBeNull();

    state.prefillComposer({ target: 'talk', cardId: 'card-1', mentionHost: true });
    state.jumpToMessage('talk', 4);
    (state as unknown as { leaveRole: (next: string) => void }).leaveRole('pickRole');
    expect(state.pendingComposerPrefill).toBeNull();
    expect(state.pendingFocusMessage).toBeNull();

    state.prefillComposer({ target: 'talk', cardId: 'card-1', mentionHost: true });
    state.jumpToMessage('talk', 5);
    (state as unknown as { requestTableResync: (silent?: boolean) => void }).requestTableResync(true);
    expect(state.pendingComposerPrefill).toBeNull();
    expect(state.pendingFocusMessage).toBeNull();

    (state as unknown as { syncSessionId: (incoming: string | null) => boolean }).syncSessionId('sess-1');
    state.prefillComposer({ target: 'talk', cardId: 'card-1', mentionHost: true });
    state.jumpToMessage('talk', 6);
    (state as unknown as { syncSessionId: (incoming: string | null) => boolean }).syncSessionId('sess-2');
    expect(state.pendingComposerPrefill).toBeNull();
    expect(state.pendingFocusMessage).toBeNull();
  });

  test(
    'V2 ChatCore：支持 focusMessageId 跳转定位并触发 onFocusMessageHandled',
    withDom(async (container, root) => {
      mockScrollToSpy.mockClear();
      mockLayoutHandlers.clear();
      const onFocusMessageHandled = jest.fn();
      await act(async () => {
        root.render(
          <V2Provider dark={false} glass="regular" reduced={false}>
            <ChatCore
              section="talk"
              frame={{
                onSection: jest.fn(),
                fresh: [],
                seat: { name: '林大小姐', avatar: null, admin: false },
                onSeat: jest.fn(),
                onDevices: jest.fn(),
                phase: { number: 1, name: '一搜' },
                onPhase: jest.fn(),
                network: 'online',
                onReconnect: jest.fn(),
                onSettings: jest.fn(),
              }}
              isAdmin={false}
              online
              hostBusy={false}
              playback="idle"
              onTogglePlayback={jest.fn()}
              onStopPlayback={jest.fn()}
              hostAvatar={{ kind: 'initials', name: '主' }}
              meAvatar={{ kind: 'initials', name: '林' }}
              myRoleName="林大小姐"
              roles={[]}
              messages={[
                {
                  id: 'm-1',
                  kind: 'me',
                  showHeader: true,
                  text: '第一条消息',
                  sendState: 'sent',
                },
                {
                  id: 'm-target',
                  kind: 'me',
                  showHeader: false,
                  text: '附卡目标消息',
                  sendState: 'sent',
                },
              ]}
              draft=""
              onDraftChange={jest.fn()}
              attachedCardIds={[]}
              availableCards={[]}
              clueImage={() => null}
              groupName={(g) => g}
              onAttachCardsChange={jest.fn()}
              onSend={jest.fn()}
              voiceState="idle"
              onMicPress={jest.fn()}
              onFlipClue={jest.fn()}
              onToggleClueSeen={jest.fn()}
              onClueShown={jest.fn()}
              focusMessageId="m-target"
              onFocusMessageHandled={onFocusMessageHandled}
            />
          </V2Provider>,
        );
      });

      const targetRow = container.querySelector('[data-testid="chat-msg-row-m-target"]');
      expect(targetRow).not.toBeNull();
      const onLayout = mockLayoutHandlers.get('chat-msg-row-m-target');
      expect(onLayout).toBeDefined();
      await act(async () => {
        onLayout?.({ nativeEvent: { layout: { y: 320 } } });
      });
      expect(mockScrollToSpy).toHaveBeenCalledWith({ y: 272, animated: true });
      expect(onFocusMessageHandled).toHaveBeenCalledTimes(1);
    }),
  );

  test(
    '第 2 轮联动 1（P0）：PublicChatPort / PrivateChatPort -> ChatCore 真实联动 AppState 消费 pendingFocusMessage 并定位消息，不与自动滚底冲突',
    withDom(async (container, root) => {
      mockScrollToSpy.mockClear();
      mockScrollToEndSpy.mockClear();
      mockLayoutHandlers.clear();
      mockContentSizeHandlers.clear();

      const state = new AppState();
      state.online = true;
      state.myRoleId = 'role-a';
      state.catalog = {
        ...state.catalog,
        storyTitle: '测试剧本',
        storyState: 'Ready',
        generation: 1,
        sessionId: 'sess-1',
        roles: ROLES,
        cards: CARDS,
        mine: 'role-a',
      };
      const pubMessages: PublicMessage[] = [
        {
          sequence: 1,
          messageId: 'pub-1',
          kind: 'Text',
          author: 'Player',
          speakerRoleId: 'role-a',
          speakerName: '林小姐',
          isPeer: false,
          text: '第一条公聊',
          createdAt: new Date(1000),
        },
        {
          sequence: 2,
          messageId: 'pub-2',
          kind: 'Text',
          author: 'Player',
          speakerRoleId: 'role-a',
          speakerName: '林小姐',
          isPeer: false,
          text: '附卡目标公聊',
          blocks: [{ kind: 'clue_card', cards: [{ cardId: 'card-1', label: '书房字条' }] }],
          createdAt: new Date(2000),
        },
      ];
      state.messages = pubMessages;
      state.whisperMessages = [
        {
          sequence: 5,
          role: 'user',
          text: '附卡目标私聊',
          blocks: [{ kind: 'clue_card', cards: [{ cardId: 'card-1', label: '书房字条' }] }],
          createdAt: new Date(3000),
        },
      ];
      mockApp = state;

      const chrome = {
        offlineTabs: null,
        justReconnected: false,
        onDevices: jest.fn(),
        onDownload: jest.fn(),
      };
      const baseComposer = {
        draft: '',
        onDraftChange: jest.fn(),
        attachedCardIds: [] as string[],
        onAttachCardsChange: jest.fn(),
        onSend: jest.fn(),
        voiceState: 'idle' as const,
        onMicPress: jest.fn(),
      };

      // 1）公聊跳转：AppState.jumpToMessage('talk', 2) -> PublicChatPort -> ChatCore
      state.jumpToMessage('talk', 2);
      expect(state.pendingFocusMessage).toEqual({ channel: 'talk', sequence: 2 });

      await act(async () => {
        root.render(
          <V2Provider dark={false} glass="regular" reduced={false}>
            <PublicChatPort
              chrome={chrome}
              binding={{
                composer: { ...baseComposer, onRequestHint: jest.fn() },
                available: CARDS,
                messages: pubMessages,
                advance: null,
                question: React.createElement(() => null) as any,
                onReplay: jest.fn(),
                tip: null,
                onDismiss: jest.fn(),
              }}
            />
          </V2Provider>,
        );
      });

      // 目标行尚未 layout 前，onContentSizeChange 不应抢先 scrollToEnd 覆盖目标跳转
      await act(async () => {
        mockContentSizeHandlers.get('chat-scroll-list')?.(800, 1200);
      });
      expect(mockScrollToEndSpy).not.toHaveBeenCalled();

      // 目标行 layout 后，精准滚动并消费掉 state.pendingFocusMessage
      const pubOnLayout = mockLayoutHandlers.get('chat-msg-row-pub-2');
      expect(pubOnLayout).toBeDefined();
      await act(async () => {
        pubOnLayout?.({ nativeEvent: { layout: { y: 420 } } });
      });
      expect(mockScrollToSpy).toHaveBeenCalledWith({ y: 372, animated: true });
      expect(state.pendingFocusMessage).toBeNull();

      // 2）私聊跳转：AppState.jumpToMessage('whisper', 5) -> PrivateChatPort -> ChatCore
      mockScrollToSpy.mockClear();
      mockLayoutHandlers.clear();
      state.jumpToMessage('whisper', 5);
      expect(state.pendingFocusMessage).toEqual({ channel: 'whisper', sequence: 5 });

      await act(async () => {
        root.render(
          <V2Provider dark={false} glass="regular" reduced={false}>
            <PrivateChatPort
              chrome={chrome}
              binding={{
                composer: { ...baseComposer, pendingReply: false },
                available: CARDS,
                failed: null,
                retry: jest.fn(),
              }}
            />
          </V2Provider>,
        );
      });

      const whisperOnLayout = mockLayoutHandlers.get('chat-msg-row-5');
      expect(whisperOnLayout).toBeDefined();
      await act(async () => {
        whisperOnLayout?.({ nativeEvent: { layout: { y: 240 } } });
      });
      expect(mockScrollToSpy).toHaveBeenCalledWith({ y: 192, animated: true });
      expect(state.pendingFocusMessage).toBeNull();
    }),
  );

  test(
    '第 2 轮联动 2（P1）：ClueZoom「相关记录」或「给某某看」浮层打开时点卡面只关浮层、绝不翻面不关大图',
    withDom(async (container, root) => {
      gestureHandlers.length = 0;
      const onFlip = jest.fn();
      const onClose = jest.fn();
      const clue: V2Clue = {
        id: 'card-1',
        group: '书房',
        order: 1,
        ratio: 1.5,
        backRatio: 1.5,
        hasBack: true,
        showBack: false,
        opened: true,
        seen: false,
        fresh: false,
      };
      const cardActions: ClueZoomCardActions = {
        resolveCard: () => CARDS[0],
        isRecalled: () => false,
        otherRoles: ROLES.slice(1),
        relatedMessagesForCard: () => [],
        relatedNotesForCard: () => [],
        onAskHost: jest.fn(),
        onShareToRole: jest.fn(async () => ({ ok: true, message: 'ok' })),
        onJumpToChannel: jest.fn(),
        onAddCardNote: jest.fn(() => true),
      };

      await act(async () => {
        root.render(
          <V2Provider dark={false} glass="regular" reduced={false}>
            <ClueZoom
              album={[clue]}
              index={0}
              from={null}
              total={1}
              positionOf={() => 1}
              onStep={jest.fn()}
              image={() => null}
              groupName={(g) => g}
              onFlip={onFlip}
              onToggleSeen={jest.fn()}
              onClose={onClose}
              onShown={jest.fn()}
              cardActions={cardActions}
            />
          </V2Provider>,
        );
      });

      const getTap = () => [...gestureHandlers].reverse().find((g) => g.kind === 'Tap' && g.numberOfTaps !== 2);
      // 1180x820 画布中心 (590, 382) 位于卡片区域内
      const cardCenter = { x: 590, y: 382 };

      // 打开「相关记录」浮层后点卡面：只关浮层，不翻面、不关大图
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="card-action-more"]')!.click();
      });
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="card-action-related"]')!.click();
      });
      expect(container.querySelector('[data-testid="card-related-records-sheet"]')).not.toBeNull();
      await act(async () => {
        getTap()?.onEnd?.(cardCenter, true);
      });
      expect(container.querySelector('[data-testid="card-related-records-sheet"]')).toBeNull();
      expect(onFlip).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();

      // 打开「给某某看」浮层后点卡面：只关浮层，不翻面、不关大图
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="card-action-share-role"]')!.click();
      });
      expect(container.querySelector('[data-testid="card-share-role-popover"]')).not.toBeNull();
      await act(async () => {
        getTap()?.onEnd?.(cardCenter, true);
      });
      expect(container.querySelector('[data-testid="card-share-role-popover"]')).toBeNull();
      expect(onFlip).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();

      // 浮层都关闭后再点卡面：恢复正常翻面
      await act(async () => {
        getTap()?.onEnd?.(cardCenter, true);
      });
      expect(onFlip).toHaveBeenCalledWith('card-1');
      expect(onClose).not.toHaveBeenCalled();
    }),
  );

  test(
    '第 2 轮联动 3（P1）：useClueZoomCardActions + ClueZoom + AppState 在「给某某看」后实时刷新相关记录计数与列表',
    withDom(async (container, root) => {
      const state = new AppState();
      state.online = true;
      state.myRoleId = 'role-a';
      (state as unknown as { _sessionId: string | null; _generation: number | null })._sessionId = 'sess-1';
      (state as unknown as { _sessionId: string | null; _generation: number | null })._generation = 2;
      state.ui = {
        ...state.ui,
        sessionId: 'sess-1',
        contentGeneration: 2,
      };
      state.catalog = {
        ...state.catalog,
        storyTitle: '测试剧本',
        storyState: 'Ready',
        generation: 2,
        sessionId: 'sess-1',
        roles: ROLES,
        cards: CARDS,
        mine: 'role-a',
      };
      state.api = {
        device: 'dev-1',
        shareCardWhisper: jest.fn(async (payload: any) => ({
          status: 200,
          text: async () =>
            JSON.stringify({
              ok: true,
              code: 'OK',
              message: '已通过私聊发给 顾先生',
              sentMessage: {
                sequence: 77,
                role: 'user',
                text: '我给 顾先生 看了线索「书房字条」',
                createdAt: new Date(5000).toISOString(),
                blocks: [
                  { kind: 'text', text: '我给 顾先生 看了线索「书房字条」' },
                  { kind: 'clue_card', cards: [{ cardId: payload.cardId, label: '书房字条' }] },
                ],
              },
            }),
        })),
      } as any;

      const clue: V2Clue = {
        id: 'card-1',
        group: '书房',
        order: 1,
        ratio: 1.5,
        backRatio: 1.5,
        hasBack: true,
        showBack: true,
        opened: true,
        seen: false,
        fresh: false,
      };

      function LiveClueZoomHarness() {
        const [, setRev] = React.useState(0);
        React.useEffect(() => state.subscribe(() => setRev((r) => r + 1)), []);
        const cardActions = useClueZoomCardActions(state);
        return (
          <V2Provider dark={false} glass="regular" reduced={false}>
            <ClueZoom
              album={[clue]}
              index={0}
              from={null}
              total={1}
              positionOf={() => 1}
              onStep={jest.fn()}
              image={() => null}
              groupName={(g) => g}
              onFlip={jest.fn()}
              onToggleSeen={jest.fn()}
              onClose={jest.fn()}
              onShown={jest.fn()}
              cardActions={cardActions}
            />
          </V2Provider>
        );
      }

      await act(async () => {
        root.render(<LiveClueZoomHarness />);
      });

      // 在大图里点击「给某某看」并选择顾先生
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="card-action-share-role"]')!.click();
      });
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="card-share-role-role-b"]')!.click();
      });

      // 显示 2 秒轻提示「已私聊给 顾先生」，消失后从「更多」展开「相关记录」立刻看到刚发出的私聊记录
      expect(container.querySelector('[data-testid="card-action-feedback"]')?.textContent).toBe('已私聊给 顾先生');
      await act(async () => {
        await new Promise((r) => setTimeout(r, 2100));
      });
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="card-action-more"]')!.click();
      });
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="card-action-related"]')!.click();
      });
      expect(container.querySelector('[data-testid="card-related-records-sheet"]')?.textContent).toContain(
        '我给 顾先生 看了线索「书房字条」',
      );
    }),
  );

  test(
    '第 2 轮联动 4（P1）：最后一张可用卡在 V2 CluesView 大图查看期间被收回并清空目录时，原地保留大图、展示「已收回」并使用分组名编号兜底',
    withDom(async (container, root) => {
      const state = new AppState();
      state.online = true;
      state.myRoleId = 'role-a';
      state.catalog = {
        ...state.catalog,
        storyTitle: '测试剧本',
        storyState: 'Ready',
        generation: 2,
        sessionId: 'sess-1',
        roles: ROLES,
        cards: [CARDS[0]!],
        mine: 'role-a',
      };
      state.messages = [
        {
          sequence: 3,
          messageId: 'pub-last-card',
          kind: 'Text',
          author: 'Player',
          speakerRoleId: 'role-a',
          speakerName: '林小姐',
          isPeer: false,
          text: '我问过这张书房字条',
          blocks: [{ kind: 'clue_card', cards: [{ cardId: 'card-1', label: '书房字条' }] }],
          createdAt: new Date(2000),
        },
      ];

      function LiveCluesViewHarness() {
        const [, setRev] = React.useState(0);
        React.useEffect(() => state.subscribe(() => setRev((r) => r + 1)), []);
        const cardActions = useClueZoomCardActions(state);
        const clues: V2Clue[] = state.catalog.cards
          .filter((c) => c.isAvailable)
          .map((c) => ({
            id: c.cardId,
            group: c.groupName,
            order: c.sourceOrder,
            ratio: 1.5,
            backRatio: 1.5,
            hasBack: c.hasBack,
            showBack: true,
            opened: true,
            seen: false,
            fresh: false,
          }));
        const groups = [{ key: '书房', paused: clues.length === 0 }];
        return (
          <V2Provider dark={false} glass="regular" reduced={false}>
            <CluesView
              frame={{
                onSection: jest.fn(),
                fresh: [],
                seat: { name: '林小姐', avatar: null, admin: false },
                onSeat: jest.fn(),
                onDevices: jest.fn(),
                phase: { number: 1, name: '一搜' },
                onPhase: jest.fn(),
                network: 'online',
                onReconnect: jest.fn(),
                onSettings: jest.fn(),
              }}
              clues={clues}
              groups={groups}
              groupName={(g) => `${g}组`}
              image={() => null}
              matches={() => true}
              layout="fan"
              onLayout={jest.fn()}
              onFlip={jest.fn()}
              onToggleSeen={jest.fn()}
              onShown={jest.fn()}
              onViewer={jest.fn()}
              scope="sess-1|2|role-a"
              openId="card-1"
              onOpened={jest.fn()}
              toast={null}
              cardActions={cardActions}
            />
          </V2Provider>
        );
      }

      await act(async () => {
        root.render(<LiveCluesViewHarness />);
      });

      // 大图已打开且当前未收回
      expect(container.querySelector('[data-testid="clue-zoom-bar"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="viewer-recalled-state"]')).toBeNull();

      // 主持人收回最后一张可用卡，目录 cards 变空
      await act(async () => {
        state.catalog = { ...state.catalog, cards: [] };
        state.notify();
      });

      // CluesView 不应提前 return EmptyCards 卸载 ClueZoom；原地展示「已收回」与「相关记录」
      expect(container.querySelector('[data-testid="clue-zoom-bar"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="viewer-recalled-state"]')?.textContent).toContain('已收回');
      expect(container.querySelector<HTMLButtonElement>('[data-testid="card-action-ask-host"]')?.disabled).toBe(true);
      expect(container.querySelector<HTMLButtonElement>('[data-testid="card-action-share-role"]')?.disabled).toBe(true);
      // 从更多菜单打开相关记录（抽屉顶部只写「相关记录」，不写副标题与数量）
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="card-action-more"]')!.click();
      });
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="card-action-related"]')!.click();
      });
      const relatedText = container.querySelector('[data-testid="card-related-records-sheet"]')?.textContent ?? '';
      expect(relatedText).toContain('相关记录');
      expect(relatedText).toContain('我问过这张书房字条');

      // FullscreenCardViewer 在已加载目录被清空时同样判定为已收回
      mockApp = state;
      await act(async () => {
        root.render(<FullscreenCardViewer card={CARDS[0]} onClose={jest.fn()} />);
      });
      expect(container.querySelector('[data-testid="viewer-recalled-state"]')?.textContent).toContain('已收回');
    }),
  );
});
