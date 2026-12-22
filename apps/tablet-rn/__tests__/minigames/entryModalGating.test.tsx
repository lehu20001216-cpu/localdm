import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { createRoot, type Root } from 'react-dom/client';
import { LobbyScreen } from '../../src/screens/LobbyScreen';
import { WaitingScreen } from '../../src/screens/WaitingScreen';
import { V2_LAYERS } from '../../src/v2/layers';

let mockApp: Record<string, unknown>;
let mockControls: {
  devices: Array<{ id: string; name: string; isAdmin?: boolean; isSelf?: boolean; online: boolean; avatar: { kind: 'initials'; name: string } }>;
  peers: Array<{ id: string; isSelf?: boolean; label: string }>;
  address: string;
  settings: Record<string, unknown> & { visible: boolean; onClose: () => void };
  takeoverModal: { visible: boolean; onClose: () => void; onSubmit: jest.Mock };
  openSettings: jest.Mock;
  openTakeover: jest.Mock;
  changePc: jest.Mock;
};
const mockOpenMinigames = jest.fn();

jest.mock('../../src/data/AppStateContext', () => ({
  useAppState: () => mockApp,
}));

jest.mock('../../src/screens/useTabletControls', () => ({
  useTabletControls: () => mockControls,
}));

jest.mock('../../src/features/minigames/host/MiniGameContext', () => ({
  useOptionalMiniGames: () => ({
    openMinigames: mockOpenMinigames,
  }),
}));

jest.mock('../../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    isDark: true,
    bg: '#121212',
    brass: '#c8a96e',
  }),
}));

jest.mock('../../src/theme/motion', () => ({
  useAppReducedMotion: () => true,
}));

jest.mock('../../src/theme/designAnimation', () => ({
  designRuleFor: () => null,
  designTransition: () => null,
}));

jest.mock('../../src/theme/designEasing', () => ({
  easingSpec: () => 'linear',
  timing: () => ({ duration: 0 }),
}));

jest.mock('../../src/theme/designEquivalents', () => ({
  designSweepAnimation: () => null,
}));

jest.mock('../../src/components/DesignOverlayLayers', () => ({
  DesignSweepLayer: () => null,
}));

jest.mock('../../src/components/androidSystemUi', () => ({
  useAndroidBack: () => {},
}));

jest.mock('../../src/utils/sfx', () => ({
  playSfx: () => {},
}));

jest.mock('../../src/screens/usePublicStoryCovers', () => ({
  usePublicStoryCovers: () => new Map(),
}));

jest.mock('../../src/screens/V2Screen', () => ({
  V2Screen: ({ children }: { children?: React.ReactNode }) => {
    const ReactMod = require('react');
    return ReactMod.createElement('div', { 'data-testid': 'v2-screen' }, children);
  },
}));

jest.mock('../../src/v2/motion', () => ({
  MOTION: { deal: {}, zoomIn: {}, zoomOut: {}, flip: {}, rise: {}, float: {}, holdBack: {} },
}));

jest.mock('../../src/v2/theme', () => ({
  SHADOW: { zoom: 'none' },
  SONG: 'serif',
  fade: () => 'rgba(0,0,0,0.35)',
  mix: () => '#888888',
  useV2: () => ({
    c: {
      bg: '#121212',
      ink: '#f0ece2',
      ink2: '#b0a999',
      ink3: '#7a7467',
      acc: '#c8a96e',
      soft: '#222222',
      controlBorder: '#444444',
    },
    w: 1194,
    h: 834,
    s: 1,
    tall: false,
    db: 0,
    reduced: true,
    dark: true,
    insets: { top: 0, right: 0, bottom: 0, left: 0 },
  }),
}));

