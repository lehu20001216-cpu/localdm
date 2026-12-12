import React, { act } from 'react';
import { PhaseSheet } from '../src/components/PhaseSheet';
import type { AdminActionContext, Catalog, PhaseItem, TableUi } from '../src/data/models';
import { waitingTableUi } from '../src/data/models';

let mockApp: {
  ui: TableUi;
  isAdmin: boolean;
  hasVotedThisPhase: boolean;
  catalog: { roles: { roleId: string; displayName: string }[]; devices?: Catalog['devices'] };
  online: boolean;
  api: object;
  adminActionContext: () => AdminActionContext;
  adminAction: jest.Mock;
  fetchPackages: jest.Mock;
  executeFlow: jest.Mock;
  submitVote: jest.Mock;
};

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));
jest.mock('../src/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../src/components/GlassModal', () => ({
  GlassModal: ({ children, visible }: { children: React.ReactNode; visible: boolean }) =>
    visible ? children : null,
}));
jest.mock('expo-haptics', () => ({}));
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const host = (tag: string) =>
    ({ children }: { children?: React.ReactNode }) => React.createElement(tag, null, children);
  return {
    __esModule: true,
    default: { View: host('div'), Text: host('span') },
    Easing: { bezier: () => ({}) },
    useSharedValue: (value: number) => ({ value }),
    useAnimatedStyle: () => ({}),
    withTiming: (value: number) => value,
    interpolate: (_value: number, _input: number[], output: number[]) => output[0],
    interpolateColor: () => 'transparent',
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  const block = ({ children }: { children: React.ReactNode }) =>
    React.createElement('div', null, children);
  const ScrollView = React.forwardRef(({
    children, onScroll, onContentSizeChange,
  }: {
    children: React.ReactNode;
    onScroll?: (event: { nativeEvent: { contentOffset: { y: number } } }) => void;
    onContentSizeChange?: () => void;
  }, ref: React.Ref<{ scrollTo: (options: { y: number }) => void }>) => {
    const node: { current: HTMLDivElement | null } = React.useRef(null);
    React.useImperativeHandle(ref, () => ({
      scrollTo: ({ y }: { y: number }) => { if (node.current) node.current.scrollTop = y; },
    }));
    React.useEffect(() => onContentSizeChange?.(), []);
    return React.createElement('div', {
      ref: node,
      'data-scroll-view': true,
      onScroll: (event: React.UIEvent<HTMLDivElement>) =>
        onScroll?.({ nativeEvent: { contentOffset: { y: event.currentTarget.scrollTop } } }),
    }, children);
  });
  return {
    Platform: { OS: 'web', select: (values: { web: unknown }) => values.web },
    StyleSheet: {
      create: (styles: unknown) => styles,
      hairlineWidth: 1,
    },
    View: ({ children, accessibilityRole, accessibilityValue, testID, style }: {
      children: React.ReactNode;
      accessibilityRole?: string;
      accessibilityValue?: { now: number };
      testID?: string;
      style?: { height?: number; width?: string } | { height?: number; width?: string }[];
    }) => {
      const { height, width } = Object.assign({}, ...[style].flat());
      return React.createElement('div', {
        role: accessibilityRole,
        'aria-valuenow': accessibilityValue?.now,
        'data-testid': testID,
        style: { height, width },
      }, children);
    },
    Text: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('div', { 'data-testid': testID }, children),
    ScrollView,
    useWindowDimensions: () => ({ width: 1180, height: 820 }),
    Pressable: ({ children, onPress, onPressIn, onPressOut, disabled, accessibilityRole, accessibilityLabel, accessibilityState, hitSlop, testID }: {
      children: React.ReactNode;
      onPress?: () => void;
      onPressIn?: () => void;
      onPressOut?: () => void;
      disabled?: boolean;
      accessibilityRole?: string;
      accessibilityLabel?: string;
      accessibilityState?: { selected?: boolean; checked?: boolean; disabled?: boolean; expanded?: boolean };
      hitSlop?: number | { top?: number; bottom?: number; left?: number; right?: number };
      testID?: string;
    }) => React.createElement('button', {
      onClick: onPress,
      onPointerDown: onPressIn,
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
    }, children),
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

const phases: PhaseItem[] = Array.from({ length: 28 }, (_, i) => ({
  title: `环节 ${i + 1}`,
  status: i < 7 ? 'Done' : i === 7 ? 'Current' : 'Upcoming',
}));
const adminContext = { sessionId: 'session', contentGeneration: 2, phaseId: 'phase-8', expectedRevision: 3 };

beforeEach(() => {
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
      hint: null,
      phaseIndex: 8,
      phaseCount: 28,
      phaseTitle: '环节 8',
      phases,
      controls: [{ kind: 'Advance', label: '继续', visible: true, enabled: true }],
    },
    isAdmin: false,
    hasVotedThisPhase: false,
    catalog: { roles: [{ roleId: 'r1', displayName: '角色甲' }] },
    online: true,
    api: {},
    adminActionContext: () => adminContext,
    adminAction: jest.fn(async () => ({ ok: true, message: '' })),
    fetchPackages: jest.fn(async () => [{ id: 'scenario', title: '备选剧本', playerCount: 6 }]),
    executeFlow: jest.fn(async () => ({ ok: true, message: '' })),
    submitVote: jest.fn(async () => ({ ok: true, message: '投票已提交' })),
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

test('28 环呈现五段 2px 进度线，玩家默认查看有当前环标记的完整路线图', async () => {
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  const rails = Array.from(container.querySelectorAll<HTMLElement>('[data-testid="phase-rail"]'));
  expect(rails.map((rail) => rail.style.height)).toEqual(Array(5).fill('2px'));
  expect(rails.map((rail) => (rail.firstElementChild as HTMLElement).style.width))
    .toEqual(['100%', '40%', '0%', '0%', '0%']);
  expect(container.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('29');
  expect(button('全剧路线图').getAttribute('aria-selected')).toBe('true');
  expect(container.textContent).toContain('08环节 8当前');
  expect(container.textContent).toContain('28环节 28');
  expect(container.textContent).not.toContain('控场');
  expect(container.textContent).not.toContain('匿名投票');
});

test('路线图切换分页后保留阅读位置', async () => {
  mockApp.ui.voteProgress = { canVote: true, roles: ['r1', '弃票'], submittedCount: 1, requiredCount: 4 };
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  await act(async () => button('全剧路线图').click());
  const route = container.querySelector<HTMLElement>('[data-scroll-view]')!;
  await act(async () => {
    route.scrollTop = 500;
    route.dispatchEvent(new globalThis.window.Event('scroll'));
  });
  await act(async () => button('匿名投票').click());
  expect(container.querySelector<HTMLElement>('[data-scroll-view]')?.scrollTop).toBe(0);
  await act(async () => button('全剧路线图').click());
  expect(container.querySelector<HTMLElement>('[data-scroll-view]')?.scrollTop).toBe(500);
});

test('管理员默认查看控场，切换路线图后仍可返回并二次确认推进', async () => {
  mockApp.isAdmin = true;
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  expect(button('控场').getAttribute('aria-selected')).toBe('true');
  expect(container.textContent).not.toContain('28环节 28');
  await act(async () => button('全剧路线图').click());
  expect(container.textContent).toContain('28环节 28');
  await act(async () => button('控场').click());
  // 设计稿 t7s2：推进/公开真相/暂停就是控场列表里的行（右上分段只在 t7s5 确认态出现）
  await act(async () => button('进入下一环').click());
  expect(mockApp.executeFlow).not.toHaveBeenCalled();
  // 推进走轻量连环确认（细线路线图），不再用通用二次确认弹窗
  expect(container.textContent).toContain('所有平板将同步切换');
  await act(async () => button('确认推进').click());
  expect(mockApp.executeFlow).toHaveBeenCalledWith('Advance', adminContext);
});

test('开始这一局仍是二次确认弹窗，取消不执行', async () => {
  mockApp.isAdmin = true;
  mockApp.ui.controls.push({ kind: 'Start', label: '开始这一局', visible: true, enabled: true });
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  await act(async () => button('开始这一局').click());
  await act(async () => button('取消').click());
  expect(mockApp.executeFlow).not.toHaveBeenCalled();
  await act(async () => button('开始这一局').click());
  await act(async () => button('确认').click());
  expect(mockApp.executeFlow).toHaveBeenCalledWith('Start', adminContext);
});

test('发材料走行内进度条，不弹确认框', async () => {
  installRafTimers();
  mockApp.isAdmin = true;
  mockApp.ui.pendingMaterialCount = 3;
  mockApp.ui.controls.push({ kind: 'ReleaseMaterials', label: '发材料', visible: true, enabled: true });
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  await act(async () => button('发材料').click());
  expect(container.querySelectorAll('button')).not.toHaveLength(0);
  expect(container.textContent).not.toContain('将本环节待发材料与线索卡发放给全体平板。');
  await act(async () => {
    jest.advanceTimersByTime(1200);
  });
  await act(async () => {
    jest.advanceTimersByTime(1200);
  });
  expect(mockApp.executeFlow).toHaveBeenCalledWith('ReleaseMaterials', adminContext);
  restoreRafTimers();
});

test.each([
  ['RevertPhase', '退回上一环节', '按住退回'],
  ['Complete', '结束推进 · 复盘', '按住结束'],
])('%s 为不可逆行内按住：半按松手不执行，按满才执行', async (kind, label) => {
  installRafTimers();
  mockApp.isAdmin = true;
  mockApp.ui.controls.push({ kind, label, visible: true, enabled: true });
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  await act(async () => button('终局与高危操作').click());
  const row = button(label);
  await act(async () => {
    pointer(row, 'pointerdown');
  });
  await act(async () => {
    jest.advanceTimersByTime(600);
  });
  await act(async () => {
    pointer(row, 'pointerup');
  });
  expect(mockApp.executeFlow).not.toHaveBeenCalled();
  await act(async () => {
    pointer(row, 'pointerdown');
  });
  await act(async () => {
    jest.advanceTimersByTime(1400);
  });
  expect(mockApp.executeFlow).toHaveBeenCalledWith(kind, adminContext);
  restoreRafTimers();
});

test('公开真相走 warn 按住确认，按满才执行', async () => {
  installRafTimers();
  mockApp.isAdmin = true;
  mockApp.ui.controls.push({ kind: 'Reveal', label: '公开真相', visible: true, enabled: true });
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  await act(async () => button('终局与高危操作').click());
  await act(async () => button('公开真相').click());
  expect(container.textContent).toContain('全桌会一起看到');
  const holdBtn = button('按住公开');
  await act(async () => {
    pointer(holdBtn, 'pointerdown');
  });
  await act(async () => {
    jest.advanceTimersByTime(1200);
  });
  expect(mockApp.executeFlow).toHaveBeenCalledWith('Reveal', adminContext);
  restoreRafTimers();
});

test('暂停 / 继续走轻量切换确认', async () => {
  mockApp.isAdmin = true;
  mockApp.ui.controls.push({ kind: 'PauseResume', label: '暂停 / 继续', visible: true, enabled: true });
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  await act(async () => button('暂停 / 继续').click());
  expect(container.textContent).toContain('暂停与继续');
  await act(async () => button('暂停本局').click());
  expect(mockApp.executeFlow).toHaveBeenCalledWith('PauseResume', adminContext);
});

test.each([
  ['主持快捷指令', '重播上一句', '确认', 'replay', undefined],
  ['终局与高危操作', '结束本局，回到大厅', '结束本局', 'end', undefined],
  ['终局与高危操作', '重新开始', '重新开始', 'restart', undefined],
])('管理员可二次确认「%s」中的「%s」', async (groupLabel, label, confirm, action, target) => {
  mockApp.isAdmin = true;
  mockApp.ui.hostActions = {
    opening: false, askStatus: false, askRules: false, replay: true,
    confirmCorrection: false, dismissCorrection: false, correctionId: null, correctionText: null,
  };
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  await act(async () => button(groupLabel).click());
  await act(async () => button(label).click());
  expect(mockApp.adminAction).not.toHaveBeenCalled();
  const confirmButton = Array.from(container.querySelectorAll('button')).findLast(
    (element) => element.textContent === confirm,
  )!;
  await act(async () => confirmButton.click());
  expect(mockApp.adminAction).toHaveBeenCalledWith(action, target, adminContext);
});

test('管理员授权在面板里只留一行，点开设备弹层（逐台授权在那一层）', async () => {
  const onOpenDevices = jest.fn();
  mockApp.isAdmin = true;
  mockApp.catalog.devices = [
    { id: 'device-a', label: '平板甲', isAdmin: false, isSelf: false, online: true },
    { id: 'device-b', label: '平板乙', isAdmin: true, isSelf: false, online: true },
    { id: 'device-c', label: '平板丙', isAdmin: false, isSelf: false, online: false },
  ];
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} onOpenDevices={onOpenDevices} />));
  // 设计稿 t7s2 第 7 行：管理员授权 · N 台设备（frags/t7.html L305–L309）
  expect(container.textContent).not.toContain('设为管理员 · 平板');
  expect(container.textContent).toContain('管理员授权');
  expect(container.textContent).toContain('2 台设备');
  await act(async () => button('管理员授权').click());
  expect(onOpenDevices).toHaveBeenCalledTimes(1);
});

test('切换剧本先确认，再从列表选择目标剧本', async () => {
  mockApp.isAdmin = true;
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  await act(async () => button('终局与高危操作').click());
  await act(async () => button('切换剧本').click());
  expect(mockApp.fetchPackages).not.toHaveBeenCalled();
  await act(async () => button('选择剧本').click());
  expect(mockApp.fetchPackages).toHaveBeenCalledTimes(1);
  expect(mockApp.adminAction).not.toHaveBeenCalled();
  await act(async () => button('备选剧本').click());
  expect(mockApp.adminAction).toHaveBeenCalledWith('open', 'scenario', adminContext);
});

test('有投票时玩家默认进入匿名投票，按住投出才提交', async () => {
  installRafTimers();
  mockApp.ui.voteProgress = { canVote: true, roles: ['r1', '弃票'], submittedCount: 1, requiredCount: 4 };
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  expect(button('匿名投票').getAttribute('aria-selected')).toBe('true');
  await act(async () => button('角色甲').click());
  await act(async () => button('全剧路线图').click());
  await act(async () => button('匿名投票').click());
  const castBtn = button('按住投出');
  await act(async () => {
    pointer(castBtn, 'pointerdown');
  });
  await act(async () => {
    jest.advanceTimersByTime(1200);
  });
  await act(async () => {
    pointer(castBtn, 'pointerup');
  });
  expect(mockApp.submitVote).toHaveBeenCalledWith('r1');
  expect(container.textContent).toContain('投票已提交');
  restoreRafTimers();
});

test('PhaseSheet 分页胶囊与 t7s5 分段器具备 ≥44pt 垂直热区与完整无障碍语义', async () => {
  mockApp.isAdmin = true;
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));

  const roadmapTab = container.querySelector<HTMLButtonElement>('[data-testid="phase-tab-roadmap"]')!;
  expect(roadmapTab.getAttribute('role')).toBe('tab');
  expect(roadmapTab.getAttribute('aria-label')).toBe('全剧路线图');
  const tabSlop = JSON.parse(roadmapTab.getAttribute('data-hitslop')!) as { top: number; bottom: number };
  expect(32.8 + tabSlop.top + tabSlop.bottom).toBeGreaterThanOrEqual(44);

  const advanceRow = container.querySelector<HTMLButtonElement>('[data-testid="phase-ctrl-Advance"]')!;
  expect(advanceRow.getAttribute('role')).toBe('button');
  expect(advanceRow.getAttribute('aria-label')).toContain('进入下一环');

  await act(async () => advanceRow.click());
  const seg = container.querySelector<HTMLElement>('[data-testid="t7-mode-seg"]')!;
  expect(seg.style.height).toBe('38px');

  const segAdvanceBtn = container.querySelector<HTMLButtonElement>('[data-testid="phase-ctrl-Advance"]')!;
  expect(segAdvanceBtn.getAttribute('role')).toBe('button');
  expect(segAdvanceBtn.getAttribute('aria-label')).toBe('推进环节');
  const segSlop = JSON.parse(segAdvanceBtn.getAttribute('data-hitslop')!) as { top: number; bottom: number };
  expect(32 + segSlop.top + segSlop.bottom).toBeGreaterThanOrEqual(44);
});

