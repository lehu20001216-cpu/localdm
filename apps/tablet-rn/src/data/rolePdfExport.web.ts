import type { AppState } from './appState';

export async function exportRolePdf(_app: AppState): Promise<{ ok: boolean; message: string }> {
  return { ok: false, message: 'PDF 导出请在 iPad 上使用' };
}
