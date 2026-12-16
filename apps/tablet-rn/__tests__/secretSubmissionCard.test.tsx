import React, { act } from 'react';
import { SecretSubmissionCard } from '../src/components/SecretSubmissionCard';
import type { TabletSubmissionClient } from '../src/data/api';
import type { TabletSubmissionItem, TabletSubmissionsSnapshot } from '../src/data/models';

jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'web', select: (v: Record<string, unknown>) => v.web ?? v.ios ?? v.default },
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1, absoluteFill: {} },
    View: ({ children, testID, ...props }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('div', testID === 'secret-page-strip' ? { ...props, 'data-testid': testID } : null, children),
    ScrollView: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    Text: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('span', { 'data-testid': testID }, children),
    Pressable: ({
      children, onPress, disabled, accessibilityLabel, testID,
    }: {
      children?: React.ReactNode;
      onPress?: () => void;
      disabled?: boolean;
      accessibilityLabel?: string;
      testID?: string;
    }) => React.createElement('button', {
      onClick: onPress,
      disabled,
      'aria-label': accessibilityLabel,
      'data-testid': testID,
    }, children),
    TextInput: ({
      accessibilityLabel, value, onChangeText, editable, placeholder, testID,
    }: {
      accessibilityLabel?: string;
      value?: string;
      onChangeText?: (value: string) => void;
      editable?: boolean;
      placeholder?: string;
      testID?: string;
    }) => React.createElement('input', {
      'aria-label': accessibilityLabel,
      'data-testid': testID,
      value,
      disabled: editable === false,
      placeholder,
      onInput: (event: { target: { value: string } }) => onChangeText?.(event.target.value),
    }),
    processColor: (color: unknown) => color,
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
    useSharedValue: (v: unknown) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    useReducedMotion: () => false,
    withDelay: (_d: number, v: unknown) => v,
    withRepeat: (v: unknown) => v,
    withSequence: (v: unknown) => v,
    withSpring: (v: unknown) => v,
    withTiming: (v: unknown) => v,
    cancelAnimation: () => {},
  };
});

jest.mock('react-native-svg', () => {
  const React = require('react');
  const box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  const shape = () => React.createElement('div');
  const Svg = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  return { __esModule: true, default: Svg, Circle: shape, Path: shape, Rect: shape, G: box };
});

jest.mock('../src/components/GlassSurface', () => ({
  GlassSurface: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));

jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    isDark: true,
    panel: '#222',
    ink: '#fff',
    ink2: '#ddd',
    ink3: '#aaa',
    inkFaint: 'rgba(255,255,255,0.06)',
    line: '#555',
    brass: '#aa0',
    on: '#000',
    high: '#322',
    warn: '#c00',
    deep: '#100',
  }),
}));

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

const passcodeBefore: TabletSubmissionItem = {
  submissionId: 'door-code', title: '输入暗号', kind: 'Passcode', options: [], allowMultiple: false,
  mySubmission: null, submittedCount: 0, requiredCount: 2, allCollected: false, revealed: false,
};
const choiceBefore: TabletSubmissionItem = {
  submissionId: 'private-choice', title: '这一轮你去哪里？', kind: 'SecretChoice', options: ['查书房', '查走廊'],
  allowMultiple: false, mySubmission: null, submittedCount: 0, requiredCount: 2, allCollected: false, revealed: false,
};
const before: TabletSubmissionsSnapshot = {
  sessionId: 'session-1', generation: 4, phaseId: 'phase-discuss', revision: 7,
  items: [passcodeBefore, choiceBefore],
};
const submittedAt = '2026-12-02T00:00:00Z';
const after: TabletSubmissionsSnapshot = {
  ...before,
  items: [
    { ...passcodeBefore, mySubmission: { values: ['2741'], submittedAt }, submittedCount: 1, allCollected: true },
    { ...choiceBefore, mySubmission: { values: ['查书房'], submittedAt }, submittedCount: 1, allCollected: true },
  ],
};

function typeInto(input: HTMLInputElement, value: string) {
  const prototype = Object.getPrototypeOf(input);
  const valueSetter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
  valueSetter?.call(input, value);
  input.dispatchEvent(new (globalThis as unknown as { window: typeof window }).window.Event('input', { bubbles: true }));
}

