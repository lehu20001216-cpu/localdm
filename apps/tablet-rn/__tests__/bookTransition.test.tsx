import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { SharedValue } from 'react-native-reanimated';
import { BookTransition } from '../src/screens/BookTransition';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createRoot } = require('react-dom/client');

type TimingCallback = (done: boolean) => void;

const timingState = {
  calls: [] as Array<{ toValue: unknown; config: unknown; callback?: TimingCallback }>,
};

jest.mock('react-native', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react');
  return {
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      absoluteFillObject: {},
      hairlineWidth: 1,
    },
    View: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('div', { 'data-testid': testID }, children),
    Text: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('span', { 'data-testid': testID }, children),
  };
});

jest.mock('react-native-reanimated', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react');
  const AnimatedView = ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
    React.createElement('div', { 'data-testid': testID }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView },
    Easing: {
      bezier: () => () => 0,
      inOut: () => () => 0,
      linear: () => 0,
      ease: () => 0,
    },
    Extrapolation: { CLAMP: 'clamp' },
    interpolate: (v: number) => v,
    runOnJS: (fn: (...args: unknown[]) => unknown) => fn,
    useAnimatedStyle: () => ({}),
    useSharedValue: (initial: number) => React.useRef({ value: initial }).current,
    withTiming: (toValue: unknown, config?: unknown, callback?: TimingCallback) => {
      timingState.calls.push({ toValue, config, callback });
      return toValue;
    },
  };
});

jest.mock('react-native-safe-area-context', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react');
  const insets = { top: 20, right: 0, bottom: 0, left: 0 };
  return {
    SafeAreaInsetsContext: React.createContext(insets),
  };
});

jest.mock('../src/components/GlassSurface', () => ({
  GlassSurface: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));

jest.mock('../src/data/AppStateContext', () => ({
  useAppState: () => ({}),
}));

jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    deep: '#101014',
    ink2: '#d8d2c6',
  }),
}));

jest.mock('../src/screens/BookView', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react');
  return {
    BookDotBarVisual: () => React.createElement('div', { 'data-testid': 'book-dot-bar' }),
    BookPageFace: ({ pageNum }: { pageNum: number }) =>
      React.createElement('div', { 'data-testid': `book-page-${pageNum}` }),
    BookStacksAndSpine: () => React.createElement('div', { 'data-testid': 'book-stacks-spine' }),
  };
});

describe('BookTransition (unmocked real component)', () => {
  let dom: JSDOM;
  let container: HTMLDivElement;
  let root: { render: (el: React.ReactElement) => void; unmount: () => void };

  const baseProps = {
    entering: true,
    page: 2,
    count: 6,
    opened: 4,
    isRole: true,
    kind: 'role' as const,
    width: 1180,
    height: 820,
    centerWidth: 420,
    centerHeight: 600,
    sideOffset: 380,
  };

  beforeEach(() => {
    timingState.calls = [];
    dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    container = dom.window.document.getElementById('root') as HTMLDivElement;
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    dom.window.close();
  });

  it('invokes onDone exactly once when withTiming completes normally (done === true)', () => {
    const onDone = jest.fn();

    act(() => {
      root.render(<BookTransition {...baseProps} onDone={onDone} />);
    });

    expect(timingState.calls).toHaveLength(1);
    const firstCall = timingState.calls[0];
    expect(firstCall?.toValue).toBe(1);
    expect(typeof firstCall?.callback).toBe('function');
    expect(onDone).not.toHaveBeenCalled();

    act(() => {
      firstCall?.callback?.(true);
    });

    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('still invokes onDone exactly once when withTiming is interrupted (done === false) while mounted', () => {
    const onDone = jest.fn();

    act(() => {
      root.render(<BookTransition {...baseProps} entering={false} onDone={onDone} />);
    });

    expect(timingState.calls).toHaveLength(1);
    const firstCall = timingState.calls[0];
    expect(firstCall?.toValue).toBe(0);
    expect(typeof firstCall?.callback).toBe('function');

    act(() => {
      firstCall?.callback?.(false);
    });

    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('does not invoke onDone if unmounted before the withTiming callback fires', () => {
    const onDone = jest.fn();

    act(() => {
      root.render(<BookTransition {...baseProps} onDone={onDone} />);
    });

    expect(timingState.calls).toHaveLength(1);
    const pendingCallback = timingState.calls[0]?.callback;
    expect(typeof pendingCallback).toBe('function');

    act(() => {
      root.unmount();
    });

    act(() => {
      pendingCallback?.(true);
      pendingCallback?.(false);
    });

    expect(onDone).not.toHaveBeenCalled();
  });

  it('does not start internal withTiming when externalProgress is provided', () => {
    const onDone = jest.fn();
    const externalProgress = { value: 0.5 } as SharedValue<number>;

    act(() => {
      root.render(
        <BookTransition {...baseProps} externalProgress={externalProgress} onDone={onDone} />,
      );
    });

    expect(timingState.calls).toHaveLength(0);
    expect(onDone).not.toHaveBeenCalled();
  });
});
