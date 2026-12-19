import React, { act } from 'react';
import { AppClipboard } from '../src/data/appClipboard';
import {
  PersonalBoardStore,
  computeBoardStrokesRenderSignature,
  isStrokeFullyInsideRect,
  resolveBoardEntriesWithLayout,
  validateSourceJumpBack,
} from '../src/data/personalBoardStore';
import { captureReaderPageRegion, executeReaderCaptureAction } from '../src/data/readerCapture';
import { ReaderNotes } from '../src/data/readerNotes';
import { SharedBoardPendingQueue } from '../src/data/sharedBoardQueue';
import { PersonalBoardCanvas } from '../src/components/PersonalBoardCanvas';
import { PersonalBoardPanel } from '../src/components/PersonalBoardPanel';
import { ReaderPort } from '../src/screens/ReaderPort';
import { ReaderScreen } from '../src/screens/ReaderScreen';
import { V2Provider } from '../src/v2/theme';
import {
  ReaderView,
  type PersonalBoardReaderConfig,
  type ReaderPageItem,
  type ReaderViewProps,
} from '../src/v2-pages/ReaderView';

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

let mockWin = { width: 1180, height: 820 };
let mockPlatformOS: 'web' | 'ios' | 'android' = 'web';
let mockNativeBoardAvailable = false;
let mockNativePencilKitAvailable = false;
let mockApp: any = null;
const mockBackHandlers: Array<{ priority: number; enabled: boolean; handler: () => boolean }> = [];
const mockStorage = new Map<string, string>();
let lastNativeBoardProps: Record<string, any> | null = null;
const mockBoardCanvasBridge = {
  applyStrokes: jest.fn(async () => true),
  clearCanvas: jest.fn(async () => true),
  syncUndoState: jest.fn(async () => true),
  scrollToPoint: jest.fn(async () => true),
};
const mockPencilKitBridge = {
  renderRolePdfPageCropped: jest.fn(async () => ({
    base64Png: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    width: 240,
    height: 160,
  })),
  undo: jest.fn(async () => {}),
  redo: jest.fn(async () => {}),
  clearPage: jest.fn(async () => {}),
  canUndo: jest.fn(async () => false),
  canRedo: jest.fn(async () => false),
};

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));
jest.mock('../src/theme/ThemeContext', () => {
  const { NIGHT_PALETTE } = require('../src/theme/tokens');
  return {
    useTheme: () => NIGHT_PALETTE,
  };
});
jest.mock('../src/screens/useTabletControls', () => ({
  useTabletControls: () => ({
    openSettings: jest.fn(),
    changePc: jest.fn(),
    settings: {
      visible: false,
      onClose: jest.fn(),
      paperTone: 'warm',
      flipMode: 'slide',
      theme: 'dark',
      onChangeTheme: jest.fn(),
      onChangePaperTone: jest.fn(),
      onChangeFlipMode: jest.fn(),
      layout: 'orig',
      onChangeLayout: jest.fn(),
    },
  }),
}));
jest.mock('../src/utils/sfx', () => ({ playSfx: jest.fn() }));
jest.mock('../src/components/unseal/sfx', () => ({ preloadUnsealSfx: jest.fn(), playOpenSfx: jest.fn() }));
jest.mock('../src/data/friction', () => ({
  friction: { tap: jest.fn(), flip: jest.fn(), unseal: jest.fn() },
  shareFriction: jest.fn(async () => {}),
}));
jest.mock('../src/data/nativeBridge', () => ({
  isNativeBoardCanvasAvailable: () => mockNativeBoardAvailable,
  isNativePencilKitAvailable: () => mockNativePencilKitAvailable,
  get BoardCanvasBridge() {
    return mockBoardCanvasBridge;
  },
  get PencilKitBridge() {
    return mockPencilKitBridge;
  },
  getNativeImageViewerModule: () => null,
}));

jest.mock('../src/data/storage', () => ({
  getPref: jest.fn(async (k: string) => mockStorage.get(k) ?? null),
  setPref: jest.fn(async (k: string, v: string) => {
    mockStorage.set(k, v);
  }),
  removePref: jest.fn(async (k: string) => {
    mockStorage.delete(k);
  }),
  getAllPrefKeys: jest.fn(async () => Array.from(mockStorage.keys())),
}));

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
}));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('expo-blur', () => ({ BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('@shopify/react-native-skia', () => ({
  BlurMask: () => null,
  Canvas: () => null,
  Group: () => null,
  LinearGradient: () => null,
  Skia: {},
  Text: () => null,
  vec: (x: number, y: number) => ({ x, y }),
}));
jest.mock('expo-image', () => ({
  Image: Object.assign(() => null, { prefetch: jest.fn(async () => true) }),
}));
jest.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: () => null,
  requireNativeViewManager: (name: string) => {
    if (name === 'LocalDmBoardCanvas' && mockNativeBoardAvailable) {
      const R = require('react');
      return function MockLocalDmBoardCanvas(props: Record<string, unknown>) {
        lastNativeBoardProps = props;
        return R.createElement('div', { 'data-testid': 'mock-native-board-canvas' });
      };
    }
    return null;
  },
}));
jest.mock('@react-native-masked-view/masked-view', () => {
  const R = require('react');
  return {
    __esModule: true,
    default: ({ children }: { children?: React.ReactNode }) => R.createElement('div', null, children),
  };
});
jest.mock('react-native-svg', () => {
  const R = require('react');
  const box = ({ children }: { children?: React.ReactNode }) => R.createElement('div', null, children);
  const shape = () => R.createElement('div');
  return {
    __esModule: true,
    default: box,
    Circle: shape,
    Ellipse: shape,
    Line: shape,
    Path: shape,
    Polyline: shape,
    Rect: shape,
    Defs: box,
    LinearGradient: box,
    RadialGradient: box,
    Stop: shape,
  };
});
jest.mock('react-native-gesture-handler', () => {
  const chain = (): unknown => {
    const proxy: unknown = new Proxy(
      {},
      {
        get: () => () => proxy,
      },
    );
    return proxy;
  };
  return {
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    PointerType: { STYLUS: 1, TOUCH: 0 },
    Gesture: {
      Pan: chain,
      Tap: chain,
      Pinch: chain,
      LongPress: chain,
      Simultaneous: () => ({}),
      Exclusive: () => ({}),
    },
  };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-reanimated', () => {
  const R = require('react');
  const flattenStyle = (s: unknown): Record<string, unknown> => {
    if (!s) return {};
    if (Array.isArray(s)) {
      return Object.assign({}, ...s.map((item) => flattenStyle(item)));
    }
    return typeof s === 'object' ? (s as Record<string, unknown>) : {};
  };
  const AnimatedView = ({ children, testID, style }: { children?: React.ReactNode; testID?: string; style?: unknown }) =>
    R.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flattenStyle(style)) }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: unknown) => C },
    Easing: { bezier: () => ({}), inOut: () => ({}), linear: () => ({}) },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    interpolate: (v: number) => v,
    useSharedValue: (v: number) => ({ value: v }),
    useAnimatedStyle: (fn: () => unknown) => fn(),
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    withTiming: (v: number) => v,
    withSpring: (v: number) => v,
    withDelay: (_d: number, v: number) => v,
    withRepeat: (v: number) => v,
    runOnJS: (fn: (...args: unknown[]) => unknown) => fn,
  };
});
jest.mock('../src/components/androidSystemUi', () => ({
  useAndroidBack: (priority: number, enabled: boolean, handler: () => boolean) => {
    mockBackHandlers.push({ priority, enabled, handler });
  },
}));
jest.mock('react-native', () => {
  const R = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (!style) return {};
    if (Array.isArray(style)) return Object.assign({}, ...style.map(flatten));
    return typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  const View = ({ children, testID, style, ...rest }: Record<string, unknown>) =>
    R.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)), ...rest }, children);
  const Text = ({ children, testID, style }: Record<string, unknown>) =>
    R.createElement('span', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) }, children);
  const Pressable = ({ children, testID, onPress, onLongPress, disabled, accessibilityLabel, style }: Record<string, unknown>) =>
    R.createElement(
      'button',
      {
        type: 'button',
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        disabled: Boolean(disabled),
        'data-style': JSON.stringify(flatten(style)),
        onClick: disabled
          ? undefined
          : (e: unknown) => {
              if (typeof onPress === 'function') {
                onPress(e);
              }
            },
        onContextMenu: disabled
          ? undefined
          : (e: unknown) => {
              if (typeof onLongPress === 'function') {
                onLongPress({ nativeEvent: { locationX: 80, locationY: 120 }, original: e });
              }
            },
      },
      typeof children === 'function' ? children({ pressed: false }) : children,
    );
  const ScrollView = ({ children, testID, style }: Record<string, unknown>) =>
    R.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) }, children);
  const Image = ({ testID, source }: Record<string, unknown>) =>
    R.createElement('img', { 'data-testid': testID, src: (source as { uri?: string } | undefined)?.uri ?? '' });
  const TextInput = ({ testID, value, onChangeText, placeholder }: Record<string, unknown>) =>
    R.createElement('textarea', {
      'data-testid': testID,
      value: String(value ?? ''),
      placeholder: String(placeholder ?? ''),
      onChange: (e: { target: { value: string } }) => {
        if (typeof onChangeText === 'function') {
          onChangeText(e.target.value);
        }
      },
    });
  return {
    Platform: {
      get OS() {
        return mockPlatformOS;
      },
      select: (obj: Record<string, unknown>) => obj[mockPlatformOS] ?? obj.default,
    },
    StyleSheet: {
      create: <T,>(styles: T): T => styles,
      absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      hairlineWidth: 1,
      flatten,
    },
    Dimensions: {
      get: () => mockWin,
      addEventListener: () => ({ remove: () => {} }),
    },
    useWindowDimensions: () => mockWin,
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => true,
      addEventListener: () => ({ remove: () => {} }),
    },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    Keyboard: { addListener: () => ({ remove: () => {} }) },
    PanResponder: { create: () => ({ panHandlers: {} }) },
    View,
    Text,
    Pressable,
    ScrollView,
    Image,
    TextInput,
  };
});

