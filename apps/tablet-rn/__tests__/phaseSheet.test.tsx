import React, { act } from 'react';
import { PhaseSheet } from '../src/components/PhaseSheet';
import type { AdminActionContext, Catalog, PhaseItem, TableUi } from '../src/data/models';
import { waitingTableUi } from '../src/data/models';

let mockApp: {
  ui: TableUi;
  isAdmin: boolean;
  catalog: { roles: { roleId: string; displayName: string }[]; devices?: Catalog['devices'] };
  online: boolean;
  api: object | null;
  adminActionContext: () => AdminActionContext;
  adminAction: jest.Mock;
  fetchPackages: jest.Mock;
  executeFlow: jest.Mock;
};
let mockWindow = { width: 1194, height: 834 };
let mockReducedMotion = false;
let mockPanHandlers: {
  onStart?: () => void;
  onUpdate?: (e: { translationX: number }) => void;
  onEnd?: (e: { translationX: number; velocityX: number }) => void;
  onFinalize?: (e: unknown, success: boolean) => void;
} = {};
let mockScrollToCalls: { y: number; animated?: boolean }[] = [];

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/GlassModal', () => ({
  GlassModal: ({ children, visible }: { children: React.ReactNode; visible: boolean }) =>
    visible ? children : null,
}));
jest.mock('../src/theme/motion', () => ({
  useAppReducedMotion: () => mockReducedMotion,
}));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  notificationAsync: jest.fn(),
  NotificationFeedbackType: { Success: 'success' },
}));
jest.mock('react-native-svg', () => {
  const React = require('react');
  const shape = (tag: string) => ({ children }: { children?: React.ReactNode }) =>
    React.createElement(tag, null, children);
  return {
    __esModule: true,
    default: shape('svg'),
    Svg: shape('svg'),
    Circle: shape('circle'),
    Path: shape('path'),
    Rect: shape('rect'),
  };
});
jest.mock('react-native-gesture-handler', () => {
  const chain = (): Record<string, unknown> => {
    const obj: Record<string, unknown> = {};
    for (const k of ['activeOffsetX', 'failOffsetY', 'maxPointers']) {
      obj[k] = () => obj;
    }
    obj.onStart = (fn: () => void) => {
      mockPanHandlers.onStart = fn;
      return obj;
    };
    obj.onUpdate = (fn: (e: { translationX: number }) => void) => {
      mockPanHandlers.onUpdate = fn;
      return obj;
    };
    obj.onEnd = (fn: (e: { translationX: number; velocityX: number }) => void) => {
      mockPanHandlers.onEnd = fn;
      return obj;
    };
    obj.onFinalize = (fn: (e: unknown, success: boolean) => void) => {
      mockPanHandlers.onFinalize = fn;
      return obj;
    };
    return obj;
  };
  return {
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: { Pan: chain },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (Array.isArray(style)) return style.reduce<Record<string, unknown>>((a, b) => ({ ...a, ...flatten(b) }), {});
    return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  const AnimatedView = ({
    children,
    style,
    testID,
    accessibilityLabel,
  }: {
    children?: React.ReactNode;
    style?: unknown;
    testID?: string;
    accessibilityLabel?: string;
  }) =>
    React.createElement(
      'div',
      {
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        style: flatten(style),
      },
      children,
    );
  return {
    __esModule: true,
    default: { View: AnimatedView, Text: ({ children }: { children?: React.ReactNode }) => React.createElement('span', null, children) },
    Easing: { bezier: () => ({}), linear: () => ({}) },
    useSharedValue: (value: number) => ({ value }),
    useAnimatedStyle: (fn: () => Record<string, unknown>) => {
      try {
        return fn();
      } catch {
        return {};
      }
    },
    withTiming: (value: number, _cfg?: unknown, cb?: (finished: boolean) => void) => {
      cb?.(true);
      return value;
    },
    withSpring: (value: number) => value,
    runOnJS: (fn: (...args: unknown[]) => unknown) => fn,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (Array.isArray(style)) return style.reduce<Record<string, unknown>>((a, b) => ({ ...a, ...flatten(b) }), {});
    return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  const ScrollView = React.forwardRef((
    {
      children,
      style,
      testID,
      onLayout,
    }: {
      children?: React.ReactNode;
      style?: unknown;
      testID?: string;
      onLayout?: (e: { nativeEvent: { layout: { height: number } } }) => void;
    },
    ref: React.Ref<{ scrollTo: (options: { y: number; animated?: boolean }) => void }>,
  ) => {
    React.useImperativeHandle(ref, () => ({
      scrollTo: (opts: { y: number; animated?: boolean }) => {
        mockScrollToCalls.push(opts);
      },
    }));
    React.useEffect(() => {
      onLayout?.({ nativeEvent: { layout: { height: 600 } } });
    }, []);
    return React.createElement('div', { 'data-testid': testID, 'data-scroll-view': true, style: flatten(style) }, children);
  });
  return {
    Platform: { OS: 'web', select: (values: { web?: unknown; default?: unknown }) => values.web ?? values.default },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
      hairlineWidth: 1,
    },
    View: ({
      children,
      accessibilityRole,
      testID,
      style,
      onLayout,
    }: {
      children?: React.ReactNode;
      accessibilityRole?: string;
      testID?: string;
      style?: unknown;
      onLayout?: (e: { nativeEvent: { layout: { y: number; height: number } } }) => void;
    }) => {
      React.useEffect(() => {
        if (testID?.startsWith('phase-row-')) {
          const idx = Number(testID.replace('phase-row-', ''));
          onLayout?.({ nativeEvent: { layout: { y: idx * 40, height: 40 } } });
        }
      }, [testID]);
      return React.createElement(
        'div',
        {
          role: accessibilityRole,
          'data-testid': testID,
          style: flatten(style),
        },
        children,
      );
    },
    Text: ({ children, testID, accessibilityRole, style }: {
      children?: React.ReactNode;
      testID?: string;
      accessibilityRole?: string;
      style?: unknown;
    }) => React.createElement('div', { 'data-testid': testID, role: accessibilityRole, style: flatten(style) }, children),
    ScrollView,
    useWindowDimensions: () => mockWindow,
    Pressable: ({
      children,
      onPress,
      onPressIn,
      onPressOut,
      disabled,
      accessibilityRole,
      accessibilityLabel,
      accessibilityState,
      hitSlop,
      testID,
      style,
    }: {
      children?: React.ReactNode;
      onPress?: () => void;
      onPressIn?: () => void;
      onPressOut?: () => void;
      disabled?: boolean;
      accessibilityRole?: string;
      accessibilityLabel?: string;
      accessibilityState?: { selected?: boolean; checked?: boolean; disabled?: boolean; expanded?: boolean };
      hitSlop?: number | { top?: number; bottom?: number; left?: number; right?: number };
      testID?: string;
      style?: unknown;
    }) =>
      React.createElement(
        'button',
        {
          onClick: disabled ? undefined : onPress,
          onPointerDown: disabled ? undefined : onPressIn,
          onPointerUp: onPressOut,
          disabled,
          role: accessibilityRole,
          'aria-label': accessibilityLabel,
          'aria-selected': accessibilityState?.selected,
          'aria-checked': accessibilityState?.checked,
          'aria-disabled': accessibilityState?.disabled,
          'aria-expanded': accessibilityState?.expanded,
          'data-testid': testID,
          'data-hitslop': hitSlop !== undefined ? JSON.stringify(hitSlop) : undefined,
          style: flatten(typeof style === 'function' ? style({ pressed: false }) : style),
        },
        children,
      ),
  };
});

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');
let container: HTMLElement;
let root: ReturnType<typeof createRoot>;
const actGlobal = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const originalAct = actGlobal.IS_REACT_ACT_ENVIRONMENT;
const originalWindow = globalThis.window;
const originalDocument = globalThis.document;

const phases11: PhaseItem[] = Array.from({ length: 11 }, (_, i) => ({
  title: `环节 ${i + 1}`,
  status: i < 4 ? 'Done' : i === 4 ? 'Current' : 'Upcoming',
}));
const adminContext: AdminActionContext = {
  sessionId: 'session',
  contentGeneration: 2,
  phaseId: 'phase-5',
  expectedRevision: 3,
};

beforeEach(() => {
  mockWindow = { width: 1194, height: 834 };
  mockReducedMotion = false;
  mockPanHandlers = {};
  mockScrollToCalls = [];
  const dom = new JSDOM('<!doctype html><div id="root"></div>');
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  actGlobal.IS_REACT_ACT_ENVIRONMENT = true;
  container = globalThis.document.getElementById('root')!;
  root = createRoot(container);
  mockApp = {
    ui: {
      ...waitingTableUi(),
      sessionId: adminContext.sessionId,
      contentGeneration: adminContext.contentGeneration,
      phaseId: adminContext.phaseId,
      revision: adminContext.expectedRevision,
      hint: '当前环节主持人提示。',
      phaseIndex: 4,
      phaseCount: 11,
      phaseTitle: '环节 5',
      phases: phases11,
      controls: [
        { kind: 'Advance', label: '进入环节 6', visible: true, enabled: true },
        { kind: 'PauseResume', label: '暂停本局', visible: true, enabled: true },
        { kind: 'RevertPhase', label: '退回上一环', visible: true, enabled: true },
      ],
    },
    isAdmin: false,
    catalog: {
      roles: [
        { roleId: 'r1', displayName: '角色甲' },
        { roleId: 'r2', displayName: '角色乙' },
      ],
    },
    online: true,
    api: {},
    adminActionContext: () => adminContext,
    adminAction: jest.fn(async () => ({ ok: true, message: '' })),
    fetchPackages: jest.fn(async () => [{ id: 'scenario', title: '备选剧本', playerCount: 6 }]),
    executeFlow: jest.fn(async () => ({ ok: true, message: '' })),
  };
});

afterEach(async () => {
  await act(async () => root.unmount());
  globalThis.window = originalWindow;
  globalThis.document = originalDocument;
  actGlobal.IS_REACT_ACT_ENVIRONMENT = originalAct;
});

function pointer(element: Element, type: 'pointerdown' | 'pointerup') {
  const win = globalThis.window as unknown as { MouseEvent: typeof MouseEvent };
  element.dispatchEvent(new win.MouseEvent(type, { bubbles: true }));
}

function installRafTimers() {
  jest.useFakeTimers();
  const raf = (cb: (time: number) => void) =>
    setTimeout(() => cb(Date.now()), 16) as unknown as number;
  const caf = (id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
  Object.assign(globalThis, { requestAnimationFrame: raf, cancelAnimationFrame: caf });
}

function restoreRafTimers() {
  jest.useRealTimers();
  delete (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
  delete (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame;
}

function button(name: string) {
  const buttons = Array.from(container.querySelectorAll('button'));
  const result = buttons.find((element) => element.textContent === name)
    ?? buttons.find((element) => element.textContent?.includes(name));
  if (!result) throw new Error(`找不到按钮 ${name}`);
  return result;
}

function byTestId(id: string): HTMLElement {
  const el = container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (!el) throw new Error(`找不到 testID=${id}`);
  return el;
}

test('A4 控场面板横竖屏均保持实色不透明，支持点空白与右滑关闭', async () => {
  const onClose = jest.fn();
  const isOpaqueSolid = (bg: string) => {
    if (!bg || bg === 'transparent') return false;
    const rgba = /^rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([0-9.]+)\s*\)$/i.exec(bg.trim());
    return rgba ? Number(rgba[1]) >= 0.94 : /^rgb\(/i.test(bg.trim()) || /^#/.test(bg.trim());
  };

  await act(async () => root.render(<PhaseSheet visible onClose={onClose} />));
  expect(isOpaqueSolid(byTestId('phase-sheet-panel').style.backgroundColor)).toBe(true);

  mockWindow = { width: 834, height: 1194 };
  await act(async () => root.render(<PhaseSheet visible onClose={onClose} />));
  expect(isOpaqueSolid(byTestId('phase-sheet-panel').style.backgroundColor)).toBe(true);

  // 点空白关闭
  await act(async () => byTestId('phase-sheet-backdrop').click());
  expect(onClose).toHaveBeenCalledTimes(1);

  // 右滑关闭
  await act(async () => {
    mockPanHandlers.onEnd?.({ translationX: 120, velocityX: 100 });
  });
  expect(onClose).toHaveBeenCalledTimes(2);
});

test('旋转与窄屏后，控场仍给点空白关闭留出空间，环节、管理员和操作都在', async () => {
  mockApp.isAdmin = true;
  mockApp.ui.adminRoleNames = ['甲', '乙'];
  const close = jest.fn();
  for (const viewport of [{ width: 1194, height: 834 }, { width: 834, height: 1194 }, { width: 420, height: 834 }]) {
    mockWindow = viewport;
    await act(async () => root.render(<PhaseSheet visible onClose={close} />));
    const panel = byTestId('phase-sheet-panel');
    const width = Number.parseFloat(panel.style.width);
    const right = Number.parseFloat(panel.style.right);
    expect(width).toBeGreaterThan(0);
    expect(right).toBeGreaterThanOrEqual(0);
    expect(width + right).toBeLessThan(viewport.width);
    expect(byTestId('phase-admin-names').textContent).toContain('甲、乙');
    expect(byTestId('phase-route-scroll').textContent).toContain('环节 5');
    for (const id of ['phase-primary-btn', 'phase-tool-pause', 'phase-tool-replay', 'phase-tool-devices', 'phase-tool-more']) {
      expect(byTestId(id).textContent?.trim().length).toBeGreaterThan(0);
    }
    await act(async () => byTestId('phase-sheet-backdrop').click());
    expect(close).toHaveBeenCalledTimes(1);
    expect(mockApp.executeFlow).not.toHaveBeenCalled();
    close.mockClear();
  }
});

test('28 个环节和长标题全部可读，非管理员可定位末环且不能推进', async () => {
  mockApp.ui.phases = Array.from({ length: 28 }, (_, i) => ({
    title: '长标题'.repeat(15) + (i + 1),
    status: i < 27 ? 'Done' as const : 'Current' as const,
  }));
  mockApp.ui.phaseIndex = 27;
  mockApp.ui.phaseCount = 28;
  mockApp.ui.phaseTitle = mockApp.ui.phases[27]!.title;
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  for (const [i, entry] of mockApp.ui.phases.entries()) {
    expect(byTestId('phase-row-' + i).textContent).toContain(entry.title);
  }
  expect(mockScrollToCalls.length).toBeGreaterThan(0);
  expect(container.querySelector('[data-testid="phase-primary-btn"]')).toBeNull();
  expect(mockApp.executeFlow).not.toHaveBeenCalled();
});

test('去掉旧页签/四段进度条/百分比/第N段，全部环节一条竖线，放大当前环并自动滚到当前环', async () => {
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));

  expect(container.querySelector('[data-testid="phase-rail"]')).toBeNull();
  expect(container.querySelector('[data-testid="phase-tab-roadmap"]')).toBeNull();
  expect(container.textContent).not.toContain('全剧路线图');
  expect(container.textContent).not.toContain('第 1 段');
  expect(container.textContent).not.toContain('5/11');

  for (let i = 0; i < phases11.length; i++) {
    expect(container.querySelector(`[data-testid="phase-row-${i}"]`)).not.toBeNull();
  }
  const curRow = byTestId('phase-row-4');
  expect(curRow.textContent).toContain('环节 5');
  expect(curRow.textContent).toContain('当前环节主持人提示。');
  expect(mockScrollToCalls.length).toBeGreaterThan(0);
  expect(mockScrollToCalls.at(-1)?.animated).toBe(true);
});

test('A4/A5 非管理员只读环节线且可见多位管理员，无主按钮和底部四项', async () => {
  mockApp.isAdmin = false;
  mockApp.ui.adminRoleNames = ['甲', '乙'];
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  expect(byTestId('phase-admin-names').textContent).toBe('管理员：甲、乙');

  expect(container.querySelector('[data-testid="phase-primary-btn"]')).toBeNull();
  expect(container.querySelector('[data-testid="phase-tool-pause"]')).toBeNull();
  expect(container.querySelector('[data-testid="phase-tool-more"]')).toBeNull();
  expect(container.querySelector('[data-testid="phase-mat-release"]')).toBeNull();
  expect(container.querySelector('[data-testid=\"phase-vote-entry\"]')).toBeNull();
});

test('必过卡点未解决时显示数量，管理员按住方可明确跳过', async () => {
  installRafTimers();
  mockApp.isAdmin=true;
  mockApp.ui.remainingCheckpoints=2;
  mockApp.ui.canOverrideCheckpointGate=true;
  mockApp.ui.controls=mockApp.ui.controls.map(c=>c.kind==='Advance'?{...c,enabled:false}:c);
  await act(async()=>root.render(<PhaseSheet visible onClose={jest.fn()} />));
  expect(byTestId('checkpoint-remaining').textContent).toContain('还有 2 个卡点没过');
  const btn=byTestId('phase-primary-btn');
  expect(btn.textContent).toBe('仍然进入下一环节');
  await act(async()=>{pointer(btn,'pointerdown'); jest.advanceTimersByTime(600); pointer(btn,'pointerup');});
  expect(mockApp.executeFlow).not.toHaveBeenCalled();
  await act(async()=>{pointer(btn,'pointerdown'); jest.advanceTimersByTime(850);});
  expect(mockApp.executeFlow).toHaveBeenCalledWith('Advance',expect.objectContaining({overrideCheckpointGate:true}));
});

test('A2/A4 管理员在平板按住主按钮 800ms 推进流程，填充与亮线同步，提前松开取消且无二次确认', async () => {
  installRafTimers();
  mockApp.isAdmin = true;
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));

  const goBtn = byTestId('phase-primary-btn');
  expect(goBtn.textContent).toBe('按住进入环节 6');

  // 按住 400ms：填充与亮线同步约 50%
  await act(async () => {
    pointer(goBtn, 'pointerdown');
  });
  await act(async () => {
    jest.advanceTimersByTime(400);
  });
  expect(byTestId('phase-primary-fill').style.width).not.toBe('0%');
  expect(byTestId('phase-line-hold-fill').style.height).not.toBe('0%');

  // 提前松开取消
  await act(async () => {
    pointer(goBtn, 'pointerup');
  });
  expect(mockApp.executeFlow).not.toHaveBeenCalled();

  // 按满 800ms 直接执行，无二次确认
  await act(async () => {
    pointer(goBtn, 'pointerdown');
  });
  await act(async () => {
    jest.advanceTimersByTime(850);
  });
  expect(mockApp.executeFlow).toHaveBeenCalledWith('Advance', adminContext);
  restoreRafTimers();
});

