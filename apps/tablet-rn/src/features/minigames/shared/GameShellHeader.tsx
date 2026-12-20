import React, { createContext, useContext, useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import { Icon, IconButton, V2Pressable } from '../../../v2/primitives';
import { SONG, mix, useV2 } from '../../../v2/theme';
import { formatElapsedTime } from '../host/timer';
import type { MinigameThemeMode } from '../types';

export interface MinigameElapsedStore {
  getSnapshot: () => number;
  subscribe: (listener: () => void) => () => void;
}

export const MinigameElapsedContext = createContext<MinigameElapsedStore | null>(null);

const noopSubscribe = () => () => {};

export const MinigameElapsedText = React.memo(function MinigameElapsedText({
  fallbackElapsedMs,
  testID,
  style,
}: {
  fallbackElapsedMs: number;
  testID?: string;
  style?: StyleProp<TextStyle>;
}) {
  const store = useContext(MinigameElapsedContext);
  const subscribedMs = useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.getSnapshot : () => fallbackElapsedMs,
    store ? store.getSnapshot : () => fallbackElapsedMs,
  );
  const effectiveElapsedMs = store ? subscribedMs : fallbackElapsedMs;
  return (
    <Text testID={testID} style={style}>
      {formatElapsedTime(effectiveElapsedMs)}
    </Text>
  );
});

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

/**
 * 小游戏页顶栏（补稿第 6 节）：
 * 左侧游戏名，右侧关闭图标；不加说明文字；配色使用主题变量（底色、金色强调、细线）。
 * 暂停/继续、重开、返回大厅、玩法说明收进「更多」菜单，保证现有功能不丢失。
 */
export function GameShellHeader({
  title,
  theme: _theme,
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
  const { c, dark, dt } = useV2();
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const dangerInk = dark ? '#f0a08c' : '#a63621';

  return (
    <View
      style={[
        styles.header,
        {
          paddingTop: Math.max(12, dt + 6),
          backgroundColor: c.bg,
          borderBottomColor: c.hair,
        },
      ]}
    >
      <Text
        accessibilityRole="header"
        style={[styles.title, { color: c.ink }]}
        numberOfLines={1}
      >
        {title}
      </Text>

      <View style={styles.right}>
        <MinigameElapsedText
          testID="minigame-header-timer"
          fallbackElapsedMs={elapsedMs}
          style={[styles.timerText, { color: paused ? c.acc : c.ink3 }]}
        />

        <IconButton
          testID="minigame-header-more-btn"
          icon="more"
          label="更多"
          size={20}
          on={menuOpen}
          onPress={() => {
            setConfirmReset(false);
            setMenuOpen((prev) => !prev);
          }}
        />

        <IconButton
          testID="minigame-header-main-btn"
          icon="x"
          label="关闭"
          size={20}
          onPress={onReturnToMain}
        />
      </View>

      {menuOpen ? (
        <View
          testID="minigame-header-menu"
          style={[
            styles.menu,
            {
              top: Math.max(58, dt + 52),
              backgroundColor: mix(c.pop, 0.96),
              borderColor: c.hair,
            },
          ]}
        >
          <V2Pressable
            testID="minigame-header-lobby-btn"
            accessibilityRole="button"
            accessibilityLabel="返回小游戏列表"
            onPress={() => {
              setMenuOpen(false);
              onExitToLobby();
            }}
            style={styles.menuItem}
          >
            <Text style={[styles.menuText, { color: c.ink }]}>换个游戏</Text>
          </V2Pressable>

          {onTogglePause ? (
            <V2Pressable
              testID="minigame-header-pause-btn"
              accessibilityRole="button"
              accessibilityLabel={paused ? '继续游戏' : '暂停游戏'}
              accessibilityState={{ disabled: !canPause }}
              disabled={!canPause}
              onPress={() => {
                setMenuOpen(false);
                onTogglePause();
              }}
              style={styles.menuItem}
            >
              <Text style={[styles.menuText, { color: paused ? c.acc : c.ink }]}>
                {paused ? '继续' : '暂停'}
              </Text>
            </V2Pressable>
          ) : null}

          {onOpenHelp ? (
            <V2Pressable
              testID="minigame-header-help-btn"
              accessibilityRole="button"
              accessibilityLabel="玩法说明"
              onPress={() => {
                setMenuOpen(false);
                onOpenHelp();
              }}
              style={styles.menuItem}
            >
              <Text style={[styles.menuText, { color: c.ink }]}>玩法说明</Text>
            </V2Pressable>
          ) : null}

          {confirmReset ? (
            <View style={[styles.confirmRow, { borderTopColor: c.hair }]}>
              <Pressable
                testID="minigame-header-reset-confirm-btn"
                accessibilityRole="button"
                accessibilityLabel="确认重开"
                onPress={() => {
                  setConfirmReset(false);
                  setMenuOpen(false);
                  onResetGame();
                }}
                style={styles.menuItem}
              >
                <Text style={[styles.menuText, { color: dangerInk }]}>确认重开</Text>
              </Pressable>
              <Pressable
                testID="minigame-header-reset-cancel-btn"
                accessibilityRole="button"
                accessibilityLabel="取消重开"
                onPress={() => setConfirmReset(false)}
                style={styles.menuItem}
              >
                <Text style={[styles.menuText, { color: c.ink3 }]}>取消</Text>
              </Pressable>
            </View>
          ) : (
            <V2Pressable
              testID="minigame-header-reset-btn"
              accessibilityRole="button"
              accessibilityLabel="重开"
              onPress={() => {
                if (requireResetConfirm) {
                  setConfirmReset(true);
                } else {
                  setMenuOpen(false);
                  onResetGame();
                }
              }}
              style={styles.menuItem}
            >
              <Text style={[styles.menuText, { color: c.ink }]}>重开</Text>
            </V2Pressable>
          )}
        </View>
      ) : null}

      {/* 无障碍保留关闭图标标识 */}
      <View pointerEvents="none" style={styles.hiddenIconRef}>
        <Icon name="x" size={1} color="transparent" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    position: 'relative',
    zIndex: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
  title: {
    fontFamily: SONG,
    fontSize: 22,
    fontWeight: '600',
    letterSpacing: 0.4,
    flexShrink: 1,
  },
  right: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  timerText: {
    fontFamily: SONG,
    fontSize: 15,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
    paddingRight: 4,
  },
  menu: {
    position: 'absolute',
    right: 24,
    minWidth: 148,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 6,
    paddingHorizontal: 6,
    zIndex: 30,
  },
  menuItem: {
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 10,
    justifyContent: 'center',
  },
  menuText: {
    fontFamily: SONG,
    fontSize: 15,
    fontWeight: '500',
  },
  confirmRow: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    marginTop: 4,
    paddingTop: 4,
  },
  hiddenIconRef: {
    position: 'absolute',
    width: 0,
    height: 0,
    overflow: 'hidden',
  },
});
