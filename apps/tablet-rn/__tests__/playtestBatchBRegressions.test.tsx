import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { V2Provider } from '../src/v2/theme';
import { ReaderView, type ReaderPageItem, type ReaderViewProps } from '../src/v2-pages/ReaderView';
import { TalkView, type TalkViewProps } from '../src/v2-pages/TalkView';
import { TalkScreen } from '../src/screens/TalkScreen';
import { NumeralFill } from '../src/components/unseal/NumeralFill';
import { computeReaderStageLayout } from '../src/utils/readerLayout';
import { readerDrag } from '../src/utils/readerDrag';
import { APP_COLORS } from '../src/theme/appColors';
import { alpha as designAlpha } from '../src/theme/design';

const { createRoot } = require('react-dom/client');

let mockWin = { width: 1032, height: 1376 };
let mockInsets = { top: 24, right: 0, bottom: 20, left: 0 };
let mockApp: any = null;
let latestZoomScrollOnLayout: ((e: any) => void) | undefined;

type CapturedGesture = {
  kind: 'pan' | 'pinch' | 'tap';
  enabled: boolean;
  manualActivation?: boolean;
  onTouchesDown?: (e: any, stateManager: any) => void;
  onTouchesMove?: (e: any, stateManager: any) => void;
  onTouchesUp?: (e: any, stateManager: any) => void;
  onStart?: (e: any) => void;
  onUpdate?: (e: any) => void;
  onEnd?: (e: any, ok?: boolean) => void;
  onFinalize?: (e?: any, ok?: boolean) => void;
  numberOfTaps?: number;
};

const capturedGestures: CapturedGesture[] = [];

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'test-uuid' }));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => {} }));
jest.mock('expo-navigation-bar', () => ({ NavigationBar: () => null }));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  impactAsync: jest.fn(async () => {}),
  notificationAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
  NotificationFeedbackType: { Success: 'success' },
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
jest.mock('../src/components/GlassModal', () => {
  const React = require('react');
  return {
    GlassModal: ({ visible, children }: { visible: boolean; children?: React.ReactNode }) =>
      visible ? React.createElement('div', { 'data-testid': 'glass-modal' }, children) : null,
  };
});
jest.mock('../src/utils/sfx', () => ({ playSfx: () => {} }));

