import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { V2Provider } from '../src/v2/theme';
import { DevicesModal } from '../src/v2-pages/DevicesModal';
import { PhaseDrawer, type PhaseDrawerProps } from '../src/v2-pages/PhaseDrawer';

const { createRoot } = require('react-dom/client');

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
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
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
jest.mock('react-native-gesture-handler', () => {
  const chain = (): any => ({
    enabled: () => chain(),
    activeOffsetX: () => chain(),
    failOffsetY: () => chain(),
    maxPointers: () => chain(),
    minDistance: () => chain(),
    maxDuration: () => chain(),
    maxDistance: () => chain(),
    onTouchesDown: () => chain(),
    onStart: () => chain(),
    onUpdate: () => chain(),
    onEnd: () => chain(),
    onFinalize: () => chain(),
  });
  return {
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: {
      Pan: chain,
      Pinch: chain,
      Tap: chain,
      Simultaneous: () => ({}),
    },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
    React.createElement('div', { 'data-testid': testID }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: any) => C },
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, ease: () => 0 },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    interpolate: (v: number) => v,
    runOnJS: (fn: any) => fn,
    useSharedValue: (v: any) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    withTiming: (v: any) => v,
    withDelay: (_d: number, v: any) => v,
    withRepeat: (v: any) => v,
    withSpring: (v: any) => v,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios' },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      hairlineWidth: 1,
    },
    View: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('div', { 'data-testid': testID }, children),
    Text: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('span', { 'data-testid': testID }, children),
    Pressable: ({ children, testID, onPress, onPressIn, onPressOut, disabled, accessibilityLabel }: any) =>
      React.createElement(
        'button',
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          disabled: !!disabled,
          onClick: () => !disabled && onPress?.(),
          onMouseDown: () => !disabled && onPressIn?.(),
          onMouseUp: () => onPressOut?.(),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
    ScrollView: React.forwardRef(({ children, testID }: { children?: React.ReactNode; testID?: string }, ref: any) => {
      if (ref && typeof ref === 'object') {
        ref.current = { scrollTo: () => {} };
      }
      return React.createElement('div', { 'data-testid': testID }, children);
    }),
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
  };
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (global as any).window = dom.window;
  (global as any).document = dom.window.document;
  return dom;
}

const PHASES = [
  { title: '开场布置' },
  { title: '第一轮搜证', description: '按顺序公开发放线索。' },
  { title: '指认' },
];

function makeProps(overrides: Partial<PhaseDrawerProps> = {}): PhaseDrawerProps {
  return {
    visible: true,
    onClose: jest.fn(),
    phases: PHASES,
    currentPhaseIndex: 1,
    mode: 'mid',
    remainingCheckpoints: 2,
    correctionText: '主持人想退回「开场布置」。',
    onConfirmCorrection: jest.fn(),
    onDismissCorrection: jest.fn(),
    isAdmin: true,
    adminName: '酒井艺',
    adminAvatar: { kind: 'initials', name: '酒' },
    paused: false,
    holdMs: 120,
    devices: [
      { id: 'd1', name: '小野可可', avatar: { kind: 'initials', name: '小' }, isSelf: true, isAdmin: true, online: true },
      { id: 'd2', name: '高木折浩', avatar: { kind: 'initials', name: '高' }, online: false },
    ],
    stories: [
      { id: 's1', title: '请将我深埋', playerCount: 6, cover: null, paletteIndex: 0 },
      { id: 's2', title: '星火号', playerCount: 5, cover: null, paletteIndex: 1 },
    ],
    onStartGame: jest.fn(),
    onAdvancePhase: jest.fn(),
    onOverrideCheckpoint: jest.fn(),
    onTogglePause: jest.fn(),
    onReplay: jest.fn(),
    onHostCommand: jest.fn(),
    onRevertPhase: jest.fn(),
    onRevealTruth: jest.fn(),
    onSelectStory: jest.fn(),
    onRestartGame: jest.fn(),
    onEndGame: jest.fn(),
    ...overrides,
  };
}

