import { Platform } from 'react-native';
import { printToFileAsync } from 'expo-print';
import { shareAsync } from 'expo-sharing';
import { TabletApi } from '../src/data/api';
import type { AppState } from '../src/data/appState';
import { exportRolePdf } from '../src/data/rolePdfExport';
import { getNativePencilKitModule, getNativeRolePdfModule } from '../src/data/nativeBridge';

jest.mock('expo-print', () => ({ printToFileAsync: jest.fn(async () => ({ uri: 'file:///local.pdf', numberOfPages: 1 })) }));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn(async () => {}) }));
jest.mock('expo-file-system', () => ({ Directory: class { delete() {} }, File: class { delete() {} } }));
jest.mock('../src/data/nativeBridge', () => ({ getNativePencilKitModule: jest.fn(), getNativeRolePdfModule: jest.fn() }));

function source() {
  const meta = { sessionId: 's1', generation: 1, roleId: 'r1', claimEpoch: 5, transitionEpoch: 0, instanceId: 'pc', pageCount: 2 };
  const api = new TabletApi('http://pc/', 'device', async url => ({
    status: 200,
    headers: { get: () => new URL(url).pathname.endsWith('/1') ? 'image/png' : 'application/json' },
    text: async () => JSON.stringify(new URL(url).pathname === '/tablet/role/book' ? { roleId: 'r1', openedPages: 1 } : meta),
    arrayBuffer: async () => new Uint8Array([5]).buffer,
  }));
  const strokesFor = jest.fn(() => [
    { tool: 'pen', color: '#113355', width: 0.006, points: [{ x: 0.3, y: 0.8 }] },
    { tool: 'pen', color: '#884466', width: 0.005, points: [{ x: 0.5, y: 0.4 }] },
  ]);
  return {
    api, taskIdentityEpoch: 1, sessionId: 's1', generation: 1, myRoleId: 'r1',
    pencilSessionKey: 's1_1', pencilRoleKey: 'r1', openedPages: 1, rolePageCount: 2,
    readerNotes: { inkReady: true, committedStrokesFor: strokesFor },
  } as unknown as AppState;
}

test('已拆页分享只读本机当前角色：PencilKit 取同一页绘图，备用画布取相同页的所有已完成笔画', async () => {
  const app = source();
  const renderRolePdfPage = jest.fn(async () => 'annotated');
  const prepareRolePdf = jest.fn(async () => 'file:///temporary/page.pdf');
  jest.mocked(getNativePencilKitModule).mockReturnValue(Platform.OS === 'ios'
    ? { renderRolePdfPage } as unknown as ReturnType<typeof getNativePencilKitModule> : null);
  jest.mocked(getNativeRolePdfModule).mockReturnValue({ prepareRolePdf, exportRolePdf: jest.fn() });
  try {
    const result = await exportRolePdf(app, { includeLocalInk: true, share: true });
    expect(result.ok).toBe(true);
    expect(shareAsync).toHaveBeenCalledTimes(1);
    if (Platform.OS === 'ios') {
      expect(renderRolePdfPage).toHaveBeenCalledWith('s1_1', 'r1', 1, 'BQ==');
      expect(prepareRolePdf).toHaveBeenCalledWith('r1-本机批注.pdf', ['annotated']);
      expect(app.readerNotes.committedStrokesFor).not.toHaveBeenCalled();
    } else {
      expect(app.readerNotes.committedStrokesFor).toHaveBeenCalledWith(1);
      expect(app.readerNotes.committedStrokesFor).toHaveBeenCalledTimes(1);
      const html = jest.mocked(printToFileAsync).mock.calls[0]?.[0]?.html;
      expect(html).toContain('#113355');
      expect(html).toContain('#884466');
      expect(renderRolePdfPage).not.toHaveBeenCalled();
    }
  } finally { app.api?.close(); }
});

test('缺少原生批注接口时明确提示升级，不能静默改发原稿', async () => {
  const app = source();
  jest.mocked(shareAsync).mockClear();
  jest.mocked(getNativePencilKitModule).mockReturnValue({} as ReturnType<typeof getNativePencilKitModule>);
  try {
    expect((await exportRolePdf(app, { includeLocalInk: true })).message).toContain('更新');
    expect(shareAsync).not.toHaveBeenCalled();
  } finally { app.api?.close(); }
});