function withDom(run: (container: HTMLElement, root: { render: (node: React.ReactNode) => void; unmount: () => void }) => Promise<void>) {
  return async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/',
    });
    const prevWin = (global as Record<string, unknown>).window;
    const prevDoc = (global as Record<string, unknown>).document;
    const prevNav = (global as Record<string, unknown>).navigator;
    (global as Record<string, unknown>).window = dom.window;
    (global as Record<string, unknown>).document = dom.window.document;
    (global as Record<string, unknown>).navigator = dom.window.navigator;
    const container = dom.window.document.getElementById('root') as HTMLElement;
    const root = createRoot(container);
    try {
      await run(container, root);
    } finally {
      await act(async () => {
        root.unmount();
      });
      (global as Record<string, unknown>).window = prevWin;
      (global as Record<string, unknown>).document = prevDoc;
      (global as Record<string, unknown>).navigator = prevNav;
      dom.window.close();
    }
  };
}

function makePages(): ReaderPageItem[] {
  return [
    { index: 0, pageNum: 0, isCover: true, source: null },
    { index: 1, pageNum: 1, source: null },
    { index: 2, pageNum: 2, source: null },
    { index: 3, pageNum: 3, source: null },
    { index: 4, pageNum: 4, source: null },
  ];
}

function makeReaderProps(overrides: Partial<ReaderViewProps> = {}): ReaderViewProps {
  return {
    section: 'book',
    frame: {
      availableSections: ['book', 'cards', 'talk', 'whisper'],
      onSection: jest.fn(),
      seat: { name: '林栖', avatar: null, admin: false },
      onSeat: jest.fn(),
      phase: { number: 2, name: '第一次搜证' },
      onPhase: jest.fn(),
      network: 'online',
      onReconnect: jest.fn(),
      fresh: [],
      onDevices: jest.fn(),
      onSettings: jest.fn(),
    },
    pages: makePages(),
    displayTotalPages: 4,
    currentIndex: 2,
    onChangeIndex: jest.fn(),
    openedPages: 3,
    layout: 'orig',
    onChangeLayout: jest.fn(),
    paperTone: 'orig',
    flipMode: 'swipe',
    strokesByKey: {},
    penTool: 'pen',
    penColor: '#c0392b',
    penBarOpen: false,
    fingerWriting: false,
    canUndo: false,
    canRedo: false,
    onTogglePenBar: jest.fn(),
    onChangePenTool: jest.fn(),
    onChangePenColor: jest.fn(),
    onCommitStroke: jest.fn(),
    onEraseAt: jest.fn(),
    onUndo: jest.fn(),
    onRedo: jest.fn(),
    onClearPage: jest.fn(),
    ...overrides,
  };
}

