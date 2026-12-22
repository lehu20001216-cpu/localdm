import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { V2Provider } from '../src/v2/theme';
import { ClueThumb, type V2Clue } from '../src/v2/ClueCard';
import { PickView, type PickViewProps } from '../src/v3/Pick';
import { NativePencilCanvas } from '../src/components/NativePencilCanvas';
import { ChatMessageBlocks } from '../src/components/ChatMessageBlocks';

const { createRoot } = require('react-dom/client');

const mockAdminAction = jest.fn(async () => ({ ok: true, message: '' }));
const mockAppState: any = {
  api: {},
  online: true,
  hostBusy: false,
  isAdmin: true,
  myRoleId: 'r1',
  night: 'off',
  showDemoMode: false,
  catalog: { cards: [] },
  ui: {
    hostActions: {
      confirmCorrection: true,
      dismissCorrection: true,
    },
  },
  adminActionContext: () => ({ phase: 'discuss' }),
  adminAction: mockAdminAction,
  cardView: () => ({ showBack: false, seen: false }),
  jumpToCard: jest.fn(),
  jumpToPage: jest.fn(),
};

let lastExpoImageOnError: (() => void) | undefined;

jest.mock('../src/data/useAppSelector', () => ({
  useAppStateRef: () => mockAppState,
  useAppSelector: (selector: (s: any) => any) => selector(mockAppState),
}));
jest.mock('expo-modules-core', () => ({
  requireNativeViewManager: () => null,
  requireOptionalNativeModule: () => null,
}));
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
    Image: ({
      source,
      testID,
      onError,
    }: {
      source?: { uri?: string; headers?: Record<string, string> } | number;
      testID?: string;
      onError?: () => void;
    }) => {
      lastExpoImageOnError = onError;
      return React.createElement('img', {
        'data-testid': testID ?? 'expo-image',
        src: typeof source === 'object' && source?.uri ? source.uri : 'local-asset',
        'data-headers': typeof source === 'object' && source?.headers ? JSON.stringify(source.headers) : '',
      });
    },
  };
});
jest.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/data/nativeBridge', () => ({
  isNativePencilKitAvailable: () => false,
}));
jest.mock('../src/components/GlassSurface', () => {
  const React = require('react');
  return {
    GlassSurface: ({ children, style }: { children?: React.ReactNode; style?: any }) => {
      const flat = Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style;
      return React.createElement(
        'div',
        {
          'data-testid': 'glass-surface',
          'data-padding-left': flat?.paddingLeft ?? '',
          'data-padding-right': flat?.paddingRight ?? '',
        },
        children,
      );
    },
  };
});
jest.mock('../src/components/ActionPressable', () => {
  const React = require('react');
  return {
    ActionPressable: ({ children, onPress, disabled, accessibilityLabel, testID }: any) =>
      React.createElement(
        'button',
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          disabled: Boolean(disabled),
          onClick: () => {
            if (!disabled) onPress?.();
          },
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
  };
});
jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    bg: '#121715',
    deep: '#0b0e0d',
    panel: '#1a211e',
    ink: '#e8e4da',
    ink2: '#b8b3a6',
    ink3: '#8a867c',
    brass: '#d9b26f',
    on: '#121715',
    line: '#2a302d',
    warn: '#d97757',
    paper: '#f5f0e5',
    paperInk: '#2c1e16',
    isDark: true,
  }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('react-native-svg', () => {
  const React = require('react');
  const box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  const shape = () => React.createElement('div');
  return {
    __esModule: true,
    default: box,
    Svg: box,
    Circle: shape,
    Ellipse: shape,
    Path: shape,
    Defs: box,
    RadialGradient: box,
    Stop: shape,
  };
});
jest.mock('react-native-gesture-handler', () => {
  const chain = (): any => ({
    enabled: () => chain(),
    activeOffsetX: () => chain(),
    failOffsetY: () => chain(),
    onEnd: () => chain(),
  });
  return {
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: { Pan: chain },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children, testID, style }: { children?: React.ReactNode; testID?: string; style?: any }) =>
    React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(style ?? null) }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: any) => C },
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, ease: () => 0 },
    Extrapolation: { CLAMP: 'clamp' },
    interpolate: (v: number) => v,
    runOnJS: (fn: any) => fn,
    useDerivedValue: (f: () => unknown) => ({ value: f() }),
    useSharedValue: (v: any) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    withTiming: (v: any) => v,
    withDelay: (_d: number, v: any) => v,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios' },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      hairlineWidth: 1,
    },
    View: ({ children, testID, style }: { children?: React.ReactNode; testID?: string; style?: any }) => {
      const flat = Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style;
      return React.createElement(
        'div',
        {
          'data-testid': testID,
          'data-position': flat?.position ?? '',
          'data-bottom': flat?.bottom ?? '',
          'data-height': flat?.height ?? '',
          'data-margin-top': flat?.marginTop ?? '',
        },
        children,
      );
    },
    Text: ({ children, testID, style }: { children?: React.ReactNode; testID?: string; style?: any }) => {
      const flat = Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style;
      return React.createElement(
        'span',
        {
          'data-testid': testID,
          'data-bg': flat?.backgroundColor ?? '',
          'data-color': flat?.color ?? '',
        },
        children,
      );
    },
    Pressable: ({ children, testID, onPress, accessibilityLabel }: any) =>
      React.createElement(
        'button',
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          onClick: () => onPress?.(),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
    ScrollView: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
  };
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (global as any).window = dom.window;
  (global as any).document = dom.window.document;
  lastExpoImageOnError = undefined;
  return dom;
}