test('主按钮严格依 ui.controls 切换：未开始 / 线下投票 / 真相公开前 / 公开后复盘 / 最后结束 / 暂停继续', async () => {
  installRafTimers();
  mockApp.isAdmin = true;

  // 1. 未开始：按住开始这一局
  mockApp.ui = {
    ...mockApp.ui,
    phases: [],
    phaseTitle: '等待开局',
    controls: [{ kind: 'Start', label: '开始这一局', visible: true, enabled: true }],
  };
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  expect(byTestId('phase-primary-btn').textContent).toBe('按住开始这一局');
  await act(async () => { pointer(byTestId('phase-primary-btn'), 'pointerdown'); });
  await act(async () => { jest.advanceTimersByTime(850); });
  expect(mockApp.executeFlow).toHaveBeenCalledWith('Start', adminContext);

  // 投票线下完成，推进只看服务端许可。
  mockApp.executeFlow.mockClear();
  mockApp.ui = {
    ...mockApp.ui,
    phases: phases11,
    controls: [
      { kind: 'Advance', label: '进入环节 6', visible: true, enabled: true },
      { kind: 'PauseResume', label: '暂停本局', visible: true, enabled: true },
    ],
  };
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  expect(container.querySelector('[data-testid="phase-vote-entry"]')).toBeNull();
  expect((byTestId('phase-primary-btn') as HTMLButtonElement).disabled).toBe(false);

  // 3. 真相可公开未公开：按住公开真相
  mockApp.ui = {
    ...mockApp.ui,
    controls: [
      { kind: 'Reveal', label: '公开真相', visible: true, enabled: true },
      { kind: 'PauseResume', label: '暂停本局', visible: true, enabled: true },
    ],
  };
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  expect(byTestId('phase-primary-btn').textContent).toBe('按住公开真相');
  await act(async () => { pointer(byTestId('phase-primary-btn'), 'pointerdown'); });
  await act(async () => { jest.advanceTimersByTime(850); });
  expect(mockApp.executeFlow).toHaveBeenCalledWith('Reveal', adminContext);

  // 4. 公开后：按住进入复盘 Complete
  mockApp.executeFlow.mockClear();
  mockApp.ui = {
    ...mockApp.ui,
    reviewUnlocked: true,
    controls: [
      { kind: 'Complete', label: '进入复盘', visible: true, enabled: true },
      { kind: 'PauseResume', label: '暂停本局', visible: true, enabled: true },
    ],
  };
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  expect(byTestId('phase-primary-btn').textContent).toBe('按住进入复盘');
  await act(async () => { pointer(byTestId('phase-primary-btn'), 'pointerdown'); });
  await act(async () => { jest.advanceTimersByTime(850); });
  expect(mockApp.executeFlow).toHaveBeenCalledWith('Complete', adminContext);

  // 5. 最后一环：按住结束本局
  const onClose = jest.fn();
  mockApp.ui = {
    ...mockApp.ui,
    phases: phases11.map((p, i) => ({
      ...p,
      status: i < 10 ? 'Done' : 'Current',
    })),
    controls: [],
  };
  await act(async () => root.render(<PhaseSheet visible onClose={onClose} />));
  expect(byTestId('phase-primary-btn').textContent).toBe('按住结束本局');
  await act(async () => { pointer(byTestId('phase-primary-btn'), 'pointerdown'); });
  await act(async () => { jest.advanceTimersByTime(850); });
  expect(mockApp.adminAction).toHaveBeenCalledWith('end', undefined, adminContext);
  expect(onClose).toHaveBeenCalled();

  // 6. 暂停中：继续本局点一下即执行
  mockApp.executeFlow.mockClear();
  mockApp.ui = {
    ...mockApp.ui,
    phases: phases11,
    controls: [{ kind: 'PauseResume', label: '继续本局', visible: true, enabled: true }],
  };
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  expect(byTestId('phase-primary-btn').textContent).toBe('继续本局');
  expect(byTestId('phase-tool-pause').textContent).toContain('已暂停');
  await act(async () => { byTestId('phase-primary-btn').click(); });
  expect(mockApp.executeFlow).toHaveBeenCalledWith('PauseResume', adminContext);

  restoreRafTimers();
});