jest.mock('@react-native-masked-view/masked-view', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
  };
});
jest.mock('expo-blur', () => ({ BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-image', () => {
  const React = require('react');
  return {
    Image: ({ source, blurRadius, style }: any) =>
      React.createElement('img', {
        src: typeof source === 'object' ? source?.uri : String(source ?? ''),
        'data-blur': blurRadius ?? 0,
        'data-style': JSON.stringify(Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style ?? {}),
      }),
  };
});
jest.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/useKeyboardInset', () => ({ useKeyboardInset: () => ({ value: 0 }) }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => mockInsets,
}));
jest.mock('@shopify/react-native-skia', () => {
  const React = require('react');
  const box = ({ children }: any) => React.createElement('div', null, children);
  return {
    Canvas: box,
    Group: box,
    Text: ({ text }: any) => React.createElement('span', null, text),
    BlurMask: () => null,
    LinearGradient: () => null,
    vec: (x: number, y: number) => ({ x, y }),
    Skia: {
      FontMgr: { System: () => ({ matchFamilyStyle: () => ({}) }) },
      Font: () => ({ measureText: () => ({ width: 80, height: 120, x: 0, y: -100 }) }),
      XYWHRect: (x: number, y: number, w: number, h: number) => ({ x, y, w, h }),
    },
  };
});
jest.mock('react-native-svg', () => {
  const React = require('react');
  const box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  const shape = () => React.createElement('div');
  return {
    __esModule: true,
    default: box,
    Circle: shape,
    Ellipse: shape,
    Line: shape,
    Path: shape,
    Polyline: ({ stroke }: { stroke?: string }) =>
      React.createElement('div', { 'data-testid': 'ink-polyline', 'data-stroke': stroke }),
    Rect: shape,
    Defs: box,
    RadialGradient: box,
    Stop: shape,
  };
});
jest.mock('react-native-gesture-handler', () => {
  const makeChain = (kind: 'pan' | 'pinch' | 'tap') => {
    const rec: CapturedGesture = { kind, enabled: true };
    capturedGestures.push(rec);
    const api: any = {
      __rec: rec,
      enabled: (v: boolean) => {
        rec.enabled = v;
        return api;
      },
      manualActivation: (v: boolean) => {
        rec.manualActivation = v;
        return api;
      },
      numberOfTaps: (n: number) => {
        rec.numberOfTaps = n;
        return api;
      },
      activeOffsetX: () => api,
      failOffsetY: () => api,
      minPointers: () => api,
      maxPointers: () => api,
      minDistance: () => api,
      minDuration: () => api,
      maxDuration: () => api,
      maxDistance: () => api,
      onTouchesDown: (fn: any) => {
        rec.onTouchesDown = fn;
        return api;
      },
      onTouchesMove: (fn: any) => {
        rec.onTouchesMove = fn;
        return api;
      },
      onTouchesUp: (fn: any) => {
        rec.onTouchesUp = fn;
        return api;
      },
      onStart: (fn: any) => {
        rec.onStart = fn;
        return api;
      },
      onUpdate: (fn: any) => {
        rec.onUpdate = fn;
        return api;
      },
      onEnd: (fn: any) => {
        rec.onEnd = fn;
        return api;
      },
      onFinalize: (fn: any) => {
        rec.onFinalize = fn;
        return api;
      },
    };
    return api;
  };
  return {
    PointerType: { TOUCH: 0, STYLUS: 1, MOUSE: 2 },
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: {
      Pan: () => makeChain('pan'),
      Pinch: () => makeChain('pinch'),
      Tap: () => makeChain('tap'),
      LongPress: () => makeChain('tap'),
      Simultaneous: (...gestures: any[]) => ({ kind: 'simultaneous', gestures }),
      Exclusive: (...gestures: any[]) => ({ kind: 'exclusive', gestures }),
    },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const flatten = (s: any) => (Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : s ?? {});
  const AnimatedView = ({ children, testID, style }: { children?: React.ReactNode; testID?: string; style?: any }) =>
    React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: any) => C },
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, ease: () => 0 },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    interpolate: (v: number) => v,
    runOnJS: (fn: any) => fn,
    useSharedValue: (v: any) => {
      const ref = React.useRef({ value: v });
      return ref.current;
    },
    useDerivedValue: (fn: any) => ({ value: fn() }),
    useAnimatedStyle: (fn: any) => fn(),
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    withTiming: (v: any) => v,
    withDelay: (_d: number, v: number) => v,
    withRepeat: (v: number) => v,
    withSequence: (v: number) => v,
    withSpring: (v: any) => v,
    cancelAnimation: () => {},
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  const flatten = (s: any) => (Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : s ?? {});
  return {
    Platform: { OS: 'ios' },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
    Dimensions: { get: () => mockWin },
    AccessibilityInfo: { announceForAccessibility: () => {} },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      absoluteFillObject: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      hairlineWidth: 1,
    },
    View: ({ children, testID, style }: { children?: React.ReactNode; testID?: string; style?: any }) =>
      React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) }, children),
    Modal: ({ visible = true, children }: { visible?: boolean; children?: React.ReactNode }) =>
      visible ? React.createElement('div', null, children) : null,
    Image: () => null,
    FlatList: React.forwardRef((props: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({ scrollToOffset: jest.fn(), scrollToEnd: jest.fn() }), []);
      return React.createElement(
        'div',
        null,
        props.ListHeaderComponent,
        (props.data ?? []).map((item: any, index: number) =>
          React.createElement(React.Fragment, { key: props.keyExtractor ? props.keyExtractor(item) : index }, props.renderItem({ item, index })),
        ),
        props.ListFooterComponent,
      );
    }),
    Text: ({ children, testID, style }: { children?: React.ReactNode; testID?: string; style?: any }) =>
      React.createElement('span', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) }, children),
    Pressable: ({ children, testID, onPress, onPressIn, onPressOut, disabled, accessibilityLabel, style }: any) => {
      const resolvedStyle = typeof style === 'function' ? style({ pressed: false }) : style;
      return React.createElement(
        'button',
        {
          'data-testid': testID,
          'data-style': JSON.stringify(flatten(resolvedStyle)),
          'aria-label': accessibilityLabel,
          disabled: !!disabled,
          onClick: () => !disabled && onPress?.(),
          onMouseDown: () => !disabled && onPressIn?.(),
          onMouseUp: () => onPressOut?.(),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      );
    },
    ScrollView: React.forwardRef(({ children, testID, scrollEnabled = true, onLayout }: any, ref: any) => {
      if (testID === 'reader-zoom-scroll') {
        latestZoomScrollOnLayout = onLayout;
      }
      if (ref && typeof ref === 'object') {
        ref.current = { scrollToEnd: () => {}, scrollTo: () => {} };
      }
      return React.createElement('div', { 'data-testid': testID, 'data-scroll-enabled': String(scrollEnabled) }, children);
    }),
    TextInput: React.forwardRef(({ value, placeholder, editable = true, testID, accessibilityLabel }: any, ref: any) => {
      if (ref && typeof ref === 'object') ref.current = { focus: jest.fn() };
      return React.createElement('input', {
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        value: value ?? '',
        placeholder,
        disabled: !editable,
        readOnly: true,
      });
    }),
    ActivityIndicator: () => null,
    useWindowDimensions: () => mockWin,
  };
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (global as any).window = dom.window;
  (global as any).document = dom.window.document;
  return dom;
}