test('按题签逐题填写：选齐且暗号完整才能提交，交完只剩匿名进度', async () => {
  let current: TabletSubmissionsSnapshot = before;
  const api: TabletSubmissionClient = {
    readSubmissions: jest.fn(async () => ({ status: 200, body: current })),
    submitSubmission: jest.fn(async () => ({
      status: 200,
      body: { ok: true, code: 'SUBMITTED', message: '已私密提交。', item: null },
    })),
  };
  const dom = new JSDOM('<!doctype html><div id="root"></div>');
  const previousGlobals = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map((name) =>
    Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, 'window', { configurable: true, value: dom.window });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: dom.window.document });
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const container = document.getElementById('root');
  if (!container) throw new Error('test root missing');
  const root = createRoot(container);
  const card = (props: Partial<React.ComponentProps<typeof SecretSubmissionCard>> = {}) => (
    <SecretSubmissionCard
      api={api}
      online
      sessionId="session-1"
      generation={4}
      phaseId="phase-discuss"
      revision={7}
      roleId="role-a"
      {...props}
    />
  );
  try {
    await act(async () => {
      root.render(card());
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const toggle = () => document.querySelector<HTMLButtonElement>('[data-testid="secret-toggle"]')!;
    expect(toggle().textContent).toBe('输入密码');
    expect(document.querySelector('[data-testid="secret-panel"]')).toBeNull();
    await act(async () => toggle().click());
    expect(toggle().textContent).toBe('收起');
    await act(async () => toggle().click());
    expect(document.querySelector('[data-testid="secret-panel"]')).toBeNull();
    await act(async () => toggle().click());
    expect(container.textContent).toContain('输入暗号');
    expect(container.textContent).not.toContain(choiceBefore.title);
    const submit = () => document.querySelector<HTMLButtonElement>('[data-testid="secret-submit-btn"]')!;
    const code = () => document.querySelector<HTMLInputElement>('input[aria-label="输入密码"]')!;
    expect(submit().disabled).toBe(true);
    expect(nav('上一题').disabled).toBe(true);
    await turn('下一题');
    expect(container.textContent).toContain('秘密抉择');
    expect(container.textContent).toContain(choiceBefore.title);
    expect(code()).toBeNull();
    expect(nav('下一题').disabled).toBe(true);
    const optionA = Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
      .find(button => button.textContent === choiceBefore.options[0]);
    if (!optionA) throw new Error('choice missing');
    await act(async () => optionA.click());
    expect(submit().disabled).toBe(true);
    await turn('上一题');
    expect(code().value).toBe('');
    await act(async () => typeInto(code(), '2741'));
    expect(submit().disabled).toBe(false);

    current = after;
    await act(async () => {
      submit().click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // 选择项与暗号项各自提交一次
    expect(api.submitSubmission).toHaveBeenNthCalledWith(
      1,
      'private-choice',
      { sessionId: 'session-1', generation: 4, phaseId: 'phase-discuss', revision: 7, roleId: 'role-a' },
      ['查书房'],
    );
    expect(api.submitSubmission).toHaveBeenNthCalledWith(
      2,
      'door-code',
      { sessionId: 'session-1', generation: 4, phaseId: 'phase-discuss', revision: 7, roleId: 'role-a' },
      ['2741'],
    );

    // 两项都交完：浮层原地收拢，只剩 88px 锁状态条与匿名进度
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    // 回执不可再提交，原输入和答案从无障碍树一起撤下。
    expect(submit()).toBeNull();
    expect(code()).toBeNull();
    expect(container.textContent).not.toContain('2741');
    expect(container.textContent).toContain('已提交');
    expect(container.textContent).not.toContain('等主持人揭晓');
    expect(container.textContent).toContain('已私密提交，只有主持人可见');
    expect(container.textContent).toContain('1/2');

    // 离线时浮层仍在，但提交按钮不可用
    await act(async () => {
      root.render(card({ online: false }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.textContent).toContain('已提交');
  } finally {
    await act(async () => root.unmount());
    for (const [index, name] of ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].entries()) {
      const descriptor = previousGlobals[index];
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});

test('重新进入时保留本机草稿，服务端已保存的答案也会回填到浮层', async () => {
  const current: TabletSubmissionsSnapshot = {
    ...before,
    items: [{ ...passcodeBefore, mySubmission: { values: ['2741'], submittedAt }, submittedCount: 1 }, choiceBefore],
  };
  const api: TabletSubmissionClient = {
    readSubmissions: jest.fn(async () => ({ status: 200, body: current })),
    submitSubmission: jest.fn(async () => ({
      status: 200,
      body: { ok: true, code: 'SUBMITTED', message: '', item: null },
    })),
  };
  const dom = new JSDOM('<!doctype html><div id="root"></div>');
  const previousGlobals = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map((name) =>
    Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, 'window', { configurable: true, value: dom.window });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: dom.window.document });
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const container = document.getElementById('root');
  if (!container) throw new Error('test root missing');
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <SecretSubmissionCard
          api={api}
          online
          sessionId="session-1"
          generation={4}
          phaseId="phase-discuss"
          revision={7}
          roleId="role-a"
        />,
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="secret-toggle"]')!.click());
    expect(document.querySelector<HTMLInputElement>('input[aria-label="输入密码"]')?.value).toBe('2741');

    await act(async () => {
      root.render(
        <SecretSubmissionCard
          api={null}
          online={false}
          sessionId="session-1"
          generation={4}
          phaseId="phase-discuss"
          revision={7}
          roleId="role-a"
        />,
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const offlineInput = document.querySelector<HTMLInputElement>('input[aria-label="输入密码"]');
    if (!offlineInput) throw new Error('offline submission controls missing');
    expect(offlineInput.value).toBe('2741');
    expect(offlineInput.disabled).toBe(false);
    const offlineSubmit = document.querySelector<HTMLButtonElement>('[data-testid="secret-submit-btn"]');
    expect(offlineSubmit?.disabled).toBe(true);

    await act(async () => {
      typeInto(offlineInput, '2741');
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(offlineInput.value).toBe('2741');
  } finally {
    await act(async () => root.unmount());
    for (const [index, name] of ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].entries()) {
      const descriptor = previousGlobals[index];
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});

test('UI-02：非 200/409 或网络异常不播完成音效并展示可重试错误', async () => {
  const sfxModule = require('../src/utils/sfx') as { playSfx: (name: string) => void };
  const sfxSpy = jest.spyOn(sfxModule, 'playSfx');
  let current: TabletSubmissionsSnapshot = {
    ...before,
    items: [passcodeBefore],
  };
  const submitSubmission = jest
    .fn()
    .mockResolvedValueOnce({ status: 409, body: { ok: false, code: 'CONFLICT', message: '版本已过期（409）', item: null } })
    .mockRejectedValueOnce(new Error('network error'))
    .mockResolvedValueOnce({ status: 200, body: { ok: true, code: 'SUBMITTED', message: '已提交', item: null } });
  const api: TabletSubmissionClient = {
    readSubmissions: jest.fn(async () => ({ status: 200, body: current })),
    submitSubmission,
  };
  const dom = new JSDOM('<!doctype html><div id="root"></div>');
  const previousGlobals = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map((name) =>
    Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, 'window', { configurable: true, value: dom.window });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: dom.window.document });
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const container = document.getElementById('root')!;
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <SecretSubmissionCard
          api={api}
          online
          sessionId="session-1"
          generation={4}
          phaseId="phase-discuss"
          revision={7}
          roleId="role-a"
        />,
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="secret-toggle"]')!.click());
    const input = document.querySelector<HTMLInputElement>('input[aria-label="输入密码"]')!;
    await act(async () => {
      typeInto(input, '1234');
    });
    sfxSpy.mockClear();

    // 409 失败：不播 done 音效，提示错误，按钮恢复可重点
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="secret-submit-btn"]')?.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(sfxSpy).not.toHaveBeenCalledWith('done');
    expect(document.querySelector('[data-testid="secret-submit-error"]')?.textContent).toContain('版本已过期（409）');
    expect(document.querySelector<HTMLButtonElement>('[data-testid="secret-submit-btn"]')?.disabled).toBe(false);

    // 网络异常：不播 done 音效，提示网络异常，按钮可重试
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="secret-submit-btn"]')?.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(sfxSpy).not.toHaveBeenCalledWith('done');
    expect(document.querySelector('[data-testid="secret-submit-error"]')?.textContent).toContain('网络连接异常');
    expect(document.querySelector<HTMLButtonElement>('[data-testid="secret-submit-btn"]')?.disabled).toBe(false);

    // 重试成功：才播 done 音效并清掉错误
    current = {
      ...before,
      items: [{ ...passcodeBefore, mySubmission: { values: ['1234'], submittedAt }, submittedCount: 1, allCollected: true }],
    };
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="secret-submit-btn"]')?.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(sfxSpy).toHaveBeenCalledWith('done');
    expect(document.querySelector('[data-testid="secret-submit-error"]')).toBeNull();
  } finally {
    sfxSpy.mockRestore();
    await act(async () => root.unmount());
    for (const [index, name] of ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].entries()) {
      const descriptor = previousGlobals[index];
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});

test('三道简答前后翻题各自留草稿，全部填写后只交一份', async () => {
  const shortItems: TabletSubmissionItem[] = [
    {
      submissionId: 'q1',
      title: '第一题：凶手是谁',
      kind: 'SecretText',
      options: [],
      allowMultiple: false,
      submittedCount: 0,
      requiredCount: 4,
      allCollected: false,
      revealed: false,
      mySubmission: null,
    },
    {
      submissionId: 'q2',
      title: '第二题：作案手法',
      kind: 'SecretText',
      options: [],
      allowMultiple: false,
      submittedCount: 0,
      requiredCount: 4,
      allCollected: false,
      revealed: false,
      mySubmission: null,
    },
    {
      submissionId: 'q3',
      title: '第三题：关键证据',
      kind: 'SecretText',
      options: [],
      allowMultiple: false,
      submittedCount: 0,
      requiredCount: 4,
      allCollected: false,
      revealed: false,
      mySubmission: null,
    },
  ];
  let current: TabletSubmissionsSnapshot = {
    ...before,
    items: shortItems,
  };
  const submitSubmission = jest.fn(async (submissionId: string, _context: unknown, values: readonly string[]) => {
    current = {
      ...current,
      items: current.items.map((item) =>
        item.submissionId === submissionId
          ? { ...item, mySubmission: { values: [...values], submittedAt }, submittedCount: 1 }
          : item),
    };
    return { status: 200, body: { ok: true, code: 'SUBMITTED', message: '已提交', item: null } };
  });
  const api: TabletSubmissionClient = {
    readSubmissions: jest.fn(async () => ({ status: 200, body: current })),
    submitSubmission,
  };
  const dom = new JSDOM('<!doctype html><div id="root"></div>');
  const previousGlobals = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map((name) =>
    Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, 'window', { configurable: true, value: dom.window });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: dom.window.document });
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const container = document.getElementById('root')!;
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <SecretSubmissionCard
          api={api}
          online
          sessionId="session-1"
          generation={4}
          phaseId="phase-discuss"
          revision={7}
          roleId="role-a"
        />,
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const toggle = document.querySelector<HTMLButtonElement>('[data-testid="secret-toggle"]')!;
    expect(toggle.textContent).toBe('有 3 道题，可以不答');
    expect(document.querySelector('[data-testid="secret-panel"]')).toBeNull();
    await act(async () => toggle.click());
    const input = () => document.querySelector<HTMLInputElement>('input[aria-label="秘密回答"]')!;
    for (const [i, answer] of ['答案一', '答案二', '答案三'].entries()) {
      if (i > 0) await turn('下一题');
      expect(document.querySelectorAll('input')).toHaveLength(1);
      expect(container.textContent).toContain(current.items[i]!.title);
      expect(input().value).toBe('');
      await act(async () => typeInto(input(), answer));
    }
    await turn('上一题');
    expect(input().value).toBe('答案二');
    await turn('下一题');
    expect(input().value).toBe('答案三');

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="secret-submit-btn"]')?.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(submitSubmission).toHaveBeenCalledTimes(3);
    expect(submitSubmission).toHaveBeenNthCalledWith(1, 'q1', expect.any(Object), ['答案一']);
    expect(submitSubmission).toHaveBeenNthCalledWith(2, 'q2', expect.any(Object), ['答案二']);
    expect(submitSubmission).toHaveBeenNthCalledWith(3, 'q3', expect.any(Object), ['答案三']);
  } finally {
    await act(async () => root.unmount());
    for (const [index, name] of ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].entries()) {
      const descriptor = previousGlobals[index];
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});

