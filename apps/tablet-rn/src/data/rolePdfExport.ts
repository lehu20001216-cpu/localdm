import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import type { AppState } from './appState';
import { getNativeRolePdfModule } from './nativeBridge';

function arrayBufferToBase64(buffer: ArrayBufferLike): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
}

export async function exportRolePdf(app: AppState): Promise<{ ok: boolean; message: string }> {
  const count = app.rolePageCount;
  if (count <= 0) {
    return { ok: false, message: '当前角色本没有可导出的原稿页' };
  }
  const roleName = (app.myRole?.displayName ?? app.myRoleId ?? '角色').trim() || '角色';
  const fileName = `${roleName}-角色本.pdf`;

  const nativePdf = getNativeRolePdfModule();
  if (Platform.OS === 'ios' && nativePdf && app.api) {
    const pagesBase64: string[] = [];
    for (let n = 1; n <= count; n++) {
      try {
        const resp = await app.api.get(`/tablet/role/source/${n}`, 15000);
        if (resp.status !== 200) {
          return { ok: false, message: `读取第 ${n} 页原稿失败（状态 ${resp.status}）` };
        }
        const buf = await resp.arrayBuffer();
        pagesBase64.push(arrayBufferToBase64(buf));
      } catch {
        return { ok: false, message: `读取第 ${n} 页原稿失败：连不上电脑` };
      }
    }
    try {
      await nativePdf.exportRolePdf(fileName, pagesBase64);
      return { ok: true, message: `已生成 ${fileName}（共 ${count} 页）` };
    } catch (e) {
      return { ok: false, message: `导出失败：${String(e)}` };
    }
  }

  // Expo Go / Web 回落：使用 expo-print 生成 PDF 并唤起系统分享
  if (Platform.OS === 'web') {
    return { ok: false, message: 'PDF 导出请在 iPad 上使用' };
  }

  try {
    const imgs: string[] = [];
    for (let n = 1; n <= count; n++) {
      if (app.api) {
        const bytes = await app.api.imageBytes(`/tablet/role/source/${n}`);
        if (!bytes) return { ok: false, message: `读取第 ${n} 页原稿失败` };
        imgs.push(`data:image/jpeg;base64,${arrayBufferToBase64(bytes.buffer)}`);
      }
    }
    if (imgs.length === 0) {
      return { ok: false, message: '连上主持电脑后可导出全部角色本 PDF' };
    }
    const html = `<!doctype html><html><body style="margin:0;padding:0">${imgs
      .map(
        (src) =>
          `<div style="page-break-after:always;width:100%;text-align:center"><img src="${src}" style="width:100%;height:auto;display:block"/></div>`,
      )
      .join('')}</body></html>`;
    const { uri } = await Print.printToFileAsync({ html });
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
    }
    return { ok: true, message: `已生成 ${fileName}（共 ${count} 页）` };
  } catch (e) {
    return { ok: false, message: `导出 PDF 失败：${String(e)}` };
  }
}