test('UI-10：控场页首屏仅展开高频主动作，低频指令与高危操作默认折叠', async () => {
  mockApp.isAdmin = true;
  mockApp.ui.controls.push({ kind: 'ReleaseMaterials', label: '发材料', visible: true, enabled: true });
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));

  expect(container.querySelector('[data-testid="phase-ctrl-Advance"]')).not.toBeNull();
  expect(container.querySelector('[data-testid="phase-ctrl-ReleaseMaterials"]')).not.toBeNull();
  expect(container.querySelector('[data-testid="phase-ctrl-opening"]')).toBeNull();
  expect(container.querySelector('[data-testid="phase-ctrl-end"]')).toBeNull();

  expect(button('主持快捷指令').getAttribute('aria-expanded')).toBe('false');
  expect(button('终局与高危操作').getAttribute('aria-expanded')).toBe('false');

  await act(async () => button('主持快捷指令').click());
  expect(button('主持快捷指令').getAttribute('aria-expanded')).toBe('true');
  expect(container.querySelector('[data-testid="phase-ctrl-opening"]')).not.toBeNull();

  await act(async () => button('终局与高危操作').click());
  expect(button('终局与高危操作').getAttribute('aria-expanded')).toBe('true');
  expect(container.querySelector('[data-testid="phase-ctrl-end"]')).not.toBeNull();
});

