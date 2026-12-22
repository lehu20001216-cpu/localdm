import React, { act } from 'react';
import { AppClipboard } from '../src/data/appClipboard';
import { PersonalBoardStore } from '../src/data/personalBoardStore';
import { ReaderNotes } from '../src/data/readerNotes';
import { SharedBoardPendingQueue } from '../src/data/sharedBoardQueue';
import { SharedBoardStore } from '../src/data/sharedBoardStore';
import { BoardScreen } from '../src/screens/BoardScreen';
import { computeResizedFrame } from '../src/components/BoardTextResizeHandles';
import { BOARD_MAX_ZOOM, BOARD_MIN_ZOOM, clampBoardZoom } from '../src/components/boardConstants';
import { V2Provider } from '../src/v2/theme';

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

let mockApp: any = null;
const mockStorage = new Map<string, string>();

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));
jest.mock('../src/theme/ThemeContext', () => {
  const { NIGHT_PALETTE } = require('../src/theme/tokens');
  return { useTheme: () => NIGHT_PALETTE };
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
      layout: 'fit',
      onChangePaperTone: jest.fn(),
      onChangeFlipMode: jest.fn(),
      onChangeLayout: jest.fn(),
      nightMode: 'off',
      onChangeNightMode: jest.fn(),
    },
  }),
}));
jest.mock('../src/data/storage', () => ({
  getPref: jest.fn(async (key: string) => mockStorage.get(key) ?? null),
  setPref: jest.fn(async (key: string, value: string) => {
    mockStorage.set(key, value);
  }),
  removePref: jest.fn(async (key: string) => {
    mockStorage.delete(key);
  }),
  getAllPrefKeys: jest.fn(async () => Array.from(mockStorage.keys())),
}));
jest.mock('../src/data/nativeBridge', () => ({
  isNativeBoardCanvasAvailable: () => false,
  isNativePencilKitAvailable: () => false,
  BoardCanvasBridge: {
    applyStrokes: jest.fn(async () => true),
    clearCanvas: jest.fn(async () => true),
    syncUndoState: jest.fn(async () => true),
    showRect: jest.fn(async () => true),
  },
}));
jest.mock('expo-modules-core', () => ({
  requireNativeViewManager: () => null,
  requireNativeModule: () => null,
  requireOptionalNativeModule: () => null,
}));
jest.mock('../src/utils/sfx', () => ({ playSfx: jest.fn() }));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
}));
jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('expo-blur', () => ({
  BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-image', () => ({
  Image: Object.assign(() => null, { prefetch: jest.fn(async () => true) }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-gesture-handler', () => {
  const chain = (): unknown => {
    const proxy: unknown = new Proxy({}, { get: () => () => proxy });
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
jest.mock('react-native-reanimated', () => {
  const R = require('react');
  const AnimatedView = ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
    R.createElement('div', { 'data-testid': testID }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: unknown) => C },
    Easing: { bezier: () => ({}), inOut: () => ({}), out: () => ({}), cubic: () => ({}), linear: () => ({}) },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    interpolate: (v: number) => v,
    useSharedValue: (v: number) => ({ value: v }),
    useDerivedValue: (f: () => unknown) => ({ value: f() }),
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
jest.mock('react-native', () => {
  const R = require('react');
  const View = ({ children, testID }: Record<string, any>) =>
    R.createElement('div', { 'data-testid': testID }, children);
  const Text = ({ children, testID }: Record<string, unknown>) =>
    R.createElement('span', { 'data-testid': testID }, children);
  const Pressable = ({ children, testID, onPress, onLongPress }: Record<string, any>) =>
    R.createElement(
      'button',
      { type: 'button', 'data-testid': testID, onClick: onPress, onContextMenu: onLongPress },
      typeof children === 'function' ? children({ pressed: false }) : children,
    );
  const ScrollView = ({ children, testID }: Record<string, unknown>) =>
    R.createElement('div', { 'data-testid': testID }, children);
  const TextInput = ({ value, onChangeText, testID, placeholder }: Record<string, any>) =>
    R.createElement('input', {
      'data-testid': testID,
      value: value ?? '',
      placeholder,
      onChange: (e: any) => onChangeText?.(e.target.value),
    });
  const Image = ({ testID, source }: Record<string, any>) =>
    R.createElement('img', { 'data-testid': testID, src: source?.uri ?? '' });
  const Modal = ({ visible, children }: Record<string, any>) =>
    visible ? R.createElement('div', { 'data-testid': 'mock-modal' }, children) : null;
  return {
    View,
    Text,
    Pressable,
    TouchableOpacity: Pressable,
    ScrollView,
    KeyboardAvoidingView: View,
    TextInput,
    Image,
    Modal,
    PanResponder: { create: (config: Record<string, any>) => ({ panHandlers: { __panConfig: config } }) },
    Platform: { OS: 'web', select: (spec: Record<string, unknown>) => spec.web ?? spec.default },
    StyleSheet: {
      create: <T,>(styles: T): T => styles,
      hairlineWidth: 1,
      absoluteFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
      absoluteFillObject: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
      flatten: (s: unknown) =>
        Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : s ?? {},
    },
    Dimensions: { get: () => ({ width: 1024, height: 768 }), addEventListener: () => ({ remove: () => {} }) },
    useWindowDimensions: () => ({ width: 1024, height: 768 }),
    Animated: {
      View,
      Text,
      Value: class { constructor(v: number) { (this as any).v = v; } },
      timing: () => ({ start: (cb?: () => void) => cb?.() }),
      spring: () => ({ start: (cb?: () => void) => cb?.() }),
    },
    AccessibilityInfo: { isReduceMotionEnabled: async () => false, addEventListener: () => ({ remove: () => {} }) },
    Appearance: { getColorScheme: () => 'dark', addChangeListener: () => ({ remove: () => {} }) },
    AppState: { addEventListener: () => ({ remove: () => {} }), currentState: 'active' },
    Keyboard: { addListener: () => ({ remove: () => {} }), dismiss: () => {} },
    Easing: { bezier: () => () => 0, out: () => () => 0, inOut: () => () => 0, cubic: () => 0 },
  };
});
jest.mock('react-native-svg', () => {
  const R = require('react');
  const make = (name: string) => (props: Record<string, unknown>) =>
    R.createElement(name, props, props.children as React.ReactNode);
  return {
    __esModule: true,
    default: make('Svg'),
    Svg: make('Svg'),
    Defs: make('Defs'),
    LinearGradient: make('LinearGradient'),
    RadialGradient: make('RadialGradient'),
    Pattern: make('Pattern'),
    Stop: make('Stop'),
    Ellipse: make('Ellipse'),
    Rect: make('Rect'),
    Circle: make('Circle'),
    Line: make('Line'),
    Path: make('Path'),
    Polyline: make('Polyline'),
    Polygon: make('Polygon'),
    G: make('G'),
  };
});

async function setupMockApp() {
  mockStorage.clear();
  const readerNotes = new ReaderNotes();
  await readerNotes.bind('sess-copy-paste', 'role-a', '1');
  const personalBoard = new PersonalBoardStore(readerNotes);
  await personalBoard.bind('sess-copy-paste', 'role-a', 1);
  const sharedBoard = new SharedBoardStore(null);
  await sharedBoard.bind('sess-copy-paste', 'role-a', 1);
  const appClipboard = new AppClipboard();
  const scope = { sessionId: 'sess-copy-paste', generation: 1, roleId: 'role-a' };
  appClipboard.setScope(scope);
  const sharedBoardQueue = new SharedBoardPendingQueue();
  sharedBoardQueue.setScope(scope);

  mockApp = {
    online: true,
    api: null,
    myRoleId: 'role-a',
    page: 1,
    openedPages: 3,
    rolePageCount: 6,
    boardIsolationScope: scope,
    ui: { phaseTitle: '第一幕' },
    catalog: {
      mine: 'role-a',
      roles: [
        { roleId: 'role-a', displayName: '甲' },
        { roleId: 'role-b', displayName: '乙' },
      ],
      cards: [
        {
          cardId: 'card-timeline-1',
          displayName: '时间线卡一',
          groupName: '一层',
          sourceOrder: 1,
          isAvailable: true,
          hasBack: false,
        },
      ],
    },
    cardViews: new Map([['card-timeline-1', { seen: true, showBack: false, version: 1 }]]),
    readerNotes,
    personalBoard,
    sharedBoard,
    appClipboard,
    sharedBoardQueue,
    setPage: jest.fn(),
    select: jest.fn(),
    jumpToCard: jest.fn(),
    jumpToMessage: jest.fn(),
    bindReaderNotes: jest.fn(async () => {}),
  };
  return mockApp;
}

describe('黑板精确复制粘贴（复现粘贴内容不对）', () => {
  let dom: any;
  let prevDocument: any;
  let prevWindow: any;

  beforeAll(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
    prevDocument = (globalThis as Record<string, unknown>).document;
    prevWindow = (globalThis as Record<string, unknown>).window;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).window = dom.window;
  });

  afterAll(() => {
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).window = prevWindow;
  });

  test('复制时间线卡片粘贴到个人黑板时，不得变成「角色本第 2 页」文字框', async () => {
    const app = await setupMockApp();
    app.appClipboard.write(app.boardIsolationScope, {
      kind: 'card',
      cardId: 'card-timeline-1',
      text: 'card-timeline-1',
      sourcePage: 2,
      sourceRoleId: 'role-a',
      sourceLabel: '时间线卡一',
    });

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    let root: any = null;
    try {
      await act(async () => {
        root = createRoot(container);
        root.render(
          <V2Provider dark glass="regular" reduced={false}>
            <BoardScreen initialSubTab="mine" />
          </V2Provider>,
        );
      });

      await act(async () => {
        (container.querySelector('[data-testid="shared-tool-more"]') as HTMLElement).click();
      });
      const pasteBtn = container.querySelector('[data-testid="shared-tool-paste"]') as HTMLElement | null;
      expect(pasteBtn).not.toBeNull();
      await act(async () => {
        pasteBtn!.click();
      });

      const entries = app.readerNotes.entries;
      expect(entries.length).toBe(1);
      expect(entries[0]?.kind).toBe('card');
      expect(entries[0]?.cardId).toBe('card-timeline-1');
      expect(entries[0]?.text).not.toBe('card-timeline-1');
    } finally {
      if (root) {
        await act(async () => {
          root.unmount();
        });
      }
      container.remove();
    }
  });

  test('共享黑板套索复制并粘贴时，完整保留笔迹、文本框、线索卡、贴图及相对位置', async () => {
    const app = await setupMockApp();

    const cardEl = app.sharedBoard.addCardReference({
      cardId: 'card-timeline-1',
      sourceLabel: '时间线卡一',
      x: 100,
      y: 120,
      width: 180,
      height: 240,
    })!;
    const textEl = app.sharedBoard.addTextBox({
      text: '关键推理',
      x: 320,
      y: 150,
      width: 200,
      height: 90,
    })!;
    const stickerEl = app.sharedBoard.addSticker({
      imageDataUri: 'data:image/png;base64,iVBORw0KGgo=',
      sourceLabel: '截图来源',
      x: 120,
      y: 400,
      width: 220,
      height: 140,
    })!;
    const stroke = app.sharedBoard.commitStroke({
      color: '#ff0000',
      width: 3,
      points: [
        { x: 110, y: 130 },
        { x: 260, y: 200 },
      ],
    })!;

    const bundle = app.sharedBoard.buildClipboardBundle({
      rect: { x: 90, y: 100, width: 450, height: 460 },
      elementIds: [cardEl.id, textEl.id, stickerEl.id],
      strokeIds: [stroke.id],
      ownStrokeIds: [stroke.id],
    });
    expect(bundle).not.toBeNull();
    app.appClipboard.write(app.boardIsolationScope, bundle!);

    const pasted = app.sharedBoard.pasteFromClipboardBundle(bundle!, 600, 500);
    expect(pasted.elements.length).toBe(3);
    expect(pasted.strokes.length).toBe(1);

    const pastedCard = pasted.elements.find((e: any) => e.kind === 'card');
    const pastedText = pasted.elements.find((e: any) => e.kind === 'text');
    const pastedSticker = pasted.elements.find((e: any) => e.kind === 'sticker');
    expect(pastedCard?.cardId).toBe('card-timeline-1');
    expect(pastedText?.text).toBe('关键推理');
    expect(pastedSticker?.imageDataUri).toBe('data:image/png;base64,iVBORw0KGgo=');
    // 保持相对位置
    expect(pastedText!.x - pastedCard!.x).toBe(textEl.x - cardEl.x);
    expect(pastedText!.y - pastedCard!.y).toBe(textEl.y - cardEl.y);
    expect(pastedSticker!.x - pastedCard!.x).toBe(stickerEl.x - cardEl.x);
    expect(pastedSticker!.y - pastedCard!.y).toBe(stickerEl.y - cardEl.y);
    expect(pasted.strokes[0]!.color).toBe('#ff0000');
    expect(pasted.strokes[0]!.points[0]!.x - pastedCard!.x).toBe(stroke.points[0]!.x - cardEl.x);
    expect(pasted.strokes[0]!.points[0]!.y - pastedCard!.y).toBe(stroke.points[0]!.y - cardEl.y);
  });

  test('个人黑板框选复制粘贴到共享黑板时，保留笔迹与卡片及相对位置，并支持统一缩放范围', async () => {
    const app = await setupMockApp();
    const cardEntry = app.personalBoard.pasteCard({
      cardId: 'card-timeline-1',
      sourceLabel: '时间线卡一',
      x: 50,
      y: 80,
      width: 180,
      height: 220,
    })!;
    const stroke = app.personalBoard.commitStroke({
      color: '#00ff00',
      width: 2.5,
      points: [
        { x: 60, y: 90 },
        { x: 160, y: 190 },
      ],
    })!;
    const bundle = app.personalBoard.buildClipboardBundle({
      entryIds: [cardEntry.id],
      strokeIds: [stroke.id],
    });
    expect(bundle).not.toBeNull();
    app.appClipboard.write(app.boardIsolationScope, bundle!);

    const pasted = app.sharedBoard.pasteFromClipboardBundle(bundle!, -120, -200);
    expect(pasted.elements.length).toBe(1);
    expect(pasted.elements[0]!.kind).toBe('card');
    expect(pasted.elements[0]!.cardId).toBe('card-timeline-1');
    expect(pasted.elements[0]!.x).toBe(-120);
    expect(pasted.elements[0]!.y).toBe(-200);
    expect(pasted.strokes.length).toBe(1);
    expect(pasted.strokes[0]!.points[0]!.x).toBe(-110);
    expect(pasted.strokes[0]!.points[0]!.y).toBe(-190);

    // 统一缩放范围
    expect(clampBoardZoom(0.1)).toBe(BOARD_MIN_ZOOM);
    expect(clampBoardZoom(5.0)).toBe(BOARD_MAX_ZOOM);
    expect(BOARD_MIN_ZOOM).toBe(0.2);
    expect(BOARD_MAX_ZOOM).toBe(3.0);
  });

  test('文本框六向拖柄缩放计算与撤销重做', async () => {
    const start = { x: 100, y: 100, width: 200, height: 100 };
    expect(computeResizedFrame(start, 'e', 40, 0)).toEqual({ x: 100, y: 100, width: 240, height: 100 });
    expect(computeResizedFrame(start, 'w', 30, 0)).toEqual({ x: 130, y: 100, width: 170, height: 100 });
    expect(computeResizedFrame(start, 'se', 20, 50)).toEqual({ x: 100, y: 100, width: 220, height: 150 });
    expect(computeResizedFrame(start, 'nw', -20, -30)).toEqual({ x: 80, y: 70, width: 220, height: 130 });

    const app = await setupMockApp();
    const el = app.sharedBoard.addTextBox({ text: '可调大小', x: 100, y: 100, width: 180, height: 80, autoWidth: true })!;
    app.sharedBoard.resizeElement(el.id, { x: 80, y: 90, width: 280, height: 140 }, false);
    const resized = app.sharedBoard.elements.find((e: any) => e.id === el.id);
    expect(resized?.width).toBe(280);
    expect(resized?.height).toBe(140);
    expect(resized?.autoWidth).toBe(false);
    app.sharedBoard.undo();
    const undone = app.sharedBoard.elements.find((e: any) => e.id === el.id);
    expect(undone?.width).toBe(180);
    expect(undone?.autoWidth).toBe(true);
  });
});