function nav(label: string): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!button) throw new Error(`缺少${label}按钮`);
  return button;
}

const turn = (label: string) => act(async () => nav(label).click());
const short = (id: string): TabletSubmissionItem =>
  ({ ...passcodeBefore, kind: 'SecretText', options: [], submissionId: id, title: id, allowMultiple: false });

async function exercise(
  api: TabletSubmissionClient,
  check: (render: (role: string, claimEpoch?: number) => Promise<void>) => Promise<void>,
) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>');
  const globals = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true };
  const old = Object.keys(globals).map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  Object.entries(globals).forEach(([name, value]) => Object.defineProperty(globalThis, name, { configurable: true, value }));
  const root = createRoot(document.getElementById('root')!);
  const render = async (roleId: string, claimEpoch = 0) => {
    await act(async () => root.render(<SecretSubmissionCard
      api={api} online sessionId={before.sessionId} generation={4} phaseId={before.phaseId} revision={7} roleId={roleId} claimEpoch={claimEpoch}
    />));
  };
  try {
    await render('a');
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="secret-toggle"]')!.click());
    await check(render);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    Object.keys(globals).forEach((name, i) => {
      if (old[i]) Object.defineProperty(globalThis, name, old[i]!);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
}

const typeAnswer = (value: string) => act(async () => typeInto(document.querySelector('input')!, value));

test('混排多题：失败定位到出错题，保留其余草稿，已接收答案不重复提交', async () => {
  let current = { ...before, items: [
    short('a'), choiceBefore, short('b'), passcodeBefore,
    { ...choiceBefore, submissionId: 'c', kind: 'SecretChoice', options: ['甲','乙'], allowMultiple: true },
  ] satisfies TabletSubmissionItem[] };
  let fail = true;
  const post = jest.fn<ReturnType<TabletSubmissionClient['submitSubmission']>, Parameters<TabletSubmissionClient['submitSubmission']>>(async (id, _context, values) => {
    if (id === 'b' && fail) {
      fail = false;
      return { status: 409, body: { ok: false, code: 'STALE', message: '请重试', item: null } };
    }
    current = { ...current, items: current.items.map(item => item.submissionId === id
      ? { ...item, mySubmission: { values: [...values], submittedAt } } : item) };
    return { status: 200, body: { ok: true, code: 'OK', message: '', item: null } };
  });
  await exercise({ readSubmissions: async () => ({ status: 200, body: current }), submitSubmission: post }, async () => {
    await typeAnswer('A');
    await turn('下一题');
    await turn(choiceBefore.options[0]!);
    await turn('下一题');
    await typeAnswer('B');
    await turn('下一题');
    await typeAnswer('1234');
    await turn('下一题');
    await turn('甲');
    await turn('乙');
    expect(document.querySelector('input')).toBeNull();
    await turn('私密提交');
    expect(document.body.textContent).toContain('请重试');
    expect(document.querySelector('input')!.value).toBe('B');
    await turn('私密提交');
    expect(post.mock.calls.map(([id,,values]) => [id, values])).toEqual([
      [choiceBefore.submissionId, [choiceBefore.options[0]]], ['c', ['甲','乙']], ['a',['A']],
      ['b',['B']], ['b',['B']], [passcodeBefore.submissionId,['1234']],
    ]);
    expect(document.body.textContent).toContain('已提交');
    expect(document.body.textContent).toContain('只有主持人看得到');
    expect(document.querySelector('input')).toBeNull();
  });
});

test('选择题不假设一定配有四位暗号，只有一题时不显示空翻页入口', async () => {
  const post = jest.fn();
  await exercise({ readSubmissions: async () => ({ status: 200, body: { ...before, items: [choiceBefore] } }), submitSubmission: post }, async () => {
    expect(document.querySelector('input')).toBeNull();
    expect(document.querySelector('[aria-label="下一题"]')).toBeNull();
    expect(nav('私密提交').disabled).toBe(true);
    await turn(choiceBefore.options[0]!);
    expect(nav('私密提交').disabled).toBe(false);
  });
});

test.each(['提交','刷新','同席重领'])('%s期间换身份时中止整个旧批次，连点只发送一次', async (step) => {
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  let fresh = false;
  const post = jest.fn(async () => {
    if (step !== '刷新') await blocked;
    return { status: 200, body: { ok: true, code: 'OK', message: '', item: null } };
  });
  await exercise({
    readSubmissions: async () => {
      const wasFresh = fresh;
      if (step === '刷新' && !wasFresh && post.mock.calls.length) await blocked;
      return { status: 200, body: { ...before, items: wasFresh ? [short('new')] : [short('a'),short('b')] } };
    }, submitSubmission: post,
  }, async render => {
    await typeAnswer('A');
    await turn('下一题');
    await typeAnswer('B');
    const send = nav('私密提交');
    await act(async () => { send.click(); send.click(); });
    expect(post).toHaveBeenCalledTimes(1);
    fresh = true;
    await render(step === '同席重领' ? 'a' : 'b', 1);
    await act(async () => release());
    expect(post).toHaveBeenCalledTimes(1);
    expect(document.querySelector('input')).toBeNull();
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="secret-toggle"]')!.click());
    expect(document.querySelector('input')!.value).toBe('');
    expect(document.body.textContent).toContain('new');
  });
});

