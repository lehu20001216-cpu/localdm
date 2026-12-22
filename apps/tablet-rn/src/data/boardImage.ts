/** 把拍下来的黑板交给系统分享面板，存相册还是发给别人由玩家选。 */
export async function shareBoardImage(png: string | null): Promise<boolean> {
  if (!png) return false;
  try {
    const { File, Paths } = require('expo-file-system') as typeof import('expo-file-system');
    const sharing = require('expo-sharing') as typeof import('expo-sharing');
    if (!(await sharing.isAvailableAsync())) return false;
    const file = new File(Paths.cache, '黑板.png');
    file.create({ overwrite: true });
    file.write(png, { encoding: 'base64' });
    await sharing.shareAsync(file.uri, { dialogTitle: '存成图片', mimeType: 'image/png', UTI: 'public.png' });
    return true;
  } catch {
    return false;
  }
}