jest.mock('../../src/v2/kit', () => {
  const ReactMod = require('react');
  const box = ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
    ReactMod.createElement('div', { 'data-testid': testID }, children);
  const btn = ({
    testID,
    onPress,
    disabled,
    text,
    label,
  }: {
    testID?: string;
    onPress?: () => void;
    disabled?: boolean;
    text?: string;
    label?: string;
  }) =>
    ReactMod.createElement(
      'button',
      { 'data-testid': testID, onClick: disabled ? undefined : onPress, disabled: Boolean(disabled) },
      text ?? label ?? '',
    );
  return {
    Capsule: box,
    Glow: () => null,
    HoldDial: () => null,
    IconButton: btn,
    LiveStatusRegion: box,
    MainRegion: box,
    ScreenHeading: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      ReactMod.createElement('h1', { 'data-testid': testID }, children),
    TextButton: btn,
    Toast: () => null,
    V2Pressable: ({
      children,
      testID,
      onPress,
      disabled,
    }: {
      children?: React.ReactNode;
      testID?: string;
      onPress?: () => void;
      disabled?: boolean;
    }) =>
      ReactMod.createElement(
        'button',
        { 'data-testid': testID, onClick: disabled ? undefined : onPress, disabled: Boolean(disabled) },
        children,
      ),
  };
});

jest.mock('../../src/v2-pages/kitExtra', () => ({
  AdminNoticeBanner: () => null,
  BackdropBlur: () => null,
  BreathingLamp: () => null,
  PageDots: () => null,
  StoryCoverArt: () => null,
  V2RoundButton: () => null,
}));

jest.mock('../../src/v2-pages/icons', () => ({
  ExtraIconButton: () => null,
}));

jest.mock('../../src/v2-pages/DevicesModal', () => ({
  DevicesModal: ({ visible, onClose }: { visible: boolean; onClose: () => void }) => {
    const ReactMod = require('react');
    return visible
      ? ReactMod.createElement(
          'div',
          { 'data-testid': 'devices-modal' },
          ReactMod.createElement('button', { 'data-testid': 'devices-modal-close', onClick: onClose }, '关闭'),
        )
      : null;
  },
}));

jest.mock('../../src/v2-pages/ReadingSettingsModal', () => ({
  ReadingSettingsModal: ({ visible }: { visible: boolean }) => {
    const ReactMod = require('react');
    return visible ? ReactMod.createElement('div', { 'data-testid': 'reading-settings-modal' }) : null;
  },
}));

jest.mock('../../src/v2-pages/AdminTakeoverModal', () => ({
  AdminTakeoverModal: ({ visible }: { visible: boolean }) => {
    const ReactMod = require('react');
    return visible ? ReactMod.createElement('div', { 'data-testid': 'admin-takeover-modal' }) : null;
  },
}));

jest.mock('react-native-svg', () => {
  const ReactMod = require('react');
  const box = ({ children }: { children?: React.ReactNode }) => ReactMod.createElement('div', null, children);
  const shape = () => ReactMod.createElement('div');
  return {
    __esModule: true,
    default: box,
    Circle: shape,
    Rect: shape,
  };
});

jest.mock('react-native-gesture-handler', () => ({
  GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
  Gesture: {
    Pan: () => {
      const chain: Record<string, unknown> = {};
      for (const key of ['enabled', 'activeOffsetX', 'failOffsetY', 'onUpdate', 'onEnd']) {
        chain[key] = () => chain;
      }
      return chain;
    },
  },
}));

jest.mock('react-native-reanimated', () => {
  const ReactMod = require('react');
  const AnimatedView = ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
    ReactMod.createElement('div', { 'data-testid': testID }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView },
    useSharedValue: (v: number) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    withTiming: (v: number, _cfg?: unknown, cb?: (finished?: boolean) => void) => {
      cb?.(true);
      return v;
    },
    withSpring: (v: number) => v,
    runOnJS: (fn: unknown) => fn,
  };
});

jest.mock('react-native-safe-area-context', () => {
  const ReactMod = require('react');
  const SafeAreaInsetsContext = ReactMod.createContext({ top: 0, right: 0, bottom: 0, left: 0 });
  return {
    SafeAreaInsetsContext,
    useSafeAreaInsets: () => ReactMod.useContext(SafeAreaInsetsContext),
  };
});

