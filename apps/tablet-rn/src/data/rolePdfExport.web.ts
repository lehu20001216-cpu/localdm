import type { AppState } from './appState';

export type RolePdfExportErrorCode = 'NATIVE_ONLY';

export async function exportRolePdf(
  _app: AppState,
): Promise<{ ok: boolean; code?: RolePdfExportErrorCode; message: string }> {
  return { ok: false, code: 'NATIVE_ONLY', message: 'PDF 导出请在平板端使用' };
}

export async function shareRolePdfFile(_uri: string): Promise<void> {}

export async function verifyRolePdfAccess(
  _app: AppState,
): Promise<{ ok: boolean; code?: RolePdfExportErrorCode; message: string }> {
  return { ok: false, code: 'NATIVE_ONLY', message: 'PDF 导出请在平板端使用' };
}
