import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { V2Provider } from '../src/v2/theme';
import { DownloadView, type DownloadStackItem } from '../src/v2-pages/DownloadView';
import { PdfExportModal, type PdfExportModalProps } from '../src/v2-pages/PdfExportModal';
import { DownloadScreen } from '../src/screens/DownloadScreen';

const { createRoot } = require('react-dom/client');

interface MockImageCall {
  source: unknown;
  onError?: () => void;
}

const renderedImages: MockImageCall[] = [];
let mockApp: Record<string, unknown>;

jest.mock('../src/data/AppStateContext', () => ({
  useAppState: () => mockApp,
}));
jest.mock('../src/screens/useTabletControls', () => ({
  useTabletControls: () => ({
    openSettings: jest.fn(),
    settings: { visible: false, onClose: jest.fn() },
  }),
}));
jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    isDark: true,
    bg: '#161412',
    ink: '#f0e7d8',
    ink2: '#b8ac99',
    ink3: '#7a7062',
    brass: '#c89b54',
    on: '#161412',
    panel: '#221e1a',
    glow: '#c89b54',
  }),
}));
jest.mock('../src/theme/motion', () => ({
  useAppReducedMotion: () => true,
}));
jest.mock('../src/theme/designAnimation', () => ({
  designAnimation: () => ({}),
}));
jest.mock('../src/theme/cssMotion', () => ({
  MotionView: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../src/utils/sfx', () => ({
  playSfx: () => {},
}));
jest.mock('../src/v2-pages/ReadingSettingsModal', () => ({
  ReadingSettingsModal: () => null,
}));
jest.mock('expo-blur', () => ({ BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('expo-image', () => {
  const React = require('react');
  return {
    Image: ({ source, onError }: { source: unknown; onError?: () => void }) => {
      renderedImages.push({ source, onError });
      return React.createElement('img', { 'data-testid': 'mock-expo-image', src: typeof source === 'object' && source && 'uri' in source ? (source as { uri: string }).uri : '' });
    },
  };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
  Gesture: { Pan: () => ({}) },
}));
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
    Polyline: shape,
    Rect: shape,
    Defs: box,
    RadialGradient: box,
    Stop: shape,
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
    React.createElement('div', { 'data-testid': testID }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: unknown) => C },
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, ease: () => 0 },
    ReduceMotion: { Never: 'never' },
    useSharedValue: (v: unknown) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    withDelay: (_d: unknown, v: unknown) => v,
    withTiming: (v: unknown) => v,
    withRepeat: (v: unknown) => v,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios' },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    AccessibilityInfo: {
      isReduceTransparencyEnabled: async () => false,
      addEventListener: () => ({ remove: () => {} }),
    },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      hairlineWidth: 1,
    },
    View: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('div', { 'data-testid': testID }, children),
    Text: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('span', { 'data-testid': testID }, children),
    Pressable: ({ children, testID, onPress, disabled, accessibilityLabel }: any) =>
      React.createElement(
        'button',
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          disabled: !!disabled,
          onClick: () => !disabled && onPress?.(),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
  };
});

function withDom(run: (ctx: { container: HTMLElement; root: { render: (n: React.ReactNode) => void; unmount: () => void } }) => void) {
  return () => {
    renderedImages.length = 0;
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
      run({ container, root });
    } finally {
      act(() => root.unmount());
      globalThis.window = prevWin;
      globalThis.document = prevDoc;
      actGlobal.IS_REACT_ACT_ENVIRONMENT = prevAct;
    }
  };
}

