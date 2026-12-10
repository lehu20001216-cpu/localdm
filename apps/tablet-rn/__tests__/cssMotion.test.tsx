import React from 'react';
import { act } from 'react';
import { designKeyframes, designRuleFor } from '../src/theme/designAnimation';

/**
 * 接线测试：设计关键帧动画是否真的交给了「CSS 版」Animated 组件。
 *
 * 为什么不能拨时钟读样式：Reanimated 的 CSS 动画管理器在 `IS_JEST` 下被显式关掉
 * （`react-native-reanimated/src/css/component/AnimatedComponent.tsx` 的 `if (!IS_JEST)`），
 * Jest 里没有真实动画推进。这里换成录制替身：`MotionView` / `MotionText` 把收到的
 * `style` 拍平后放进 `captured`，再按设计稿数据逐项断言。
 */

interface CapturedNode {
  tag: 'view' | 'text';
  testID?: string;
  style: Record<string, unknown>;
}

let mockLobbyApp: unknown;

// react-native-svg 的 web 入口缺 @react-native/assets-registry（本轮禁 npm install），
// 与 motionSpec 一样用 DOM 存根替换：这里只关心动效属性，不关心 SVG 绘制。
jest.mock('react-native-svg', () => {
  const React = require('react');
  const shape = (tag: string) => (props: Record<string, unknown>) =>
    React.createElement(tag, null, props.children as React.ReactNode);
  const Svg = shape('svg');
  return { __esModule: true, default: Svg, Svg, Circle: shape('circle'), Path: shape('path'), Rect: shape('rect') };
});

const captured: CapturedNode[] = [];

jest.mock('../src/theme/cssMotion', () => {
  const React = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (Array.isArray(style)) {
      return style.reduce<Record<string, unknown>>((acc, entry) => ({ ...acc, ...flatten(entry) }), {});
    }
    if (style && typeof style === 'object') return style as Record<string, unknown>;
    return {};
  };
  const make = (tag: 'view' | 'text') =>
    function MotionStub(props: { testID?: string; style?: unknown; children?: React.ReactNode }) {
      captured.push({ tag, testID: props.testID, style: flatten(props.style) });
      return React.createElement('div', { 'data-testid': props.testID }, props.children);
    };
  return {
    MotionView: make('view'),
    MotionText: make('text'),
    MotionPressable: make('view'),
    designPalette: (palette: Record<string, string>) => palette,
  };
});

// This records props forwarded to Reanimated's CSS component; it does not emulate animation playback.
jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockLobbyApp }));
jest.mock('../src/components/DevicesPopover', () => ({ DevicesPopover: () => null }));
jest.mock('../src/components/AndroidScratchCanvas', () => ({ AndroidScratchCanvas: () => null }));
jest.mock('../src/components/NativePencilCanvas', () => ({ NativePencilCanvas: () => null }));
jest.mock('../src/components/GlassSurface', () => ({
  GlassSurface: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../src/components/GlassModal', () => ({
  GlassModal: ({ visible, children }: { visible: boolean; children?: React.ReactNode }) => visible ? children ?? null : null,
}));
jest.mock('../src/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    ink: '#ffffff', ink2: '#eeeeee', ink3: '#dddddd', inkFaint: '#333333',
    brass: '#aabb00', brassHi: '#ccdd00', panel: '#222222', line: '#555555',
    glassBorder: '#666666', glassFillTop: '#444400',
    on: '#000', ok: '#0a0', warn: '#fa0', isDark: true,
  }),
}));

