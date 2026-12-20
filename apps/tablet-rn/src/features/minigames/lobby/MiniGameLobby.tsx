import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SONG, useV2 } from '../../../v2/theme';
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
  onClose: _onClose,
}: MiniGameLobbyProps) {
  const p = getMinigamePalette(theme);
  const { c } = useV2();
  const { width: viewportWidth } = useWindowDimensions();
  const isTwoColumn = viewportWidth >= 600;
  const [noticesOpen, setNoticesOpen] = useState(false);
  const playableGames = getRegisteredGames();

  return (
    <View testID="minigame-lobby" style={[styles.root, { backgroundColor: c.bg }]}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        {playableGames.length > 0 ? (
          <View style={styles.section}>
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
                        backgroundColor: c.pop,
                        borderColor: tripped ? p.danger : c.hair,
                        opacity: tripped ? 0.68 : 1,
                      },
                    ]}
                  >
                    <View style={styles.cardHeader}>
                      <Text style={[styles.cardTitle, { color: c.ink, fontFamily: SONG }]}>{game.meta.title}</Text>
                      {game.meta.badge ? (
                        <View style={[styles.badge, { backgroundColor: c.soft }]}>
                          <Text style={[styles.badgeText, { color: c.acc }]}>{game.meta.badge}</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={[styles.cardCta, { color: tripped ? p.danger : c.acc, fontFamily: SONG }]}>
                      {tripped ? '已熔断禁用' : game.meta.devOnly ? '演练' : '开始'}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}

        {COMING_SOON_GAMES.length > 0 ? (
          <View style={styles.section}>
            <View style={styles.grid}>
              {COMING_SOON_GAMES.map((meta) => (
                <View
                  key={meta.id}
                  testID={`minigame-coming-soon-${meta.id}`}
                  style={[
                    styles.card,
                    isTwoColumn ? styles.cardTwoCol : styles.cardSingleCol,
                    {
                      backgroundColor: c.pop,
                      borderColor: c.hair,
                      opacity: 0.6,
                    },
                  ]}
                >
                  <View style={styles.cardHeader}>
                    <Text style={[styles.cardTitle, { color: c.ink, fontFamily: SONG }]}>{meta.title}</Text>
                  </View>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        <View style={styles.footer}>
          <Pressable
            testID="minigame-lobby-notices-btn"
            accessibilityRole="button"
            accessibilityLabel="关于与第三方声明"
            onPress={() => setNoticesOpen(true)}
            style={styles.textFooterBtn}
          >
            <Text style={[styles.secondaryBtnText, { color: c.ink3, fontFamily: SONG }]}>第三方声明</Text>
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
  textFooterBtn: {
    minHeight: 40,
    paddingHorizontal: 8,
    justifyContent: 'center',
  },
});
