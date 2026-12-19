import { useRef, useState } from 'react';
import { Alert } from 'react-native';
import { formatDevicePeers } from '../utils/deviceLabels';
import { useSeatWallpaper } from '../components/useSeatWallpaper';
import { useAppState } from '../data/AppStateContext';
import { shareFriction } from '../data/friction';
import { MINIGAMES_INGAME_ENTRY_ENABLED } from '../features/minigames/featureFlags';
import { useOptionalMiniGames } from '../features/minigames/host/MiniGameContext';
import { playSfx } from '../utils/sfx';
import type { AdminTakeoverModalProps } from '../v2-pages/AdminTakeoverModal';
import type { DeviceItem } from '../v2-pages/DevicesModal';
import type { ReadingSettingsModalProps } from '../v2-pages/ReadingSettingsModal';

/** 设置值映射只放在接线层；设备标签、权限和在线状态来自主机。 */
export function useTabletControls() {
  const app = useAppState();
  const wall = useSeatWallpaper();
  const miniGames = useOptionalMiniGames();
  const [visible, setVisible] = useState(false);
  const [takeoverVisible, setTakeoverVisible] = useState(false);
  const exporting = useRef(false);
  const [sharing, setSharing] = useState(false);
  const [resetting, setResetting] = useState(false);
  const devices: DeviceItem[] = (app.catalog.devices ?? []).map(d => ({
    id: d.id, name: d.label, isAdmin: d.isAdmin, isSelf: d.isSelf, online: d.online !== false,
    avatar: { kind: 'initials', name: d.label },
  }));
  const peers = formatDevicePeers(devices.filter(d => d.online));
  const share = async (format: 'md' | 'json') => {
    if (exporting.current) return;
    exporting.current = true;
    setSharing(true);
    try { await shareFriction(format); }
    catch { Alert.alert('暂时无法分享', '请检查系统分享功能后重试'); }
    finally { exporting.current = false; setSharing(false); }
  };
  const total = app.readerCache?.total ?? 0;
  const settings: ReadingSettingsModalProps = {
    visible, onClose: () => setVisible(false),
    layout: app.readingLayout === 'spread' ? 'two' : app.readingLayout,
    onChangeLayout: mode => app.setReadingLayout(mode === 'two' ? 'spread' : mode),
    themeMode: app.themePref === 'system' ? 'sys' : app.themePref === 'light' ? 'day' : 'night',
    onChangeThemeMode: mode => app.setThemePref(mode === 'sys' ? 'system' : mode === 'day' ? 'light' : 'dark'),
    paperTone: app.paperTone === 'dark' ? 'nr' : app.paperTone,
    onChangePaperTone: mode => app.setPaperTone(mode === 'nr' ? 'dark' : mode),
    flipMode: app.flipMode === 'slide' ? 'swipe' : 'tap',
    onChangeFlipMode: mode => app.setFlipMode(mode === 'swipe' ? 'slide' : 'tap'),
    glass: app.glassStyle, onChangeGlass: mode => app.setGlassStyle(mode),
    wallpaperBusy: wall.wallpaperBusy, wallpaperError: wall.wallpaperError,
    wallpaperUri: wall.wallpaperUri,
    onPickWallpaper: wall.onChooseWallpaper, onResetWallpaper: wall.onResetWallpaper,
    offlineStatusText: app.readerCache?.lastError || (total ? '已存 ' + app.readerCache.ready + ' / ' + total : '暂无可下载内容'),
    offlineBusy: app.readerCacheBusy, canCheck: app.readerCacheCanPrepare,
    onCheckOffline: () => {
      if (app.readerCacheBusy) app.cancelReaderCache();
      else if (app.readerCacheCanPrepare) void app.restartReaderDownload();
    },
    onClearOffline: () => {
      if (app.readerCacheBusy) return;
      Alert.alert('清除已下载的剧本', '清除后需重新下载才能离线阅读。', [
        { text: '取消', style: 'cancel' },
        { text: '清除', style: 'destructive', onPress: () => void app.clearReaderCache() },
      ]);
    },
    sharing, onExportLeaderboard: () => void share('md'), onExportData: () => void share('json'),
    factoryResetBusy: resetting,
    onFactoryReset: async () => {
      if (resetting) return;
      setResetting(true);
      try {
        await app.factoryResetLocalMemory();
        playSfx('done');
        setVisible(false);
      } finally {
        setResetting(false);
      }
    },
    onOpenMinigames:
      MINIGAMES_INGAME_ENTRY_ENABLED && miniGames
        ? () => miniGames.openMinigames()
        : undefined,
  };
  const takeoverModal: AdminTakeoverModalProps = {
    visible: takeoverVisible,
    onClose: () => setTakeoverVisible(false),
    onSubmit: async (pin) => {
      const result = await app.takeoverAdmin(pin);
      if (result.ok) {
        playSfx('done');
      }
      return result;
    },
  };
  return {
    devices, peers, settings, takeoverModal, address: app.serverAddress?.replace(/:\d+$/, ''),
    openSettings: () => { playSfx('tap'); setVisible(true); },
    openTakeover: () => { playSfx('tap'); setTakeoverVisible(true); },
    changePc: () => { playSfx('tap'); void app.disconnect(); },
  };
}
