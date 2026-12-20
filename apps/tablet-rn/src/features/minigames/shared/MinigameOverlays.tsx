import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useAndroidBack } from '../../../components/androidSystemUi';
import { V2_LAYERS } from '../../../v2/layers';
import { safeHaptics } from '../host/safeHaptics';
import type { MinigamePalette } from './palette';

export interface UseMinigameOverlaysOptions {
  paused: boolean;
  canPause: boolean;
  onSetTimerPaused?: (paused: boolean) => void;
}

export interface UseMinigameOverlaysResult {
  manualPaused: boolean;
  setManualPaused: React.Dispatch<React.SetStateAction<boolean>>;
  isEffectivePaused: boolean;
  helpOpen: boolean;
  setHelpOpen: React.Dispatch<React.SetStateAction<boolean>>;
  handleTogglePause: () => void;
  openHelp: () => void;
  closeHelp: () => void;
}

export function useMinigameOverlays({
  paused,
  canPause,
  onSetTimerPaused,
}: UseMinigameOverlaysOptions): UseMinigameOverlaysResult {
  const [manualPaused, setManualPaused] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  const isEffectivePaused = paused || manualPaused;

  useEffect(() => {
    const shouldPauseTimer = !canPause || manualPaused;
    onSetTimerPaused?.(shouldPauseTimer);
  }, [canPause, manualPaused, onSetTimerPaused]);

  useAndroidBack(V2_LAYERS.minigameBanner, helpOpen, () => {
    setHelpOpen(false);
    return true;
  });

  const handleTogglePause = useCallback(() => {
    if (!canPause) return;
    setManualPaused((prev) => !prev);
    safeHaptics('selection');
  }, [canPause]);

  const openHelp = useCallback(() => {
    setHelpOpen(true);
  }, []);

  const closeHelp = useCallback(() => {
    setHelpOpen(false);
  }, []);

  return {
    manualPaused,
    setManualPaused,
    isEffectivePaused,
    helpOpen,
    setHelpOpen,
    handleTogglePause,
    openHelp,
    closeHelp,
  };
}

export interface MinigamePauseOverlayProps {
  visible: boolean;
  manualPaused: boolean;
  palette: MinigamePalette;
  testIDPrefix: string;
  body: string;
  onResume: () => void;
}

export function MinigamePauseOverlay({
  visible,
  manualPaused,
  palette,
  testIDPrefix,
  body,
  onResume,
}: MinigamePauseOverlayProps) {
  if (!visible) return null;
  return (
    <View
      testID={`${testIDPrefix}-pause-overlay`}
      style={[styles.overlayBackdrop, { backgroundColor: palette.scrim }]}
    >
      <View
        style={[
          styles.modalCard,
          styles.pauseCard,
          { backgroundColor: palette.surface, borderColor: palette.cardBorder },
        ]}
      >
        <Text style={[styles.modalTitle, styles.centeredText, { color: palette.ink }]}>
          游戏已暂停
        </Text>
        <Text style={[styles.modalBody, styles.centeredText, { color: palette.inkMuted }]}>
          {body}
        </Text>
        {manualPaused ? (
          <Pressable
            testID={`${testIDPrefix}-resume-btn`}
            accessibilityRole="button"
            onPress={onResume}
            style={[styles.primaryBtn, styles.pauseBtn, { backgroundColor: palette.accent }]}
          >
            <Text style={[styles.primaryBtnText, { color: palette.onAccent }]}>继续游戏</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

export interface MinigameHelpModalProps {
  visible: boolean;
  palette: MinigamePalette;
  testIDPrefix: string;
  title: string;
  body: string;
  onClose: () => void;
}

export function MinigameHelpModal({
  visible,
  palette,
  testIDPrefix,
  title,
  body,
  onClose,
}: MinigameHelpModalProps) {
  if (!visible) return null;
  return (
    <View
      testID={`${testIDPrefix}-help-modal`}
      style={[styles.overlayBackdrop, styles.helpBackdropLayer, { backgroundColor: palette.scrim }]}
    >
      <View
        style={[
          styles.modalCard,
          styles.helpCard,
          { backgroundColor: palette.surface, borderColor: palette.cardBorder },
        ]}
      >
        <Text style={[styles.modalTitle, styles.centeredText, { color: palette.ink }]}>
          {title}
        </Text>
        <Text style={[styles.modalBody, { color: palette.inkMuted }]}>{body}</Text>
        <Pressable
          testID={`${testIDPrefix}-help-close-btn`}
          accessibilityRole="button"
          onPress={onClose}
          style={[styles.primaryBtn, { backgroundColor: palette.accent }]}
        >
          <Text style={[styles.primaryBtnText, { color: palette.onAccent }]}>知道了</Text>
        </Pressable>
      </View>
    </View>
  );
}

export interface MinigameOverlaysProps {
  pause?: MinigamePauseOverlayProps;
  help?: MinigameHelpModalProps;
}

export function MinigameOverlays({ pause, help }: MinigameOverlaysProps) {
  return (
    <>
      {pause ? <MinigamePauseOverlay {...pause} /> : null}
      {help ? <MinigameHelpModal {...help} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  overlayBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  helpBackdropLayer: {
    zIndex: V2_LAYERS.minigameBanner,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 18,
    borderWidth: 1,
    padding: 20,
    gap: 12,
  },
  pauseCard: {
    alignItems: 'center',
  },
  helpCard: {
    maxWidth: 520,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  modalBody: {
    fontSize: 13,
    lineHeight: 22,
  },
  centeredText: {
    textAlign: 'center',
  },
  primaryBtn: {
    minHeight: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  pauseBtn: {
    alignSelf: 'stretch',
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
});
