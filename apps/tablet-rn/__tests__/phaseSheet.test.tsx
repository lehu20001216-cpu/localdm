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
jest.mock('react-native-reanimated', () => ({ Easing: { bezier: () => ({}) } }));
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
    Text: block,
    ScrollView,
    useWindowDimensions: () => ({ width: 1180, height: 820 }),
    Pressable: ({ children, onPress, disabled, accessibilityRole, accessibilityState }: {
      children: React.ReactNode;
      onPress: () => void;
      disabled?: boolean;
      accessibilityRole?: string;
      accessibilityState?: { selected?: boolean };
    }) => React.createElement('button', {
      onClick: onPress,
      disabled,
      role: accessibilityRole,
      'aria-selected': accessibilityState?.selected,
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
  await act(async () => button('匿名投票').click());
  expect(container.textContent).toContain('当前环节未开启匿名投票');
});

test('路线图切换分页后保留阅读位置', async () => {
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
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
  await act(async () => button('进入下一环 · 环节 9').click());
  expect(mockApp.executeFlow).not.toHaveBeenCalled();
  await act(async () => button('确认').click());
  expect(mockApp.executeFlow).toHaveBeenCalledWith('Advance', adminContext);
});

test.each([
  ['Start', '开始这一局'],
  ['ReleaseMaterials', '发材料'],
  ['RevertPhase', '退回上一环节'],
  ['Reveal', '公开真相'],
  ['Complete', '结束推进 · 复盘'],
  ['PauseResume', '暂停 / 继续'],
])('控场保留 %s 操作，取消确认不会执行', async (kind, label) => {
  mockApp.isAdmin = true;
  mockApp.ui.controls.push({ kind, label, visible: true, enabled: true });
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  await act(async () => button(label).click());
  await act(async () => button('取消').click());
  expect(mockApp.executeFlow).not.toHaveBeenCalled();
  await act(async () => button(label).click());
  await act(async () => button('确认').click());
  expect(mockApp.executeFlow).toHaveBeenCalledWith(kind, adminContext);
});

test.each([
  ['设为管理员 · 平板甲', '确认授权', 'grant-admin', 'device-a'],
  ['撤销管理员 · 平板乙', '确认撤销', 'revoke-admin', 'device-b'],
  ['重播上一句', '确认', 'replay', undefined],
  ['结束本局，回到大厅', '结束本局', 'end', undefined],
  ['重新开始', '重新开始', 'restart', undefined],
])('管理员可二次确认「%s」', async (label, confirm, action, target) => {
  mockApp.isAdmin = true;
  mockApp.catalog.devices = [
    { id: 'device-a', label: '平板甲', isAdmin: false, isSelf: false },
    { id: 'device-b', label: '平板乙', isAdmin: true, isSelf: false },
  ];
  mockApp.ui.hostActions = {
    opening: false, askStatus: false, askRules: false, replay: true,
    confirmCorrection: false, dismissCorrection: false, correctionId: null, correctionText: null,
  };
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  await act(async () => button(label).click());
  expect(mockApp.adminAction).not.toHaveBeenCalled();
  const confirmButton = Array.from(container.querySelectorAll('button')).findLast(
    (element) => element.textContent === confirm,
  )!;
  await act(async () => confirmButton.click());
  expect(mockApp.adminAction).toHaveBeenCalledWith(action, target, adminContext);
});

test('切换剧本先确认，再从列表选择目标剧本', async () => {
  mockApp.isAdmin = true;
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  await act(async () => button('切换剧本').click());
  expect(mockApp.fetchPackages).not.toHaveBeenCalled();
  await act(async () => button('选择剧本').click());
  expect(mockApp.fetchPackages).toHaveBeenCalledTimes(1);
  expect(mockApp.adminAction).not.toHaveBeenCalled();
  await act(async () => button('备选剧本').click());
  expect(mockApp.adminAction).toHaveBeenCalledWith('open', 'scenario', adminContext);
});

test('有投票时玩家默认进入匿名投票，切换分页后仍可提交已选角色', async () => {
  mockApp.ui.voteProgress = { canVote: true, roles: ['r1', '弃票'], submittedCount: 1, requiredCount: 4 };
  await act(async () => root.render(<PhaseSheet visible onClose={jest.fn()} />));
  expect(button('匿名投票').getAttribute('aria-selected')).toBe('true');
  await act(async () => button('角色甲').click());
  await act(async () => button('全剧路线图').click());
  await act(async () => button('匿名投票').click());
  await act(async () => button('提交').click());
  expect(mockApp.submitVote).toHaveBeenCalledWith('r1');
  expect(container.textContent).toContain('投票已提交');
});
