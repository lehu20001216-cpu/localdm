import React, { useState } from 'react';
import { MINIGAMES_WAITING_ENTRY_ENABLED } from '../features/minigames/featureFlags';
import { useOptionalMiniGames } from '../features/minigames/host/MiniGameContext';
import type { TopBarProps } from '../v3/Lobby';
import { Devices } from '../v3/Devices';
import { Takeover } from '../v3/Takeover';
import { ReadingSettingsModal } from '../v2-pages/ReadingSettingsModal';
import { useAppState } from '../data/AppStateContext';
import { useTabletControls } from './useTabletControls';

/** 选本和等待两屏共用：顶栏、三个弹窗、小游戏入口。 */
export function useWaitingExtras() {
  const app = useAppState();
  const controls = useTabletControls();
  const games = useOptionalMiniGames();
  const [devices, setDevices] = useState(false);
  const onAdmin = app.isAdmin ? undefined : controls.openTakeover;
  const bar: TopBarProps = {
    onChangePc: controls.changePc, devices: controls.peers.length, onDevices: () => setDevices(true), onAdmin, onSettings: controls.openSettings,
  };
  return {
    app, controls, bar,
    onGames: MINIGAMES_WAITING_ENTRY_ENABLED && games ? () => games.openMinigames() : undefined,
    layers: <>
      <Devices visible={devices} devices={controls.devices} onClose={() => setDevices(false)}
        onTakeover={onAdmin && (() => { setDevices(false); onAdmin(); })} />
      <ReadingSettingsModal {...controls.settings} />
      <Takeover {...controls.takeoverModal} />
    </>,
  };
}
