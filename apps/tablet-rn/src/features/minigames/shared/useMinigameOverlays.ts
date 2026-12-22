import { useCallback, useEffect, useState } from 'react';
import { useAndroidBack } from '../../../components/androidSystemUi';
import { V2_LAYERS } from '../../../v2/layers';
import { safeHaptics } from '../host/safeHaptics';

export interface UseMinigameOverlaysOptions {
  paused: boolean;
  canPause: boolean;
  onSetTimerPaused?: (paused: boolean) => void;
}

/** 一局里的暂停、更多菜单和玩法说明。 */
export function useMinigameOverlays({ paused, canPause, onSetTimerPaused }: UseMinigameOverlaysOptions) {
  const [manualPaused, setManualPaused] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    onSetTimerPaused?.(!canPause || manualPaused);
  }, [canPause, manualPaused, onSetTimerPaused]);

  useAndroidBack(V2_LAYERS.minigameBanner, menuOpen, () => { setMenuOpen(false); return true; });
  useAndroidBack(V2_LAYERS.minigameBanner, helpOpen, () => { setHelpOpen(false); return true; });

  const togglePause = useCallback(() => {
    if (!canPause) return;
    setManualPaused(prev => !prev);
    safeHaptics('selection');
  }, [canPause]);

  return { canPause, manualPaused, setManualPaused, isEffectivePaused: paused || manualPaused, togglePause, menuOpen, setMenuOpen, helpOpen, setHelpOpen };
}

export type MinigameOverlays = ReturnType<typeof useMinigameOverlays>;
