import React, { act } from 'react';
import { FullscreenCardViewer } from '../src/components/FullscreenCardViewer';
import { exportRolePdf, shareRolePdfFile, verifyRolePdfAccess, type RolePdfExportOptions } from '../src/data/rolePdfExport';
import { setRolePdfStoreForTest } from '../src/data/rolePdfStore';
import { DownloadScreen } from '../src/screens/DownloadScreen';
import * as theme from '../src/theme/ThemeContext';
import { DAY_PALETTE, NIGHT_PALETTE } from '../src/theme/tokens';
import { Shell } from '../src/screens/Shell';
import type { ClueCard } from '../src/data/models';

let mockApp: unknown;
let mockViewport = { width: 1180, height: 820 };
jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));

const gestureHandlers: Array<{ kind: string; onEnd?: (e: unknown, success: boolean) => void }> = [];

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  notificationAsync: jest.fn(),
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: { Medium: 'medium', Light: 'light' },
}));
jest.mock('expo-audio', () => ({
  IOSOutputFormat: { LINEARPCM: 'lpcm' },
  RecordingPresets: { HIGH_QUALITY: { extension: '.wav', ios: {} } },
  requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: false })),
  setAudioModeAsync: jest.fn(async () => {}),
  useAudioRecorder: () => ({}),
}));
jest.mock('expo-crypto', () => ({}));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => {} }));
jest.mock('expo-file-system', () => ({ File: class { exists = false; } }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-image-picker', () => ({}));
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
jest.mock('@react-native-masked-view/masked-view', () => ({
  __esModule: true,
  default: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('react-native-gesture-handler', () => {
  const chain = (kind: string) => {
    const obj: Record<string, unknown> = { kind };
    const methods = [
      'enabled', 'onStart', 'onUpdate', 'onEnd', 'onBegin', 'onFinalize',
      'onTouchesDown', 'maxDuration', 'maxDistance', 'minDuration',
      'activeOffsetX', 'activeOffsetY', 'failOffsetX', 'failOffsetY',
      'minDistance', 'maxPointers', 'numberOfTaps',
    ];
    for (const m of methods) {
      obj[m] = (fn: unknown) => {
        if (m === 'onEnd') obj.onEnd = fn;
        return obj;
      };
    }
    gestureHandlers.push(obj as { kind: string; onEnd?: (e: unknown, success: boolean) => void });
    return obj;
  };
  return {
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    PointerType: { STYLUS: 1 },
    Gesture: {
      Pinch: () => chain('Pinch'),
      Pan: () => chain('Pan'),
      LongPress: () => chain('LongPress'),
      Tap: () => chain('Tap'),
      Simultaneous: (...args: unknown[]) => args,
      Exclusive: (...args: unknown[]) => args,
    },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, Text: AnimatedView, createAnimatedComponent: (c: unknown) => c },
    ReduceMotion: { Never: 'never', System: 'system', Always: 'always' },
    Extrapolation: { CLAMP: 'clamp' },
    interpolate: (v: number) => v,
    interpolateColor: () => '#ffffff',
    runOnJS: (fn: (...args: unknown[]) => unknown) => fn,
    runOnUI: (fn: (...args: unknown[]) => unknown) => fn,
    Easing: { bezier: () => ({}), inOut: () => ({}), linear: () => ({}), ease: () => ({}) },
    useSharedValue: (v: number) => ({ value: v }),
    useAnimatedProps: () => ({}),
    useAnimatedReaction: (prepare: () => unknown, react: (value: unknown, old: unknown) => void) => {
      const last = React.useRef(null);
      React.useEffect(() => {
        const now = prepare();
        if (now !== last.current) react(now, last.current);
        last.current = now;
      });
    },
    useAnimatedStyle: () => ({}),
    withTiming: (v: number, _cfg?: unknown, cb?: (f: boolean) => void) => {
      if (typeof cb === 'function') cb(true);
      return v;
    },
    withDelay: (_d: number, v: number) => v,
    withSpring: (v: number) => v,
    withRepeat: (v: number) => v,
    withSequence: (v: number) => v,
    cancelAnimation: jest.fn(),
  };
});
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaInsetsContext: require('react').createContext(null),
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('react-native-svg', () => {
  const React = require('react');
  const box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  const shape = () => null;
  const Svg = ({ children }: { children?: React.ReactNode }) => React.createElement('svg', null, children);
  return { __esModule: true, default: Svg, Svg, Circle: shape, Path: shape, Rect: shape, G: box };
});
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios', select: (v: { ios?: unknown; default?: unknown }) => v.ios ?? v.default },
    StyleSheet: {
      create: (styles: unknown) => styles,
      flatten: (s: unknown) => (Array.isArray(s) ? Object.assign({}, ...s) : s ?? {}),
      absoluteFill: {},
      absoluteFillObject: {},
      hairlineWidth: 1,
    },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    KeyboardAvoidingView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Modal: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    View: ({ children, accessibilityLabel, testID }: { children?: React.ReactNode; accessibilityLabel?: string; testID?: string }) =>
      React.createElement('div', { 'aria-label': accessibilityLabel, 'data-testid': testID }, children),
    Text: ({ children }: { children?: React.ReactNode }) => React.createElement('span', null, children),
    ScrollView: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    TextInput: ({ value, onChangeText, placeholder, testID }: Record<string, any>) =>
      React.createElement('input', {
        'data-testid': testID,
        value: value ?? '',
        placeholder,
        onChange: (e: { target: { value: string } }) => onChangeText?.(e.target.value),
      }),
    Image: Object.assign(() => null, { resolveAssetSource: (s: unknown) => s }),
    Alert: { alert: jest.fn() },
    Linking: { openSettings: jest.fn(async () => {}) },
    useWindowDimensions: () => mockViewport,
    Pressable: ({
      children,
      onPress,
      disabled,
      accessibilityLabel,
      accessibilityRole,
      testID,
    }: {
      children: React.ReactNode | ((state: { pressed: boolean }) => React.ReactNode);
      onPress?: () => void;
      disabled?: boolean;
      accessibilityLabel?: string;
      accessibilityRole?: string;
      testID?: string;
    }) =>
      React.createElement('button', {
        onClick: onPress,
        disabled,
        role: accessibilityRole,
        'aria-label': accessibilityLabel,
        'data-testid': testID,
      }, typeof children === 'function' ? children({ pressed: false }) : children),
    AccessibilityInfo: { isReduceMotionEnabled: async () => false, addEventListener: () => ({ remove: () => {} }) },
    Keyboard: { addListener: () => ({ remove: () => {} }) },
  };
});

jest.mock('../src/components/androidSystemUi', () => ({
  useAndroidBack: () => {},
  AndroidSystemBars: () => null,
  registerAndroidBackHandler: () => () => {},
}));
jest.mock('../src/components/AmbientBackdrop', () => ({ AmbientBackdrop: () => null }));
jest.mock('../src/components/DevicesPopover', () => ({ DevicesPopover: () => null }));
jest.mock('react-native-svg', () => {
  const React = require('react');
  const shape = (tag: string) => ({ children }: { children?: React.ReactNode }) => React.createElement(tag, null, children);
  return {
    __esModule: true,
    default: shape('svg'),
    Svg: shape('svg'),
    Circle: shape('circle'),
    Defs: shape('defs'),
    Ellipse: shape('ellipse'),
    G: shape('g'),
    Line: shape('line'),
    LinearGradient: shape('linearGradient'),
    Path: shape('path'),
    RadialGradient: shape('radialGradient'),
    Rect: shape('rect'),
    Stop: shape('stop'),
  };
});
jest.mock('../src/data/rolePdfExport', () => ({
  exportRolePdf: jest.fn(async () => ({ ok: true, message: '' })),
  shareRolePdfFile: jest.fn(async () => {}),
  verifyRolePdfAccess: jest.fn(async () => ({ ok: true, message: '' })),
}));
jest.mock('../src/components/GlassSurface', () => ({
  GlassSurface: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../src/components/NightFilterImage', () => ({ NightFilterImage: () => null }));
jest.mock('../src/components/AbstractClueFace', () => ({ AbstractClueFace: () => null }));
jest.mock('../src/components/SingleSideCardCover', () => ({ SingleSideCardCover: () => null }));
jest.mock('../src/components/useSeatWallpaper', () => ({
  useSeatWallpaper: () => ({
    wallpaperUri: null,
    wallpaperBusy: false,
    wallpaperError: null,
    onChooseWallpaper: jest.fn(),
    onResetWallpaper: jest.fn(),
  }),
}));
jest.mock('../src/data/friction', () => ({
  friction: { tap: jest.fn() },
  shareFriction: jest.fn(async () => {}),
}));
jest.mock('../src/screens/CardTitle', () => require('../src/screens/CardTitle.web'));
jest.mock('../src/components/PhaseSheet', () => ({ PhaseSheet: () => null }));
jest.mock('../src/components/ReadingSheet', () => ({ ReadingSheet: () => null }));
jest.mock('../src/components/RoleSheet', () => ({ RoleSheet: () => null }));
jest.mock('../src/screens/ReaderScreen', () => ({
  ReaderScreen: ({ mode, renderFrame }: { mode: 'role' | 'manual'; renderFrame?: (b: any) => React.ReactNode }) =>
    renderFrame ? renderFrame({
      pageKind: mode === 'role' ? 'role' : 'handbook',
      stage: null, displayPage: 1, pageCount: 2, cover: null, hasCover: false,
      onNavigate: () => {}, onUnseal: () => {}, jumpOpen: false, onJump: () => {},
      penOpen: false, onPen: () => {}, onSpread: () => {}, tip: null, dismiss: () => {},
    }) : null,
}));
jest.mock('../src/screens/TalkScreen', () => ({
  TalkScreen: ({ renderChat }: { renderChat?: (b: any) => React.ReactNode }) =>
    renderChat ? renderChat({
      composer: {
        draft: '', onDraftChange: () => {}, attachedCardIds: [], onAttachCardsChange: () => {},
        onSend: () => {}, onOfflineSend: () => {}, voiceState: 'idle', voiceSeconds: 0,
        canUndoVoice: false, onMicPress: () => {}, onUndoVoice: () => {}, inputLocked: false,
        hintTopics: [], hintDisabled: true, onRequestHint: () => {},
      },
      available: [], messages: [], advance: null,
      question: require('react').createElement('div'),
      onReplay: () => {}, tip: null, onDismiss: () => {},
    }) : null,
}));
jest.mock('../src/screens/WhisperScreen', () => ({
  WhisperScreen: ({ renderChat }: { renderChat?: (b: any) => React.ReactNode }) =>
    renderChat ? renderChat({
      composer: {
        draft: '', onDraftChange: () => {}, attachedCardIds: [], onAttachCardsChange: () => {},
        onSend: () => {}, onOfflineSend: () => {}, voiceState: 'idle', voiceSeconds: 0,
        canUndoVoice: false, onMicPress: () => {}, onUndoVoice: () => {}, inputLocked: false,
        tip: null, onDismissTip: () => {}, pendingReply: false,
      },
      available: [], failed: null, retry: () => {},
    }) : null,
}));

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

function withDom(fn: (container: HTMLElement, root: { render: (el: React.ReactNode) => void; unmount: () => void }) => Promise<void>) {
  return async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    const actGlobal = globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const prevAct = actGlobal.IS_REACT_ACT_ENVIRONMENT;
    actGlobal.IS_REACT_ACT_ENVIRONMENT = true;
    globalThis.window = dom.window as unknown as Window & typeof globalThis;
    globalThis.document = dom.window.document;
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);
    try {
      await fn(container, root);
    } finally {
      await act(async () => root.unmount());
      mockApp = undefined;
      globalThis.window = prevWin;
      globalThis.document = prevDoc;
      actGlobal.IS_REACT_ACT_ENVIRONMENT = prevAct;
    }
  };
}

describe('FullscreenCardViewer 点卡翻面与点空白关闭', () => {
  test('点卡片内区域调用 onFlip，点卡片外空白调用 onClose', withDom(async (_container, root) => {
    gestureHandlers.length = 0;
    const onFlip = jest.fn();
    const onClose = jest.fn();
    const card = {
      cardId: 'c-1',
      groupName: '书房',
      sourceOrder: 1,
      displayName: '书房字条',
      isAvailable: true,
      hasBack: true,
      frontWidth: 1500,
      frontHeight: 1000,
    } as ClueCard;

    mockApp = {
      night: false,
      cardView: () => ({ seen: false, showBack: false }),
      toggleCardSeen: jest.fn(),
      recordCardView: jest.fn(),
      online: true,
      networkImageVersion: 0,
    };

    await act(async () => {
      root.render(React.createElement(FullscreenCardViewer, { card, onFlip, onClose }));
    });

    const tapHandler = [...gestureHandlers].reverse().find((g) => g.kind === 'Tap');
    expect(tapHandler?.onEnd).toBeDefined();

    // 卡片在 1180x820 中居中（约 780x500），中心 (590, 410) 在卡片内
    await act(async () => {
      tapHandler!.onEnd!({ x: 590, y: 410 }, true);
    });
    expect(onFlip).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    // 左上角 (40, 40) 在卡片外空白
    await act(async () => {
      tapHandler!.onEnd!({ x: 40, y: 40 }, true);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  }));
});

describe('V2 Shell 五个分区均显示设置按钮', () => {
  test.each(['book', 'manual', 'cards', 'talk', 'whisper'] as const)(
    'V2 分区 %s 渲染 tool-settings-btn',
    async (section) => {
      await withDom(async (container, root) => {
        mockApp = {
          section,
          immersive: false,
          bookViewOpen: false,
          cardViewerOpen: false,
          bookMorphProgress: 0,
          readingSheetOpen: false,
          phaseSheetOpen: false,
          roleSheetOpen: false,
          truthUnlocked: false,
          truthPageCount: 0,
          isAdmin: false,
          online: true,
          hostSpeaking: false,
          hostBusy: false,
          cardsToPrepare: 0,
          cardsPrepared: 0,
          myRoleId: 'r1',
          myRole: { roleId: 'r1', displayName: '刘伯钊' },
          ui: { phaseTitle: '第一幕', phaseIndex: 0, phaseCount: 2, hint: '' },
          catalog: { storyState: 'Running', roles: [{ roleId: 'r1', displayName: '刘伯钊' }], cards: [], devices: [] },
          readerNotes: { subscribe: () => () => {}, tool: 'off', penColorKey: 'ink', canUndo: () => false, canRedo: () => false, strokesFor: () => [] },
          pageAvailable: () => true,
          cardView: () => ({ seen: false, showBack: false }),
          hasInspectedCard: () => false,
          clearPendingFocusCard: jest.fn(),
          setCardViewerOpen: jest.fn(),
          toggleImmersive: jest.fn(),
          effectiveMeAvatar: { kind: 'nameplate', label: '刘伯钊' },
          effectiveHostAvatar: { kind: 'codex' },
          whisperMessages: [],
          clearAvatarError: jest.fn(),
          hasNewCards: false,
          unreadTalk: 0,
          unreadWhisper: 0,
          night: 'dim',
          select: jest.fn(),
          notify: jest.fn(),
        };

        await act(async () => {
          root.render(React.createElement(Shell));
        });

        const settingsBtn = container.querySelector('[data-testid="tool-settings-btn"]');
        expect(settingsBtn).not.toBeNull();
      })();
    },
  );
});

function transferApp() {
  const role = { roleId: 'r1', displayName: '测试角色' };
  const page = '/tablet/role/source/1';
  return {
    stage: 'inGame',
    section: 'book', immersive: false, bookViewOpen: false, cardViewerOpen: false, bookMorphProgress: 0,
    phaseSheetOpen: false, readingSheetOpen: false, roleSheetOpen: false, isAdmin: false, online: true,
    hostSpeaking: true, hostBusy: false, myRoleId: 'r1', myRole: role, rolePageCount: 2, sessionId: 's1',
    ui: { phaseTitle: '测试', phaseIndex: 0, phaseCount: 2 },
    readerNotes: { subscribe: () => () => {}, tool: 'off', penColorKey: 'ink', canUndo: () => false, canRedo: () => false, strokesFor: () => [] },
    pageAvailable: () => true,
    cardView: () => ({ seen: false, showBack: false }),
    hasInspectedCard: () => false,
    clearPendingFocusCard: jest.fn(),
    setCardViewerOpen: jest.fn(),
    toggleImmersive: jest.fn(),
    effectiveMeAvatar: { kind: 'nameplate', label: '测试角色' },
    effectiveHostAvatar: { kind: 'codex' },
    whisperMessages: [],
    clearAvatarError: jest.fn(),
    catalog: { storyState: 'Ready', roles: [role], cards: [], devices: [] },
    hasNewCards: false, unreadTalk: 0, unreadWhisper: 0, night: 'dim', select: jest.fn(), notify: jest.fn(),
    readerManifest: { items: [1, 2].map(n => ({ path: '/tablet/role/source/' + n, version: 'v1' })) },
    readerCache: {
      authorizedPaths: new Set([page, '/tablet/handbook/source/1', '/tablet/truth/source/1', '/tablet/cards/c/front']),
      readyPaths: new Set([page]),
    },
    downloadBannerVisible: true, downloadPercent: 25, downloadInterrupted: false, restartReaderDownload: jest.fn(),
  };
}

test('角色本面板先预览，取消后立即重做；旧任务不得覆盖新进度，分享先复核', withDom(async (container, root) => {
  mockApp = transferApp();
  const generate = jest.mocked(exportRolePdf);
  const runs: Array<{ options: RolePdfExportOptions; finish: (uri: string) => void }> = [];
  generate.mockImplementation((_app, options) => new Promise(resolve => {
    runs.push({ options: options!, finish: uri => resolve({ ok: true, uri, message: '' }) });
  }));
  const click = async (id: string) => act(async () => container.querySelector<HTMLButtonElement>('[data-testid="' + id + '"]')!.click());
  await act(async () => root.render(React.createElement(Shell)));
  await click('reader-export-btn');
  expect(container.textContent).toContain('导出角色本');
  expect(container.textContent).toContain('共 2 页');
  expect(generate).not.toHaveBeenCalled();
  await click('pdf-action-btn');
  await click('pdf-cancel-btn');
  expect(runs[0]!.options.isCancelled!()).toBe(true);
  await click('reader-export-btn');
  await click('pdf-action-btn');
  await act(async () => {
    runs[1]!.options.onProgress!({ page: 1, total: 2 });
    runs[0]!.options.onProgress!({ page: 2, total: 2 });
    runs[0]!.finish('old');
  });
  expect(container.textContent).toContain('第 1 / 2 页');
  await act(async () => runs[1]!.finish('new'));
  expect(container.textContent).toContain('PDF 已生成');
  await click('pdf-cancel-btn');
  await click('reader-export-btn');
  jest.mocked(shareRolePdfFile).mockRejectedValueOnce(new Error('disk'));
  await click('pdf-action-btn');
  expect(container.textContent).toContain('分享失败');
  expect(shareRolePdfFile).toHaveBeenCalledWith('new');
  await click('pdf-action-btn');
  expect(verifyRolePdfAccess).toHaveBeenCalledTimes(2);
  expect(generate).toHaveBeenCalledTimes(2);
  expect(shareRolePdfFile).toHaveBeenCalledTimes(2);
}));

test('分享含手写批注的已拆页需要单独点击，不改变下次默认原稿导出', withDom(async (container, root) => {
  mockApp = { ...transferApp(), openedPages: 1 };
  const generate = jest.mocked(exportRolePdf).mockClear();
  generate.mockResolvedValueOnce({ ok: true, message: '' }).mockResolvedValueOnce({ ok: true, uri: 'original', message: '' });
  const click = async (id: string) => act(async () => container.querySelector<HTMLButtonElement>('[data-testid="' + id + '"]')!.click());
  await act(async () => root.render(React.createElement(Shell)));
  await click('reader-export-btn');
  expect(container.textContent).toContain('分享已拆的 1 页，含手写批注');
  expect(generate).not.toHaveBeenCalled();
  await click('pdf-export-opened-btn');
  expect(generate.mock.calls[0]?.[1]).toMatchObject({ share: true, includeLocalInk: true });
  await click('reader-export-btn');
  await click('pdf-action-btn');
  expect(generate.mock.calls[1]?.[1]).toMatchObject({ share: false, includeLocalInk: false });
}));

test('T2 公聊已有朗读控件时不再重复展示顶栏停止；其他页仍可停止', withDom(async (container, root) => {
  const app = { ...transferApp(), section: 'talk', hostPaused: false };
  mockApp = app;
  const render = () => act(async () => root.render(React.createElement(Shell)));
  const shellStop = () => container.querySelector('[data-testid="shell-stop-speaking-btn"]');
  const chatStop = () => container.querySelector('[data-testid="talk-playback-stop"]');
  await render();
  expect(shellStop()).toBeNull();
  expect(chatStop()).not.toBeNull();
  expect(container.textContent).not.toContain('主持人正在说');
  expect(container.textContent).toContain('25%');
  Object.assign(app, { hostBusy: true, hostSpeaking: false, hostPaused: true });
  await render();
  expect(container.querySelector('[aria-label="继续播报"]')).not.toBeNull();
  expect(container.querySelector('[aria-label="正在回应"]')).toBeNull();
  app.hostPaused = false;
  await render();
  expect(container.querySelector('[aria-label="正在回应"]')).not.toBeNull();
  Object.assign(app, { hostBusy: false, hostSpeaking: true, section: 'whisper' });
  await render();
  expect(chatStop()).not.toBeNull();
  Object.assign(app, { section: 'book', myRoleId: null, myRole: null });
  await render();
  expect(shellStop()).not.toBeNull();
}));

test('下载条与主持人、设置共存，打开四类明细，中断重试，完成后消失', withDom(async (container, root) => {
  const app = transferApp();
  mockApp = app;
  const render = () => act(async () => root.render(React.createElement(Shell)));
  const banner = () => container.querySelector<HTMLButtonElement>('[data-testid="shell-download-banner"]');
  await render();
  expect(container.textContent).toContain('主持人正在说');
  expect(container.querySelector('[data-testid="tool-settings-btn"]')).not.toBeNull();
  expect(banner()!.textContent).toContain('正在下载剧本 25%');
  await act(async () => banner()!.click());
  expect(container.textContent).toContain('角色本1 / 1手册0 / 1真相0 / 1线索0 / 1');
  await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="download-detail-close"]')!.click());
  app.downloadInterrupted = true;
  await render();
  expect(banner()!.textContent).toContain('下载中断，点这里重试');
  await act(async () => banner()!.click());
  expect(app.restartReaderDownload).toHaveBeenCalledTimes(1);
  app.downloadBannerVisible = false;
  await render();
  expect(banner()).toBeNull();
}));

test.each([
  [820, 1180, false], [1180, 820, false], [820, 1180, true], [1180, 820, true],
] as const)('下载页无字节总数也能进场，进场后下载和主持标签并存 %i×%i 夜间 %s', async (width, height, night) => {
  const palette = jest.spyOn(theme, 'useTheme').mockReturnValue(night ? NIGHT_PALETTE : DAY_PALETTE);
  mockViewport = { width, height };
  try {
    await withDom(async (container, root) => {
      const app = { ...transferApp(), downloadTotalBytes: 0, skipDownload: jest.fn() };
      Object.assign(app.readerCache, { busy: true, ready: 1, total: 4, usedBytes: 100, lastError: null, complete: false });
      mockApp = app;
      for (const state of [{ online: true }, { online: false },
        { online: true, downloadSpaceShortage: { availableBytes: 5, requiredBytes: 100 } }]) {
        Object.assign(app, state);
        await act(async () => root.render(React.createElement(DownloadScreen)));
        expect(container.textContent).toContain('downloadSpaceShortage' in state ? '还差' : '25%');
        const skip = container.querySelector<HTMLButtonElement>('[data-testid="download-enter-btn"]')!;
        expect(skip.getAttribute('aria-label')).toBe('先进去玩');
        await act(async () => skip.click());
      }
      expect(app.skipDownload).toHaveBeenCalledTimes(3);
      await act(async () => root.render(React.createElement(Shell)));
      expect(container.textContent).toContain('主持人正在说');
      expect(container.textContent).toContain('正在下载剧本 25%');
      expect(container.querySelector('[data-testid="tool-settings-btn"]')).not.toBeNull();
    })();
  } finally {
    mockViewport = { width: 1180, height: 820 };
    palette.mockRestore();
  }
});

test('冷启动恢复同一份 PDF，分享被拒绝时绝不打开系统面板', withDom(async (container, root) => {
  mockApp = transferApp();
  const share = jest.mocked(shareRolePdfFile).mockClear();
  const generate = jest.mocked(exportRolePdf).mockClear();
  setRolePdfStoreForTest({ find: async () => 'saved', save: async (_, uri) => uri, clear: async () => {} });
  try {
    await act(async () => root.render(React.createElement(Shell)));
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="reader-export-btn"]')!.click());
    expect(container.textContent).toContain('PDF 已生成');
    jest.mocked(verifyRolePdfAccess).mockResolvedValueOnce({ ok: false, message: '授权已失效' });
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="pdf-action-btn"]')!.click());
    expect(container.textContent).toContain('授权已失效');
    expect(generate).not.toHaveBeenCalled();
    expect(share).not.toHaveBeenCalled();
  } finally { setRolePdfStoreForTest(null); }
}));
