import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { COMING_SOON_GAMES, getRegisteredGames } from '../registry';
import { getMinigamePalette } from '../shared/palette';
import type { GameId, MinigameThemeMode } from '../types';
import { ThirdPartyNoticesModal } from './ThirdPartyNoticesModal';

export interface MiniGameLobbyProps {
  theme: MinigameThemeMode;
  isGameTripped: (gameId: GameId) => boolean;
  onSelectGame: (gameId: GameId) => void;
  onClose: () => void;
}

export function MiniGameLobby({
  theme,
  isGameTripped,
  onSelectGame,
  onClose,
}: MiniGameLobbyProps) {
  const p = getMinigamePalette(theme);
  const { width: viewportWidth } = useWindowDimensions();
  const isTwoColumn = viewportWidth >= 600;
  const [noticesOpen, setNoticesOpen] = useState(false);
  const playableGames = getRegisteredGames();

  return (
    <View testID="minigame-lobby" style={[styles.root, { backgroundColor: p.bg }]}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.hero}>
          <View style={styles.heroText}>
            <Text style={[styles.title, { color: p.ink }]}>小游戏角</Text>
            <Text style={[styles.subtitle, { color: p.inkMuted }]}>
              候场或等待他人思考时可随时放松；主局进度与连接保持在线，重要动态会第一时间提醒。
            </Text>
          </View>
          <Pressable
            testID="minigame-lobby-notices-btn"
            accessibilityRole="button"
            accessibilityLabel="关于与第三方声明"
            onPress={() => setNoticesOpen(true)}
            style={[styles.secondaryBtn, { backgroundColor: p.surfaceElevated, borderColor: p.cardBorder }]}
          >
            <Text style={[styles.secondaryBtnText, { color: p.inkMuted }]}>关于 / 第三方声明</Text>
          </Pressable>
        </View>

        {playableGames.length > 0 ? (
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: p.ink }]}>当前可用</Text>
            <View style={styles.grid}>
              {playableGames.map((game) => {
                const tripped = isGameTripped(game.meta.id);
                return (
                  <Pressable
                    key={game.meta.id}
                    testID={`minigame-card-${game.meta.id}`}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: tripped }}
                    accessibilityLabel={tripped ? `${game.meta.title}（本局已熔断禁用）` : `打开 ${game.meta.title}`}
                    disabled={tripped}
                    onPress={() => onSelectGame(game.meta.id)}
                    style={[
                      styles.card,
                      isTwoColumn ? styles.cardTwoCol : styles.cardSingleCol,
                      {
                        backgroundColor: p.surface,
                        borderColor: tripped ? p.danger : p.cardBorder,
                        opacity: tripped ? 0.68 : 1,
                      },
                    ]}
                  >
                    <View style={styles.cardHeader}>
                      <Text style={[styles.cardTitle, { color: p.ink }]}>{game.meta.title}</Text>
                      {game.meta.badge ? (
                        <View style={[styles.badge, { backgroundColor: p.accentSoft }]}>
                          <Text style={[styles.badgeText, { color: p.accent }]}>{game.meta.badge}</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={[styles.cardSubtitle, { color: p.inkMuted }]}>
                      {tripped ? '本局内连续异常已自动停用，请稍后重试或返回主局。' : game.meta.subtitle}
                    </Text>
                    <Text style={[styles.cardCta, { color: tripped ? p.danger : p.accent }]}>
                      {tripped ? '已熔断禁用' : game.meta.devOnly ? '进入演练 →' : '开始游玩 →'}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : (
          <View style={[styles.emptyBox, { backgroundColor: p.surface, borderColor: p.cardBorder }]}>
            <Text style={[styles.emptyTitle, { color: p.ink }]}>经典小游戏即将上线</Text>
            <Text style={[styles.emptyDesc, { color: p.inkMuted }]}>
              扫雷、数独、消消乐与蜘蛛纸牌正在陆续接入中，敬请期待。
            </Text>
          </View>
        )}

        {COMING_SOON_GAMES.length > 0 ? (
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: p.inkMuted }]}>即将上线（敬请期待）</Text>
            <View style={styles.grid}>
              {COMING_SOON_GAMES.map((meta) => (
                <View
                  key={meta.id}
                  testID={`minigame-coming-soon-${meta.id}`}
                  style={[
                    styles.card,
                    isTwoColumn ? styles.cardTwoCol : styles.cardSingleCol,
                    {
                      backgroundColor: p.surface,
                      borderColor: p.cardBorder,
                      opacity: 0.72,
                    },
                  ]}
                >
                  <View style={styles.cardHeader}>
                    <Text style={[styles.cardTitle, { color: p.ink }]}>{meta.title}</Text>
                    <View style={[styles.badge, { backgroundColor: p.badgeBg }]}>
                      <Text style={[styles.badgeText, { color: p.badgeInk }]}>敬请期待</Text>
                    </View>
                  </View>
                  <Text style={[styles.cardSubtitle, { color: p.inkSubtle }]}>{meta.subtitle}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        <View style={styles.footer}>
          <Pressable
            testID="minigame-lobby-close-btn"
            accessibilityRole="button"
            accessibilityLabel="收起小游戏角"
            onPress={onClose}
            style={[styles.secondaryBtn, { backgroundColor: p.surfaceElevated, borderColor: p.cardBorder }]}
          >
            <Text style={[styles.secondaryBtnText, { color: p.ink }]}>收起小游戏角</Text>
          </Pressable>
        </View>
      </ScrollView>

      <ThirdPartyNoticesModal
        visible={noticesOpen}
        theme={theme}
        onClose={() => setNoticesOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scrollContent: {
    padding: 24,
    gap: 24,
    maxWidth: 960,
    width: '100%',
    alignSelf: 'center',
  },
  hero: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 16,
    flexWrap: 'wrap',
  },
  heroText: {
    flex: 1,
    minWidth: 240,
    gap: 6,
  },
  title: {
    fontSize: 26,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 14,
    lineHeight: 22,
  },
  section: {
    gap: 12,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 14,
    columnGap: 14,
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 18,
    gap: 10,
  },
  cardTwoCol: {
    width: '48.5%',
  },
  cardSingleCol: {
    width: '100%',
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  cardSubtitle: {
    fontSize: 13,
    lineHeight: 20,
  },
  cardCta: {
    fontSize: 13,
    fontWeight: '600',
    marginTop: 4,
  },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  emptyBox: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 20,
    gap: 6,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  emptyDesc: {
    fontSize: 13,
    lineHeight: 20,
  },
  secondaryBtn: {
    minHeight: 40,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  footer: {
    alignItems: 'flex-start',
    paddingTop: 4,
  },
});