const ROLE_PAGES: ReaderPageItem[] = [
  { index: 0, pageNum: 0, isCover: true, source: null },
  { index: 1, pageNum: 1, source: { uri: 'http://localhost/role/1.png' } },
  { index: 2, pageNum: 2, source: { uri: 'http://localhost/role/2.png' } },
  { index: 3, pageNum: 3, source: { uri: 'http://localhost/role/3.png' } },
  { index: 4, pageNum: 4, source: null },
];

function makeReaderProps(overrides: Partial<ReaderViewProps> = {}): ReaderViewProps {
  return {
    section: 'book',
    frame: {
      onSection: jest.fn(),
      fresh: [],
      seat: { name: '角色甲', avatar: null, admin: false },
      onSeat: jest.fn(),
      onDevices: jest.fn(),
      phase: { number: 1, name: '第一幕' },
      onPhase: jest.fn(),
      network: 'online',
      onReconnect: jest.fn(),
      onSettings: jest.fn(),
    },
    pages: ROLE_PAGES,
    displayTotalPages: 4,
    currentIndex: 3,
    onChangeIndex: jest.fn(),
    openedPages: 3,
    unsealHoldMs: 120,
    onUnsealPage: jest.fn(),
    layout: 'orig',
    onChangeLayout: jest.fn(),
    paperTone: 'orig',
    flipMode: 'swipe',
    strokesByKey: {},
    penTool: 'pen',
    penColor: '#121715',
    penBarOpen: false,
    fingerWriting: false,
    canUndo: false,
    canRedo: false,
    onTogglePenBar: jest.fn(),
    onToggleFingerWriting: jest.fn(),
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

function makeTalkProps(overrides: Partial<TalkViewProps> = {}): TalkViewProps {
  return {
    frame: {
      onSection: jest.fn(),
      fresh: [],
      seat: { name: '角色甲', avatar: null, admin: true },
      onSeat: jest.fn(),
      onDevices: jest.fn(),
      phase: { number: 1, name: '第一幕' },
      onPhase: jest.fn(),
      network: 'online',
      onReconnect: jest.fn(),
      onSettings: jest.fn(),
    },
    isAdmin: true,
    online: true,
    hostBusy: false,
    playback: 'idle',
    onTogglePlayback: jest.fn(),
    onStopPlayback: jest.fn(),
    hostModelLabel: 'codex/gpt-6.2-sol',
    hostAvatar: { kind: 'model', vendor: 'codex' },
    meAvatar: { kind: 'initials', name: '角色甲' },
    myRoleName: '角色甲',
    roles: [{ id: 'r2', name: '角色乙', avatar: { kind: 'initials', name: '角色乙' } }],
    messages: [],
    draft: '',
    onDraftChange: jest.fn(),
    attachedCardIds: [],
    availableCards: [],
    groupName: (g) => g,
    clueImage: () => null,
    onAttachCardsChange: jest.fn(),
    onSend: jest.fn(),
    voiceState: 'idle',
    onMicPress: jest.fn(),
    onRequestHint: jest.fn(),
    secret: null,
    onFlipClue: jest.fn(),
    onToggleClueSeen: jest.fn(),
    onClueShown: jest.fn(),
    ...overrides,
  };
}

describe('Playtest Batch B regressions (#94, #95, #97, #98, #106)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    capturedGestures.length = 0;
    latestZoomScrollOnLayout = undefined;
    mockApp = null;
    mockWin = { width: 1032, height: 1376 };
    mockInsets = { top: 24, right: 0, bottom: 20, left: 0 };
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('#94 + #98: ReaderView 放大浮层支持双指无级捏合缩放、放大后拖过边缘 60px 翻到未拆页并在全屏内直接长按拆封', () => {
    const dom = setupDom();
    const onChangeIndex = jest.fn();
    const onUnsealPage = jest.fn();
    const root = createRoot(dom.window.document.getElementById('root'));

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView
            {...makeReaderProps({
              currentIndex: 3,
              openedPages: 3,
              onChangeIndex,
              onUnsealPage,
            })}
          />
        </V2Provider>,
      );
    });

    // 单击当前页进入放大浮层
    const activeLeafBtn = dom.window.document.querySelector('[data-testid="reader-active-leaf"] button') as HTMLButtonElement;
    expect(activeLeafBtn).not.toBeNull();
    capturedGestures.length = 0;
    act(() => {
      activeLeafBtn.click();
    });

    expect(dom.window.document.querySelector('[data-testid="reader-zoom-overlay"]')).not.toBeNull();

    // 放大浮层必须注册双指捏合手势（除主舞台 R3 跨页捏合外，放大层自身支持无级缩放）
    const zoomPinches = capturedGestures.filter((g) => g.kind === 'pinch' && g.enabled && typeof g.onUpdate === 'function');
    expect(zoomPinches.length).toBeGreaterThanOrEqual(1);

    // 触发双指捏合放大到 2x
    act(() => {
      zoomPinches[zoomPinches.length - 1]!.onUpdate!({ scale: 2, pointerType: 0 });
      zoomPinches[zoomPinches.length - 1]!.onEnd!({ scale: 2, pointerType: 0 }, true);
    });

    // 放大后拖过右边缘超过 60px 翻到下一页（第 4 页未拆封），不退出全屏
    const zoomPans = capturedGestures.filter((g) => g.kind === 'pan' && g.enabled && typeof g.onEnd === 'function');
    expect(zoomPans.length).toBeGreaterThanOrEqual(1);
    const zoomPan = zoomPans[zoomPans.length - 1]!;
    // 1032 宽视口、2x 缩放时 limitX ≈ (960*2 - 1032)/2 = 444，拖 -520 溢出 76px > 60px
    act(() => {
      zoomPan.onUpdate?.({ translationX: -520, translationY: 0, pointerType: 0 });
      zoomPan.onEnd!({ translationX: -520, translationY: 0, pointerType: 0 }, true);
    });

    // 仍在全屏浮层内，且直接展示第 4 页未拆封盖面（不泄露正文，也不退出全屏）
    expect(dom.window.document.querySelector('[data-testid="reader-zoom-overlay"]')).not.toBeNull();
    expect(dom.window.document.querySelector('[data-testid="zoom-sealed-page"]')).not.toBeNull();
    const sealedBtn = dom.window.document.querySelector('[data-testid="zoom-sealed-page"] [data-testid="reader-seal-4"]') as HTMLButtonElement;
    expect(sealedBtn).not.toBeNull();

    // 全屏内直接长按拆封第 4 页
    act(() => {
      sealedBtn.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
      jest.advanceTimersByTime(150);
    });
    expect(onUnsealPage).toHaveBeenCalledWith(4);
  });

  it('#94: readerDrag 60px 边缘溢出翻页契约在多尺寸竖屏与横屏下保持准确', () => {
    // 13 寸竖屏 1032x1376，zoomW=960, zoomH=1358, scale=2 -> limitX = (1920-1032)/2 = 444
    expect(readerDrag(0, 0, -504, 0, 2, 960, 1358, 1032, 1376)).toEqual({ tx: -444, ty: 0, direction: 0 });
    expect(readerDrag(0, 0, -505, 0, 2, 960, 1358, 1032, 1376)).toEqual({ tx: -444, ty: 0, direction: 1 });
    expect(readerDrag(0, 0, 505, 0, 2, 960, 1358, 1032, 1376)).toEqual({ tx: 444, ty: 0, direction: -1 });
  });

  it('#95: 13 寸及多尺寸竖屏（winW < winH）下 ReaderView 放大浮层宽度必须大于常规舞台页宽且不遮挡工具栏', () => {
    const portraitViewports = [
      { name: 'iPad Mini portrait', width: 744, height: 1133 },
      { name: '11-inch portrait', width: 834, height: 1194 },
      { name: '12.9-inch portrait', width: 1024, height: 1366 },
      { name: '13-inch portrait', width: 1032, height: 1376 },
    ];

    for (const vp of portraitViewports) {
      mockWin = { width: vp.width, height: vp.height };
      const stageClosed = computeReaderStageLayout({
        width: vp.width,
        height: vp.height,
        dt: 12,
        db: 12,
        layout: 'one',
        penBarOpen: false,
      });
      const stagePenOpen = computeReaderStageLayout({
        width: vp.width,
        height: vp.height,
        dt: 12,
        db: 12,
        layout: 'one',
        penBarOpen: true,
        hasStageUnsealBar: true,
      });

      // 工具栏防遮挡：画笔栏开启时页面右边界严格在 penLeft 左侧
      const pageRightWithPen = (vp.width + stagePenOpen.pageWidth) / 2;
      expect(pageRightWithPen).toBeLessThan(stagePenOpen.penLeft);
      // 顶部与底部安全区不重叠
      expect(stagePenOpen.pageTop).toBeGreaterThanOrEqual(stagePenOpen.stageTop);
      expect(stagePenOpen.pageTop + stagePenOpen.pageHeight).toBeLessThanOrEqual(
        vp.height - stagePenOpen.stageBottomReserve,
      );

      // 放大浮层宽度必须严格大于常规单页宽度（避免 13 寸竖屏放大反而缩小的缺陷）
      const dom = setupDom();
      const root = createRoot(dom.window.document.getElementById('root'));
      act(() => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <ReaderView {...makeReaderProps({ currentIndex: 1, openedPages: 3, zoomIndex: 1 })} />
          </V2Provider>,
        );
      });
      const zoomPage = dom.window.document.querySelector('[data-testid="reader-zoom-page"]');
      expect(zoomPage).not.toBeNull();
      const zoomStyle = JSON.parse(zoomPage!.getAttribute('data-style') || '{}');
      expect(zoomStyle.width).toBeGreaterThan(stageClosed.pageWidth);
      expect(zoomStyle.width).toBeLessThanOrEqual(vp.width - 48);
      act(() => root.unmount());
    }
  });

  it('#97: NumeralFill 在夜间压暗/反白及护眼模式下自带一致滤镜蒙层，避免解封清晰页先白后黄闪白', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const progress = { value: 1 };
    const reveal = { value: 1 };

    act(() => {
      root.render(
        <NumeralFill
          page={2}
          width={400}
          height={560}
          source={{ uri: 'http://localhost/role/2.png' }}
          progress={progress as any}
          reveal={reveal as any}
          nightMode="dim"
          paperTone="orig"
        />,
      );
    });

    const tint = dom.window.document.querySelector('[data-testid="numeral-night-tint"]');
    expect(tint).not.toBeNull();
    const tintStyle = JSON.parse(tint!.getAttribute('data-style') || '{}');
    expect(tintStyle.backgroundColor).toBe(designAlpha(APP_COLORS.tint22160C, 0.34));

    act(() => {
      root.render(
        <NumeralFill
          page={2}
          width={400}
          height={560}
          source={{ uri: 'http://localhost/role/2.png' }}
          progress={progress as any}
          reveal={reveal as any}
          nightMode="off"
          paperTone="eye"
        />,
      );
    });
    const eyeTint = dom.window.document.querySelector('[data-testid="numeral-night-tint"]');
    expect(eyeTint).not.toBeNull();
    expect(JSON.parse(eyeTint!.getAttribute('data-style') || '{}').backgroundColor).toBe(
      designAlpha(APP_COLORS.nightInk3, 0.34),
    );
    act(() => root.unmount());
  });

  it('#98: 原生 PageCanvas 仅在画布局部拦截系统编辑菜单（Select All / Insert Space），绝不全局禁用输入框文本菜单', () => {
    const pageInkSwift = readFileSync(
      join(__dirname, '../modules/localdm-pencil-kit/ios/PageInk.swift'),
      'utf8',
    );
    expect(pageInkSwift).toMatch(/final class PageCanvas:\s*PKCanvasView/);
    expect(pageInkSwift).toMatch(/override func canPerformAction\(_ action: Selector, withSender sender: Any\?\) -> Bool\s*\{\s*false\s*\}/);
    // 严禁在全局 UIResponder / UITextView / UITextField 扩展上禁用菜单
    expect(pageInkSwift).not.toMatch(/extension\s+(UIResponder|UITextField|UITextView)/);
  });

  it('#106: V2 ChatCore / TalkView 在常规、有草稿、主持忙碌与附卡及竖横屏状态下均常驻显示 talk-ask-host 且不遮挡输入框', () => {
    const states: Array<{ name: string; win: { width: number; height: number }; overrides: Partial<TalkViewProps> }> = [
      { name: '横屏空闲', win: { width: 1194, height: 834 }, overrides: { draft: '', hostBusy: false } },
      { name: '竖屏13寸有草稿', win: { width: 1032, height: 1376 }, overrides: { draft: '我想问线索', hostBusy: false } },
      { name: '主持朗读忙碌', win: { width: 834, height: 1194 }, overrides: { draft: '', hostBusy: true } },
      {
        name: '已附带线索卡',
        win: { width: 1032, height: 1376 },
        overrides: {
          draft: '看这张卡',
          attachedCardIds: ['c1'],
          availableCards: [
            { id: 'c1', group: '客厅', order: 1, ratio: 0.7, backRatio: 0.7, hasBack: false, showBack: false, opened: true, seen: false, fresh: false },
          ],
        },
      },
    ];

    for (const st of states) {
      mockWin = st.win;
      const dom = setupDom();
      const onDraftChange = jest.fn();
      const root = createRoot(dom.window.document.getElementById('root'));
      act(() => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <TalkView {...makeTalkProps({ ...st.overrides, onDraftChange })} />
          </V2Provider>,
        );
      });

      const askBtn = dom.window.document.querySelector('[data-testid="talk-ask-host"]') as HTMLButtonElement;
      const inputEl = dom.window.document.querySelector('[data-testid="chat-text-input"]') as HTMLInputElement;
      expect(askBtn).not.toBeNull();
      expect(inputEl).not.toBeNull();
      // 点击问主持人不遮挡、且能插入 @主持人
      act(() => {
        askBtn.click();
      });
      expect(onDraftChange).toHaveBeenCalled();
      const inserted = onDraftChange.mock.calls[0]?.[0] as string;
      expect(inserted).toContain('@主持人 ');
      act(() => root.unmount());
    }
  });

  it('#98 P1: 捏合缩放过程中不中途重建 zoomGesture，仅在 onEnd 同步 zoomedIn 并禁用 ScrollView', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView {...makeReaderProps({ currentIndex: 1, openedPages: 3, zoomIndex: 1 })} />
        </V2Provider>,
      );
    });

    const zoomScroll = () => dom.window.document.querySelector('[data-testid="reader-zoom-scroll"]');
    expect(zoomScroll()?.getAttribute('data-scroll-enabled')).toBe('true');

    const pinch = capturedGestures.filter((g) => g.kind === 'pinch' && g.enabled && typeof g.onUpdate === 'function').pop()!;
    const countBeforePinch = capturedGestures.length;
    const zoomPanCountBefore = capturedGestures.filter((g) => g.kind === 'pan' && g.manualActivation === true).length;
    const zoomPinchCountBefore = capturedGestures.filter((g) => g.kind === 'pinch' && typeof g.onUpdate === 'function').length;

    // 捏合过程中连续更新多帧：绝不触发 setZoomedIn 重渲染或重建手势
    act(() => {
      pinch.onUpdate!({ scale: 1.4, pointerType: 0 });
      pinch.onUpdate!({ scale: 2.1, pointerType: 0 });
    });
    expect(capturedGestures.length).toBe(countBeforePinch);
    expect(zoomScroll()?.getAttribute('data-scroll-enabled')).toBe('true');

    // 仅在 pinch.onEnd 时同步 zoomedIn 状态，且 zoomGesture 本身仍不重建
    act(() => {
      pinch.onEnd!({ scale: 2.1, pointerType: 0 }, true);
    });
    expect(zoomScroll()?.getAttribute('data-scroll-enabled')).toBe('false');
    expect(capturedGestures.filter((g) => g.kind === 'pan' && g.manualActivation === true).length).toBe(zoomPanCountBefore);
    expect(capturedGestures.filter((g) => g.kind === 'pinch' && typeof g.onUpdate === 'function').length).toBe(zoomPinchCountBefore);

    act(() => root.unmount());
  });

  it('#98 P1: Apple Pencil (STYLUS) 在手势激活前即调用 stateManager.fail() 放行，手指按阈值手动激活', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView {...makeReaderProps({ currentIndex: 1, openedPages: 3, zoomIndex: 1 })} />
        </V2Provider>,
      );
    });

    const zoomPan = capturedGestures.filter((g) => g.kind === 'pan' && g.manualActivation === true).pop()!;
    const zoomPinch = capturedGestures.filter((g) => g.kind === 'pinch' && typeof g.onTouchesDown === 'function').pop()!;
    const zoomDoubleTap = capturedGestures.filter((g) => g.kind === 'tap' && g.numberOfTaps === 2).pop()!;

    expect(zoomPan).toBeDefined();
    expect(zoomPan.manualActivation).toBe(true);
    expect(typeof zoomPan.onTouchesDown).toBe('function');
    expect(typeof zoomPan.onTouchesMove).toBe('function');

    // STYLUS 落笔与移动时立即 fail，绝不 activate 抢占 InkCanvasOverlay
    const stylusMgr = { activate: jest.fn(), fail: jest.fn() };
    act(() => {
      zoomPan.onTouchesDown!({ pointerType: 1, numberOfTouches: 1, allTouches: [{ absoluteX: 200, absoluteY: 200, pointerType: 1 }] }, stylusMgr);
      zoomPan.onTouchesMove!({ pointerType: 1, numberOfTouches: 1, allTouches: [{ absoluteX: 260, absoluteY: 200, pointerType: 1 }] }, stylusMgr);
      zoomPinch.onTouchesDown!({ pointerType: 1, numberOfTouches: 1, allTouches: [{ pointerType: 1 }] }, stylusMgr);
      zoomDoubleTap.onTouchesDown!({ pointerType: 1, numberOfTouches: 1, allTouches: [{ pointerType: 1 }] }, stylusMgr);
    });
    expect(stylusMgr.fail).toHaveBeenCalledTimes(4);
    expect(stylusMgr.activate).not.toHaveBeenCalled();

    // 1x 态：手指纵向滑动超过阈值 -> fail（放行 ScrollView 滚动）
    const verticalMgr = { activate: jest.fn(), fail: jest.fn() };
    act(() => {
      zoomPan.onTouchesDown!({ pointerType: 0, numberOfTouches: 1, allTouches: [{ absoluteX: 300, absoluteY: 300 }] }, verticalMgr);
      zoomPan.onTouchesMove!({ pointerType: 0, numberOfTouches: 1, allTouches: [{ absoluteX: 304, absoluteY: 335 }] }, verticalMgr);
    });
    expect(verticalMgr.fail).toHaveBeenCalledTimes(1);
    expect(verticalMgr.activate).not.toHaveBeenCalled();

    // 1x 态：手指横向滑动超过 32px -> activate（允许横向翻页）
    const horizontalMgr = { activate: jest.fn(), fail: jest.fn() };
    act(() => {
      zoomPan.onTouchesDown!({ pointerType: 0, numberOfTouches: 1, allTouches: [{ absoluteX: 300, absoluteY: 300 }] }, horizontalMgr);
      zoomPan.onTouchesMove!({ pointerType: 0, numberOfTouches: 1, allTouches: [{ absoluteX: 255, absoluteY: 304 }] }, horizontalMgr);
    });
    expect(horizontalMgr.activate).toHaveBeenCalledTimes(1);
    expect(horizontalMgr.fail).not.toHaveBeenCalled();

    // 放大到 2.5x 后：Apple Pencil 仍立即 fail，手指任意方向移动 > 6px 即 activate
    act(() => {
      zoomDoubleTap.onEnd!({ pointerType: 0 }, true);
    });
    const zoomedStylusMgr = { activate: jest.fn(), fail: jest.fn() };
    const zoomedFingerMgr = { activate: jest.fn(), fail: jest.fn() };
    act(() => {
      zoomPan.onTouchesDown!({ pointerType: 1, numberOfTouches: 1, allTouches: [{ absoluteX: 300, absoluteY: 300, pointerType: 1 }] }, zoomedStylusMgr);
      zoomPan.onTouchesDown!({ pointerType: 0, numberOfTouches: 1, allTouches: [{ absoluteX: 300, absoluteY: 300 }] }, zoomedFingerMgr);
      zoomPan.onTouchesMove!({ pointerType: 0, numberOfTouches: 1, allTouches: [{ absoluteX: 300, absoluteY: 315 }] }, zoomedFingerMgr);
    });
    expect(zoomedStylusMgr.fail).toHaveBeenCalledTimes(1);
    expect(zoomedStylusMgr.activate).not.toHaveBeenCalled();
    expect(zoomedFingerMgr.activate).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
  });

  it('#98 + #94 P2: 双击 2.5x 缩放切换、翻页后缩放与偏移复位、竖屏放大态使用 ScrollView 实际高度', () => {
    const dom = setupDom();
    const onChangeIndex = jest.fn();
    const root = createRoot(dom.window.document.getElementById('root'));

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView {...makeReaderProps({ currentIndex: 1, openedPages: 3, onChangeIndex })} />
        </V2Provider>,
      );
    });

    // 进入第 1 页放大浮层
    const activeLeafBtn = dom.window.document.querySelector('[data-testid="reader-active-leaf"] button') as HTMLButtonElement;
    capturedGestures.length = 0;
    act(() => {
      activeLeafBtn.click();
    });

    // 模拟 ScrollView 扣除顶栏后的实际可视高度（1280 < 整窗 1376）
    expect(typeof latestZoomScrollOnLayout).toBe('function');
    act(() => {
      latestZoomScrollOnLayout!({ nativeEvent: { layout: { height: 1280 } } });
    });

    const getZoomTransform = () => {
      const page = dom.window.document.querySelector('[data-testid="reader-zoom-page"]');
      const style = JSON.parse(page?.getAttribute('data-style') || '{}');
      const tf: Array<Record<string, number>> = style.transform ?? [];
      return Object.assign({}, ...tf) as { translateX?: number; translateY?: number; scale?: number };
    };

    const zoomDoubleTap = capturedGestures.filter((g) => g.kind === 'tap' && g.numberOfTaps === 2).pop()!;
    const zoomPan = capturedGestures.filter((g) => g.kind === 'pan' && g.manualActivation === true).pop()!;

    // 双击放大到 2.5x
    act(() => {
      zoomDoubleTap.onEnd!({ pointerType: 0 }, true);
    });
    expect(getZoomTransform().scale).toBe(2.5);

    // 竖屏 1032x1376 -> zoomW=960, zoomH=1358; 2.5x 时使用实际可视高 1280：limitY = (1358*2.5 - 1280)/2 = 1057.5
    // 若误用整窗高 1376 则 limitY 仅为 1009.5（少 48px）
    act(() => {
      zoomPan.onUpdate!({ translationX: 0, translationY: -1050, pointerType: 0 });
      zoomPan.onEnd!({ translationX: 0, translationY: -1050, pointerType: 0 }, true);
    });
    // UI 线程平移不触发 React 重渲染；同 props 触发一次重渲染以读取 mocked useAnimatedStyle 中的最新 SharedValue
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView {...makeReaderProps({ currentIndex: 1, openedPages: 3, onChangeIndex })} />
        </V2Provider>,
      );
    });
    expect(getZoomTransform().translateY).toBe(-1050);

    // 再次双击复位回 1x 且偏移清零
    act(() => {
      zoomDoubleTap.onEnd!({ pointerType: 0 }, true);
    });
    expect(getZoomTransform()).toEqual({ translateX: 0, translateY: 0, scale: 1 });

    // 重新双击放大并越界翻页 -> 翻到第 2 页后缩放与偏移全部复位为 (1, 0, 0)
    act(() => {
      zoomDoubleTap.onEnd!({ pointerType: 0 }, true);
    });
    expect(getZoomTransform().scale).toBe(2.5);
    act(() => {
      zoomPan.onEnd!({ translationX: -800, translationY: -200, pointerType: 0 }, true);
    });
    expect(onChangeIndex).toHaveBeenCalledWith(2);
    expect(getZoomTransform()).toEqual({ translateX: 0, translateY: 0, scale: 1 });

    act(() => root.unmount());
  });

  it('#94 P2: 开启手指书写时滑到未拆封页仍保持泛滑可用并能滑回上一页', () => {
    const dom = setupDom();
    const onChangeIndex = jest.fn();
    const root = createRoot(dom.window.document.getElementById('root'));

    // 当前在第 4 页（未拆封），且开启了 fingerWriting
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView
            {...makeReaderProps({
              currentIndex: 3,
              openedPages: 3,
              fingerWriting: true,
              onChangeIndex,
            })}
          />
        </V2Provider>,
      );
    });

    // 先进入第 3 页放大态，然后关闭再切到未拆页（直接用受控/内部态：从第 4 页未拆封放大态验证）
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView
            {...makeReaderProps({
              currentIndex: 3,
              openedPages: 3,
              fingerWriting: true,
              zoomIndex: 4,
              onChangeIndex,
              onChangeZoomIndex: jest.fn(),
            })}
          />
        </V2Provider>,
      );
    });

    expect(dom.window.document.querySelector('[data-testid="zoom-sealed-page"]')).not.toBeNull();
    const zoomPan = capturedGestures.filter((g) => g.kind === 'pan' && g.manualActivation === true).pop()!;
    expect(zoomPan.enabled).toBe(true);

    // 向右滑回上一页（第 3 页已拆封）
    act(() => {
      zoomPan.onEnd!({ translationX: 100, translationY: 0, pointerType: 0 }, true);
    });
    expect(onChangeIndex).toHaveBeenCalledWith(3);

    act(() => root.unmount());
  });

  it.skip('#106 P2: TalkScreen.tsx 在空闲、主持忙碌、流式回复与提及开关切换下均常驻显示 talk-ask-host 且不遮挡输入框', () => {
    const scenarios = [
      { name: '横屏空闲', win: { width: 1194, height: 834 }, hostBusy: false, hostMentionOnly: true, streaming: null },
      { name: '竖屏13寸主持忙碌', win: { width: 1032, height: 1376 }, hostBusy: true, hostMentionOnly: true, streaming: null },
      {
        name: '流式回复中且关闭仅@提及',
        win: { width: 834, height: 1194 },
        hostBusy: true,
        hostMentionOnly: false,
        streaming: { messageId: 'live-1', text: '主持人正在回答…' },
      },
    ];

    for (const sc of scenarios) {
      mockWin = sc.win;
      mockApp = {
        isAdmin: false,
        night: 'dim',
        hostSpeaking: sc.hostBusy,
        hostBusy: sc.hostBusy,
        hostMentionOnly: sc.hostMentionOnly,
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
            { roleId: 'r1', displayName: '角色甲' },
            { roleId: 'r2', displayName: '角色乙' },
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
          phaseTitle: '第一幕',
          phases: [],
          hint: null,
          hostActions: null,
          hintTopics: [],
        },
        messages: [],
        whisperMessages: [],
        streamingPublicMessage: sc.streaming,
        cardView: () => ({ seen: false, showBack: false, version: 0 }),
        toggleImmersive: jest.fn(),
        recordCardView: jest.fn(async () => {}),
        inspectCard: jest.fn(async () => {}),
        jumpToCard: jest.fn(),
        jumpToPage: jest.fn(),
        say: jest.fn(async () => ({ ok: true, message: '已发送' })),
        requestHint: jest.fn(async () => ({ ok: true, message: '已请求提示' })),
        executeFlow: jest.fn(async () => ({ ok: true, message: '' })),
        subscribe: () => () => {},
      };

      const dom = setupDom();
      const root = createRoot(dom.window.document.getElementById('root'));
      act(() => {
        root.render(<TalkScreen />);
      });

      const askBtn = dom.window.document.querySelector('[data-testid="talk-ask-host"]') as HTMLButtonElement;
      const inputEl = dom.window.document.querySelector('input') as HTMLInputElement;
      expect(askBtn).not.toBeNull();
      expect(inputEl).not.toBeNull();
      expect(askBtn.disabled).toBe(false);

      act(() => {
        askBtn.click();
      });
      expect(inputEl.value).toContain('@主持人 ');
      expect(mockApp.say).not.toHaveBeenCalled();

      act(() => root.unmount());
    }
  });
});