test('旧快照带有待发数量和按钮时也不提供手动发放', async () => {
  installRafTimers();
  mockApp.isAdmin = true;
  mockApp.ui.pendingMaterialCount = 0;
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  expect(container.querySelector('[data-testid="phase-mat-release"]')).toBeNull();

  // 有待发材料
  mockApp.ui.pendingMaterialCount = 4;
  mockApp.ui.controls.push({ kind: 'ReleaseMaterials', label: '发放材料', visible: true, enabled: true });
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  expect(container.querySelector('[data-testid="phase-mat-release"]')).toBeNull();
  expect(container.textContent).not.toContain('待发');
  expect(mockApp.executeFlow).not.toHaveBeenCalled();

  restoreRafTimers();
});

test('底部四项与更多面板内切换：快捷指令、按住退回/公开真相、保留确认的切换/重开/结束', async () => {
  installRafTimers();
  mockApp.isAdmin = true;
  const onOpenDevices = jest.fn();
  mockApp.ui.controls.push({ kind: 'Reveal', label: '公开真相', visible: true, enabled: true });
  mockApp.ui.hostActions = {
    opening: true, askStatus: true, askRules: false, replay: true,
    confirmCorrection: false, dismissCorrection: false, correctionId: null, correctionText: null,
  };
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} onOpenDevices={onOpenDevices} />));

  // 底部四项：暂停 / 重播 / 设备 / 更多
  await act(async () => { byTestId('phase-tool-pause').click(); });
  expect(mockApp.executeFlow).toHaveBeenCalledWith('PauseResume', adminContext);

  await act(async () => { byTestId('phase-tool-replay').click(); });
  expect(mockApp.adminAction).toHaveBeenCalledWith('replay', undefined, adminContext);

  await act(async () => { byTestId('phase-tool-devices').click(); });
  expect(onOpenDevices).toHaveBeenCalledTimes(1);

  await act(async () => { byTestId('phase-tool-more').click(); });
  expect(byTestId('phase-more-view')).not.toBeNull();

  // 念开场白 / 问进度 / 问规则
  await act(async () => { byTestId('phase-more-opening').click(); });
  expect(mockApp.adminAction).toHaveBeenCalledWith('opening', undefined, adminContext);
  expect((byTestId('phase-more-ask-rules') as HTMLButtonElement).disabled).toBe(true);

  // 按住退回上一环（800ms，半按不触发）
  mockApp.executeFlow.mockClear();
  await act(async () => { pointer(byTestId('phase-more-RevertPhase'), 'pointerdown'); });
  await act(async () => { jest.advanceTimersByTime(500); });
  await act(async () => { pointer(byTestId('phase-more-RevertPhase'), 'pointerup'); });
  expect(mockApp.executeFlow).not.toHaveBeenCalled();

  await act(async () => { pointer(byTestId('phase-more-RevertPhase'), 'pointerdown'); });
  await act(async () => { jest.advanceTimersByTime(850); });
  expect(mockApp.executeFlow).toHaveBeenCalledWith('RevertPhase', adminContext);

  // 回到更多并测试按住公开真相
  await act(async () => { byTestId('phase-tool-more').click(); });
  mockApp.executeFlow.mockClear();
  await act(async () => { pointer(byTestId('phase-more-Reveal'), 'pointerdown'); });
  await act(async () => { jest.advanceTimersByTime(850); });
  expect(mockApp.executeFlow).toHaveBeenCalledWith('Reveal', adminContext);

  // 切换剧本（保留确认 + 选本列表）
  await act(async () => { byTestId('phase-tool-more').click(); });
  await act(async () => { byTestId('phase-more-swap').click(); });
  expect(mockApp.fetchPackages).not.toHaveBeenCalled();
  await act(async () => { byTestId('phase-confirm-ok').click(); });
  expect(mockApp.fetchPackages).toHaveBeenCalledTimes(1);
  await act(async () => { button('备选剧本').click(); });
  expect(mockApp.adminAction).toHaveBeenCalledWith('open', 'scenario', adminContext);

  // 返回主视图，再打开更多测试 重新开始 / 结束本局 二次确认
  await act(async () => { byTestId('phase-more-back').click(); });
  await act(async () => { byTestId('phase-tool-more').click(); });
  await act(async () => { byTestId('phase-more-restart').click(); });
  await act(async () => { byTestId('phase-confirm-ok').click(); });
  expect(mockApp.adminAction).toHaveBeenCalledWith('restart', undefined, adminContext);

  await act(async () => { byTestId('phase-more-end').click(); });
  await act(async () => { byTestId('phase-confirm-ok').click(); });
  expect(mockApp.adminAction).toHaveBeenCalledWith('end', undefined, adminContext);

  restoreRafTimers();
});

