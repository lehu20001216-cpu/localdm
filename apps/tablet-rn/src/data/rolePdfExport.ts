import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { File, Directory } from 'expo-file-system';
import { Platform } from 'react-native';
import type { AppState } from './appState';
import { getNativeRolePdfModule } from './nativeBridge';
import { runRolePdfExport } from './rolePdfTask';
import { prepareAndroidRolePdf } from './androidRolePdf';

function arrayBufferToBase64(buffer: ArrayBufferLike): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
}

export async function exportRolePdf(app: AppState): Promise<{ ok: boolean; message: string }> {
  if (Platform.OS === 'web') return { ok: false, message: 'PDF 导出请在 iPad 上使用' };
  const nativePdf = getNativeRolePdfModule();
  // 老 IPA 的原生模块只支持生成后直接分享，不能安全校验；使用既有 Expo 降级路径。
  const canPrepareNative = Platform.OS === 'ios' && typeof nativePdf?.prepareRolePdf === 'function';

  return runRolePdfExport(app, {
    encode: arrayBufferToBase64,
    prepare: async (fileName, pages) => {
      if (canPrepareNative && nativePdf?.prepareRolePdf) {
        return nativePdf.prepareRolePdf(fileName, pages.map(p => p.base64));
      }
      if (Platform.OS === 'android') {
        return prepareAndroidRolePdf(pages, options => Print.printToFileAsync(options), uri => new File(uri).delete());
      }
      const html = `<!doctype html><html><body style="margin:0;padding:0">${pages.map(
        (page) => `<div style="page-break-after:always;width:100%;text-align:center"><img src="data:${page.contentType};base64,${page.base64}" style="width:100%;height:auto;display:block"/></div>`,
      ).join('')}</body></html>`;
      return (await Print.printToFileAsync({ html })).uri;
    },
    publish: (uri) => Sharing.shareAsync(uri, Platform.OS === 'android'
      ? { mimeType: 'application/pdf' }
      : { mimeType: 'application/pdf', UTI: 'com.adobe.pdf' }),
    discard: (uri) => {
      if (canPrepareNative) {
        // 原生准备函数为本次任务创建独占临时目录，清理时不接触其他导出。
        new Directory(uri.slice(0, uri.lastIndexOf('/'))).delete();
      } else {
        new File(uri).delete();
      }
    },
  });
}
