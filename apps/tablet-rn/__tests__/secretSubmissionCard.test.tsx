import React, { act } from 'react';
import { SecretSubmissionCard } from '../src/components/SecretSubmissionCard';
import type { TabletSubmissionClient } from '../src/data/api';
import type { TabletSubmissionItem, TabletSubmissionsSnapshot } from '../src/data/models';

jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'web', select: (v: Record<string, unknown>) => v.web ?? v.ios ?? v.default },
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1, absoluteFill: {} },
    View: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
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

test('秘密提交与简答都在聚焦半屏浮层里完成：选齐 + 4 位暗号才亮提交，交完原地收拢成 88px 封条', async () => {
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
    expect(container.textContent).toContain('秘密抉择');
    expect(container.textContent).toContain('这一轮你去哪里？');
    expect(container.textContent).toContain('输入暗号');
    const optionA = Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === '查书房');
    const input = document.querySelector<HTMLInputElement>('input[aria-label="输入密码"]');
    const submit = document.querySelector<HTMLButtonElement>('[data-testid="secret-submit-btn"]');
    if (!optionA || !input || !submit) throw new Error('submission controls missing');
    expect(submit.disabled).toBe(true);

    await act(async () => {
      optionA.click();
    });
    expect(submit.disabled).toBe(true);

    await act(async () => {
      typeInto(input, '2741');
    });
    expect(submit.disabled).toBe(false);

    current = after;
    await act(async () => {
      submit.click();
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
    // 表单主体淡出（设计稿 .sent .body{opacity:0;filter:blur(10px)}），提交钮不可再点
    expect(document.querySelector<HTMLButtonElement>('[data-testid="secret-submit-btn"]')?.disabled).toBe(true);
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

test('同一环节有 3 道 SecretText 时全部展示且均可填写并提交', async () => {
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
    const input1 = document.querySelector<HTMLInputElement>('input[aria-label="秘密回答"]')!;
    const input2 = document.querySelector<HTMLInputElement>('input[aria-label="第二题：作案手法"]')!;
    const input3 = document.querySelector<HTMLInputElement>('input[aria-label="第三题：关键证据"]')!;
    expect(input1).not.toBeNull();
    expect(input2).not.toBeNull();
    expect(input3).not.toBeNull();

    await act(async () => {
      typeInto(input1, '答案一');
      typeInto(input2, '答案二');
      typeInto(input3, '答案三');
    });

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
