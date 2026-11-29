import React, { act } from 'react';
import { LobbyScreen } from '../src/screens/LobbyScreen';
let mockApp: unknown;
jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));

jest.mock('react-native', () => {
  const React = require('react');
  return {
    StyleSheet: { create: (styles: unknown) => styles },
    View: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
    Text: ({ children }: { children: React.ReactNode }) => React.createElement('span', null, children),
    ScrollView: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
    Pressable: ({ children, onPress, disabled }: { children: React.ReactNode; onPress?: () => void; disabled?: boolean }) =>
      React.createElement('button', { onClick: onPress, disabled }, children),
    Image: () => null,
  };
});
jest.mock('../src/components/GlassModal', () => ({
  GlassModal: ({ visible, children }: { visible: boolean; children: React.ReactNode }) => visible ? children : null,
}));
jest.mock('../src/components/GlassSurface', () => ({
  GlassSurface: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({ ink: '#fff', ink2: '#eee', ink3: '#ddd', brass: '#aa0', on: '#000' }),
}));

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

test.each([true, false])('大厅的公开预览及管理员按钮按身份显示：%s', async isAdmin => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>');
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const actGlobal = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previousAct = actGlobal.IS_REACT_ACT_ENVIRONMENT;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  actGlobal.IS_REACT_ACT_ENVIRONMENT = true;
  mockApp = { api: {}, serverAddress: 'pc:5188', online: true, isAdmin,
    catalog: { storyState: 'None', generation: 1,
      taskIdentity: { sessionId: '', generation: 1, roleId: null, claimEpoch: 0, transitionEpoch: 0, instanceId: 'test' },
      devices: [{ id: 'other', label: '平板 B', isAdmin: false, isSelf: false }] },
    fetchPackages: jest.fn(async () => [{ id: 'p', title: '合成剧本', playerCount: 5,
      synopsis: '合成公开简介', roles: [] }]) };
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  try {
    await act(async () => { root.render(<LobbyScreen />); });
    const item = Array.from(container.querySelectorAll('button') as NodeListOf<HTMLButtonElement>)
      .find(button => button.textContent?.includes('合成剧本'));
    expect(item).toBeDefined();
    await act(async () => { item!.click(); });
    expect(container.textContent).toContain('合成公开简介');
    expect(container.textContent).toContain('平板 B');
    const buttons = Array.from(container.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).map(b => b.textContent);
    expect(buttons.includes('选定剧本')).toBe(isAdmin);
    expect(buttons.includes('转让管理员')).toBe(isAdmin);
    if (!isAdmin) expect(container.textContent).toContain('等管理员选剧本');
  } finally {
    await act(async () => root.unmount());
    mockApp = undefined;
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
    actGlobal.IS_REACT_ACT_ENVIRONMENT = previousAct;
  }
});