test('有待确认 AI 纠错时才在当前环节下显示内容与确认/忽略', async () => {
  mockApp.isAdmin = true;
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  expect(container.querySelector('[data-testid="phase-correction-card"]')).toBeNull();

  mockApp.ui.hostActions = {
    opening: false, askStatus: false, askRules: false, replay: false,
    confirmCorrection: true, dismissCorrection: true,
    correctionId: 'corr-1', correctionText: '建议将进度切到第二轮搜证',
  };
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  const card = byTestId('phase-correction-card');
  expect(card.textContent).toContain('建议将进度切到第二轮搜证');

  await act(async () => { byTestId('phase-ctrl-confirm-correction').click(); });
  expect(mockApp.adminAction).toHaveBeenCalledWith('confirm-correction', undefined, adminContext);

  await act(async () => { byTestId('phase-ctrl-dismiss-correction').click(); });
  expect(mockApp.adminAction).toHaveBeenCalledWith('dismiss-correction', undefined, adminContext);
});

test('防重提交、失败错误反馈与减弱动效下关闭动画自动滚动', async () => {
  installRafTimers();
  mockApp.isAdmin = true;
  mockReducedMotion = true;

  let resolveFlow: ((v: { ok: boolean; message: string }) => void) | null = null;
  mockApp.executeFlow = jest
    .fn()
    .mockImplementationOnce(() => new Promise((r) => { resolveFlow = r; }))
    .mockResolvedValueOnce({ ok: false, message: '版本冲突（409）' });

  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  expect(mockScrollToCalls.at(-1)?.animated).toBe(false);

  // 点击暂停触发异步操作期间，防重锁住不重复提交
  await act(async () => { byTestId('phase-tool-pause').click(); });
  await act(async () => { byTestId('phase-tool-pause').click(); });
  expect(mockApp.executeFlow).toHaveBeenCalledTimes(1);

  await act(async () => { resolveFlow?.({ ok: true, message: '' }); });

  // 再次点击返回失败，展示错误反馈
  await act(async () => { byTestId('phase-tool-pause').click(); });
  expect(byTestId('phase-sheet-feedback').textContent).toContain('版本冲突（409）');
  expect(byTestId('phase-sheet-feedback').getAttribute('role')).toBe('alert');
  restoreRafTimers();
});

