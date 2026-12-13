import { useState, useRef, useEffect } from 'react';
import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import * as Crypto from 'expo-crypto';
import { getPref, removePref, setPref } from '../data/storage';

export function useSeatWallpaper() {
  const [wallpaperUri, setWallpaperUri] = useState<string | null>(null);
  const [wallpaperBusy, setWallpaperBusy] = useState(false);
  const [wallpaperError, setWallpaperError] = useState<string | null>(null);
  const wallpaperOperation = useRef(false);
  useEffect(() => {
    let active = true;
    void getPref('localdm.wallpaper.uri').then((uri) => {
      if (!active || !uri) return;
      if (Platform.OS === 'web') {
        setWallpaperUri(uri);
        return;
      }
      const wallpaper = new File(uri);
      if (wallpaper.exists) {
        setWallpaperUri(uri);
      } else {
        void removePref('localdm.wallpaper.uri');
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const chooseWallpaper = async () => {
    if (wallpaperOperation.current) return;
    wallpaperOperation.current = true;
    setWallpaperError(null);
    setWallpaperBusy(true);
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        setWallpaperError('请允许读取照片图库后再选择壁纸');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 0.9,
      });
      if (result.canceled || !result.assets[0]) return;

      const asset = result.assets[0];
      if (Platform.OS === 'web') {
        await setPref('localdm.wallpaper.uri', asset.uri);
        setWallpaperUri(asset.uri);
        return;
      }
      const extension =
        asset.fileName?.match(/\.([a-zA-Z0-9]+)$/)?.[1]?.toLowerCase() ??
        asset.uri.match(/\.([a-zA-Z0-9]+)(?:$|\?)/)?.[1]?.toLowerCase() ??
        'jpg';
      const folder = new Directory(Paths.document, 'wallpaper');
      folder.create({ idempotent: true, intermediates: true });
      const destination = new File(folder, `background-${Crypto.randomUUID()}.${extension}`);
      await new File(asset.uri).copy(destination);
      const previousUri = wallpaperUri;
      await setPref('localdm.wallpaper.uri', destination.uri);
      setWallpaperUri(destination.uri);
      if (previousUri) {
        const previous = new File(previousUri);
        try {
          if (previous.exists) previous.delete();
        } catch {
          // The replacement is already saved. Keep an old file if cleanup fails.
        }
      }
    } catch (error) {
      setWallpaperError(`壁纸保存失败：${String(error)}`);
    } finally {
      wallpaperOperation.current = false;
      setWallpaperBusy(false);
    }
  };

  const resetWallpaper = async () => {
    if (!wallpaperUri || wallpaperOperation.current) return;
    wallpaperOperation.current = true;
    setWallpaperError(null);
    setWallpaperBusy(true);
    try {
      if (Platform.OS === 'web') {
        await removePref('localdm.wallpaper.uri');
        setWallpaperUri(null);
        return;
      }
      const previous = new File(wallpaperUri);
      await removePref('localdm.wallpaper.uri');
      setWallpaperUri(null);
      try {
        if (previous.exists) previous.delete();
      } catch {
        // Restoring the default does not depend on removing the old file.
      }
    } catch (error) {
      setWallpaperError(`恢复默认壁纸失败：${String(error)}`);
    } finally {
      wallpaperOperation.current = false;
      setWallpaperBusy(false);
    }
  };

  return { wallpaperUri, wallpaperBusy, wallpaperError,
    onChooseWallpaper: () => void chooseWallpaper(), onResetWallpaper: () => void resetWallpaper() };
}