describe('Tablet v2 Track 5 alignment (Screens 13, 16, 18, 19)', () => {
  beforeEach(() => {
    mockAdminAction.mockClear();
    mockAppState.api = {};
    mockAppState.online = true;
    mockAppState.hostBusy = false;
    mockAppState.isAdmin = true;
    mockAppState.ui = {
      hostActions: {
        confirmCorrection: true,
        dismissCorrection: true,
      },
    };
  });

  it('Screen 13: PickView renders vertical intro cleanly and tightens whitespace gaps in VerticalText', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const props: PickViewProps = {
      title: '雨停之前',
      roles: [
        {
          id: 'r1',
          name: '合成角色 1',
          intro: '站在廊下躲雨的旅人，手里提着一只旧皮箱。',
          face: null,
          art: null,
          page: null,
          state: 'free',
        },
      ],
      selectedId: 'r1',
      onSelect: jest.fn(),
      phase: 'pick',
      joined: 0,
      holdMs: 800,
      onHoldStart: jest.fn(),
      onHoldCancel: jest.fn(),
      onClaim: jest.fn(),
      onTakeover: jest.fn(),
      onContinue: jest.fn(),
      onDismissError: jest.fn(),
      onPickAgain: jest.fn(),
      onRetry: jest.fn(),
      onChangePc: jest.fn(),
      onSeat: jest.fn(),
      onSettings: jest.fn(),
    };

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <PickView {...props} />
        </V2Provider>,
      );
    });

    const text = dom.window.document.body.textContent ?? '';
    expect(text).toContain('雨停之前');
    expect(text).toContain('合成角色1');
    expect(text).toContain('站在廊下躲雨的旅人');
    const compactSpacer = Array.from(dom.window.document.querySelectorAll('div[data-height]'))
      .map(el => Number(el.getAttribute('data-height')))
      .find(h => h > 0 && h < 45);
    expect(compactSpacer).toBeDefined();

    act(() => root.unmount());
  });

  it('Screen 16: NativePencilCanvas never renders an empty blank sheet when source is missing, and falls back to placeholderUrl/imageUrl', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));

    act(() => {
      root.render(
        <NativePencilCanvas
          sessionKey="s1"
          roleId="r1"
          pageKey="role_2"
          pageNum={2}
          nightMode="off"
          placeholderSource={null}
        />,
      );
    });
    const fallback = dom.window.document.querySelector('[data-testid="reader-page-fallback"]');
    expect(fallback).not.toBeNull();
    expect(fallback?.textContent).toContain('2');

    // Non-native fallback branch should fall back to placeholderUrl/imageUrl when placeholderSource is omitted
    act(() => {
      root.render(
        <NativePencilCanvas
          sessionKey="s1"
          roleId="r1"
          pageKey="role_2"
          pageNum={2}
          nightMode="off"
          placeholderUrl="https://example.test/role_2_std.jpg"
        />,
      );
    });
    expect(dom.window.document.querySelector('[data-testid="reader-page-fallback"]')).toBeNull();
    expect(dom.window.document.querySelector('img')?.getAttribute('src')).toBe('https://example.test/role_2_std.jpg');
    expect(dom.window.document.querySelector('img')?.getAttribute('data-headers')).toBe('');

    // When deviceHeader / secretHeader are provided without placeholderSource, attach X-LocalDm-* headers
    act(() => {
      root.render(
        <NativePencilCanvas
          sessionKey="s1"
          roleId="r1"
          pageKey="role_2"
          pageNum={2}
          nightMode="off"
          imageUrl="https://example.test/role_2_hd.jpg"
          deviceHeader="dev-tablet-1"
          secretHeader="sec-xyz"
        />,
      );
    });
    expect(dom.window.document.querySelector('img')?.getAttribute('src')).toBe('https://example.test/role_2_hd.jpg');
    expect(JSON.parse(dom.window.document.querySelector('img')?.getAttribute('data-headers') || '{}')).toEqual({
      'X-LocalDm-Device': 'dev-tablet-1',
      'X-LocalDm-Secret': 'sec-xyz',
    });

    act(() => root.unmount());
  });

  it('Screen 16: NativePencilCanvas keeps showing reader-page-fallback across re-renders with new { uri } objects for same URL, and resets on URL change', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));

    act(() => {
      root.render(
        <NativePencilCanvas
          sessionKey="s1"
          roleId="r1"
          pageKey="role_2"
          pageNum={2}
          nightMode="off"
          placeholderSource={{ uri: 'https://example.test/role_2.jpg', headers: { 'X-Test': '1' } }}
        />,
      );
    });
    expect(dom.window.document.querySelector('img')?.getAttribute('src')).toBe('https://example.test/role_2.jpg');
    expect(typeof lastExpoImageOnError).toBe('function');

    // Trigger image error
    act(() => {
      lastExpoImageOnError?.();
    });
    const failedFallback = dom.window.document.querySelector('[data-testid="reader-page-fallback"]');
    expect(failedFallback).not.toBeNull();
    expect(failedFallback?.textContent).toContain('页面图片未能载入');

    // Re-render with a brand-new object reference pointing to the SAME URL: fallback MUST remain stable
    act(() => {
      root.render(
        <NativePencilCanvas
          sessionKey="s1"
          roleId="r1"
          pageKey="role_2"
          pageNum={2}
          nightMode="off"
          placeholderSource={{ uri: 'https://example.test/role_2.jpg', headers: { 'X-Test': '2' } }}
        />,
      );
    });
    expect(dom.window.document.querySelector('[data-testid="reader-page-fallback"]')).not.toBeNull();
    expect(dom.window.document.querySelector('img')).toBeNull();

    // Re-render with a DIFFERENT URL: fallback MUST reset cleanly and render the new image
    act(() => {
      root.render(
        <NativePencilCanvas
          sessionKey="s1"
          roleId="r1"
          pageKey="role_3"
          pageNum={3}
          nightMode="off"
          placeholderSource={{ uri: 'https://example.test/role_3.jpg' }}
        />,
      );
    });
    expect(dom.window.document.querySelector('[data-testid="reader-page-fallback"]')).toBeNull();
    expect(dom.window.document.querySelector('img')?.getAttribute('src')).toBe('https://example.test/role_3.jpg');

    act(() => root.unmount());
  });

  it('Screen 18: ClueThumb renders caption row in normal vertical flow (no negative bottom) in both wall and grid modes', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const clue: V2Clue = {
      id: 'c1',
      group: '地点',
      order: 1,
      ratio: 1.4,
      backRatio: 1.4,
      hasBack: true,
      showBack: false,
      opened: true,
      seen: true,
      fresh: false,
    };

    // Wall mode: caption row sits in normal flex flow inside Pressable (no absolute/negative bottom)
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ClueThumb
            clue={clue}
            height={280}
            radius={12}
            shadow
            image={() => ({ uri: 'https://example.test/card-1.jpg' })}
            groupName="地点"
            onOpen={jest.fn()}
          />
        </V2Provider>,
      );
    });
    const wallMark = dom.window.document.querySelector('[data-testid="wall-seen-mark-c1"]');
    expect(wallMark?.textContent).toBe('已看过');
    expect(wallMark?.getAttribute('data-bg')).toBe('');
    const wallCaptionRow = wallMark?.parentElement;
    expect(wallCaptionRow?.getAttribute('data-position')).toBe('');
    expect(wallCaptionRow?.getAttribute('data-bottom')).toBe('');
    expect(Number(wallCaptionRow?.getAttribute('data-margin-top'))).toBeGreaterThan(0);
    expect(dom.window.document.querySelector('[data-testid="grid-number-c1"]')).toBeNull();

    // Grid mode: both number and seen mark sit in normal-flow caption row (no negative bottom)
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ClueThumb
            clue={clue}
            height={180}
            radius={10}
            grid
            image={() => ({ uri: 'https://example.test/card-1.jpg' })}
            groupName="地点"
            onOpen={jest.fn()}
          />
        </V2Provider>,
      );
    });
    const gridNum = dom.window.document.querySelector('[data-testid="grid-number-c1"]');
    const gridSeen = dom.window.document.querySelector('[data-testid="grid-seen-mark-c1"]');
    expect(gridNum?.textContent).toBe('1');
    expect(gridNum?.getAttribute('data-bg')).toBe('');
    expect(gridSeen?.textContent).toBe('已看过');
    expect(gridSeen?.getAttribute('data-bg')).toBe('');
    const gridCaptionRow = gridNum?.parentElement;
    expect(gridCaptionRow?.getAttribute('data-position')).toBe('');
    expect(gridCaptionRow?.getAttribute('data-bottom')).toBe('');
    expect(Number(gridCaptionRow?.getAttribute('data-margin-top'))).toBeGreaterThan(0);

    act(() => root.unmount());
  });

  it('Screen 19: ActionProposalCard renders cleanly for admin and non-admin states while preserving isAdmin/online/busy guards', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const actionBlock = {
      kind: 'action_card' as const,
      proposalKind: 'advance_phase',
      label: '推进到「集中讨论」环节',
    };

    // 1) Admin online & idle: buttons enabled, label uses legible ink2
    act(() => {
      root.render(
        <ChatMessageBlocks
          blocks={[actionBlock]}
          source="chat"
          isHost
          textColor="#e8e4da"
        />,
      );
    });
    const badge = Array.from(dom.window.document.querySelectorAll('span')).find(el => el.textContent === '主持提议');
    expect(badge?.getAttribute('data-color')).toBe('#b8b3a6');
    const confirmBtn = dom.window.document.querySelector('button[aria-label="确认提案"]') as HTMLButtonElement | null;
    const dismissBtn = dom.window.document.querySelector('button[aria-label="忽略提案"]') as HTMLButtonElement | null;
    expect(confirmBtn).not.toBeNull();
    expect(dismissBtn).not.toBeNull();
    expect(confirmBtn?.disabled).toBe(false);
    expect(dismissBtn?.disabled).toBe(false);

    // 2) Admin offline or hostBusy: buttons must be disabled
    mockAppState.online = false;
    act(() => {
      root.render(
        <ChatMessageBlocks
          blocks={[actionBlock]}
          source="chat"
          isHost
          textColor="#e8e4da"
        />,
      );
    });
    expect((dom.window.document.querySelector('button[aria-label="确认提案"]') as HTMLButtonElement | null)?.disabled).toBe(true);
    expect((dom.window.document.querySelector('button[aria-label="忽略提案"]') as HTMLButtonElement | null)?.disabled).toBe(true);

    mockAppState.online = true;
    mockAppState.hostBusy = true;
    act(() => {
      root.render(
        <ChatMessageBlocks
          blocks={[actionBlock]}
          source="chat"
          isHost
          textColor="#e8e4da"
        />,
      );
    });
    expect((dom.window.document.querySelector('button[aria-label="确认提案"]') as HTMLButtonElement | null)?.disabled).toBe(true);
    expect((dom.window.document.querySelector('button[aria-label="忽略提案"]') as HTMLButtonElement | null)?.disabled).toBe(true);

    // 3) Non-admin: action buttons hidden, readonly notice shown, left/right padding balanced
    mockAppState.hostBusy = false;
    mockAppState.isAdmin = false;
    act(() => {
      root.render(
        <ChatMessageBlocks
          blocks={[actionBlock]}
          source="chat"
          isHost
          textColor="#e8e4da"
        />,
      );
    });
    expect(dom.window.document.querySelector('button[aria-label="确认提案"]')).toBeNull();
    expect(dom.window.document.querySelector('button[aria-label="忽略提案"]')).toBeNull();
    expect(dom.window.document.body.textContent).toContain('仅管理员可确认');
    const glass = dom.window.document.querySelector('[data-testid="glass-surface"]');
    expect(glass?.getAttribute('data-padding-left')).toBe('20');
    expect(glass?.getAttribute('data-padding-right')).toBe('20');

    act(() => root.unmount());
  });
});