jest.mock('react-native', () => {
  const ReactMod = require('react');

  const flattenStyle = (style: unknown): Record<string, unknown> => {
    if (typeof style === 'function') return flattenStyle(style({ pressed: false }));
    if (!style) return {};
    if (Array.isArray(style)) {
      return Object.assign({}, ...style.map(flattenStyle));
    }
    return typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };

  const makeHost = (tag: string) =>
    ({
      children,
      testID,
      onPress,
      disabled,
      style,
      accessibilityLabel,
    }: {
      children?: React.ReactNode;
      testID?: string;
      onPress?: () => void;
      disabled?: boolean;
      style?: unknown;
      accessibilityLabel?: string;
    }) => {
      const flat = flattenStyle(style);
      const attrs: Record<string, unknown> = {
        'data-testid': testID,
        'aria-label': accessibilityLabel,
      };
      if (typeof flat.zIndex === 'number') {
        attrs['data-zindex'] = String(flat.zIndex);
      }
      if (tag === 'button') {
        attrs.disabled = Boolean(disabled);
        attrs.onClick = disabled ? undefined : onPress;
      }
      return ReactMod.createElement(tag, attrs, children);
    };

  return {
    Platform: { OS: 'ios', select: (spec: Record<string, unknown>) => spec.ios ?? spec.default },
    StyleSheet: {
      create: <T,>(styles: T): T => styles,
      absoluteFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
    },
    View: makeHost('div'),
    Text: makeHost('span'),
    ScrollView: makeHost('div'),
    Pressable: makeHost('button'),
  };
});

function createDefaultMocks() {
  mockApp = {
    api: {},
    online: true,
    stage: 'waitingStory',
    isAdmin: false,
    showDemoMode: false,
    linkFailure: null,
    linkFailureText: null,
    handbookPageCount: 0,
    truthPageCount: 0,
    catalog: {
      generation: 1,
      sessionId: 'sess-1',
      hasAdmin: true,
      storyTitle: '',
      storyState: 'Idle',
      roles: [],
      cards: [],
      publicCoverUrl: null,
      taskIdentity: { instanceId: 'inst-1' },
      devices: [],
    },
    fetchPackages: jest.fn().mockResolvedValue([]),
    refreshNow: jest.fn().mockResolvedValue(undefined),
    enterRolePick: jest.fn(),
    adminAction: jest.fn().mockResolvedValue({ ok: true }),
    adminActionContext: jest.fn().mockReturnValue({}),
  };

  mockControls = {
    devices: [
      {
        id: 'dev-1',
        name: '1号 · 我',
        isSelf: true,
        online: true,
        avatar: { kind: 'initials', name: '1号' },
      },
    ],
    peers: [{ id: 'dev-1', isSelf: true, label: '1号 · 我' }],
    address: '192.168.1.2',
    settings: {
      visible: false,
      onClose: jest.fn(),
    },
    takeoverModal: {
      visible: false,
      onClose: jest.fn(),
      onSubmit: jest.fn().mockResolvedValue({ ok: true }),
    },
    openSettings: jest.fn(),
    openTakeover: jest.fn(),
    changePc: jest.fn(),
  };
}

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });
  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const container = dom.window.document.getElementById('root')!;
  const root: Root = createRoot(container);
  return { dom, container, root };
}