describe('Tablet broken-cover anti-flicker & fallback resilience', () => {
  it('DownloadView tracks failed covers by stable URI key across fresh object literals without retry loop', withDom(({ container, root }) => {
    const makeStacks = (uri: string): DownloadStackItem[] => [
      { key: 'role', label: '角色本', progress: 50, image: { uri, headers: { Authorization: 'Bearer tok' } } },
      { key: 'handbook', label: '流程手册', progress: 0, image: null },
      { key: 'truth', label: '真相复盘', progress: 0, image: null },
      { key: 'cards', label: '线索卡', progress: 0, image: null },
    ];

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <DownloadView status="downloading" percent={50} stacks={makeStacks('https://host/role-broken.jpg')} />
        </V2Provider>,
      );
    });

    expect(container.querySelectorAll('[data-testid="mock-expo-image"]').length).toBe(2);
    expect(container.querySelector('[data-testid="download-material-thumb-role"]')).toBeNull();

    // Trigger onError once
    const firstOnError = renderedImages[0]?.onError;
    expect(firstOnError).toBeDefined();
    act(() => {
      firstOnError?.();
    });

    // Falls back immediately to placeholder thumbnail
    expect(container.querySelectorAll('[data-testid="mock-expo-image"]').length).toBe(0);
    expect(container.querySelector('[data-testid="download-material-thumb-role"]')).not.toBeNull();

    // Re-render with a brand-new object literal having the SAME URI -> must stay fallen back (no retry loop / flicker)
    const countBeforeRerender = renderedImages.length;
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <DownloadView status="downloading" percent={75} stacks={makeStacks('https://host/role-broken.jpg')} />
        </V2Provider>,
      );
    });
    expect(renderedImages.length).toBe(countBeforeRerender);
    expect(container.querySelectorAll('[data-testid="mock-expo-image"]').length).toBe(0);
    expect(container.querySelector('[data-testid="download-material-thumb-role"]')).not.toBeNull();

    // Changing to a DIFFERENT URI recovers and renders the new image
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <DownloadView status="downloading" percent={80} stacks={makeStacks('https://host/role-fixed.jpg')} />
        </V2Provider>,
      );
    });
    expect(container.querySelectorAll('[data-testid="mock-expo-image"]').length).toBe(2);
  }));

  it('DownloadScreen memoizes roleCover source across re-renders so broken role covers trigger onError once', withDom(({ container, root }) => {
    const cache = {
      authorizedPaths: ['/tablet/role/1'],
      get readyPaths(): ReadonlySet<string> { return new Set<string>(); },
      has: () => false,
      fileUrl: () => null,
      dataUri: () => null,
      busy: true,
      complete: false,
      lastError: null,
      total: 1,
      ready: 0,
    };
    const makeApp = (downloadPercent: number) => ({
      stage: 'inGame',
      online: true,
      api: {
        imageSource: (path: string) => ({ uri: `https://host${path}`, headers: { 'X-Token': 'abc' } }),
      },
      myRoleId: 'role-1',
      readerAuthorizationPending: false,
      downloadSpaceShortage: null,
      downloadFailed: false,
      downloadPercent,
      networkImageVersion: '1',
      handbookPageCount: 0,
      truthUnlocked: false,
      truthPageCount: 0,
      themePref: 'dark',
      night: 'on',
      glassStyle: 'regular',
      readerCache: cache,
      catalog: {
        generation: 1,
        sessionId: 'sess-1',
        mine: 'role-1',
        roles: [{ roleId: 'role-1', displayName: '沈知微', publicImageUrl: '/tablet/roles/role-1.jpg' }],
      },
      restartReaderDownload: jest.fn(async () => {}),
      skipDownload: jest.fn(),
    });

    mockApp = makeApp(20);
    act(() => { root.render(<DownloadScreen />); });
    const firstSource = renderedImages[0]?.source as { uri: string; headers?: Record<string, string> };
    expect(firstSource.uri).toContain('https://host/tablet/roles/role-1.jpg?v=1');
    expect(firstSource.headers).toEqual({ 'X-Token': 'abc' });

    // Re-rendering without error keeps the exact same memoized object reference
    mockApp = makeApp(40);
    act(() => { root.render(<DownloadScreen />); });
    expect(renderedImages[renderedImages.length - 1]?.source).toBe(firstSource);

    // Trigger onError once on role cover
    act(() => { renderedImages[0]?.onError?.(); });
    expect(container.querySelectorAll('[data-testid="mock-expo-image"]').length).toBe(0);

    // Re-render on download progress tick -> no retry flicker
    const imagesAfterError = renderedImages.length;
    mockApp = makeApp(65);
    act(() => { root.render(<DownloadScreen />); });
    expect(renderedImages.length).toBe(imagesAfterError);
    expect(container.querySelector('[data-testid="download-material-thumb-role"]')).not.toBeNull();
  }));

  it('PdfExportModal falls back to roleName plate on cover Image onError and resets when coverSource changes', withDom(({ container, root }) => {
    const baseProps: PdfExportModalProps = {
      visible: true,
      stage: 'pick',
      coverSource: { uri: 'https://host/broken-cover.jpg' },
      roleName: '沈知微',
      totalPages: 12,
      openedPages: 4,
      progress: 0,
      onExportAll: jest.fn(),
      onShare: jest.fn(),
      onRetry: jest.fn(),
      onClose: jest.fn(),
    };

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <PdfExportModal {...baseProps} />
        </V2Provider>,
      );
    });

    // Both cover Images render and have onError handlers
    expect(container.querySelectorAll('[data-testid="mock-expo-image"]').length).toBe(2);
    expect(renderedImages[0]?.onError).toBeDefined();
    expect(renderedImages[1]?.onError).toBeDefined();
    expect(container.querySelector('[data-testid="pdf-cover-fallback"]')).toBeNull();

    // Trigger error on cover image -> switches to roleName fallback plate
    act(() => {
      renderedImages[1]?.onError?.();
    });
    expect(container.querySelectorAll('[data-testid="mock-expo-image"]').length).toBe(0);
    const fallback = container.querySelector('[data-testid="pdf-cover-fallback"]');
    expect(fallback).not.toBeNull();
    expect(fallback?.textContent).toContain('沈知微');

    // Re-rendering with a brand-new object literal having the SAME URI must NOT remount <Image> or flicker
    const countBeforeRerender = renderedImages.length;
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <PdfExportModal {...baseProps} progress={50} coverSource={{ uri: 'https://host/broken-cover.jpg' }} />
        </V2Provider>,
      );
    });
    expect(renderedImages.length).toBe(countBeforeRerender);
    expect(container.querySelectorAll('[data-testid="mock-expo-image"]').length).toBe(0);
    expect(container.querySelector('[data-testid="pdf-cover-fallback"]')).not.toBeNull();

    // Updating coverSource URI resets error state and renders the new cover Images again
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <PdfExportModal {...baseProps} coverSource={{ uri: 'https://host/fixed-cover.jpg' }} />
        </V2Provider>,
      );
    });
    expect(container.querySelectorAll('[data-testid="mock-expo-image"]').length).toBe(2);
    expect(container.querySelector('[data-testid="pdf-cover-fallback"]')).toBeNull();
  }));
});
