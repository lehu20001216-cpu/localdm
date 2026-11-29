import React, { act } from 'react';
import { AppState } from '../src/data/appState';
import { AppStateProvider, useAppState } from '../src/data/AppStateContext';
import { TabletApi, type HttpResponseLike } from '../src/data/api';
import { resetMemoryKeyValueStore } from '../src/data/storage';

interface RootLike {
  render(node: React.ReactNode): void;
  unmount(): void;
}

interface JsDomInstance {
  window: Window & typeof globalThis;
}

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { JSDOM } = require('jsdom') as { JSDOM: new (html: string) => JsDomInstance };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createRoot } = require('react-dom/client') as {
  createRoot: (container: Element) => RootLike;
};

function jsonRes(body: unknown, status = 200): HttpResponseLike {
  const text = JSON.stringify(body);
  const bytes = new TextEncoder().encode(text);
  return {
    status,
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
    arrayBuffer: async () => bytes.buffer,
    text: async () => text,
  };
}

function StaticStageConsumer() {
  const app = useAppState();
  return React.createElement('span', { id: 'stage-out' }, app.stage);
}

describe('ConnectScreen 与 AppStateProvider 重渲染修复', () => {
  const origWindow = (globalThis as { window?: unknown }).window;
  const origDocument = (globalThis as { document?: unknown }).document;
  const origActEnv = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;

  afterEach(() => {
    TabletApi.resetMemoryCredentialsForTest();
    resetMemoryKeyValueStore();
    if (origWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = origWindow;
    }
    if (origDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = origDocument;
    }
    if (origActEnv === undefined) {
      delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    } else {
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = origActEnv;
    }
  });

  test('AppStateProvider 在外层未重渲染且 children 引用不变时，调用 connect 仍触发子树切换 stage', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    (globalThis as { window?: unknown }).window = dom.window;
    (globalThis as { document?: unknown }).document = dom.window.document;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

    const app = new AppState();
    app.setTestTransport({
      fetchFn: async () =>
        jsonRes({
          storyTitle: '',
          storyState: 'None',
          generation: 0,
          sessionId: '',
          roles: [],
          cards: [],
          claimedRoles: [],
          mine: '',
        }),
      liveConnector: (_url, options) =>
        new Promise((resolve) => {
          if (options.signal.aborted) {
            resolve({ status: 499 });
            return;
          }
          options.signal.addEventListener('abort', () => resolve({ status: 499 }), { once: true });
        }),
    });

    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);
    // 复刻 App.tsx：children 元素只创建一次，外层不重渲染
    const staticChild = React.createElement(StaticStageConsumer);

    try {
      await act(async () => {
        root.render(React.createElement(AppStateProvider, { state: app, children: staticChild }));
      });
      expect(dom.window.document.getElementById('stage-out')?.textContent).toBe('connect');

      await act(async () => {
        await app.connect('192.168.1.101:5188');
      });

      expect(app.stage).toBe('waitingStory');
      expect(dom.window.document.getElementById('stage-out')?.textContent).toBe('waitingStory');
    } finally {
      await act(async () => {
        root.unmount();
      });
      app.dispose();
    }
  });

  test('normalizeAddress 容错全角冒号/句号并拒绝含内部空格的非法地址', () => {
    expect(AppState.normalizeAddress('192.168.1.101')).toBe('192.168.1.101:5188');
    expect(AppState.normalizeAddress('http://192.168.1.101:5188/')).toBe('192.168.1.101:5188');
    expect(AppState.normalizeAddress('192.168.1.101：5188')).toBe('192.168.1.101:5188');
    expect(AppState.normalizeAddress('192。168。1。101')).toBe('192.168.1.101:5188');
    expect(AppState.normalizeAddress('')).toBe('');
    expect(AppState.normalizeAddress('   ')).toBe('');
    expect(AppState.normalizeAddress('192.168.1.101 5188')).toBe('');
  });
});
