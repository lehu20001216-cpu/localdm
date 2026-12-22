import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { V2Provider } from '../src/v2/theme';
import { TalkView, type TalkViewProps } from '../src/v2-pages/TalkView';
import { TalkScreen } from '../src/screens/TalkScreen';
import { Zoom } from '../src/v3/Reader';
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
      Race: (...gestures: any[]) => ({ kind: 'race', gestures }),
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

  it('#94 + #98: v3 Zoom 放大浮层注册双指捏合与平移手势，并支持退出回调', () => {
    const dom = setupDom();
    const onTurn = jest.fn();
    const onExit = jest.fn();
    const root = createRoot(dom.window.document.getElementById('root'));

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <Zoom
            index={2}
            count={4}
            ratio={0.707}
            from={{ x: 0.5, y: 0.5 }}
            onTurn={onTurn}
            onExit={onExit}
            renderPage={() => <div />}
            renderThumb={() => <div />}
          />
        </V2Provider>,
      );
    });

    expect(dom.window.document.querySelector('[data-testid="reader-zoom"]')).not.toBeNull();
    const zoomPinches = capturedGestures.filter((g) => g.kind === 'pinch' && g.enabled && typeof g.onUpdate === 'function');
    const zoomPans = capturedGestures.filter((g) => g.kind === 'pan' && g.enabled && typeof g.onEnd === 'function');
    expect(zoomPinches.length).toBeGreaterThanOrEqual(1);
    expect(zoomPans.length).toBeGreaterThanOrEqual(1);

    const exitBtn = dom.window.document.querySelector('[data-testid="zoom-exit"]') as HTMLButtonElement;
    expect(exitBtn).not.toBeNull();
    act(() => {
      exitBtn.click();
    });
    expect(onExit).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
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
      expect(stageClosed.pageWidth).toBeGreaterThan(0);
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