describe('第 2 批：读本截取 + 个人黑板 + 旧笔记迁移与隔离', () => {
  beforeEach(() => {
    mockStorage.clear();
    mockBackHandlers.length = 0;
    mockWin = { width: 1180, height: 820 };
  });

  test('应用内剪贴板与共享黑板队列按「局次 + 代数 + 角色」严格隔离，绝不写系统剪贴板', () => {
    const clipboard = new AppClipboard();
    const sharedQueue = new SharedBoardPendingQueue();
    const delivered: string[] = [];
    sharedQueue.setDeliveryHandler((item) => delivered.push(item.sourceLabel));

    const scopeA1 = { sessionId: 'sess-1', generation: 1, roleId: 'role-a' };
    const scopeA2 = { sessionId: 'sess-1', generation: 2, roleId: 'role-a' };
    const scopeB1 = { sessionId: 'sess-1', generation: 1, roleId: 'role-b' };
    const scopeOtherSession = { sessionId: 'sess-2', generation: 1, roleId: 'role-a' };

    clipboard.write(scopeA1, {
      kind: 'reader-capture',
      imageDataUri: 'data:image/jpeg;base64,AAA',
      sourcePage: 2,
      sourceRoleId: 'role-a',
      sourceLabel: '角色本 第 2 页',
    });
    expect(clipboard.read(scopeA1)?.sourcePage).toBe(2);
    expect(clipboard.read(scopeA2)).toBeNull();
    expect(clipboard.read(scopeB1)).toBeNull();
    expect(clipboard.read(scopeOtherSession)).toBeNull();

    // 换角/换代/断线自动清空
    clipboard.setScope(scopeB1);
    expect(clipboard.read(scopeA1)).toBeNull();
    expect(clipboard.read(scopeB1)).toBeNull();

    // 共享黑板待贴队列投递钩子与跨局隔离
    sharedQueue.enqueue(scopeA1, {
      kind: 'reader-capture',
      imageDataUri: 'data:image/jpeg;base64,BBB',
      sourcePage: 3,
      sourceRoleId: 'role-a',
      sourceLabel: '角色本 第 3 页',
    });
    expect(delivered).toEqual(['角色本 第 3 页']);
    expect(sharedQueue.list(scopeA1)).toHaveLength(1);
    expect(sharedQueue.list(scopeA2)).toHaveLength(0);
    sharedQueue.clear();
    expect(sharedQueue.list(scopeA1)).toHaveLength(0);
  });

  test('旧侧边文字笔记无损迁移到个人黑板，与第 1 批卡片/消息笔记共用单一 ReaderNotes 数据源', async () => {
    const notes = new ReaderNotes();
    await notes.bind('sess-1', 'role-a', 'dev-1', 1);

    // 模拟旧版文字笔记（无 boardX/boardY）
    notes.seedEntries([
      { id: 'legacy-3', page: 3, text: '钟楼三楼钥匙遗失', createdAt: '09:30' },
      { id: 'legacy-1', page: 1, text: '昨晚八点停电五分钟', createdAt: '09:10' },
    ]);
    // 第 1 批入口写入同一份 ReaderNotes
    notes.addCardNote('card-1', '凶器上有泥渍', { roleId: 'role-a' });
    notes.addMessageNote({ quote: '我当时在走廊', speakerName: '林栖', sourceChannel: 'talk' });

    const laidOut = resolveBoardEntriesWithLayout(notes.entries);
    expect(laidOut).toHaveLength(4);
    const l1 = laidOut.find((item) => item.entry.id === 'legacy-1')!;
    const l3 = laidOut.find((item) => item.entry.id === 'legacy-3')!;
    expect(l1.frame.y).toBeLessThan(l3.frame.y);
    expect(l1.entry.text).toBe('昨晚八点停电五分钟');
    expect(l3.entry.text).toBe('钟楼三楼钥匙遗失');
    expect(notes.entriesForCard('card-1')).toHaveLength(1);
  });

  test('画布统一撤销栈、贴图绑笔（挪动一起走、删图只带走自己的笔）与角色本 PDF 笔迹隔离', async () => {
    const notes = new ReaderNotes();
    const board = new PersonalBoardStore(notes);
    await notes.bind('sess-1', 'role-a', 'dev-1', 1);
    await board.bind('sess-1', 'role-a', 1);

    // 贴一张截图贴图在 (100, 100, 240, 140)
    const sticker = board.pasteSticker({
      page: 2,
      imageDataUri: 'data:image/jpeg;base64,CCC',
      x: 100,
      y: 100,
      width: 240,
      height: 140,
    })!;
    expect(sticker).not.toBeNull();
    expect(notes.entries).toHaveLength(1);

    // 1) 整笔落在贴图内 -> 自动绑定到贴图
    const boundStroke = board.commitStroke({
      color: '#edd19a',
      width: 2.6,
      points: [
        { x: 120, y: 120 },
        { x: 200, y: 180 },
      ],
    })!;
    expect(boundStroke.boundEntryId).toBe(sticker.id);
    expect(isStrokeFullyInsideRect(boundStroke, { x: 100, y: 100, width: 240, height: 140 })).toBe(true);

    // 2) 跨出贴图外的笔画 -> 不绑定
    const outsideStroke = board.commitStroke({
      color: '#f4f1e6',
      width: 2.6,
      points: [
        { x: 120, y: 120 },
        { x: 420, y: 300 },
      ],
    })!;
    expect(outsideStroke.boundEntryId).toBeNull();

    // 3) 模拟贴图上他人笔画（用于验证删图只带走自己的笔画）
    const otherRoleStroke = board.commitStroke({
      color: '#ff8a7a',
      width: 2.6,
      points: [
        { x: 140, y: 140 },
        { x: 180, y: 160 },
      ],
      authorRoleId: 'role-other',
    })!;
    expect(otherRoleStroke.boundEntryId).toBe(sticker.id);

    // 挪动贴图 (+50, +30) -> 绑定笔画一起走，未绑定笔画不动
    expect(board.moveEntry(sticker.id, 150, 130)).toBe(true);
    const movedBound = board.strokes.find((s) => s.id === boundStroke.id)!;
    const unmovedOutside = board.strokes.find((s) => s.id === outsideStroke.id)!;
    expect(movedBound.points[0]).toEqual({ x: 170, y: 150 });
    expect(unmovedOutside.points[0]).toEqual({ x: 120, y: 120 });

    // 删除贴图 -> 只带走自己的绑定笔画，他人笔画与未绑定笔画留在原地
    expect(board.deleteEntry(sticker.id)).toBe(true);
    expect(notes.entries).toHaveLength(0);
    expect(board.strokes.some((s) => s.id === boundStroke.id)).toBe(false);
    expect(board.strokes.some((s) => s.id === otherRoleStroke.id)).toBe(true);
    expect(board.strokes.some((s) => s.id === outsideStroke.id)).toBe(true);

    // 一步撤销删图 -> 贴图与自己的绑定笔画一起回来
    expect(board.undo()).toBe(true);
    expect(notes.entries).toHaveLength(1);
    expect(board.strokes.some((s) => s.id === boundStroke.id)).toBe(true);

    // 再撤销挪图 -> 坐标与绑定笔画一起回到原位
    expect(board.undo()).toBe(true);
    expect(board.strokes.find((s) => s.id === boundStroke.id)!.points[0]).toEqual({ x: 120, y: 120 });

    // 个人黑板笔画绝不污染角色本 committedStrokesFor（导出 PDF 不含个人黑板）
    expect(notes.committedStrokesFor(2)).toHaveLength(0);

    // 切代/切角后个人黑板立即隔离清空
    await board.bind('sess-1', 'role-a', 2);
    expect(board.strokes).toHaveLength(0);
    expect(board.canUndo).toBe(false);
  });

  test('出处跳回权限校验：角色不符或未拆封页温和拦截，本人已拆封页允许跳转', () => {
    const mismatch = validateSourceJumpBack({
      entry: { page: 2, sourceRoleId: 'role-other' },
      currentRoleId: 'role-me',
      openedPages: 3,
      totalPages: 5,
    });
    expect(mismatch.allowed).toBe(false);
    expect(mismatch.reason).toBe('role-mismatch');

    const locked = validateSourceJumpBack({
      entry: { page: 4, sourceRoleId: 'role-me' },
      currentRoleId: 'role-me',
      openedPages: 3,
      totalPages: 5,
    });
    expect(locked.allowed).toBe(false);
    expect(locked.reason).toBe('page-locked');

    const ok = validateSourceJumpBack({
      entry: { page: 2, sourceRoleId: 'role-me' },
      currentRoleId: 'role-me',
      openedPages: 3,
      totalPages: 5,
    });
    expect(ok.allowed).toBe(true);
  });

  test('读本截取合成在 Web/测试环境稳定产出带出处小图', async () => {
    const res = await captureReaderPageRegion({
      sessionKey: 'sess-1',
      roleKey: 'role-a',
      sourcePage: 2,
      displayPage: 2,
      cropRect: { x: 0.1, y: 0.2, width: 0.6, height: 0.3 },
      strokes: [{ tool: 'pen', color: '#c0392b', width: 0.005, points: [{ x: 0.2, y: 0.3 }, { x: 0.5, y: 0.35 }] }],
    });
    expect(res.sourceLabel).toBe('角色本 第 2 页');
    expect(res.imageDataUri.startsWith('data:image/')).toBe(true);
    expect(res.width).toBeGreaterThan(0);
    expect(res.height).toBeGreaterThan(0);
  });

  test('ReaderView 截取 5 项菜单、个人黑板 50/50 并排、跨页收起/恢复、按页列表/本页过滤与放大左半边限制', withDom(async (container, root) => {
    const onCaptureAction = jest.fn();
    const onChangeLayout = jest.fn();
    const onChangeOpen = jest.fn();
    const onJumpToSource = jest.fn();

    const makeBoardConfig = (open: boolean): PersonalBoardReaderConfig => ({
      open,
      onChangeOpen,
      entries: [
        { id: 'e-p2', page: 2, text: '二页关键线索', sourceLabel: '角色本 第 2 页', sourceRoleId: 'role-a', createdAt: '09:15' },
        { id: 'e-p3', page: 3, text: '三页不在场证明', sourceLabel: '角色本 第 3 页', sourceRoleId: 'role-a', createdAt: '09:20' },
      ],
      strokes: [],
      canUndo: false,
      canRedo: false,
      hasClipboardItem: true,
      onAddTextBox: jest.fn(),
      onCommitStroke: jest.fn(),
      onEraseAt: jest.fn(),
      onMoveEntry: jest.fn(),
      onUpdateEntryText: jest.fn(),
      onDeleteEntry: jest.fn(),
      onUndo: jest.fn(),
      onRedo: jest.fn(),
      onClearBoard: jest.fn(),
      onPasteFromClipboard: jest.fn(),
      onJumpToSource,
    });

    // 1. 跨页状态下打开截取与个人黑板
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView
            {...makeReaderProps({
              layout: 'two',
              onChangeLayout,
              personalBoard: makeBoardConfig(false),
              readerCapture: { onAction: onCaptureAction },
            })}
          />
        </V2Provider>,
      );
    });

    // 顶栏单一截取按钮
    const captureBtn = container.querySelector('[data-testid="reader-capture-btn"]') as HTMLButtonElement;
    expect(captureBtn).not.toBeNull();
    await act(async () => {
      captureBtn.click();
    });

    const menu = container.querySelector('[data-testid="reader-capture-menu"]');
    expect(menu).not.toBeNull();
    expect(menu?.textContent).toContain('复制');
    expect(menu?.textContent).toContain('贴到我的');
    expect(menu?.textContent).toContain('贴到共享');
    expect(menu?.textContent).toContain('问主持人');
    expect(menu?.textContent).toContain('记笔记');
    expect(menu?.textContent).not.toMatch(/[✓→←›]/);

    // 点击「问主持人」
    await act(async () => {
      (container.querySelector('[data-testid="reader-capture-action-ask-host"]') as HTMLButtonElement).click();
    });
    expect(onCaptureAction).toHaveBeenCalledWith('ask-host', expect.any(Object), 2);
    expect(container.querySelector('[data-testid="reader-capture-overlay"]')).toBeNull();

    // 2. 跨页模式下点个人黑板 -> 自动收成单页 ('orig')
    await act(async () => {
      (container.querySelector('[data-testid="reader-notes-btn"]') as HTMLButtonElement).click();
    });
    expect(onChangeLayout).toHaveBeenCalledWith('orig');
    expect(onChangeOpen).toHaveBeenCalledWith(true);

    // 3. 渲染个人黑板已打开（横屏 50/50 并排）
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView
            {...makeReaderProps({
              layout: 'orig',
              onChangeLayout,
              zoomIndex: 2,
              personalBoard: makeBoardConfig(true),
              readerCapture: { onAction: onCaptureAction },
            })}
          />
        </V2Provider>,
      );
    });

    const leftPaneStyle = JSON.parse(container.querySelector('[data-testid="reader-split-left"]')!.getAttribute('data-style')!);
    const boardStyle = JSON.parse(container.querySelector('[data-testid="reader-personal-board-container"]')!.getAttribute('data-style')!);
    expect(leftPaneStyle.width).toBe(590);
    expect(boardStyle.width).toBe(590);

    // 放大限制在左半边且无点空白关闭按钮
    const zoomOverlayStyle = JSON.parse(container.querySelector('[data-testid="reader-zoom-overlay"]')!.getAttribute('data-style')!);
    expect(zoomOverlayStyle.width).toBe(590);
    expect(container.querySelector('[data-testid="zoom-backdrop-close"]')).toBeNull();
    expect(container.querySelector('[data-testid="zoom-divider-close-btn"]')).not.toBeNull();

    // 4. 「本页」开关使画布非当前页条目变淡，切到「按页列表」只列本页
    await act(async () => {
      (container.querySelector('[data-testid="personal-board-page-only-toggle"]') as HTMLButtonElement).click();
    });
    const p3Style = JSON.parse(container.querySelector('[data-testid="board-item-e-p3"]')!.getAttribute('data-style')!);
    expect(p3Style.opacity).toBeCloseTo(0.22);

    await act(async () => {
      (container.querySelector('[data-testid="personal-board-view-toggle"]') as HTMLButtonElement).click();
    });
    expect(container.querySelector('[data-testid="personal-board-page-list"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="personal-board-list-item-e-p2"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="personal-board-list-item-e-p3"]')).toBeNull();

    // 点击「跳回」触发出处跳回回调
    await act(async () => {
      (container.querySelector('[data-testid="personal-board-list-jump-e-p2"]') as HTMLButtonElement).click();
    });
    expect(onJumpToSource).toHaveBeenCalledWith(expect.objectContaining({ id: 'e-p2', page: 2 }));

    // 5. 关闭个人黑板 -> 不得自动切回跨页（R-01 / SH-01 / K-01）
    onChangeLayout.mockClear();
    await act(async () => {
      (container.querySelector('[data-testid="personal-board-close-btn"]') as HTMLButtonElement).click();
    });
    expect(onChangeLayout).not.toHaveBeenCalledWith('two');
    expect(onChangeOpen).toHaveBeenCalledWith(false);

    // 6. 竖屏下个人黑板从右侧固定宽度覆盖滑出，左侧读本不挪动
    mockWin = { width: 768, height: 1024 };
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView
            {...makeReaderProps({
              layout: 'orig',
              personalBoard: makeBoardConfig(true),
            })}
          />
        </V2Provider>,
      );
    });
    const portraitLeftStyle = JSON.parse(container.querySelector('[data-testid="reader-split-left"]')!.getAttribute('data-style')!);
    expect(portraitLeftStyle.width).toBeUndefined();
    const portraitBoardStyle = JSON.parse(container.querySelector('[data-testid="reader-personal-board-container"]')!.getAttribute('data-style')!);
    expect(portraitBoardStyle.width).toBeGreaterThanOrEqual(320);
    expect(portraitBoardStyle.width).toBeLessThan(768);
    // Strictly below Frame chrome (zIndex: 20) so bottom nav & top-right capsule stay visible and clickable
    expect(portraitBoardStyle.zIndex).toBeGreaterThanOrEqual(10);
    expect(portraitBoardStyle.zIndex).toBeLessThan(20);
  }));

  test('ReaderPort + ReaderScreen 真实入口：横屏个人黑板打开时读本收缩左半边无侧页露出，全屏放大锁在左半边且禁用点空白关闭', withDom(async (container, root) => {
    mockWin = { width: 1180, height: 820 };
    mockPlatformOS = 'web';
    mockNativeBoardAvailable = false;
    mockNativePencilKitAvailable = false;

    const notes = new ReaderNotes();
    const personalBoard = new PersonalBoardStore(notes);
    const appClipboard = new AppClipboard();
    const listeners = new Set<() => void>();

    mockApp = {
      sessionId: 'sess-real-1',
      serverAddress: 'http://127.0.0.1:4310',
      boardIsolationScope: 'http://127.0.0.1:4310|sess-real-1|role-a',
      pencilSessionKey: 'sess-real-1',
      pencilRoleKey: 'role-a',
      online: true,
      connectionHealth: 'good',
      isAdmin: false,
      night: false,
      networkImageVersion: 'v1',
      taskIdentityEpoch: 1,
      readerAuthorizationPending: false,
      myRoleId: 'role-a',
      myRole: { roleId: 'role-a', displayName: '林医生', seatImage: null },
      catalog: {
        storyTitle: '测试剧本',
        mine: 'role-a',
        roles: [{ roleId: 'role-a', displayName: '林医生', seatImage: null }],
      },
      ui: { phaseIndex: 1, phaseTitle: '第一幕', readerLayout: 'orig', readerPage: 1 },
      rolePageCount: 4,
      handbookPageCount: 0,
      truthPageCount: 0,
      truthUnlocked: false,
      hasNewCards: false,
      unreadTalk: false,
      unreadWhisper: false,
      personalBoardOpen: true,
      pencilToolPickerVisible: false,
      fingerWriting: false,
      readerNotes: notes,
      personalBoard,
      appClipboard,
      sharedBoardQueue: new SharedBoardPendingQueue(),
      readerCache: { dataUri: () => null, fileUrl: () => null },
      api: {
        device: 'dev-1',
        secret: 'sec-1',
        get: jest.fn(),
        imageSource: (path: string) => ({ uri: `http://127.0.0.1:4310${path}` }),
      },
      pageAvailable: () => true,
      subscribe: (fn: () => void) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      notify: () => listeners.forEach((fn) => fn()),
      setPersonalBoardOpen: (open: boolean) => {
        mockApp.personalBoardOpen = open;
        mockApp.notify();
      },
      setPencilToolPickerVisible: jest.fn(),
      setFingerWriting: jest.fn(),
      setViewingTruthInHandbook: jest.fn(),
      select: jest.fn(),
      refreshNow: jest.fn(async () => {}),
      release: jest.fn(async () => {}),
      setReleasedNotice: jest.fn(),
      maxAccessiblePage: () => 4,
      isPageSealed: () => false,
      isPageUnsealed: () => true,
      unsealPage: jest.fn(async () => {}),
      recordPageVisit: jest.fn(),
      setReaderLayout: jest.fn((layout: string) => {
        mockApp.ui.readerLayout = layout;
        mockApp.notify();
      }),
    };

    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderScreen mode="role" />
        </V2Provider>,
      );
    });

    const trioStage = container.querySelector('[data-testid="reader-trio-stage"]');
    expect(trioStage).not.toBeNull();
    const trioStyle = JSON.parse(trioStage!.getAttribute('data-style')!);
    expect(trioStyle.width).toBe(590);
    // 并排模式下只渲染当前中心页，不露出左右相邻侧页
    const renderedPages = container.querySelectorAll('[data-testid^="reader-page-"]');
    expect(renderedPages.length).toBeLessThanOrEqual(1);

    // 打开全屏放大查看器并检查左半边约束与关闭/截取按钮
    const zoomBtn = container.querySelector('[data-testid="reader-zoom-btn"]') as HTMLButtonElement | null;
    if (zoomBtn) {
      await act(async () => {
        zoomBtn.click();
      });
      const fsClose = container.querySelector('[data-testid="fs-close-btn"]');
      const fsCapture = container.querySelector('[data-testid="fs-capture-btn"]');
      expect(fsClose).not.toBeNull();
      expect(fsCapture).not.toBeNull();
      // 个人黑板打开时，禁止点空白关闭（不渲染 margin 关闭热区）
      expect(container.querySelector('[data-testid="fs-margin-top"]')).toBeNull();
      expect(container.querySelector('[data-testid="fs-margin-bottom"]')).toBeNull();
    }
  }));

  test('ReaderPort useSyncExternalStore revision 快照：连续 2 次移动条目、编辑第 2 个文本框、连续 2 次撤销均实时触发 DOM 更新', withDom(async (container, root) => {
    mockWin = { width: 1180, height: 820 };
    mockPlatformOS = 'web';
    mockNativeBoardAvailable = false;

    const notes = new ReaderNotes();
    await notes.bind('sess-rev-1', 'role-a', 'dev-1', 1);
    const personalBoard = new PersonalBoardStore(notes);
    await personalBoard.bind('sess-rev-1', 'role-a', 1);
    const appClipboard = new AppClipboard();
    const e1 = personalBoard.addTextBox({ text: '第一条线索', page: 2, x: 40, y: 60 })!;
    const e2 = personalBoard.addTextBox({ text: '第二条线索', page: 2, x: 100, y: 200 })!;

    mockApp = {
      sessionId: 'sess-rev-1',
      serverAddress: 'http://127.0.0.1:4310',
      boardIsolationScope: 'http://127.0.0.1:4310|sess-rev-1|role-a',
      pencilSessionKey: 'sess-rev-1',
      pencilRoleKey: 'role-a',
      online: true,
      connectionHealth: 'good',
      isAdmin: false,
      networkImageVersion: 'v1',
      taskIdentityEpoch: 1,
      readerAuthorizationPending: false,
      myRoleId: 'role-a',
      myRole: { roleId: 'role-a', displayName: '林医生', seatImage: null },
      catalog: { storyTitle: '测试剧本', mine: 'role-a', roles: [{ roleId: 'role-a', displayName: '林医生', seatImage: null }] },
      ui: { phaseIndex: 1, phaseTitle: '第一幕' },
      handbookPageCount: 0,
      truthPageCount: 0,
      truthUnlocked: false,
      hasNewCards: false,
      unreadTalk: false,
      unreadWhisper: false,
      personalBoardOpen: true,
      pencilToolPickerVisible: false,
      fingerWriting: false,
      readerNotes: notes,
      personalBoard,
      appClipboard,
      sharedBoardQueue: new SharedBoardPendingQueue(),
      readerCache: { dataUri: () => null, fileUrl: () => null },
      api: null,
      pageAvailable: () => true,
      setPersonalBoardOpen: jest.fn(),
      setPencilToolPickerVisible: jest.fn(),
      setFingerWriting: jest.fn(),
      setViewingTruthInHandbook: jest.fn(),
      select: jest.fn(),
      refreshNow: jest.fn(async () => {}),
      release: jest.fn(async () => {}),
      setReleasedNotice: jest.fn(),
    };

    const binding = {
      pageKind: 'role' as const,
      stage: <div data-testid="mock-stage" />,
      displayPage: 2,
      pageCount: 4,
      cover: null,
      hasCover: true,
      onNavigate: jest.fn(),
      onUnseal: jest.fn(),
      jumpOpen: false,
      onJump: jest.fn(),
      penOpen: false,
      onPen: jest.fn(),
      onSpread: jest.fn(),
      tip: null,
      dismiss: jest.fn(),
    };

    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderPort
            pages={binding}
            openPdf={jest.fn()}
            pdf={{
              visible: false,
              stage: 'pick',
              totalPages: 4,
              openedPages: 4,
              progress: 0,
              error: null,
              onExportAll: jest.fn(),
              onShare: jest.fn(),
              onRetry: jest.fn(),
              onClose: jest.fn(),
            }}
            justReconnected={false}
            onDevices={jest.fn()}
          />
        </V2Provider>,
      );
    });

    // 连续 2 次 moveEntry：条目数未变，但 DOM 坐标实时更新
    await act(async () => {
      personalBoard.moveEntry(e1.id, 180, 220);
    });
    let card1Style = JSON.parse(container.querySelector(`[data-testid="board-item-${e1.id}"]`)!.getAttribute('data-style')!);
    expect(card1Style.left).toBe(180);
    expect(card1Style.top).toBe(220);

    await act(async () => {
      personalBoard.moveEntry(e1.id, 310, 350);
    });
    card1Style = JSON.parse(container.querySelector(`[data-testid="board-item-${e1.id}"]`)!.getAttribute('data-style')!);
    expect(card1Style.left).toBe(310);
    expect(card1Style.top).toBe(350);

    // 编辑第 2 个文本框（原快照仅看 entries[0] 会漏掉），DOM 必须实时更新
    await act(async () => {
      personalBoard.updateEntryText(e2.id, '第二条线索-已修正');
    });
    expect(container.querySelector(`[data-testid="board-item-${e2.id}"]`)!.textContent).toContain('第二条线索-已修正');

    // 连续 2 次撤销：先撤销文本编辑，再撤销第二次移动
    await act(async () => {
      (container.querySelector('[data-testid="personal-board-undo-btn"]') as HTMLButtonElement).click();
    });
    expect(container.querySelector(`[data-testid="board-item-${e2.id}"]`)!.textContent).toContain('第二条线索');
    expect(container.querySelector(`[data-testid="board-item-${e2.id}"]`)!.textContent).not.toContain('已修正');

    await act(async () => {
      (container.querySelector('[data-testid="personal-board-undo-btn"]') as HTMLButtonElement).click();
    });
    card1Style = JSON.parse(container.querySelector(`[data-testid="board-item-${e1.id}"]`)!.getAttribute('data-style')!);
    expect(card1Style.left).toBe(180);
    expect(card1Style.top).toBe(220);
  }));

  test('跨页模式下经 personalBoardOpen 外部打开自动收单页并关闭恢复；「记笔记」进入个人黑板撤销栈；iOS 截取透传原图 base64', withDom(async (container, root) => {
    mockWin = { width: 1180, height: 820 };
    const onChangeLayout = jest.fn();
    const makeCfg = (open: boolean): PersonalBoardReaderConfig => ({
      open,
      onChangeOpen: jest.fn(),
      entries: [],
      strokes: [],
      canUndo: false,
      canRedo: false,
      hasClipboardItem: false,
      onAddTextBox: jest.fn(),
      onCommitStroke: jest.fn(),
      onEraseAt: jest.fn(),
      onMoveEntry: jest.fn(),
      onUpdateEntryText: jest.fn(),
      onDeleteEntry: jest.fn(),
      onUndo: jest.fn(),
      onRedo: jest.fn(),
      onClearBoard: jest.fn(),
      onPasteFromClipboard: jest.fn(),
      onJumpToSource: jest.fn(),
    });

    // 1. 初始 layout='two', open=false
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView {...makeReaderProps({ layout: 'two', onChangeLayout, personalBoard: makeCfg(false) })} />
        </V2Provider>,
      );
    });
    expect(onChangeLayout).not.toHaveBeenCalled();

    // 模拟「贴到我的」直接把 personalBoardOpen 置为 true（不经过个人黑板按钮）
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView {...makeReaderProps({ layout: 'two', onChangeLayout, personalBoard: makeCfg(true) })} />
        </V2Provider>,
      );
    });
    expect(onChangeLayout).toHaveBeenCalledWith('orig');

    // 再把 personalBoardOpen 置回 false -> 不得自动切回跨页（R-01 / SH-01 / K-01）
    onChangeLayout.mockClear();
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView {...makeReaderProps({ layout: 'orig', onChangeLayout, personalBoard: makeCfg(false) })} />
        </V2Provider>,
      );
    });
    expect(onChangeLayout).not.toHaveBeenCalledWith('two');

    // 2. 「记笔记」与 iOS 原图 sourceBase64 透传
    mockPlatformOS = 'ios';
    mockNativePencilKitAvailable = true;
    mockPencilKitBridge.renderRolePdfPageCropped.mockClear();

    const notes = new ReaderNotes();
    await notes.bind('sess-ios-1', 'role-a', 'dev-1', 1);
    const personalBoard = new PersonalBoardStore(notes);
    await personalBoard.bind('sess-ios-1', 'role-a', 1);
    const appClipboard = new AppClipboard();
    const fakeApp = {
      pencilSessionKey: 'sess-ios-1',
      pencilRoleKey: 'role-a',
      boardIsolationScope: 'http://host|sess-ios-1|role-a',
      myRoleId: 'role-a',
      catalog: { mine: 'role-a' },
      ui: { phaseTitle: '第一幕' },
      online: true,
      networkImageVersion: 'v1',
      readerNotes: notes,
      personalBoard,
      appClipboard,
      sharedBoardQueue: new SharedBoardPendingQueue(),
      readerCache: {
        dataUri: (path: string) => (path === '/tablet/role/source/2' ? 'data:image/jpeg;base64,QUJDREVGRw==' : null),
        fileUrl: () => null,
      },
      api: null,
      setPersonalBoardOpen: jest.fn(),
      select: jest.fn(),
    } as any;

    await executeReaderCaptureAction(fakeApp, {
      action: 'note',
      cropRect: { x: 0.1, y: 0.2, width: 0.5, height: 0.4 },
      displayPage: 2,
      sourcePage: 2,
    });

    expect(mockPencilKitBridge.renderRolePdfPageCropped).toHaveBeenCalledWith(
      'sess-ios-1',
      'role-a',
      2,
      'QUJDREVGRw==',
      { x: 0.1, y: 0.2, width: 0.5, height: 0.4 },
      480,
    );
    expect(notes.entries).toHaveLength(1);
    expect(personalBoard.canUndo).toBe(true);
    expect(personalBoard.undo()).toBe(true);
    expect(notes.entries).toHaveLength(0);

    mockPlatformOS = 'web';
    mockNativePencilKitAvailable = false;
  }));

  test('PersonalBoardCanvas iOS 原生桥接闭环：接收 onDrawingCommitted 同步笔迹并绑定贴图，调用 applyStrokes / syncUndoState / clearCanvas / scrollToPoint', withDom(async (container, root) => {
    mockPlatformOS = 'ios';
    mockNativeBoardAvailable = true;
    lastNativeBoardProps = null;
    mockBoardCanvasBridge.applyStrokes.mockClear();
    mockBoardCanvasBridge.clearCanvas.mockClear();
    mockBoardCanvasBridge.syncUndoState.mockClear();
    mockBoardCanvasBridge.scrollToPoint.mockClear();

    const notes = new ReaderNotes();
    await notes.bind('sess-native-1', 'role-a', 'dev-1', 1);
    const personalBoard = new PersonalBoardStore(notes);
    await personalBoard.bind('sess-native-1', 'role-a', 1);
    const sticker = personalBoard.pasteSticker({
      imageDataUri: 'data:image/png;base64,AAA',
      page: 2,
      sourceLabel: '角色本 第 2 页',
      x: 100,
      y: 120,
      width: 240,
      height: 160,
    })!;

    const renderNativeCanvas = async (focusedEntryId?: string | null) => {
      await act(async () => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <PersonalBoardCanvas
              entries={notes.entries}
              strokes={personalBoard.strokes}
              currentPageNum={2}
              onlyCurrentPage={false}
              toolMode="pen"
              penColor="#c0392b"
              canUndo={personalBoard.canUndo}
              canRedo={personalBoard.canRedo}
              hasClipboardItem={false}
              focusedEntryId={focusedEntryId}
              onCommitStroke={jest.fn()}
              onSyncNativeStrokes={(strokes) => personalBoard.syncFromNativeStrokes(strokes)}
              onEraseAt={jest.fn()}
              onMoveEntry={(id, x, y) => personalBoard.moveEntry(id, x, y)}
              onUpdateEntryText={(id, text) => personalBoard.updateEntryText(id, text)}
              onDeleteEntry={(id) => personalBoard.deleteEntry(id)}
              onJumpToSource={jest.fn()}
              onPasteAt={jest.fn()}
            />
          </V2Provider>,
        );
      });
    };

    await renderNativeCanvas(sticker.id);
    expect(container.querySelector('[data-testid="mock-native-board-canvas"]')).not.toBeNull();
    expect(lastNativeBoardProps).not.toBeNull();
    expect(mockBoardCanvasBridge.syncUndoState).toHaveBeenCalledWith('personal', true, false);
    expect(mockBoardCanvasBridge.scrollToPoint).toHaveBeenCalledWith('personal', 100, 120);

    // 模拟原生 PKCanvasView 提交一笔完全落在贴图内部的笔迹（真实 Swift LocalDmBoardColorDTO {r,g,b,a} + id="pk-0"）
    mockBoardCanvasBridge.applyStrokes.mockClear();
    mockBoardCanvasBridge.clearCanvas.mockClear();
    const initialApplyCalls = mockBoardCanvasBridge.applyStrokes.mock.calls.length;
    await act(async () => {
      lastNativeBoardProps!.onDrawingCommitted({
        nativeEvent: {
          json: JSON.stringify({
            version: 1,
            strokes: [
              {
                id: 'pk-0',
                inkType: 'pen',
                color: { r: 192 / 255, g: 57 / 255, b: 43 / 255, a: 1 },
                boundEntryId: null,
                authorRoleId: null,
                points: [
                  {
                    x: 140,
                    y: 160,
                    timeOffset: 0,
                    width: 3,
                    height: 3,
                    opacity: 1,
                    force: 0.72,
                    azimuth: 0.3,
                    altitude: 1.1,
                  },
                  {
                    x: 220,
                    y: 200,
                    timeOffset: 0.016,
                    width: 3,
                    height: 3,
                    opacity: 1,
                    force: 0.85,
                    azimuth: 0.35,
                    altitude: 1.05,
                  },
                ],
              },
            ],
          }),
        },
      });
    });

    // PersonalBoardStore 入库并分配新 id（bs-...）与 boundEntryId/authorRoleId
    expect(personalBoard.strokes).toHaveLength(1);
    const committed = personalBoard.strokes[0]!;
    expect(committed.id).toMatch(/^bs-/);
    expect(committed.color).toBe('#c0392b');
    expect(committed.boundEntryId).toBe(sticker.id);
    expect(committed.authorRoleId).toBe('role-a');

    // 纯渲染签名忽略 id / boundEntryId / authorRoleId
    expect(
      computeBoardStrokesRenderSignature([
        { ...committed, id: 'pk-0', boundEntryId: null, authorRoleId: null },
      ]),
    ).toBe(computeBoardStrokesRenderSignature([committed]));

    // 专门防回环断言：状态更新触发重新渲染后，applyStrokes 调用次数绝不增加
    await renderNativeCanvas(null);
    expect(mockBoardCanvasBridge.applyStrokes).toHaveBeenCalledTimes(initialApplyCalls);
    expect(mockBoardCanvasBridge.clearCanvas).not.toHaveBeenCalled();

    // 挪动贴图带动绑定笔迹平移 -> 真正发生画布内容变化，applyStrokes 才被调用
    await act(async () => {
      personalBoard.moveEntry(sticker.id, 160, 180);
    });
    await renderNativeCanvas(null);
    expect(mockBoardCanvasBridge.applyStrokes).toHaveBeenCalledTimes(initialApplyCalls + 1);
    expect(mockBoardCanvasBridge.applyStrokes).toHaveBeenLastCalledWith('personal', expect.any(String));

    // 执行撤销挪图 -> 绑定笔迹坐标恢复，applyStrokes 再次被调用
    await act(async () => {
      personalBoard.undo();
    });
    await renderNativeCanvas(null);
    expect(mockBoardCanvasBridge.applyStrokes).toHaveBeenCalledTimes(initialApplyCalls + 2);

    // 清空画板 -> 应调用 Native clearCanvas
    mockBoardCanvasBridge.clearCanvas.mockClear();
    await act(async () => {
      personalBoard.clearBoard();
    });
    await renderNativeCanvas(null);
    expect(mockBoardCanvasBridge.clearCanvas).toHaveBeenCalledTimes(1);

    // iOS 启用原生 PKToolPicker 时，PersonalBoardPanel 底部工具条收起 JS 备用按钮，仅保留提示与清空
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <PersonalBoardPanel
            entries={notes.entries}
            strokes={personalBoard.strokes}
            currentPageNum={2}
            canUndo={personalBoard.canUndo}
            canRedo={personalBoard.canRedo}
            hasClipboardItem={false}
            showToolPicker
            onAddTextBox={jest.fn()}
            onCommitStroke={jest.fn()}
            onSyncNativeStrokes={(strokes) => personalBoard.syncFromNativeStrokes(strokes)}
            onEraseAt={jest.fn()}
            onMoveEntry={jest.fn()}
            onUpdateEntryText={jest.fn()}
            onDeleteEntry={jest.fn()}
            onUndo={jest.fn()}
            onRedo={jest.fn()}
            onClearBoard={jest.fn()}
            onPasteFromClipboard={jest.fn()}
            onJumpToSource={jest.fn()}
            onClose={jest.fn()}
          />
        </V2Provider>,
      );
    });
    expect(container.querySelector('[data-testid="personal-board-native-hint"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="personal-board-clear-btn"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="personal-board-tool-scroll"]')).toBeNull();
    expect(container.querySelector('[data-testid="personal-board-tool-pen"]')).toBeNull();
    expect(container.querySelector('[data-testid="personal-board-tool-eraser"]')).toBeNull();
    expect(container.querySelector('[data-testid="personal-board-color-f4ece1"]')).toBeNull();

    mockPlatformOS = 'web';
    mockNativeBoardAvailable = false;
  }));

  test('syncFromNativeStrokes：数量不变坐标整体平移（套索挪动）时落盘为新坐标且可撤销回原坐标', async () => {
    mockStorage.clear();
    const notes = new ReaderNotes();
    await notes.bind('sess-lasso-1', 'role-a', 'dev-1', 2);
    const personalBoard = new PersonalBoardStore(notes);
    await personalBoard.bind('sess-lasso-1', 'role-a', 2);

    const original = personalBoard.commitStroke({
      color: '#c0392b',
      width: 3,
      points: [
        { x: 100, y: 120 },
        { x: 180, y: 160 },
      ],
    })!;
    expect(personalBoard.strokes).toHaveLength(1);

    const movedPoints = [
      { x: 240, y: 260 },
      { x: 320, y: 300 },
    ];
    const changed = personalBoard.syncFromNativeStrokes([
      {
        id: 'pk-moved-0',
        color: '#c0392b',
        width: 3,
        points: movedPoints,
      },
    ]);

    expect(changed).toBe(true);
    expect(personalBoard.strokes).toHaveLength(1);
    expect(personalBoard.strokes[0]!.points[0]).toMatchObject({ x: 240, y: 260 });
    expect(personalBoard.strokes[0]!.points[1]).toMatchObject({ x: 320, y: 300 });

    await personalBoard.flush();
    const reloaded = new PersonalBoardStore(notes);
    await reloaded.bind('sess-lasso-1', 'role-a', 2);
    expect(reloaded.strokes).toHaveLength(1);
    expect(reloaded.strokes[0]!.points[0]).toMatchObject({ x: 240, y: 260 });

    // 单次撤销即回到原坐标
    expect(personalBoard.undo()).toBe(true);
    expect(personalBoard.strokes).toHaveLength(1);
    expect(personalBoard.strokes[0]!.id).toBe(original.id);
    expect(personalBoard.strokes[0]!.points[0]).toMatchObject({ x: 100, y: 120 });
    expect(personalBoard.strokes[0]!.points[1]).toMatchObject({ x: 180, y: 160 });

    // 重做恢复到新坐标
    expect(personalBoard.redo()).toBe(true);
    expect(personalBoard.strokes).toHaveLength(1);
    expect(personalBoard.strokes[0]!.points[0]).toMatchObject({ x: 240, y: 260 });
  });

  test('syncFromNativeStrokes：一笔被像素橡皮拆成两段时原笔画删除、两段新增且不重复', async () => {
    mockStorage.clear();
    const notes = new ReaderNotes();
    await notes.bind('sess-split-1', 'role-a', 'dev-1', 1);
    const personalBoard = new PersonalBoardStore(notes);
    await personalBoard.bind('sess-split-1', 'role-a', 1);

    const original = personalBoard.commitStroke({
      color: '#f4f1e6',
      width: 2.6,
      points: [
        { x: 10, y: 10 },
        { x: 50, y: 10 },
        { x: 90, y: 10 },
      ],
    })!;
    expect(personalBoard.strokes).toHaveLength(1);

    const seg1 = {
      id: 'pk-seg-1',
      color: '#f4f1e6',
      width: 2.6,
      points: [
        { x: 10, y: 10 },
        { x: 35, y: 10 },
      ],
    };
    const seg2 = {
      id: 'pk-seg-2',
      color: '#f4f1e6',
      width: 2.6,
      points: [
        { x: 65, y: 10 },
        { x: 90, y: 10 },
      ],
    };

    const changed = personalBoard.syncFromNativeStrokes([seg1, seg2]);
    expect(changed).toBe(true);
    expect(personalBoard.strokes).toHaveLength(2);
    expect(personalBoard.strokes.some((s) => s.id === original.id)).toBe(false);
    expect(personalBoard.strokes.map((s) => s.points[0]!.x).sort((a, b) => a - b)).toEqual([10, 65]);

    // 一次撤销恢复原单笔
    expect(personalBoard.undo()).toBe(true);
    expect(personalBoard.strokes).toHaveLength(1);
    expect(personalBoard.strokes[0]!.id).toBe(original.id);
  });

  test('ReaderPort 兜底绑定 effect：未绑定时调用 app.bindReaderNotes() 而非漏传参数的 notes.bind / personalBoard.bind', withDom(async (_container, root) => {
    mockWin = { width: 1180, height: 820 };
    mockPlatformOS = 'web';
    mockNativeBoardAvailable = false;

    const notes = new ReaderNotes();
    const notesBindSpy = jest.spyOn(notes, 'bind');
    const personalBoard = new PersonalBoardStore(notes);
    const boardBindSpy = jest.spyOn(personalBoard, 'bind');
    const bindReaderNotes = jest.fn(async () => {
      await notes.bind('sess-fallback-1', 'role-a', 'dev-9', 3);
      await personalBoard.bind('sess-fallback-1', 'role-a', 3);
    });

    mockApp = {
      sessionId: 'sess-fallback-1',
      serverAddress: 'http://127.0.0.1:4310',
      boardIsolationScope: { sessionId: 'sess-fallback-1', generation: 3, roleId: 'role-a' },
      pencilSessionKey: 'sess-fallback-1',
      pencilRoleKey: 'role-a',
      online: true,
      connectionHealth: 'good',
      isAdmin: false,
      networkImageVersion: 'v1',
      taskIdentityEpoch: 1,
      readerAuthorizationPending: false,
      myRoleId: 'role-a',
      myRole: { roleId: 'role-a', displayName: '林医生', seatImage: null },
      catalog: { storyTitle: '测试剧本', mine: 'role-a', roles: [{ roleId: 'role-a', displayName: '林医生', seatImage: null }] },
      ui: { phaseIndex: 1, phaseTitle: '第一幕' },
      handbookPageCount: 0,
      truthPageCount: 0,
      truthUnlocked: false,
      hasNewCards: false,
      unreadTalk: false,
      unreadWhisper: false,
      personalBoardOpen: false,
      pencilToolPickerVisible: false,
      fingerWriting: false,
      readerNotes: notes,
      personalBoard,
      appClipboard: new AppClipboard(),
      sharedBoardQueue: new SharedBoardPendingQueue(),
      readerCache: { dataUri: () => null, fileUrl: () => null },
      api: null,
      bindReaderNotes,
      pageAvailable: () => true,
      setPersonalBoardOpen: jest.fn(),
      setPencilToolPickerVisible: jest.fn(),
      setFingerWriting: jest.fn(),
      setViewingTruthInHandbook: jest.fn(),
      select: jest.fn(),
      refreshNow: jest.fn(async () => {}),
      release: jest.fn(async () => {}),
      setReleasedNotice: jest.fn(),
    };

    const binding = {
      pageKind: 'role' as const,
      stage: <div data-testid="mock-stage" />,
      displayPage: 2,
      pageCount: 4,
      cover: null,
      hasCover: true,
      onNavigate: jest.fn(),
      onUnseal: jest.fn(),
      jumpOpen: false,
      onJump: jest.fn(),
      penOpen: false,
      onPen: jest.fn(),
      onSpread: jest.fn(),
      tip: null,
      dismiss: jest.fn(),
    };

    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderPort
            pages={binding}
            openPdf={jest.fn()}
            pdf={{
              visible: false,
              stage: 'pick',
              totalPages: 4,
              openedPages: 4,
              progress: 0,
              error: null,
              onExportAll: jest.fn(),
              onShare: jest.fn(),
              onRetry: jest.fn(),
              onClose: jest.fn(),
            }}
            justReconnected={false}
            onDevices={jest.fn()}
          />
        </V2Provider>,
      );
    });

    expect(bindReaderNotes).toHaveBeenCalledTimes(1);
    expect(notesBindSpy).toHaveBeenCalledWith('sess-fallback-1', 'role-a', 'dev-9', 3);
    expect(boardBindSpy).toHaveBeenCalledWith('sess-fallback-1', 'role-a', 3);
  }));
});
