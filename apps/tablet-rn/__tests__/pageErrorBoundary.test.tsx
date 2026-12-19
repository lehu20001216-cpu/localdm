import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { Text, View } from 'react-native';
import { PageErrorBoundary } from '../src/components/PageErrorBoundary';
import { clearErrorLog, readErrorLog } from '../src/data/errorLog';

const { createRoot } = require('react-dom/client');

const mockStorage = new Map<string, string>();
jest.mock('../src/data/storage', () => ({
  getPref: jest.fn(async (key: string) => mockStorage.get(key) ?? null),
  setPref: jest.fn(async (key: string, value: string) => {
    mockStorage.set(key, value);
  }),
}));

jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    isDark: true,
    bg: '#141716',
    panel: '#1f2321',
    ink: '#f0ece1',
    brass: '#d4af6a',
    line: 'rgba(255,255,255,0.16)',
  }),
}));

jest.mock('react-native', () => {
  const ReactMod = require('react');
  return {
    View: ({ children, testID, accessibilityRole }: any) =>
      ReactMod.createElement('div', { 'data-testid': testID, role: accessibilityRole }, children),
    Text: ({ children, testID }: any) =>
      ReactMod.createElement('span', { 'data-testid': testID }, children),
    Pressable: ({ children, testID, onPress, accessibilityLabel }: any) =>
      ReactMod.createElement(
        'button',
        { 'data-testid': testID, 'aria-label': accessibilityLabel, onClick: onPress },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
    StyleSheet: {
      create: <T,>(styles: T): T => styles,
      absoluteFillObject: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
    },
  };
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).navigator = dom.window.navigator;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  return dom.window.document.getElementById('root')!;
}

describe('PageErrorBoundary 单页隔离与恢复', () => {
  let consoleErrorSpy: jest.SpyInstance;

  beforeEach(async () => {
    mockStorage.clear();
    await clearErrorLog();
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
  });

  it('某一页抛错时只显示该页兜底并记录本地日志，点重新载入可重新挂载恢复', async () => {
    const container = setupDom();
    const root = createRoot(container);
    let shouldThrow = true;
    let mountCount = 0;

    function FlakyCardsPage() {
      mountCount += 1;
      if (shouldThrow) {
        throw new Error('模拟线索页渲染异常');
      }
      return (
        <View testID="cards-healthy">
          <Text>线索页已恢复</Text>
        </View>
      );
    }

    function HealthyTalkPage() {
      return (
        <View testID="talk-healthy">
          <Text>对话页正常</Text>
        </View>
      );
    }

    await act(async () => {
      root.render(
        <View>
          <PageErrorBoundary scope="cards">
            <FlakyCardsPage />
          </PageErrorBoundary>
          <PageErrorBoundary scope="talk">
            <HealthyTalkPage />
          </PageErrorBoundary>
        </View>,
      );
    });

    // 出错页显示兜底，且不影响同级其他页面
    const fallback = container.querySelector('[data-testid="page-error-fallback-cards"]');
    const title = container.querySelector('[data-testid="page-error-title-cards"]');
    const reloadBtn = container.querySelector('[data-testid="page-error-reload-cards"]') as HTMLButtonElement | null;
    expect(fallback).not.toBeNull();
    expect(title?.textContent).toBe('这页出了点问题');
    expect(reloadBtn?.textContent).toBe('重新载入');
    expect(container.querySelector('[data-testid="talk-healthy"]')?.textContent).toBe('对话页正常');
    expect(container.querySelector('[data-testid="page-error-fallback-talk"]')).toBeNull();

    // 等异步本地日志落盘后检查错误和组件栈
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const logs = await readErrorLog();
    expect(logs.length).toBeGreaterThanOrEqual(1);
    const last = logs[logs.length - 1]!;
    expect(last.scope).toBe('cards');
    expect(last.message).toContain('模拟线索页渲染异常');
    expect(last.componentStack).toBeTruthy();

    // 恢复条件后点击重新载入，子树重新挂载并正常渲染
    shouldThrow = false;
    const beforeMountCount = mountCount;
    await act(async () => {
      reloadBtn?.click();
    });

    expect(mountCount).toBeGreaterThan(beforeMountCount);
    expect(container.querySelector('[data-testid="page-error-fallback-cards"]')).toBeNull();
    expect(container.querySelector('[data-testid="cards-healthy"]')?.textContent).toBe('线索页已恢复');

    await act(async () => {
      root.unmount();
    });
  });
});
