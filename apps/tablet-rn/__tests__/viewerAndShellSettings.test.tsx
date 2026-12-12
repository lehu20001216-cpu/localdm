import React, { act } from 'react';
import { FullscreenCardViewer } from '../src/components/FullscreenCardViewer';
import { Shell } from '../src/screens/Shell';
import type { ClueCard } from '../src/data/models';

let mockApp: unknown;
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
jest.mock('react-native-gesture-handler', () => {
  const chain = (kind: string) => {
    const obj: Record<string, unknown> = { kind };
    const methods = [
      'onStart', 'onUpdate', 'onEnd', 'onBegin', 'onFinalize',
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
    default: { View: AnimatedView },
    Extrapolation: { CLAMP: 'clamp' },
    interpolate: (v: number) => v,
    runOnJS: (fn: (...args: unknown[]) => unknown) => fn,
    Easing: { bezier: () => ({}), inOut: () => ({}), linear: () => ({}) },
    useSharedValue: (v: number) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    withTiming: (v: number, _cfg?: unknown, cb?: (f: boolean) => void) => {
      if (typeof cb === 'function') cb(true);
      return v;
    },
    withSpring: (v: number) => v,
    withRepeat: (v: number) => v,
    withSequence: (v: number) => v,
  };
});
jest.mock('react-native-safe-area-context', () => ({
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
    Platform: { OS: 'ios' },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      hairlineWidth: 1,
    },
    Modal: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    View: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    Text: ({ children }: { children?: React.ReactNode }) => React.createElement('span', null, children),
    ScrollView: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    Image: () => null,
    useWindowDimensions: () => ({ width: 1180, height: 820 }),
    Pressable: ({
      children,
      onPress,
      disabled,
      accessibilityLabel,
      accessibilityRole,
      testID,
    }: {
      children: React.ReactNode;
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
      }, children),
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
jest.mock('../src/components/GlassSurface', () => ({
  GlassSurface: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../src/components/NightFilterImage', () => ({ NightFilterImage: () => null }));
jest.mock('../src/components/AbstractClueFace', () => ({ AbstractClueFace: () => null }));
jest.mock('../src/components/SingleSideCardCover', () => ({ SingleSideCardCover: () => null }));
jest.mock('../src/components/PhaseSheet', () => ({ PhaseSheet: () => null }));
jest.mock('../src/components/ReadingSheet', () => ({ ReadingSheet: () => null }));
jest.mock('../src/components/RoleSheet', () => ({ RoleSheet: () => null }));
jest.mock('../src/components/SideDrawer', () => ({
  SideDrawer: () => null,
  toggleDrawerTab: jest.fn(),
}));
jest.mock('../src/screens/CardsScreen', () => ({ CardsScreen: () => null }));
jest.mock('../src/screens/ReaderScreen', () => ({ ReaderScreen: () => null }));
jest.mock('../src/screens/TalkScreen', () => ({ TalkScreen: () => null }));
jest.mock('../src/screens/WhisperScreen', () => ({ WhisperScreen: () => null }));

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

describe('Shell 五个分区均显示设置按钮', () => {
  test.each(['book', 'manual', 'cards', 'talk', 'whisper'] as const)(
    '分区 %s 渲染 tool-settings-btn',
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
          scratchPanelOpen: false,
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
          readerNotes: { notebookVisible: false, tool: 'off' },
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
