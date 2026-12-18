import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatElapsedTime } from '../host/timer';
import { getMinigamePalette } from './palette';
import type { MinigameThemeMode } from '../types';

export interface GameShellHeaderProps {
  title: string;
  theme: MinigameThemeMode;
  elapsedMs: number;
  paused: boolean;
  /** 默认 true（始终二次确认）；传入 false 时点击重开直接触发（如尚未开局或已结束）。 */
  requireResetConfirm?: boolean;
  canPause?: boolean;
  onTogglePause?: () => void;
  onOpenHelp?: () => void;
  onExitToLobby: () => void;
  onResetGame: () => void;
  onReturnToMain: () => void;
}

export function GameShellHeader({
  title,
  theme,
  elapsedMs,
  paused,
  requireResetConfirm = true,
  canPause = true,
  onTogglePause,
  onOpenHelp,
  onExitToLobby,
  onResetGame,
  onReturnToMain,
}: GameShellHeaderProps) {
  const p = getMinigamePalette(theme);
  const [confirmReset, setConfirmReset] = useState(false);

  return (
    <View style={[styles.header, { backgroundColor: p.surface, borderBottomColor: p.cardBorder }]}>
      <View style={styles.left}>
        <Pressable
          testID="minigame-header-lobby-btn"
          accessibilityRole="button"
          accessibilityLabel="返回小游戏大厅"
          onPress={onExitToLobby}
          style={[styles.btn, { backgroundColor: p.surfaceElevated, borderColor: p.cardBorder }]}
        >
          <Text style={[styles.btnText, { color: p.ink }]}>返回大厅</Text>
        </Pressable>
        <Text style={[styles.title, { color: p.ink }]} numberOfLines={1}>
          {title}
        </Text>
      </View>

      <View style={styles.right}>
        <View style={[styles.timerPill, { backgroundColor: p.badgeBg }]}>
          <Text testID="minigame-header-timer" style={[styles.timerText, { color: p.badgeInk }]}>
            {paused ? `已暂停 · ${formatElapsedTime(elapsedMs)}` : formatElapsedTime(elapsedMs)}
          </Text>
        </View>

        {onTogglePause ? (
          <Pressable
            testID="minigame-header-pause-btn"
            accessibilityRole="button"
            accessibilityLabel={paused ? '继续游戏' : '暂停游戏'}
            accessibilityState={{ disabled: !canPause }}
            disabled={!canPause}
            onPress={onTogglePause}
            style={[
              styles.btn,
              {
                backgroundColor: paused ? p.accentSoft : p.surfaceElevated,
                borderColor: paused ? p.accent : p.cardBorder,
                opacity: canPause ? 1 : 0.5,
              },
            ]}
          >
            <Text style={[styles.btnText, { color: paused ? p.accent : p.ink }]}>
              {paused ? '继续' : '暂停'}
            </Text>
          </Pressable>
        ) : null}

        {onOpenHelp ? (
          <Pressable
            testID="minigame-header-help-btn"
            accessibilityRole="button"
            accessibilityLabel="玩法说明"
            onPress={onOpenHelp}
            style={[styles.btn, { backgroundColor: p.surfaceElevated, borderColor: p.cardBorder }]}
          >
            <Text style={[styles.btnText, { color: p.ink }]}>玩法说明</Text>
          </Pressable>
        ) : null}

        {confirmReset ? (
          <View style={styles.confirmRow}>
            <Pressable
              testID="minigame-header-reset-confirm-btn"
              accessibilityRole="button"
              accessibilityLabel="确认重置本局"
              onPress={() => {
                setConfirmReset(false);
                onResetGame();
              }}
              style={[styles.btn, { backgroundColor: p.danger, borderColor: p.danger }]}
            >
              <Text style={[styles.btnText, { color: '#FFFFFF' }]}>确认重开</Text>
            </Pressable>
            <Pressable
              testID="minigame-header-reset-cancel-btn"
              accessibilityRole="button"
              accessibilityLabel="取消重置"
              onPress={() => setConfirmReset(false)}
              style={[styles.btn, { backgroundColor: p.surfaceElevated, borderColor: p.cardBorder }]}
            >
              <Text style={[styles.btnText, { color: p.inkMuted }]}>取消</Text>
            </Pressable>
          </View>
        ) : (
          <Pressable
            testID="minigame-header-reset-btn"
            accessibilityRole="button"
            accessibilityLabel="重置本局"
            onPress={() => {
              if (requireResetConfirm) {
                setConfirmReset(true);
              } else {
                onResetGame();
              }
            }}
            style={[styles.btn, { backgroundColor: p.surfaceElevated, borderColor: p.cardBorder }]}
          >
            <Text style={[styles.btnText, { color: p.ink }]}>重开</Text>
          </Pressable>
        )}

        <Pressable
          testID="minigame-header-main-btn"
          accessibilityRole="button"
          accessibilityLabel="返回主游戏"
          onPress={onReturnToMain}
          style={[styles.btn, { backgroundColor: p.accent, borderColor: p.accent }]}
        >
          <Text style={[styles.btnText, { color: p.onAccent }]}>返回主局</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    gap: 12,
    flexWrap: 'wrap',
  },
  left: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexShrink: 1,
  },
  right: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
  },
  timerPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  timerText: {
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  confirmRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  btn: {
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnText: {
    fontSize: 13,
    fontWeight: '600',
  },
});
