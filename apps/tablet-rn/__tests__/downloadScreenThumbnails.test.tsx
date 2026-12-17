import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { DownloadScreen } from '../src/screens/DownloadScreen';
import type { DownloadStackItem } from '../src/v2-pages/DownloadView';

const { createRoot } = require('react-dom/client');

let capturedStacks: readonly DownloadStackItem[] = [];
let mockAppState: Record<string, unknown> = {};

jest.mock('../src/data/AppStateContext', () => ({
  useAppState: () => mockAppState,
}));
jest.mock('../src/screens/useTabletControls', () => ({
  useTabletControls: () => ({
    openSettings: jest.fn(),
    settings: { visible: false },
  }),
}));
jest.mock('../src/screens/V2Screen', () => ({
  V2Screen: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../src/v2/theme', () => ({
  useV2: () => ({ insets: { top: 0, right: 0, bottom: 0, left: 0 }, c: { acc: '#edd19a' } }),
}));
jest.mock('../src/v2/kit', () => ({
  Capsule: ({ children }: { children?: React.ReactNode }) => children ?? null,
  IconButton: () => null,
}));
jest.mock('../src/v2-pages/ReadingSettingsModal', () => ({
  ReadingSettingsModal: () => null,
}));
jest.mock('../src/v2-pages/DownloadView', () => ({
  DownloadView: (props: { stacks: readonly DownloadStackItem[] }) => {
    capturedStacks = props.stacks;
    return null;
  },
}));
jest.mock('../src/theme/cssMotion', () => ({
  MotionView: () => null,
}));
jest.mock('../src/theme/designAnimation', () => ({
  designAnimation: () => ({}),
}));
jest.mock('../src/theme/motion', () => ({
  useAppReducedMotion: () => true,
}));
jest.mock('../src/utils/sfx', () => ({
  playSfx: jest.fn(),
}));
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios' },
    View: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
  };
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (global as any).window = dom.window;
  (global as any).document = dom.window.document;
  return dom;
}

function makeAppState(readyPaths: string[], authorizedPending = false) {
  const ready = new Set(readyPaths);
  const authorized = [
    '/tablet/role/source/1',
    '/tablet/handbook/source/1',
    '/tablet/truth/source/1',
    '/tablet/cards/card-1',
  ];
  return {
    stage: 'inGame',
    online: true,
    api: null,
    myRoleId: 'role-a',
    readerAuthorizationPending: authorizedPending,
    handbookPageCount: 2,
    networkImageVersion: 1,
    downloadPercent: 75,
    downloadFailed: false,
    downloadSpaceShortage: null,
    restartReaderDownload: jest.fn(),
    skipDownload: jest.fn(),
    catalog: {
      generation: 1,
      sessionId: 'sess-1',
      mine: 'role-a',
      roles: [{ roleId: 'role-a', name: '甲', publicImageUrl: null }],
    },
    readerCache: {
      busy: false,
      complete: false,
      lastError: null,
      total: authorized.length,
      authorizedPaths: authorized,
      readyPaths: ready,
      has: (path: string) => ready.has(path),
      fileUrl: (path: string) => (ready.has(path) ? `file:///cache${path}.png` : null),
      dataUri: () => null,
    },
  };
}

describe('DownloadScreen cached material thumbnails', () => {
  beforeEach(() => {
    capturedStacks = [];
  });

  it('resolves cached preview images for handbook, truth, and cards when authorized and ready', () => {
    mockAppState = makeAppState([
      '/tablet/handbook/source/1',
      '/tablet/truth/source/1',
      '/tablet/cards/card-1',
    ]);
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root')!);
    act(() => {
      root.render(<DownloadScreen />);
    });

    const byKey = Object.fromEntries(capturedStacks.map(item => [item.key, item]));
    expect(byKey.handbook?.image).toEqual({ uri: 'file:///cache/tablet/handbook/source/1.png' });
    expect(byKey.truth?.image).toEqual({ uri: 'file:///cache/tablet/truth/source/1.png' });
    expect(byKey.cards?.image).toEqual({ uri: 'file:///cache/tablet/cards/card-1.png' });
    act(() => root.unmount());
  });

  it('falls back to null image when reader authorization is pending or pages are not yet cached', () => {
    mockAppState = makeAppState(['/tablet/handbook/source/1'], true);
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root')!);
    act(() => {
      root.render(<DownloadScreen />);
    });

    const byKey = Object.fromEntries(capturedStacks.map(item => [item.key, item]));
    expect(byKey.handbook?.image).toBeNull();
    expect(byKey.truth?.image).toBeNull();
    expect(byKey.cards?.image).toBeNull();
    act(() => root.unmount());
  });
});