test.each(['原生', '网页'])('%s题签横划不抢纵向滚动，第二指与取消不翻题，边界不循环', async platform => {
  const snapshot = { ...before, items: [short('first'), short('middle'), short('last')] };
  await exercise({ readSubmissions: async () => ({ status: 200, body: snapshot }), submitSubmission: jest.fn() }, async () => {
    const gesture = async (x: number, y: number, interrupt?: string) => {
      const strip = document.querySelector<HTMLElement>('[data-testid="secret-page-strip"]')!;
      const emit = (name: string, pageX: number, pageY: number, count: number) => strip.dispatchEvent(
        Object.assign(new window.Event(name, { bubbles: true }), {
          ...(platform === '原生' ? { pageX, pageY } : { changedTouches: [{ pageX, pageY }] }),
          touches: Array(count).fill({ pageX, pageY }),
        }),
      );
      await act(async () => {
        emit('touchstart', 100, 100, 1);
        if (interrupt) emit(interrupt, 100, 100, 2);
        emit('touchend', 100 + x, 100 + y, 0);
      });
    };
    await gesture(64, 0);
    await gesture(-80, 110);
    await gesture(-64, 1, 'touchcancel');
    await gesture(-64, 1, 'touchmove');
    expect(nav('上一题').disabled).toBe(true);
    await gesture(-64, 2);
    expect(document.body.textContent).toContain('middle');
    await gesture(-72, 0);
    await gesture(-72, 0);
    expect(nav('下一题').disabled).toBe(true);
    await gesture(64, 0);
    expect(document.body.textContent).toContain('middle');
  });
});