describe('PhaseDrawer', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('支持五种控场状态展示，非管理员隐藏控场底栏仅显示管理员名', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));

    for (const mode of ['pre', 'mid', 'checkpoint', 'correction', 'last'] as const) {
      act(() => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <PhaseDrawer {...makeProps({ mode })} />
          </V2Provider>,
        );
      });
      const txt = dom.window.document.body.textContent ?? '';
      expect(txt).not.toMatch(/[✓✔→←›]/);
      if (mode === 'pre') expect(txt).toContain('开始这一局');
      if (mode === 'checkpoint') expect(txt).toContain('还有 2 个卡点没过');
      if (mode === 'correction') expect(txt).toContain('待确认 AI 纠错');
      if (mode === 'last') expect(txt).toContain('结束本局');
    }

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <PhaseDrawer {...makeProps({ isAdmin: false })} />
        </V2Provider>,
      );
    });
    expect(dom.window.document.querySelector('[data-testid="phase-player-footer"]')).not.toBeNull();
    expect(dom.window.document.querySelector('[data-testid="phase-tool-more"]')).toBeNull();
    expect(dom.window.document.body.textContent).toContain('管理员是酒井艺');
  });

  it('切本/重开/结束须二次确认，取消不执行；切本确认后出选剧本弹窗', () => {
    const dom = setupDom();
    const onRestartGame = jest.fn();
    const onEndGame = jest.fn();
    const onSelectStory = jest.fn();
    const root = createRoot(dom.window.document.getElementById('root'));

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <PhaseDrawer {...makeProps({ initialTool: 'more', onRestartGame, onEndGame, onSelectStory })} />
        </V2Provider>,
      );
    });

    // 重新开始 -> 点取消不触发
    act(() => {
      (dom.window.document.querySelector('[data-testid="phase-more-restart"]') as HTMLButtonElement).click();
    });
    expect(dom.window.document.querySelector('[data-testid="phase-confirm-layer"]')).not.toBeNull();
    act(() => {
      (dom.window.document.querySelector('[data-testid="phase-confirm-cancel"]') as HTMLButtonElement).click();
    });
    expect(onRestartGame).not.toHaveBeenCalled();

    // 结束本局 -> 点确认触发
    act(() => {
      (dom.window.document.querySelector('[data-testid="phase-more-end"]') as HTMLButtonElement).click();
    });
    act(() => {
      (dom.window.document.querySelector('[data-testid="phase-confirm-ok"]') as HTMLButtonElement).click();
    });
    expect(onEndGame).toHaveBeenCalled();

    // 切换剧本 -> 确认后打开选剧本并能点选
    act(() => {
      (dom.window.document.querySelector('[data-testid="phase-more-swap"]') as HTMLButtonElement).click();
    });
    act(() => {
      (dom.window.document.querySelector('[data-testid="phase-confirm-ok"]') as HTMLButtonElement).click();
    });
    const storyBtn = dom.window.document.querySelector('[data-testid="story-pick-s2"]') as HTMLButtonElement;
    expect(storyBtn).not.toBeNull();
    act(() => {
      storyBtn.click();
    });
    expect(onSelectStory).toHaveBeenCalledWith('s2');
  });

  it('退回上一环与公开真相短按不触发，按满后触发；点空白关闭抽屉和设备弹窗', () => {
    const dom = setupDom();
    const onRevertPhase = jest.fn();
    const onRevealTruth = jest.fn();
    const onClose = jest.fn();
    const root = createRoot(dom.window.document.getElementById('root'));

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <PhaseDrawer {...makeProps({ initialTool: 'more', onRevertPhase, onRevealTruth, onClose })} />
        </V2Provider>,
      );
    });

    const revBtn = dom.window.document.querySelector('[data-testid="phase-more-revert"]') as HTMLButtonElement;
    act(() => {
      revBtn.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
      jest.advanceTimersByTime(50);
      revBtn.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true }));
    });
    expect(onRevertPhase).not.toHaveBeenCalled();

    act(() => {
      revBtn.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
      jest.advanceTimersByTime(150);
    });
    expect(onRevertPhase).toHaveBeenCalled();

    const truthBtn = dom.window.document.querySelector('[data-testid="phase-more-reveal"]') as HTMLButtonElement;
    act(() => {
      truthBtn.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
      jest.advanceTimersByTime(150);
    });
    expect(onRevealTruth).toHaveBeenCalled();

    act(() => {
      (dom.window.document.querySelector('[aria-label="关闭控场"]') as HTMLButtonElement).click();
    });
    expect(onClose).toHaveBeenCalled();

    // 独立设备弹窗关闭
    const onDevClose = jest.fn();
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <DevicesModal visible devices={[]} onClose={onDevClose} />
        </V2Provider>,
      );
    });
    act(() => {
      (dom.window.document.querySelector('[aria-label="关闭平板列表"]') as HTMLButtonElement).click();
    });
    expect(onDevClose).toHaveBeenCalled();

    // 空环节列表：底栏显示等待开局且圆钮禁用，而非结束本局
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <PhaseDrawer {...makeProps({ phases: [] })} />
        </V2Provider>,
      );
    });
    const emptyText = dom.window.document.body.textContent ?? '';
    expect(emptyText).toContain('等待开局');
    expect(emptyText).not.toContain('结束本局');
    expect((dom.window.document.querySelector('[data-testid="phase-hold-dial"]') as HTMLButtonElement).disabled).toBe(true);

    // 超过 6 台设备时展示滚动提示，6 台及以内不展示
    const sevenDevices = Array.from({ length: 7 }, (_, i) => ({
      id: `d-${i}`,
      name: `设备${i + 1}`,
      avatar: { kind: 'initials' as const, name: String(i + 1) },
      online: true,
    }));
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <PhaseDrawer key="devs-7" {...makeProps({ initialTool: 'devices', devices: sevenDevices })} />
        </V2Provider>,
      );
    });
    expect(dom.window.document.body.textContent).toContain('共 7 台平板，可上下滑动');

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <PhaseDrawer key="devs-2" {...makeProps({ initialTool: 'devices' })} />
        </V2Provider>,
      );
    });
    expect(dom.window.document.body.textContent).not.toContain('可上下滑动');
  });
});
