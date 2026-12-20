import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Directory, File } from 'expo-file-system';
import { Platform } from 'react-native';
import type { AppState } from './appState';
import { getNativePencilKitModule, getNativeRolePdfModule } from './nativeBridge';
import { runRolePdfExport, verifyRolePdfIdentity, type RolePdfProgress } from './rolePdfTask';
import { prepareAndroidRolePdf } from './androidRolePdf';
import { rolePdfStore } from './rolePdfStore';

function arrayBufferToBase64(buffer: ArrayBufferLike): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
}

export type RolePdfExportErrorCode = 'NATIVE_ONLY';

export interface RolePdfExportOptions {
  /** 仅限本次显式分享：包含已拆封角色页的手写批注，不写入原稿缓存。 */
  includeLocalInk?: boolean;
  /** 每取到一页就回调一次，界面据此显示「第 N / M 页」。 */
  onProgress?: (progress: RolePdfProgress) => void;
  /** 用户点了取消。 */
  isCancelled?: () => boolean;
  /** 生成完是否立刻弹分享面板；默认弹，面板里点「生成」时传 false。 */
  share?: boolean;
}

export async function exportRolePdf(
  app: AppState,
  options?: RolePdfExportOptions,
): Promise<{ ok: boolean; message: string; code?: RolePdfExportErrorCode; cancelled?: boolean; uri?: string }> {
  if (Platform.OS === 'web') return { ok: false, code: 'NATIVE_ONLY', message: 'PDF 导出请在平板端使用' };
  const nativePdf = getNativeRolePdfModule();
  const pencil = options?.includeLocalInk ? getNativePencilKitModule() : null;
  if (pencil && !pencil.renderRolePdfPage) {
    return { ok: false, message: '当前安装包不支持批注导出，请更新平板应用' };
  }
  const useFallbackInk = options?.includeLocalInk && !pencil;
  if (useFallbackInk && !app.readerNotes.inkReady) return { ok: false, message: '请等本机批注加载后再试' };
  // 老 IPA 的原生模块只支持生成后直接分享，不能安全校验；使用既有 Expo 降级路径。
  const canPrepareNative = !useFallbackInk && Platform.OS === 'ios' && typeof nativePdf?.prepareRolePdf === 'function';
  const store = rolePdfStore();
  const sessionKey = app.pencilSessionKey;
  const roleKey = app.pencilRoleKey;

  return runRolePdfExport(app, {
    encode: arrayBufferToBase64,
    annotate: options?.includeLocalInk ? async (n, source) => {
      const pageNotes = (app.readerNotes.notesFor?.(n) ?? app.readerNotes.entriesForPage?.(n) ?? [])
        .map((entry) => entry.text)
        .filter((text) => text.length > 0);
      if (!pencil) {
        return { ...source, strokes: app.readerNotes.committedStrokesFor(n), notes: pageNotes };
      }
      const base64 = await pencil.renderRolePdfPage!(sessionKey, roleKey, n, source.base64);
      if (!base64) throw new Error('批注合成失败');
      return { base64, contentType: 'image/jpeg', notes: pageNotes };
    } : undefined,
    onProgress: options?.onProgress,
    isCancelled: options?.isCancelled,
    shareFile: options?.share !== false,
    findCached: (key) => store.find(key),
    saveCached: (key, uri, current) => store.save(key, uri, '角色本.pdf', current),
    prepare: async (fileName, pages) => {
      if (canPrepareNative && nativePdf?.prepareRolePdf) {
        return nativePdf.prepareRolePdf(fileName, pages.map(p => p.base64));
      }
      if (Platform.OS === 'android' || useFallbackInk) {
        return prepareAndroidRolePdf(pages, options => Print.printToFileAsync(options), uri => new File(uri).delete());
      }
      const html = `<!doctype html><html><body style="margin:0;padding:0">${pages.map(
        (page) => `<div style="page-break-after:always;width:100%;text-align:center"><img src="data:${page.contentType};base64,${page.base64}" style="width:100%;height:auto;display:block"/></div>`,
      ).join('')}</body></html>`;
      return (await Print.printToFileAsync({ html })).uri;
    },
    publish: shareRolePdfFile,
    discard: (uri) => {
      if (uri.includes('/LocalDmRolePdf/')) return;
      if (canPrepareNative) {
        // 原生准备函数为本次任务创建独占临时目录，清理时不接触其他导出。
        new Directory(uri.slice(0, uri.lastIndexOf('/'))).delete();
        return;
      }
      new File(uri).delete();
    },
  });
}

/** 打开系统分享面板保存同一份文件。取消不算失败。 */
export async function shareRolePdfFile(uri: string): Promise<void> {
  await Sharing.shareAsync(uri, Platform.OS === 'android'
    ? { mimeType: 'application/pdf' }
    : { mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
}

/**
 * 分享前按现有流程向电脑复核身份：换局、换角色、角色本材料变了就不该再打开旧那份。
 */
export async function verifyRolePdfAccess(app: AppState): Promise<{ ok: boolean; message: string; code?: RolePdfExportErrorCode }> {
  if (Platform.OS === 'web') return { ok: false, code: 'NATIVE_ONLY', message: 'PDF 导出请在平板端使用' };
  return verifyRolePdfIdentity(app);
}