test('密码上限对齐后端 128 字、简答上限对齐后端 500 字', async () => {
  const longCode = 'A'.repeat(128);
  const overCode = 'A'.repeat(140);
  const longText = '测'.repeat(500);
  const overText = '测'.repeat(540);
  let current: TabletSubmissionsSnapshot = {
    ...before,
    items: [passcodeBefore, short('long-text')],
  };
  const post = jest.fn<
    ReturnType<TabletSubmissionClient['submitSubmission']>,
    Parameters<TabletSubmissionClient['submitSubmission']>
  >(async (id, _context, values) => {
    current = {
      ...current,
      items: current.items.map(item =>
        item.submissionId === id
          ? { ...item, mySubmission: { values: [...values], submittedAt }, submittedCount: 1 }
          : item,
      ),
    };
    return { status: 200, body: { ok: true, code: 'SUBMITTED', message: '已私密提交。', item: null } };
  });
  await exercise({ readSubmissions: async () => ({ status: 200, body: current }), submitSubmission: post }, async () => {
    await typeAnswer(overCode);
    expect(document.querySelector('input')!.value).toHaveLength(128);
    expect(document.querySelector('input')!.value).toBe(longCode);
    await turn('下一题');
    await typeAnswer(overText);
    expect(document.querySelector('input')!.value).toHaveLength(500);
    expect(document.querySelector('input')!.value).toBe(longText);
    await turn('私密提交');
    expect(post).toHaveBeenCalledWith('door-code', expect.any(Object), [longCode]);
    expect(post).toHaveBeenCalledWith('long-text', expect.any(Object), [longText]);
  });
});