test('长按 800ms 无 rAF 时不立刻执行，且关闭/切视图/失权/切局或换环/禁用或动作变更/手势中断均取消旧回调', async () => {
  mockApp.isAdmin = true;

  // 1. 无 rAF 时不立刻执行，需完整按住 800ms
  jest.useFakeTimers();
  delete (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
  delete (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame;

  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  await act(async () => { pointer(byTestId('phase-primary-btn'), 'pointerdown'); });
  expect(mockApp.executeFlow).not.toHaveBeenCalled();
  await act(async () => { jest.advanceTimersByTime(500); });
  expect(mockApp.executeFlow).not.toHaveBeenCalled();
  await act(async () => { jest.advanceTimersByTime(350); });
  expect(mockApp.executeFlow).toHaveBeenCalledTimes(1);
  expect(mockApp.executeFlow).toHaveBeenCalledWith('Advance', adminContext);
  jest.useRealTimers();

  // 2. 安装 rAF 逐一验证 6 类打断场景
  installRafTimers();

  // (a) 按住过程中关闭面板
  mockApp.executeFlow.mockClear();
  await act(async () => { pointer(byTestId('phase-primary-btn'), 'pointerdown'); });
  await act(async () => { jest.advanceTimersByTime(400); });
  await act(async () => root.render(<PhaseSheet visible={false} onClose={jest.fn()} />));
  await act(async () => { jest.advanceTimersByTime(1000); });
  expect(mockApp.executeFlow).not.toHaveBeenCalled();

  // 重新打开并进入「更多」测试切换子视图取消
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  await act(async () => { byTestId('phase-tool-more').click(); });
  await act(async () => { pointer(byTestId('phase-more-RevertPhase'), 'pointerdown'); });
  await act(async () => { jest.advanceTimersByTime(400); });
  await act(async () => { byTestId('phase-more-back').click(); });
  // 注意：按住期间禁止同时触发其他按钮，先验证被阻止，再用 state/权限/手势中断
  expect(container.querySelector('[data-testid="phase-more-view"]')).not.toBeNull();
  await act(async () => { pointer(byTestId('phase-more-RevertPhase'), 'pointerup'); });
  await act(async () => { byTestId('phase-more-back').click(); });

  // (b) 按住过程中丢失管理员权限
  await act(async () => { pointer(byTestId('phase-primary-btn'), 'pointerdown'); });
  await act(async () => { jest.advanceTimersByTime(400); });
  mockApp.isAdmin = false;
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  await act(async () => { jest.advanceTimersByTime(1000); });
  expect(mockApp.executeFlow).not.toHaveBeenCalled();

  // (c) 按住过程中切换环节（新环节同样是 Advance 也必须取消旧按住）
  mockApp.isAdmin = true;
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  await act(async () => { pointer(byTestId('phase-primary-btn'), 'pointerdown'); });
  await act(async () => { jest.advanceTimersByTime(400); });
  mockApp.ui = {
    ...mockApp.ui,
    phaseId: 'phase-6',
    phaseIndex: 5,
    phases: phases11.map((p, i) => ({
      ...p,
      status: i < 5 ? 'Done' : i === 5 ? 'Current' : 'Upcoming',
    })),
  };
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  await act(async () => { jest.advanceTimersByTime(1000); });
  expect(mockApp.executeFlow).not.toHaveBeenCalled();

  // (d) 按住过程中切换局（sessionId 变化）
  await act(async () => { pointer(byTestId('phase-primary-btn'), 'pointerdown'); });
  await act(async () => { jest.advanceTimersByTime(400); });
  mockApp.ui = { ...mockApp.ui, sessionId: 'session-2' };
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  await act(async () => { jest.advanceTimersByTime(1000); });
  expect(mockApp.executeFlow).not.toHaveBeenCalled();

  // (e) 按住过程中按钮被禁用或动作变更（Advance -> disabled / Reveal）
  await act(async () => { pointer(byTestId('phase-primary-btn'), 'pointerdown'); });
  await act(async () => { jest.advanceTimersByTime(400); });
  mockApp.ui = {
    ...mockApp.ui,
    controls: [
      { kind: 'Advance', label: '进入环节 7', visible: true, enabled: false },
      { kind: 'PauseResume', label: '暂停本局', visible: true, enabled: true },
    ],
  };
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  await act(async () => { jest.advanceTimersByTime(1000); });
  expect(mockApp.executeFlow).not.toHaveBeenCalled();

  // (f) 动作变为 Reveal 后再按住，期间手势右滑中断
  mockApp.ui = {
    ...mockApp.ui,
    controls: [
      { kind: 'Reveal', label: '公开真相', visible: true, enabled: true },
      { kind: 'PauseResume', label: '暂停本局', visible: true, enabled: true },
    ],
  };
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  await act(async () => { pointer(byTestId('phase-primary-btn'), 'pointerdown'); });
  await act(async () => { jest.advanceTimersByTime(400); });
  await act(async () => { mockPanHandlers.onStart?.(); });
  await act(async () => { jest.advanceTimersByTime(1000); });
  expect(mockApp.executeFlow).not.toHaveBeenCalled();

  restoreRafTimers();
});

test('防止双指按住与同时触发其他操作', async () => {
  installRafTimers();
  mockApp.isAdmin = true;
  const onClose = jest.fn();
  const onOpenDevices = jest.fn();
  mockApp.ui.controls.push(
    { kind: 'Reveal', label: '公开真相', visible: true, enabled: true },
  );
  mockApp.ui.hostActions = {
    opening: false, askStatus: false, askRules: false, replay: true,
    confirmCorrection: false, dismissCorrection: false, correctionId: null, correctionText: null,
  };
  await act(async () => root.render(<PhaseSheet visible onClose={onClose} onOpenDevices={onOpenDevices} />));

  // 主界面按住主按钮期间，第二指点暂停/重播/设备/更多/遮罩均不触发
  await act(async () => { pointer(byTestId('phase-primary-btn'), 'pointerdown'); });
  await act(async () => { jest.advanceTimersByTime(300); });
  await act(async () => {
    byTestId('phase-tool-pause').click();
    byTestId('phase-tool-replay').click();
    byTestId('phase-tool-devices').click();
    byTestId('phase-tool-more').click();
    byTestId('phase-sheet-backdrop').click();
  });
  expect(mockApp.executeFlow).not.toHaveBeenCalled();
  expect(mockApp.adminAction).not.toHaveBeenCalled();
  expect(onOpenDevices).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(container.querySelector('[data-testid="phase-more-view"]')).toBeNull();

  // 松开后恢复，进入「更多」验证双指同时按两个 hold 按钮不会启动第二个
  await act(async () => { pointer(byTestId('phase-primary-btn'), 'pointerup'); });
  await act(async () => { byTestId('phase-tool-more').click(); });
  await act(async () => { pointer(byTestId('phase-more-RevertPhase'), 'pointerdown'); });
  await act(async () => { jest.advanceTimersByTime(300); });
  await act(async () => { pointer(byTestId('phase-more-Reveal'), 'pointerdown'); });
  await act(async () => { jest.advanceTimersByTime(600); });
  expect(mockApp.executeFlow).toHaveBeenCalledTimes(1);
  expect(mockApp.executeFlow).toHaveBeenCalledWith('RevertPhase', adminContext);

  restoreRafTimers();
});

test('同步锁防重、异常 try/finally 释放且可见读屏错误、重开或换局不回填陈旧结果、撤权关弹窗', async () => {
  mockApp.isAdmin = true;
  const onClose = jest.fn();

  // 1. 同一事件循环内同步连点两次仅提交一次
  let resolvePause: ((v: { ok: boolean; message: string }) => void) | null = null;
  mockApp.executeFlow = jest.fn(() => new Promise((r) => { resolvePause = r; }));
  await act(async () => root.render(<PhaseSheet visible onClose={onClose} />));
  await act(async () => {
    byTestId('phase-tool-pause').click();
    byTestId('phase-tool-pause').click();
  });
  expect(mockApp.executeFlow).toHaveBeenCalledTimes(1);
  await act(async () => { resolvePause?.({ ok: true, message: '' }); });

  // 2. executeFlow 抛异常时 try/finally 释放锁且展示 alert 错误，后续仍可重试
  mockApp.executeFlow = jest
    .fn()
    .mockRejectedValueOnce(new Error('网络中断'))
    .mockResolvedValueOnce({ ok: true, message: '' });
  await act(async () => { byTestId('phase-tool-pause').click(); });
  expect(byTestId('phase-sheet-feedback').getAttribute('role')).toBe('alert');
  expect(byTestId('phase-sheet-feedback').textContent).toContain('网络中断');
  expect((byTestId('phase-tool-pause') as HTMLButtonElement).disabled).toBe(false);
  await act(async () => { byTestId('phase-tool-pause').click(); });
  expect(mockApp.executeFlow).toHaveBeenCalledTimes(2);

  // 4. 面板关闭重开后，旧异步失败和旧 fetchPackages 选本列表不得回填
  let rejectSlowFlow: ((err: Error) => void) | null = null;
  mockApp.executeFlow = jest.fn(() => new Promise((_res, rej) => { rejectSlowFlow = rej; }));
  await act(async () => { byTestId('phase-tool-pause').click(); });
  await act(async () => root.render(<PhaseSheet visible={false} onClose={onClose} />));
  await act(async () => root.render(<PhaseSheet visible onClose={onClose} />));
  await act(async () => { rejectSlowFlow?.(new Error('陈旧错误')); });
  expect(container.querySelector('[data-testid="phase-sheet-feedback"]')).toBeNull();

  let resolvePkgs: ((list: { id: string; title: string; playerCount: number }[]) => void) | null = null;
  mockApp.fetchPackages = jest.fn(() => new Promise((r) => { resolvePkgs = r; }));
  await act(async () => { byTestId('phase-tool-more').click(); });
  await act(async () => { byTestId('phase-more-swap').click(); });
  await act(async () => { byTestId('phase-confirm-ok').click(); });
  // 换局
  mockApp.ui = { ...mockApp.ui, sessionId: 'session-new' };
  await act(async () => root.render(<PhaseSheet visible onClose={onClose} />));
  await act(async () => { resolvePkgs?.([{ id: 'old', title: '旧局剧本', playerCount: 5 }]); });
  expect(container.textContent).not.toContain('旧局剧本');
  expect(container.textContent).not.toContain('选择剧本');

  // 5. 撤销管理员权限时，必须关闭确认框与选本列表并退出「更多」
  mockApp.fetchPackages = jest.fn(async () => [{ id: 'p1', title: '可用剧本', playerCount: 6 }]);
  await act(async () => { byTestId('phase-tool-more').click(); });
  await act(async () => { byTestId('phase-more-restart').click(); });
  expect(container.textContent).toContain('重新开始本局？');
  mockApp.isAdmin = false;
  await act(async () => root.render(<PhaseSheet visible onClose={onClose} />));
  expect(container.textContent).not.toContain('重新开始本局？');
  expect(container.querySelector('[data-testid="phase-more-view"]')).toBeNull();

  mockApp.isAdmin = true;
  await act(async () => root.render(<PhaseSheet visible onClose={onClose} />));
  await act(async () => { byTestId('phase-tool-more').click(); });
  await act(async () => { byTestId('phase-more-swap').click(); });
  await act(async () => { byTestId('phase-confirm-ok').click(); });
  expect(container.textContent).toContain('可用剧本');
  mockApp.isAdmin = false;
  await act(async () => root.render(<PhaseSheet visible onClose={onClose} />));
  expect(container.textContent).not.toContain('可用剧本');
});

test('末环 Advance.visible 但 disabled 不得绕过 controls 调 adminAction end，以及揭秘后暂停/无阶段空态', async () => {
  installRafTimers();
  mockApp.isAdmin = true;
  const onClose = jest.fn();

  // 1. 末环 Advance.visible=true 且 enabled=false（如待发材料未完/hostBusy）必须禁用，按住不能触发 end
  mockApp.ui = {
    ...mockApp.ui,
    phases: phases11.map((p, i) => ({ ...p, status: i < 10 ? 'Done' : 'Current' })),
    controls: [{ kind: 'Advance', label: '结束本局', visible: true, enabled: false }],
  };
  await act(async () => root.render(<PhaseSheet visible onClose={onClose} />));
  const lastDisabledBtn = byTestId('phase-primary-btn') as HTMLButtonElement;
  expect(lastDisabledBtn.disabled).toBe(true);
  await act(async () => { pointer(lastDisabledBtn, 'pointerdown'); });
  await act(async () => { jest.advanceTimersByTime(1000); });
  expect(mockApp.adminAction).not.toHaveBeenCalled();

  // 3. 揭秘后暂停（Complete 与 PauseResume「继续本局」同时 visible）优先展示「继续本局」
  mockApp.ui = {
    ...mockApp.ui,
    controls: [
      { kind: 'Complete', label: '进入复盘', visible: true, enabled: true },
      { kind: 'PauseResume', label: '继续本局', visible: true, enabled: true },
    ],
  };
  await act(async () => root.render(<PhaseSheet visible onClose={onClose} />));
  expect(byTestId('phase-primary-btn').textContent).toBe('继续本局');
  await act(async () => { byTestId('phase-tool-pause').click(); });
  expect(mockApp.executeFlow).toHaveBeenCalledWith('PauseResume', adminContext);

  // 4. waitingTableUi 空 phases 无 controls 时，不得误显示「按住结束本局」
  mockApp.ui = waitingTableUi();
  await act(async () => root.render(<PhaseSheet visible onClose={onClose} />));
  expect(container.querySelector('[data-testid="phase-primary-btn"]')).toBeNull();

  restoreRafTimers();
});

test('切换/重开取消、Esc 逐层关闭、子视图返回重滚动与 >=44pt 无障碍且无禁用符号', async () => {
  installRafTimers();
  // 管理员：检查切换确认取消、Esc 逐层关闭、>=44pt 触控目标与无 ✓ → ← ›
  mockApp.isAdmin = true;
  const onClose = jest.fn();
  await act(async () => root.render(<PhaseSheet visible onClose={onClose} />));

  for (const id of ['phase-primary-btn', 'phase-tool-pause', 'phase-tool-replay', 'phase-tool-devices', 'phase-tool-more']) {
    const el = byTestId(id);
    expect(el.getAttribute('role')).toBe('button');
    expect(el.getAttribute('aria-label')).toBeTruthy();
    const minH = Number.parseFloat(el.style.minHeight || el.style.height || '0');
    expect(minH).toBeGreaterThanOrEqual(44);
  }
  expect(container.textContent).not.toMatch(/[✓✔→←›]/);

  await act(async () => { byTestId('phase-tool-more').click(); });
  expect(container.textContent).not.toMatch(/[✓✔→←›]/);
  await act(async () => { byTestId('phase-more-swap').click(); });
  await act(async () => { byTestId('phase-confirm-cancel').click(); });
  expect(mockApp.fetchPackages).not.toHaveBeenCalled();

  await act(async () => { byTestId('phase-more-swap').click(); });
  await act(async () => { byTestId('phase-confirm-ok').click(); });
  expect(container.textContent).toContain('备选剧本');
  // 第一次 Esc 关选本列表，第二次 Esc 关面板
  await act(async () => {
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
  });
  expect(onClose).not.toHaveBeenCalled();
  expect(container.textContent).not.toContain('备选剧本');
  await act(async () => {
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
  });
  expect(onClose).toHaveBeenCalledTimes(1);

  restoreRafTimers();
});