describe('LobbyScreen & WaitingScreen minigame entry modal gating and layering', () => {
  let dom: JSDOM;
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    jest.clearAllMocks();
    createDefaultMocks();
    const setup = setupDom();
    dom = setup.dom;
    container = setup.container;
    root = setup.root;
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    dom.window.close();
  });

  it('LobbyScreen renders minigame entry inside LobbyView at V2_LAYERS.floatingControl when no modal is open', async () => {
    await act(async () => {
      root.render(<LobbyScreen />);
    });

    const lobbyView = container.querySelector('[data-testid="lobby-view"]');
    const entryWrap = container.querySelector('[data-testid="lobby-minigame-entry-wrap"]');
    const entryBtn = container.querySelector('[data-testid="lobby-minigame-entry-btn"]');

    expect(lobbyView).not.toBeNull();
    expect(entryWrap).not.toBeNull();
    expect(entryBtn).not.toBeNull();
    expect(lobbyView!.contains(entryWrap)).toBe(true);
    expect(entryWrap!.getAttribute('data-zindex')).toBe(String(V2_LAYERS.floatingControl));
  });

  it('LobbyScreen hides minigame entry when settings.visible is true', async () => {
    mockControls.settings.visible = true;

    await act(async () => {
      root.render(<LobbyScreen />);
    });

    expect(container.querySelector('[data-testid="reading-settings-modal"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="lobby-minigame-entry-btn"]')).toBeNull();
  });

  it('LobbyScreen hides minigame entry when takeoverModal.visible is true', async () => {
    mockControls.takeoverModal.visible = true;

    await act(async () => {
      root.render(<LobbyScreen />);
    });

    expect(container.querySelector('[data-testid="admin-takeover-modal"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="lobby-minigame-entry-btn"]')).toBeNull();
  });

  it('LobbyScreen hides minigame entry while DevicesModal is open and restores it on close', async () => {
    await act(async () => {
      root.render(<LobbyScreen />);
    });

    expect(container.querySelector('[data-testid="lobby-minigame-entry-btn"]')).not.toBeNull();

    const devicesBtn = container.querySelector('[data-testid="lobby-devices-btn"]') as HTMLButtonElement;
    await act(async () => {
      devicesBtn.click();
    });

    expect(container.querySelector('[data-testid="devices-modal"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="lobby-minigame-entry-btn"]')).toBeNull();

    const closeBtn = container.querySelector('[data-testid="devices-modal-close"]') as HTMLButtonElement;
    await act(async () => {
      closeBtn.click();
    });

    expect(container.querySelector('[data-testid="devices-modal"]')).toBeNull();
    expect(container.querySelector('[data-testid="lobby-minigame-entry-btn"]')).not.toBeNull();
  });

  it('WaitingScreen renders minigame entry inside WaitingView at V2_LAYERS.floatingControl when no modal is open', async () => {
    await act(async () => {
      root.render(<WaitingScreen />);
    });

    const waitingView = container.querySelector('[data-testid="waiting-view"]');
    const entryWrap = container.querySelector('[data-testid="waiting-minigame-entry-wrap"]');
    const entryBtn = container.querySelector('[data-testid="waiting-minigame-entry-btn"]');

    expect(waitingView).not.toBeNull();
    expect(entryWrap).not.toBeNull();
    expect(entryBtn).not.toBeNull();
    expect(waitingView!.contains(entryWrap)).toBe(true);
    expect(entryWrap!.getAttribute('data-zindex')).toBe(String(V2_LAYERS.floatingControl));
  });

  it('WaitingScreen hides minigame entry when settings.visible is true', async () => {
    mockControls.settings.visible = true;

    await act(async () => {
      root.render(<WaitingScreen />);
    });

    expect(container.querySelector('[data-testid="reading-settings-modal"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="waiting-minigame-entry-btn"]')).toBeNull();
  });

  it('WaitingScreen hides minigame entry when takeoverModal.visible is true', async () => {
    mockControls.takeoverModal.visible = true;

    await act(async () => {
      root.render(<WaitingScreen />);
    });

    expect(container.querySelector('[data-testid="admin-takeover-modal"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="waiting-minigame-entry-btn"]')).toBeNull();
  });

  it('WaitingScreen hides minigame entry while DevicesModal is open and restores it on close', async () => {
    await act(async () => {
      root.render(<WaitingScreen />);
    });

    expect(container.querySelector('[data-testid="waiting-minigame-entry-btn"]')).not.toBeNull();

    const devicesBtn = container.querySelector('[data-testid="waiting-devices-btn"]') as HTMLButtonElement;
    await act(async () => {
      devicesBtn.click();
    });

    expect(container.querySelector('[data-testid="devices-modal"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="waiting-minigame-entry-btn"]')).toBeNull();

    const closeBtn = container.querySelector('[data-testid="devices-modal-close"]') as HTMLButtonElement;
    await act(async () => {
      closeBtn.click();
    });

    expect(container.querySelector('[data-testid="devices-modal"]')).toBeNull();
    expect(container.querySelector('[data-testid="waiting-minigame-entry-btn"]')).not.toBeNull();
  });
});