test('UI-03：t7 二次确认失败时不乐观翻转状态并保留弹窗显示错误', async () => {
  mockApp.isAdmin = true;
  mockApp.ui.controls.push({ kind: 'PauseResume', label: '暂停 / 继续', visible: true, enabled: true });
  mockApp.executeFlow = jest
    .fn()
    .mockResolvedValueOnce({ ok: false, message: '版本冲突（409）' })
    .mockResolvedValueOnce({ ok: false, message: '网络超时' })
    .mockResolvedValueOnce({ ok: true, message: '' });

  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));

  // 推进失败：保持「确认推进」不变成「已推进」，并展示错误
  await act(async () => button('进入下一环').click());
  await act(async () => button('确认推进').click());
  expect(container.querySelector('[data-testid="t7-confirm-error"]')?.textContent).toContain('版本冲突（409）');
  expect(container.textContent).toContain('确认推进');
  expect(container.textContent).not.toContain('已推进');

  // 暂停失败：保持「暂停本局」不翻转成「继续本局」，并展示错误
  await act(async () => button('取消').click());
  await act(async () => button('暂停 / 继续').click());
  await act(async () => button('暂停本局').click());
  expect(container.querySelector('[data-testid="t7-confirm-error"]')?.textContent).toContain('网络超时');
  expect(container.textContent).toContain('暂停本局');
  expect(container.textContent).not.toContain('已暂停 · 全桌不可操作');

  // 重试成功：才翻转为「继续本局」并清掉错误
  await act(async () => button('暂停本局').click());
  expect(container.querySelector('[data-testid="t7-confirm-error"]')).toBeNull();
  expect(container.textContent).toContain('继续本局');
});