test('揭晓前允许修改已提交答案并重新提交，揭晓后锁定修改入口', async () => {
  let current: TabletSubmissionsSnapshot = {
    ...before,
    items: [
      { ...short('editable-q'), mySubmission: { values: ['初版答案'], submittedAt }, submittedCount: 1, revealed: false },
    ],
  };
  const post = jest.fn<
    ReturnType<TabletSubmissionClient['submitSubmission']>,
    Parameters<TabletSubmissionClient['submitSubmission']>
  >(async (id, _context, values) => {
    current = {
      ...current,
      items: current.items.map(item =>
        item.submissionId === id
          ? { ...item, mySubmission: { values: [...values], submittedAt }, submittedCount: 1 }
          : item,
      ),
    };
    return { status: 200, body: { ok: true, code: 'SUBMITTED', message: '已私密提交。', item: null } };
  });
  await exercise({ readSubmissions: async () => ({ status: 200, body: current }), submitSubmission: post }, async (render) => {
    // 已提交但未揭晓：显示回执并提供「修改答案」
    const editBtn = document.querySelector<HTMLButtonElement>('[data-testid="secret-edit-btn"]');
    expect(editBtn).not.toBeNull();
    await act(async () => editBtn!.click());
    const input = document.querySelector<HTMLInputElement>('input[aria-label="秘密回答"]')!;
    expect(input.value).toBe('初版答案');
    await act(async () => typeInto(input, '修订后的答案'));
    await turn('私密提交');
    expect(post).toHaveBeenCalledWith('editable-q', expect.any(Object), ['修订后的答案']);
    expect(document.querySelector('input')).toBeNull();

    // 主持人揭晓后：不再提供修改入口
    current = {
      ...current,
      items: current.items.map(item => ({ ...item, revealed: true })),
    };
    await render('a', 1);
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="secret-toggle"]')!.click());
    expect(document.querySelector('[data-testid="secret-edit-btn"]')).toBeNull();
  });
});

