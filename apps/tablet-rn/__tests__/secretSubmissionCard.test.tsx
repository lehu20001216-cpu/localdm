import React, { act } from 'react';
import { SecretSubmissionCard } from '../src/components/SecretSubmissionCard';
import type { TabletSubmissionClient } from '../src/data/api';
import type { TabletSubmissionItem, TabletSubmissionsSnapshot } from '../src/data/models';

jest.mock('react-native', () => {
  const React = require('react');
  return {
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
    View: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    Text: ({ children }: { children?: React.ReactNode }) => React.createElement('span', null, children),
    Pressable: ({
      children, onPress, disabled, accessibilityLabel,
    }: {
      children?: React.ReactNode;
      onPress?: () => void;
      disabled?: boolean;
      accessibilityLabel?: string;
    }) => React.createElement('button', { onClick: onPress, disabled, 'aria-label': accessibilityLabel }, children),
    TextInput: ({
      accessibilityLabel, value, onChangeText, editable, secureTextEntry, placeholder,
    }: {
      accessibilityLabel?: string;
      value?: string;
      onChangeText?: (value: string) => void;
      editable?: boolean;
      secureTextEntry?: boolean;
      placeholder?: string;
    }) => React.createElement('input', {
      'aria-label': accessibilityLabel,
      value,
      disabled: editable === false,
      type: secureTextEntry ? 'password' : 'text',
      placeholder,
      onInput: (event: { target: { value: string } }) => onChangeText?.(event.target.value),
    }),
  };
});

jest.mock('../src/components/GlassSurface', () => ({
  GlassSurface: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));

jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({ panel: '#222', ink: '#fff', ink2: '#ddd', ink3: '#aaa', line: '#555', brass: '#aa0', on: '#000' }),
}));

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

