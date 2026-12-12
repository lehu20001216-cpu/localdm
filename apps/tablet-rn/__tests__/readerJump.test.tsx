import React, { act } from 'react';
import { ReaderScreen } from '../src/screens/ReaderScreen';

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

let mockApp: any;

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
}));

jest.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));

jest.mock('react-native-gesture-handler', () => {
  const chain = (): any => ({
    activeOffsetX: () => chain(),
    failOffsetY: () => chain(),
    onUpdate: () => chain(),
    onEnd: () => chain(),
    onStart: () => chain(),
    onFinalize: () => chain(),
    onTouchesDown: () => chain(),
    enabled: () => chain(),
    maxDuration: () => chain(),
    maxDistance: () => chain(),
    minDistance: () => chain(),
    minDuration: () => chain(),
  });
  return {
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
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
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  return {
    __esModule: true,
    default: { View: AnimatedView },
    Easing: { bezier: () => ({}), inOut: () => ({}), linear: () => ({}) },
    Extrapolation: { CLAMP: 'clamp' },
    interpolate: (v: number) => v,
    runOnJS: (fn: (...args: any[]) => unknown) => fn,
    useSharedValue: (v: number) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    withSpring: (v: number) => v,
    withTiming: (v: number) => v,
  };
});

jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios' },
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => false,
      addEventListener: () => ({ remove: () => {} }),
    },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      hairlineWidth: 1,
    },
    View: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    Text: ({ children }: { children?: React.ReactNode }) => React.createElement('span', null, children),
    ScrollView: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    useWindowDimensions: () => ({ width: 1180, height: 820 }),
    Pressable: ({
      children,
      onPress,
      disabled,
      accessibilityLabel,
    }: {
      children?: React.ReactNode;
      onPress?: () => void;
      disabled?: boolean;
      accessibilityLabel?: string;
    }) => React.createElement('button', { onClick: onPress, disabled, 'aria-label': accessibilityLabel }, children),
  };
});

jest.mock('../src/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../src/components/GlassModal', () => ({
  GlassModal: ({ visible, children }: { visible: boolean; children?: React.ReactNode }) => {
    const React = require('react');
    return visible ? React.createElement('div', { 'data-testid': 'jump-modal' }, children) : null;
  },
}));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/GlassSurface', () => ({
  GlassSurface: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../src/components/NativePencilCanvas', () => ({ NativePencilCanvas: () => null }));
jest.mock('../src/components/NightFilterImage', () => ({ NightFilterImage: () => null }));
jest.mock('../src/components/SegmentedControl', () => ({ SegmentedControl: () => null }));
jest.mock('../src/components/unseal/kinds', () => ({ KINDS: ['meteor'], shakeAt: () => 0 }));
jest.mock('../src/components/unseal/sfx', () => ({ preloadUnsealSfx: () => {}, playOpenSfx: () => {} }));
jest.mock('../src/components/unseal/NumeralFill', () => ({ NumeralFill: () => null }));
jest.mock('../src/components/unseal/UnsealFx', () => ({ UnsealFx: () => null }));
jest.mock('../src/data/meteorPage', () => ({ getMeteorPage: async () => null }));
jest.mock('../src/data/pageImages', () => ({
  pageImageSource: () => ({ kind: 'uri', uri: 'http://localhost/p.png' }),
  pageImageUri: () => 'http://localhost/p.png',
}));
jest.mock('../src/data/fakeAssets', () => ({ resolveImageSource: (x: unknown) => x }));
jest.mock('../src/data/nativeBridge', () => ({
  getNativeImageViewerModule: () => null,
  isNativePencilKitAvailable: () => false,
  PencilKitBridge: { clearPage: async () => {} },
}));
jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    ink: '#fff',
    ink2: '#eee',
    ink3: '#ddd',
    brass: '#aa0',
    on: '#000',
    line: '#444',
    warn: '#f66',
  }),
}));
jest.mock('../src/screens/BookView', () => ({ BookView: () => null }));
jest.mock('../src/screens/BookTransition', () => ({ BookTransition: () => null }));

describe('ReaderScreen 底部页码跳页', () => {
  it('角色本仅允许跳转到已拆页，未拆页保持禁用', async () => {
    const setPage = jest.fn();
    mockApp = {
      pencilSessionKey: 's1',
      pencilRoleKey: 'r1',
      rolePageCount: 5,
      handbookPageCount: 12,
      truthPageCount: 0,
      hasTruth: false,
      page: 1,
      handbookPage: 1,
      truthPage: 1,
      openedPages: 3,
      bookViewOpen: false,
      immersive: false,
      scratchPanelOpen: false,
      scratchPanelFraction: 0.35,
      night: false,
      showDemoMode: false,
      api: null,
      pendingToast: null,
      setPage,
      setHandbookPage: jest.fn(),
      setTruthPage: jest.fn(),
      setBookViewOpen: jest.fn(),
      toggleImmersive: jest.fn(),
      setPencilToolPickerVisible: jest.fn(),
      readerNotes: { notebookVisible: false, strokesFor: () => [], draftFor: () => null, clearPageStrokes: jest.fn() },
    };

    const dom = new JSDOM('<!doctype html><html><body></body></html>');
    const prevDocument = globalThis.document;
    const prevActEnv = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(React.createElement(ReaderScreen, { mode: 'role' }));
      });

      const pnoBtn = container.querySelector('button[aria-label="当前第 1 页，共 5 页，点击跳转页码"]') as HTMLButtonElement;
      expect(pnoBtn).not.toBeNull();

      await act(async () => {
        pnoBtn.click();
      });

      const page4Btn = container.querySelector('button[aria-label="第 4 页，尚未拆封"]') as HTMLButtonElement;
      expect(page4Btn.disabled).toBe(true);
      await act(async () => {
        page4Btn.click();
      });
      expect(setPage).not.toHaveBeenCalled();

      const page2Btn = container.querySelector('button[aria-label="跳转到第 2 页"]') as HTMLButtonElement;
      expect(page2Btn.disabled).toBe(false);
      await act(async () => {
        page2Btn.click();
      });
      expect(setPage).toHaveBeenCalledWith(2);

      await act(async () => {
        root.unmount();
      });
    } finally {
      container.remove();
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    }
  });
});