// eslint-disable-next-line import/first
import { SpinningArc } from '../src/components/ChatPendingTag';
// eslint-disable-next-line import/first
import { RollingCount } from '../src/screens/CardsScreen';
// eslint-disable-next-line import/first
import { LobbyScreen } from '../src/screens/LobbyScreen';
// eslint-disable-next-line import/first
import { WaitingScreen } from '../src/screens/WaitingScreen';
// eslint-disable-next-line import/first
import type { CSSAnimationKeyframes } from 'react-native-reanimated';
// eslint-disable-next-line import/first
import { OverlaySecretPanel } from '../src/components/OverlaySecretPanel';
// eslint-disable-next-line import/first
import type { TabletSubmissionItem } from '../src/data/models';
// eslint-disable-next-line import/first
import { AppState } from '../src/data/appState';
// eslint-disable-next-line import/first
import { ScratchpadPanel } from '../src/components/ScratchpadPanel';
// eslint-disable-next-line import/first
import { NotebookPanel } from '../src/components/NotebookPanel';
// eslint-disable-next-line import/first
import { ClueComposerChips } from '../src/components/ClueAttachmentControl';
// eslint-disable-next-line import/first
import type { ClueCard, PhaseItem } from '../src/data/models';
// eslint-disable-next-line import/first
import { PhaseSheet } from '../src/components/PhaseSheet';
// eslint-disable-next-line import/first
import { BookDotBarVisual } from '../src/screens/BookView';
// eslint-disable-next-line import/first
import { computeBookStage } from '../src/data/bookLayout';
// eslint-disable-next-line import/first
import { useTheme } from '../src/theme/ThemeContext';
// eslint-disable-next-line import/first
import { DownloadScreen } from '../src/screens/DownloadScreen';

function lastFor(testID: string): CapturedNode {
  const found = [...captured].reverse().find((node) => node.testID === testID);
  if (!found) throw new Error(`没有渲染出 ${testID} 的节点`);
  return found;
}

function styleArray(node: CapturedNode, property: string): readonly unknown[] {
  const value = node.style[property];
  if (!Array.isArray(value)) throw new Error(`${property} is not an array`);
  return value;
}

function cssRulesOf(node: CapturedNode): CSSAnimationKeyframes {
  const animationName = node.style.animationName as { cssRules?: CSSAnimationKeyframes } | undefined;
  if (!animationName || !animationName.cssRules) throw new Error('节点上没有 CSS 关键帧规则');
  return animationName.cssRules;
}

function easingText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return `cubic-bezier(${value.join(',')})`;
  const normalized = (value as { normalize?: () => unknown }).normalize?.();
  if (normalized && typeof normalized === 'object' && 'x1' in normalized) {
    const n = normalized as { x1: number; y1: number; x2: number; y2: number };
    return `cubic-bezier(${n.x1},${n.y1},${n.x2},${n.y2})`;
  }
  return String(value);
}