test('提交后只展示本人回执与匿名进度，重连读取已保存答案', async () => {
  const passcodeBefore: TabletSubmissionItem = {
    submissionId: 'door-code', title: '输入暗号', kind: 'Passcode', options: [], allowMultiple: false,
    mySubmission: null, submittedCount: 0, requiredCount: 2, allCollected: false, revealed: false,
  };
  const choiceBefore: TabletSubmissionItem = {
    submissionId: 'private-choice', title: '秘密选择', kind: 'SecretChoice', options: ['A', 'B', 'C'],
    allowMultiple: true, mySubmission: null, submittedCount: 0, requiredCount: 2, allCollected: false, revealed: false,
  };
  const before: TabletSubmissionsSnapshot = {
    sessionId: 'session-1', generation: 4, phaseId: 'phase-discuss', revision: 7,
    items: [passcodeBefore, choiceBefore],
  };
  const beforeItem = before.items[0];
  if (!beforeItem) throw new Error('test prompt missing');
  const after: TabletSubmissionsSnapshot = {
    ...before,
    items: [{
      ...beforeItem,
      mySubmission: { values: ['private answer'], submittedAt: '2026-12-02T00:00:00Z' },
      submittedCount: 1,
    }, {
      ...choiceBefore,
      mySubmission: { values: ['A', 'B'], submittedAt: '2026-12-02T00:00:00Z' },
      submittedCount: 1,
    }],
  };
  let readCount = 0;
  const api: TabletSubmissionClient = {
    readSubmissions: jest.fn(async () => ({ status: 200, body: readCount++ === 0 ? before : after })),
    submitSubmission: jest.fn(async () => ({
      status: 200,
      body: { ok: true, code: 'SUBMITTED', message: '已私密提交。', item: after.items[0] ?? null },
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
      root.render(<SecretSubmissionCard
        api={api}
        online
        sessionId="session-1"
        generation={4}
        phaseId="phase-discuss"
        revision={7}
        roleId="role-a"
      />);
    });
    expect(container.textContent).toContain('已提交 0/2 人');

    let input = document.querySelector<HTMLInputElement>('input[aria-label="输入密码"]');
    let submit = Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === '私密提交');
    if (!input || !submit) throw new Error('submission controls missing');
    const initialInput = input;
    await act(async () => {
      const prototype = Object.getPrototypeOf(initialInput);
      const valueSetter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
      valueSetter?.call(initialInput, 'private answer');
      initialInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
    expect(initialInput.value).toBe('private answer');

    await act(async () => {
      root.render(<SecretSubmissionCard
        api={null}
        online={false}
        sessionId="session-1"
        generation={4}
        phaseId="phase-discuss"
        revision={7}
        roleId="role-a"
      />);
    });
    const offlineInput = document.querySelector<HTMLInputElement>('input[aria-label="输入密码"]');
    const offlineSubmit = Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === '私密提交');
    const offlineChoice = Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === 'A');
    if (!offlineInput || !offlineSubmit || !offlineChoice) throw new Error('offline draft controls missing');
    expect(container.textContent).toContain('离线草稿会保留');
    expect(offlineInput.disabled).toBe(false);
    expect(offlineInput.value).toBe('private answer');
    expect(offlineSubmit.disabled).toBe(true);
    expect(offlineChoice.disabled).toBe(false);

    await act(async () => {
      const prototype = Object.getPrototypeOf(offlineInput);
      const valueSetter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
      valueSetter?.call(offlineInput, 'offline draft');
      offlineInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
    expect(offlineInput.value).toBe('offline draft');

    const reconnectedApi: TabletSubmissionClient = {
      readSubmissions: jest.fn(async () => ({ status: 200, body: after })),
      submitSubmission: api.submitSubmission,
    };
    await act(async () => {
      root.render(<SecretSubmissionCard
        api={reconnectedApi}
        online
        sessionId="session-1"
        generation={4}
        phaseId="phase-discuss"
        revision={7}
        roleId="role-a"
      />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const reconnectedInput = document.querySelector<HTMLInputElement>('input[aria-label="输入密码"]');
    submit = Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === '私密提交');
    if (!reconnectedInput || !submit) throw new Error('reconnected submission controls missing');
    expect(reconnectedInput.value).toBe('offline draft');
    input = reconnectedInput;
    await act(async () => {
      const prototype = Object.getPrototypeOf(reconnectedInput);
      const valueSetter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
      valueSetter?.call(reconnectedInput, 'private answer');
      reconnectedInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });

    expect(submit.disabled).toBe(false);
    await act(async () => {
      submit.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(api.submitSubmission).toHaveBeenCalledWith('door-code', {
      sessionId: 'session-1', generation: 4, phaseId: 'phase-discuss', revision: 7, roleId: 'role-a',
    }, ['private answer']);
    expect(container.textContent).toContain('已私密提交，等待其他玩家');
    expect(container.textContent).toContain('已提交 1/2 人');

    const optionA = Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === 'A');
    const optionB = Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === 'B');
    if (!optionA || !optionB) throw new Error('choice options missing');
    await act(async () => {
      optionA.click();
      optionB.click();
    });
    const submitButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
      .filter((button) => button.textContent === '私密提交');
    const choiceSubmit = submitButtons[1];
    if (!choiceSubmit) throw new Error('choice submit button missing');
    await act(async () => {
      choiceSubmit.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(api.submitSubmission).toHaveBeenNthCalledWith(2, 'private-choice', {
      sessionId: 'session-1', generation: 4, phaseId: 'phase-discuss', revision: 7, roleId: 'role-a',
    }, ['A', 'B']);

    await act(async () => {
      root.render(<SecretSubmissionCard
        api={{ ...api, readSubmissions: jest.fn(async () => ({ status: 200, body: after })) }}
        online
        sessionId="session-1"
        generation={4}
        phaseId="phase-discuss"
        revision={7}
        roleId="role-a"
      />);
    });
    expect(container.textContent).toContain('已私密提交，等待其他玩家');
    const restoredInput = document.querySelector<HTMLInputElement>('input[aria-label="输入密码"]');
    expect(restoredInput?.value).toBe('private answer');
  } finally {
    await act(async () => root.unmount());
    for (const [index, name] of ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].entries()) {
      const descriptor = previousGlobals[index];
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});
