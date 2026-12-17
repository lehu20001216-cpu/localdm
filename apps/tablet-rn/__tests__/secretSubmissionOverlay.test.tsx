import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { V2Provider } from '../src/v2/theme';
import {
  PASSCODE_MAX_LENGTH,
  SECRET_TEXT_MAX_LENGTH,
  SecretSubmissionOverlay,
  type SecretSubmissionProps,
} from '../src/v2-pages/SecretSubmissionOverlay';

const { createRoot } = require('react-dom/client');

jest.mock('expo-blur', () => ({ BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/useKeyboardInset', () => ({ useKeyboardInset: () => ({ value: 0 }) }));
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
    enabled: chain,
    minDistance: chain,
    activeOffsetX: chain,
    failOffsetY: chain,
    onStart: chain,
    onUpdate: chain,
    onEnd: chain,
    onFinalize: chain,
  });
  return {
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: { Pan: chain },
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
    runOnJS: (fn: any) => fn,
    useSharedValue: (v: any) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    withTiming: (v: any) => v,
    withDelay: (_d: number, v: any) => v,
    withRepeat: (v: any) => v,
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
    View: ({ children, testID, accessibilityLabel }: any) =>
      React.createElement('div', { 'data-testid': testID, 'aria-label': accessibilityLabel }, children),
    Text: ({ children, testID, accessibilityRole }: any) =>
      React.createElement('span', { 'data-testid': testID, role: accessibilityRole }, children),
    TextInput: ({ testID, value, maxLength, editable, onChangeText, accessibilityLabel }: any) =>
      React.createElement('input', {
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        value: value ?? '',
        maxLength,
        disabled: editable === false,
        onInput: (e: any) => onChangeText?.(e.target.value),
      }),
    Pressable: ({ children, testID, onPress, disabled, accessibilityLabel }: any) =>
      React.createElement(
        'button',
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          disabled: !!disabled,
          onClick: () => !disabled && onPress?.(),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
    ScrollView: ({ children, testID }: any) => React.createElement('div', { 'data-testid': testID }, children),
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
  };
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  return dom;
}

function typeInto(input: HTMLInputElement, value: string) {
  const prototype = Object.getPrototypeOf(input);
  const valueSetter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
  valueSetter?.call(input, value);
  input.dispatchEvent(new (globalThis as any).window.Event('input', { bubbles: true }));
}

function makeProps(overrides: Partial<SecretSubmissionProps> = {}): SecretSubmissionProps {
  return {
    items: [
      { id: 'q-pass', kind: 'Passcode', title: '请输入暗号' },
      { id: 'q-text', kind: 'SecretText', title: '请写下线索推理' },
    ],
    drafts: {},
    selections: {},
    expanded: true,
    submitted: false,
    online: true,
    onToggleExpanded: jest.fn(),
    onChangeDraft: jest.fn(),
    onToggleOption: jest.fn(),
    onSubmit: jest.fn(),
    ...overrides,
  };
}

describe('SecretSubmissionOverlay limits, pre-reveal edit & synced error navigation', () => {
  test('支持 128 字密码与 500 字简答上限并正确传出截断值', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const onChangeDraft = jest.fn();

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <SecretSubmissionOverlay {...makeProps({ activeIndex: 0, onChangeDraft })} />
        </V2Provider>,
      );
    });
    const codeInput = dom.window.document.querySelector<HTMLInputElement>('[data-testid="secret-code-input"]')!;
    expect(codeInput.maxLength).toBe(PASSCODE_MAX_LENGTH);
    expect(PASSCODE_MAX_LENGTH).toBe(128);
    act(() => typeInto(codeInput, 'X'.repeat(140)));
    expect(onChangeDraft).toHaveBeenCalledWith('q-pass', 'X'.repeat(128));

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <SecretSubmissionOverlay {...makeProps({ activeIndex: 1, onChangeDraft })} />
        </V2Provider>,
      );
    });
    const textInput = dom.window.document.querySelector<HTMLInputElement>('[data-testid="secret-text-input"]')!;
    expect(textInput.maxLength).toBe(SECRET_TEXT_MAX_LENGTH);
    expect(SECRET_TEXT_MAX_LENGTH).toBe(500);
    act(() => typeInto(textInput, '文'.repeat(550)));
    expect(onChangeDraft).toHaveBeenCalledWith('q-text', '文'.repeat(500));

    act(() => root.unmount());
    dom.window.close();
  });

  test('揭晓前已提交态展示「修改答案」，进入编辑态可改答案；揭晓后隐藏修改入口', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const onStartEdit = jest.fn();

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <SecretSubmissionOverlay
            {...makeProps({
              submitted: true,
              canEdit: true,
              editing: false,
              onStartEdit,
              submittedCount: 1,
              requiredCount: 4,
            })}
          />
        </V2Provider>,
      );
    });
    const editBtn = dom.window.document.querySelector<HTMLButtonElement>('[data-testid="secret-edit-btn"]')!;
    expect(editBtn).not.toBeNull();
    expect(editBtn.textContent).toBe('修改答案');
    act(() => editBtn.click());
    expect(onStartEdit).toHaveBeenCalledTimes(1);

    // 揭晓后 canEdit=false 不再展示修改按钮
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <SecretSubmissionOverlay
            {...makeProps({
              submitted: true,
              canEdit: false,
              editing: false,
              onStartEdit,
            })}
          />
        </V2Provider>,
      );
    });
    expect(dom.window.document.querySelector('[data-testid="secret-edit-btn"]')).toBeNull();

    // editing=true 时展示编辑表单并允许重新提交
    const onSubmit = jest.fn();
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <SecretSubmissionOverlay
            {...makeProps({
              submitted: true,
              canEdit: true,
              editing: true,
              drafts: { 'q-pass': 'SECRET-KEY-2026', 'q-text': '已修改推理' },
              onSubmit,
            })}
          />
        </V2Provider>,
      );
    });
    const submitBtn = dom.window.document.querySelector<HTMLButtonElement>('[data-testid="secret-submit-btn"]')!;
    expect(submitBtn.disabled).toBe(false);
    act(() => submitBtn.click());
    expect(onSubmit).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
    dom.window.close();
  });

  test('受控 activeIndex 与错误提示联动跳转到具体报错题', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <SecretSubmissionOverlay
            {...makeProps({
              activeIndex: 0,
              drafts: { 'q-pass': 'CODE1', 'q-text': '内容' },
            })}
          />
        </V2Provider>,
      );
    });
    expect(dom.window.document.querySelector('[data-testid="secret-question"]')?.textContent).toBe('请输入暗号');

    // 父组件报错定位到第 1 题时，浮层同步切到第 1 题并显示错误
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <SecretSubmissionOverlay
            {...makeProps({
              activeIndex: 1,
              drafts: { 'q-pass': 'CODE1', 'q-text': '内容' },
              error: '提交内容与当前提交项不匹配。',
            })}
          />
        </V2Provider>,
      );
    });
    expect(dom.window.document.querySelector('[data-testid="secret-question"]')?.textContent).toBe('请写下线索推理');
    expect(dom.window.document.querySelector('[data-testid="secret-submit-error"]')?.textContent).toBe(
      '提交内容与当前提交项不匹配。',
    );

    act(() => root.unmount());
    dom.window.close();
  });
});