describe('组件把设计关键帧交给 CSS 版 Animated 组件', () => {
  beforeEach(() => {
    captured.length = 0;
  });

  it('待发送旋转弧 = 设计稿 t6spin（1050ms linear 无限循环）', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const { createRoot } = require('react-dom/client') as { createRoot: (el: Element) => { render: (n: React.ReactNode) => void } };
    const root = createRoot(container);
    await act(async () => {
      root.render(<SpinningArc color="#F0A08C" />);
    });
    const node = captured.find((entry) => entry.tag === 'view' && entry.style.animationName);
    if (!node) throw new Error('旋转弧没有下发 CSS 动画');
    // 期望值取适配层输出（含补出的隐式 0% 端点，见 designAnimation 的 padImplicitEndpoints）
    expect(cssRulesOf(node)).toEqual(designKeyframes('t6spin'));
    expect(node.style.animationDuration).toBe(1050);
    expect(node.style.animationIterationCount).toBe('infinite');
    expect(easingText(node.style.animationTimingFunction)).toBe('linear');
    container.remove();
  });

  it('旋转弧按场景取设计稿声明（t1Spin .85s）', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const { createRoot } = require('react-dom/client') as { createRoot: (el: Element) => { render: (n: React.ReactNode) => void } };
    const root = createRoot(container);
    await act(async () => {
      root.render(<SpinningArc color="#F0A08C" designName="t1Spin" />);
    });
    const node = captured.find((entry) => entry.tag === 'view' && entry.style.animationName);
    if (!node) throw new Error('旋转弧没有下发 CSS 动画');
    expect(node.style.animationDuration).toBe(850);
    container.remove();
  });

  it('t3s7 离线阅读旋转弧按设计稿 t3Spin 以 1.1s 线性循环', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const { createRoot } = require('react-dom/client') as { createRoot: (el: Element) => { render: (n: React.ReactNode) => void } };
    const root = createRoot(container);
    await act(async () => {
      root.render(<SpinningArc color="#F0A08C" designName="t3Spin" />);
    });
    const node = captured.find((entry) => entry.tag === 'view' && entry.style.animationName);
    if (!node) throw new Error('旋转弧没有下发 t3Spin CSS 动画');
    const rule = designRuleFor('t3Spin');
    expect(cssRulesOf(node)).toEqual(designKeyframes('t3Spin', undefined, rule?.base));
    expect(node.style.animationDuration).toBe(1100);
    expect(node.style.animationIterationCount).toBe('infinite');
    expect(easingText(node.style.animationTimingFunction)).toBe('linear');
    container.remove();
  });

  it('筛选计数滚动 = 设计稿 b1tab_roll（600ms，过冲曲线原样保留）', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const { createRoot } = require('react-dom/client') as { createRoot: (el: Element) => { render: (n: React.ReactNode) => void } };
    const root = createRoot(container);
    const render = async (count: number) => {
      await act(async () => {
        root.render(<RollingCount count={count} active reducedMotion={false} />);
      });
    };
    await render(1);
    // 首次挂载不播，计数增加才播（设计稿 em.roll 只在数字变化时滚入）
    expect(captured.filter((entry) => entry.style.animationName).length).toBe(0);
    await render(2);
    const node = lastFor('filter-count-roll');
    expect(node.style.animationName).toBeTruthy();
    expect(cssRulesOf(node)).toEqual(designKeyframes('b1tab_roll', { brass: expect.any(String) } as never));
    expect(node.style.animationDuration).toBe(600);
    // 设计稿 .3,1.6：y 超过 1 的回弹必须保留下发
    expect(easingText(node.style.animationTimingFunction)).toBe('cubic-bezier(0.3,1.6,0.5,1)');
    container.remove();
  });

  it('t1s5 空态把三张轮廓浮动关键帧交给 Reanimated CSS 组件', async () => {
    const oldRequestAnimationFrame = globalThis.requestAnimationFrame;
    const oldCancelAnimationFrame = globalThis.cancelAnimationFrame;
    const oldActEnvironment = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    globalThis.requestAnimationFrame = () => 1;
    globalThis.cancelAnimationFrame = () => {};
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mockLobbyApp = {
      api: {}, serverAddress: 'pc:5188', online: true, isAdmin: false,
      catalog: { devices: [] }, fetchPackages: jest.fn(async () => []),
      adminActionContext: () => ({}), adminAction: jest.fn(),
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const { createRoot } = require('react-dom/client') as { createRoot: (el: Element) => { render: (n: React.ReactNode) => void; unmount: () => void } };
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(<LobbyScreen />);
      });
      for (const [testID, name, duration] of [
        ['lobby-empty-outline-1', 't1Float1', 5400],
        ['lobby-empty-outline-2', 't1Float2', 6200],
        ['lobby-empty-outline-3', 't1Float3', 4800],
      ] as const) {
        const node = lastFor(testID);
        const rule = designRuleFor(name);
        expect(cssRulesOf(node)).toEqual(designKeyframes(name, undefined, rule?.base));
        expect(node.style.animationDuration).toBe(duration);
        expect(node.style.animationName).toBeTruthy();
        expect(easingText(node.style.animationTimingFunction)).toBe(easingText(rule?.easing));
        expect(node.style.animationIterationCount).toBe('infinite');
      }
      const firstOutline = cssRulesOf(lastFor('lobby-empty-outline-1'));
      expect(firstOutline['0%']).toMatchObject({ transform: [{ translateX: -34 }, { translateY: 6 }, { rotate: '-11deg' }] });
      expect(firstOutline['50%']).toMatchObject({ transform: [{ translateX: -38 }, { translateY: -4 }, { rotate: '-9deg' }] });

      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="lobby-refresh-btn"]')?.click();
        await Promise.resolve();
      });
      const spin = lastFor('lobby-refresh-spin');
      const spinRule = designRuleFor('t1Spin');
      expect(cssRulesOf(spin)).toEqual(designKeyframes('t1Spin', undefined, spinRule?.base));
      expect(spin.style.animationDuration).toBe(850);
      expect(easingText(spin.style.animationTimingFunction)).toBe('linear');
      expect(spin.style.animationIterationCount).toBe('infinite');
    } finally {
      await act(async () => root.unmount());
      mockLobbyApp = undefined;
      container.remove();
      globalThis.requestAnimationFrame = oldRequestAnimationFrame;
      globalThis.cancelAnimationFrame = oldCancelAnimationFrame;
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
    }
  });

  it('t1s4 等待态两道波纹按台账错开 1600ms', async () => {
    const oldActEnvironment = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mockLobbyApp = {
      api: {}, serverAddress: 'pc:5188', online: true, isAdmin: true, showDemoMode: true,
      catalog: { devices: [] }, adminActionContext: () => ({}), adminAction: jest.fn(),
      fetchPackages: jest.fn(async () => [{ id: 'pkg', title: '剧本', playerCount: 6, roles: [] }]),
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const { createRoot } = require('react-dom/client') as { createRoot: (el: Element) => { render: (n: React.ReactNode) => void; unmount: () => void } };
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(<LobbyScreen />);
      });
      const holdButton = container.querySelector<HTMLButtonElement>('[data-testid="lobby-hold-open"]');
      expect(holdButton).not.toBeNull();
      await act(async () => {
        holdButton?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
        await new Promise((resolve) => setTimeout(resolve, 1900));
      });
      expect(container.textContent).toContain('等其他平板');
      const rule = designRuleFor('t1Orb');
      for (const [testID, delay] of [['lobby-wait-orb-0', 0], ['lobby-wait-orb-1', 1600]] as const) {
        const node = lastFor(testID);
        expect(cssRulesOf(node)).toEqual(designKeyframes('t1Orb', undefined, rule?.base));
        expect(node.style.animationDuration).toBe(3200);
        expect(node.style.animationDelay ?? 0).toBe(delay);
        expect(easingText(node.style.animationTimingFunction)).toBe(easingText(rule?.easing));
      }
    } finally {
      await act(async () => root.unmount());
      mockLobbyApp = undefined;
      container.remove();
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
    }
  });

  it('t1s4 大厅卡片把 opacity/transform transition props 交给 Reanimated CSS 组件', async () => {
    mockLobbyApp = {
      api: {}, serverAddress: 'pc:5188', online: true, isAdmin: false,
      catalog: { devices: [] }, adminActionContext: () => ({}), adminAction: jest.fn(),
      fetchPackages: jest.fn(async () => [{
        id: 'pkg', title: '雨停之前', playerCount: 6, roles: [], synopsis: '一段简介',
      }]),
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const { createRoot } = require('react-dom/client') as { createRoot: (el: Element) => { render: (n: React.ReactNode) => void; unmount: () => void } };
    const root = createRoot(container);
    try {
      await act(async () => root.render(<LobbyScreen />));
      const cover = lastFor('lobby-cover-0');
      expect(cover.style.transitionProperty).toEqual(['opacity', 'transform']);
      expect(cover.style.transitionDuration).toEqual([550, 680]);
      expect(easingText(styleArray(cover, 'transitionTimingFunction')[0])).toBe('ease');
      expect(easingText(styleArray(cover, 'transitionTimingFunction')[1])).toBe('cubic-bezier(0.2,0.8,0.2,1)');
    } finally {
      await act(async () => root.unmount());
      mockLobbyApp = undefined;
      container.remove();
    }
  });

  it('t1s3 材料标题把 t1Sweep 的 4.2s 扫光参数交给 Reanimated CSS 组件', async () => {
    mockLobbyApp = {
      stage: 'preparing', online: true, serverAddress: 'pc:5188',
      catalog: { storyTitle: '雨停之前', storyState: 'Preparing', roles: [], devices: [] },
      disconnect: jest.fn(), enterRolePick: jest.fn(),
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const { createRoot } = require('react-dom/client') as { createRoot: (el: Element) => { render: (n: React.ReactNode) => void; unmount: () => void } };
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(<WaitingScreen />);
      });
      const sweep = captured.find((node) => node.style.animationDuration === 4200);
      expect(sweep).toBeDefined();
      expect(easingText(sweep?.style.animationTimingFunction)).toBe('ease-in-out');
      expect(sweep?.style.animationIterationCount).toBe('infinite');
    } finally {
      await act(async () => root.unmount());
      mockLobbyApp = undefined;
      container.remove();
    }
  });

  it('sH 开本揭晓把 opacity/transform transition props 交给 Reanimated CSS 组件', async () => {
    const app = new AppState();
    app.catalog = { ...app.catalog, storyState: 'Waiting', storyTitle: '雨停之前' };
    mockLobbyApp = app;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const { createRoot } = require('react-dom/client') as { createRoot: (el: Element) => { render: (n: React.ReactNode) => void; unmount: () => void } };
    const root = createRoot(container);
    try {
      await act(async () => root.render(<WaitingScreen />));
      app.catalog = { ...app.catalog, storyState: 'Ready' };
      await act(async () => root.render(<WaitingScreen />));
      const book = lastFor('waiting-book-reveal');
      expect(book.style.transitionProperty).toEqual(['transform', 'opacity']);
      expect(book.style.transitionDuration).toEqual([1200, 1200]);
      expect(easingText(styleArray(book, 'transitionTimingFunction')[0])).toBe('cubic-bezier(0.2,0.8,0.2,1)');
    } finally {
      await act(async () => root.unmount());
      mockLobbyApp = undefined;
      container.remove();
    }
  });

  it('sM 每输入一位暗号，把 b2tab_pop 关键帧交给 Reanimated CSS 组件', async () => {
    const primary = {
      submissionId: 'secret-1', title: '秘密提交', mySubmission: null,
      submittedCount: 0, requiredCount: 4, allCollected: false, revealed: false,
      kind: 'SecretChoice', options: ['甲', '乙'], allowMultiple: false,
    } satisfies TabletSubmissionItem;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const { createRoot } = require('react-dom/client') as { createRoot: (el: Element) => { render: (n: React.ReactNode) => void; unmount: () => void } };
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          <OverlaySecretPanel
            primary={primary}
            secondary={null}
            selected={['甲']}
            draftVal="2"
            maskedCount={4}
            sent={false}
            online
            sending={false}
            onPickOption={() => {}}
            onChangeCode={() => {}}
            onChangeShort={() => {}}
            onSubmit={() => {}}
          />,
        );
      });
      const pop = captured.find((node) => node.style.animationDuration === 350);
      expect(pop).toBeDefined();
      const rule = designRuleFor('b2tab_pop');
      expect(cssRulesOf(pop!)).toEqual(designKeyframes('b2tab_pop', undefined, rule?.base));
      expect(easingText(pop?.style.animationTimingFunction)).toBe(easingText(rule?.easing));
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('t4s2 切换草稿纸后把 t4s2pop 关键帧交给当前页签', async () => {
    const app = new AppState();
    app.addScratchpadPage();
    app.setScratchpadPage(1);
    mockLobbyApp = app;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const { createRoot } = require('react-dom/client') as { createRoot: (el: Element) => { render: (n: React.ReactNode) => void; unmount: () => void } };
    const root = createRoot(container);
    try {
      await act(async () => root.render(<ScratchpadPanel />));
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="scratch-tab-2"]')?.click();
        root.render(<ScratchpadPanel />);
      });
      const tab = lastFor('scratch-tab-motion-2');
      const rule = designRuleFor('t4s2pop');
      expect(cssRulesOf(tab)).toEqual(designKeyframes('t4s2pop', undefined, rule?.base));
      expect(tab.style.animationDuration).toBe(420);
      expect(easingText(tab.style.animationTimingFunction)).toBe(easingText(rule?.easing));
    } finally {
      await act(async () => root.unmount());
      mockLobbyApp = undefined;
      container.remove();
    }
  });

  it('t4s3 记下一条笔记后把 t4s3drop 关键帧交给新卡片', async () => {
    const app = new AppState();
    app.readerNotes.setShowcaseInMemory(true);
    app.readerNotes.setDraftText('钥匙在旧信封里。');
    mockLobbyApp = app;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const { createRoot } = require('react-dom/client') as { createRoot: (el: Element) => { render: (n: React.ReactNode) => void; unmount: () => void } };
    const root = createRoot(container);
    try {
      await act(async () => root.render(<NotebookPanel />));
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="notebook-submit"]')?.click();
      });
      const card = lastFor('notebook-note-drop');
      const rule = designRuleFor('t4s3drop');
      expect(cssRulesOf(card)).toEqual(designKeyframes('t4s3drop', undefined, rule?.base));
      expect(card.style.animationDuration).toBe(550);
      expect(easingText(card.style.animationTimingFunction)).toBe(easingText(rule?.easing));
    } finally {
      await act(async () => root.unmount());
      mockLobbyApp = undefined;
      container.remove();
    }
  });

  it('t6s5 附上引用时把 t6pop 关键帧交给新胶囊', async () => {
    const card: ClueCard = {
      cardId: 'clue-1', displayName: '车票', groupName: '线索卡', sourceOrder: 1,
      isAvailable: true, hasBack: true,
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const { createRoot } = require('react-dom/client') as { createRoot: (el: Element) => { render: (n: React.ReactNode) => void; unmount: () => void } };
    const root = createRoot(container);
    try {
      await act(async () => root.render(<ClueComposerChips cards={[card]} onRemoveCard={() => {}} />));
      const chip = captured.find((node) => node.style.animationDuration === 380);
      expect(chip).toBeDefined();
      const rule = designRuleFor('t6pop');
      expect(cssRulesOf(chip!)).toEqual(designKeyframes('t6pop', undefined, rule?.base));
      expect(easingText(chip?.style.animationTimingFunction)).toBe(easingText(rule?.easing));
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('t7s4 路线图当前节点把透明环等效动画交给 Reanimated CSS 组件', async () => {
    const app = new AppState();
    app.ui = {
      ...app.ui,
      phaseIndex: 1,
      phaseCount: 7,
      phases: Array.from({ length: 7 }, (_, index): PhaseItem => ({
        title: `环节 ${index + 1}`,
        status: index === 0 ? 'Current' : 'Upcoming',
      })),
    };
    mockLobbyApp = app;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const { createRoot } = require('react-dom/client') as { createRoot: (el: Element) => { render: (n: React.ReactNode) => void; unmount: () => void } };
    const root = createRoot(container);
    try {
      await act(async () => root.render(<PhaseSheet visible onClose={() => {}} />));
      const glow = lastFor('phase-roadmap-pulse');
      const rule = designRuleFor('t7pulse');
      expect(glow.style.animationDuration).toBe(2000);
      expect(easingText(glow.style.animationTimingFunction)).toBe(easingText(rule?.easing));
      expect(glow.style.animationIterationCount).toBe('infinite');
    } finally {
      await act(async () => root.unmount());
      mockLobbyApp = undefined;
      container.remove();
    }
  });

  it('t3xs1 下一拆页圆弧把 t3xArcBreath 关键帧交给 Reanimated CSS 组件', async () => {
    function BookDotHarness() {
      const palette = useTheme();
      return (
        <BookDotBarVisual
          metrics={computeBookStage(1180, 820)}
          page={1}
          pageCount={10}
          opened={2}
          isRole
          palette={palette}
        />
      );
    }
    const container = document.createElement('div');
    document.body.appendChild(container);
    const { createRoot } = require('react-dom/client') as { createRoot: (el: Element) => { render: (n: React.ReactNode) => void; unmount: () => void } };
    const root = createRoot(container);
    try {
      await act(async () => root.render(<BookDotHarness />));
      const arc = lastFor('book-next-arc');
      const rule = designRuleFor('t3xArcBreath');
      expect(cssRulesOf(arc)).toEqual(designKeyframes('t3xArcBreath', undefined, rule?.base));
      expect(arc.style.animationDuration).toBe(2400);
      expect(arc.style.animationIterationCount).toBe('infinite');
      const glow = lastFor('book-next-arc-glow');
      expect(glow.style.animationDuration).toBe(2400);
      const cap = lastFor('book-dot-cap');
      expect(cap.style.transitionProperty).toEqual(['left', 'width']);
      expect(cap.style.transitionDuration).toEqual([550, 550]);
      expect(easingText(styleArray(cap, 'transitionTimingFunction')[0])).toBe('cubic-bezier(0.3,1.4,0.45,1)');
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('sM 提交卡把选项、正文收起和回执收拢 transition props 交给 Reanimated CSS 组件', async () => {
    const primary = {
      submissionId: 'secret-1', title: '秘密提交', mySubmission: null,
      submittedCount: 0, requiredCount: 4, allCollected: false, revealed: false,
      kind: 'SecretChoice', options: ['甲', '乙'], allowMultiple: false,
    } satisfies TabletSubmissionItem;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const { createRoot } = require('react-dom/client') as { createRoot: (el: Element) => { render: (n: React.ReactNode) => void; unmount: () => void } };
    const root = createRoot(container);
    const render = (selected: string[], draftVal: string, sent: boolean) => (
      <OverlaySecretPanel
        primary={primary}
        secondary={null}
        selected={selected}
        draftVal={draftVal}
        maskedCount={4}
        sent={sent}
        online
        sending={false}
        onPickOption={() => {}}
        onChangeCode={() => {}}
        onChangeShort={() => {}}
        onSubmit={() => {}}
      />
    );
    try {
      await act(async () => root.render(render([], '', false)));
      await act(async () => root.render(render(['甲'], '2', false)));
      const option = lastFor('secret-opt-0');
      expect(option.style.transitionProperty).toEqual(['opacity', 'transform']);
      expect(option.style.transitionDuration).toEqual([450, 450]);
      expect(lastFor('secret-body').style.transitionProperty).toEqual(['opacity']);
      const pop = captured.find((node) => node.style.animationDuration === 350);
      expect(pop).toBeDefined();
      await act(async () => root.render(render(['甲'], '2741', true)));
      expect(lastFor('secret-panel').style.transitionProperty).toEqual(['top', 'height']);
      expect(lastFor('secret-body').style.opacity).toBe(0);
      expect(lastFor('secret-sealed').style.transitionProperty).toEqual(['opacity']);
      expect(lastFor('secret-sealed').style.transitionDelay).toEqual([450]);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('t2s4 空间不足把 t2_warnpulse 关键帧（1800ms ease-in-out 无限）交给 Reanimated CSS 组件', async () => {
    const app = new AppState();
    app.downloadSpaceShortage = { requiredBytes: 84 * 1024 * 1024, availableBytes: 38 * 1024 * 1024 };
    mockLobbyApp = app;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const { createRoot } = require('react-dom/client') as { createRoot: (el: Element) => { render: (n: React.ReactNode) => void; unmount: () => void } };
    const root = createRoot(container);
    try {
      await act(async () => root.render(<DownloadScreen />));
      const pulse = captured.find((node) => node.style.animationDuration === 1800);
      expect(pulse).toBeDefined();
      expect(cssRulesOf(pulse!)).toEqual(designKeyframes('t2_warnpulse'));
      expect(easingText(pulse!.style.animationTimingFunction)).toBe('ease-in-out');
      expect(pulse!.style.animationIterationCount).toBe('infinite');
    } finally {
      await act(async () => root.unmount());
      mockLobbyApp = undefined;
      container.remove();
    }
  });

  it('t2s5 离线断线把 t2_spin 关键帧（1100ms linear 无限）交给 Reanimated CSS 组件', async () => {
    const app = new AppState();
    app.online = false;
    app.downloadFailed = true;
    mockLobbyApp = app;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const { createRoot } = require('react-dom/client') as { createRoot: (el: Element) => { render: (n: React.ReactNode) => void; unmount: () => void } };
    const root = createRoot(container);
    try {
      await act(async () => root.render(<DownloadScreen />));
      const spin = captured.find((node) => node.style.animationDuration === 1100);
      expect(spin).toBeDefined();
      const rule = designRuleFor('t2_spin');
      expect(cssRulesOf(spin!)).toEqual(designKeyframes('t2_spin', undefined, rule?.base));
      expect(easingText(spin!.style.animationTimingFunction)).toBe('linear');
      expect(spin!.style.animationIterationCount).toBe('infinite');
    } finally {
      await act(async () => root.unmount());
      mockLobbyApp = undefined;
      container.remove();
    }
  });
});