test('renderQuestion 模式下多题报错同步 activeIndex 定位到出错题', async () => {
  const current: TabletSubmissionsSnapshot = {
    ...before,
    items: [short('q1'), passcodeBefore],
  };
  const post = jest.fn<
    ReturnType<TabletSubmissionClient['submitSubmission']>,
    Parameters<TabletSubmissionClient['submitSubmission']>
  >(async (id) => {
    if (id === 'door-code') {
      return { status: 200, body: { ok: false, code: 'INCORRECT_PASSCODE', message: '密码不对，请再试一次。', item: null } };
    }
    return { status: 200, body: { ok: true, code: 'SUBMITTED', message: '已提交', item: null } };
  });
  const captured: Array<{ activeIndex?: number; error?: string | null; onChangeDraft?: (id: string, v: string) => void; onSubmit?: () => void; onChangeIndex?: (i: number) => void }> = [];
  const dom = new JSDOM('<!doctype html><div id="root"></div>');
  const globals = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true };
  const old = Object.keys(globals).map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  Object.entries(globals).forEach(([name, value]) => Object.defineProperty(globalThis, name, { configurable: true, value }));
  const root = createRoot(document.getElementById('root')!);
  try {
    await act(async () => {
      root.render(
        <SecretSubmissionCard
          api={{ readSubmissions: async () => ({ status: 200, body: current }), submitSubmission: post }}
          online
          sessionId={before.sessionId}
          generation={4}
          phaseId={before.phaseId}
          revision={7}
          roleId="role-a"
          renderQuestion={(props) => {
            captured.push(props);
            return null;
          }}
        />,
      );
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    const latest = () => captured[captured.length - 1]!;
    expect(latest().activeIndex).toBe(0);
    await act(async () => {
      latest().onChangeDraft?.('q1', '线索推理');
      latest().onChangeDraft?.('door-code', 'WRONGPASSCODE');
    });
    // 玩家留在第 0 题点击提交，第 1 题密码报错时 activeIndex 自动同步跳到 1
    await act(async () => {
      latest().onSubmit?.();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(latest().activeIndex).toBe(1);
    expect(latest().error).toBe('密码不对，请再试一次。');
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    Object.keys(globals).forEach((name, i) => {
      if (old[i]) Object.defineProperty(globalThis, name, old[i]!);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
});
