import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconButton, T, Tap, TextTap } from '../../../v3/kit';
import { INK, MARK, useV3 } from '../../../v3/theme';
import { minigameStorage } from '../host/storage';
import { getRegisteredGames } from '../registry';
import type { GameId } from '../types';
import { GameArt } from './GameArt';
import { ThirdPartyNoticesModal } from './ThirdPartyNoticesModal';

export interface MiniGameLobbyProps {
  roomId: string;
  /** 已经开本了：标题和底下那句话不再说等人 */
  inGame: boolean;
  unreadTalk: number;
  isGameTripped: (gameId: GameId) => boolean;
  onSelectGame: (gameId: GameId) => void;
  onClose: () => void;
}

/** 每个游戏玩到哪了，从存档里读；没玩过就不写。 */
function useNotes(roomId: string) {
  const [notes, setNotes] = useState<Partial<Record<GameId, string | null>>>({});
  useEffect(() => {
    let gone = false;
    void Promise.all(getRegisteredGames().filter(g => g.note).map(async g => {
      const save = await minigameStorage.loadGameSave(roomId, g.meta.id, g.validateState);
      return [g.meta.id, save && g.note!(save.state)] as const;
    })).then(all => { if (!gone) setNotes(Object.fromEntries(all)); });
    return () => { gone = true; };
  }, [roomId]);
  return notes;
}

export function MiniGameLobby({ roomId, inGame, unreadTalk, isGameTripped, onSelectGame, onClose }: MiniGameLobbyProps) {
  const { c, w, tall } = useV3();
  const { top } = useSafeAreaInsets();
  const [noticesOpen, setNoticesOpen] = useState(false);
  const notes = useNotes(roomId);
  const games = getRegisteredGames();
  const cols = w < 560 ? 1 : tall || w < 960 ? 2 : 4;
  const pad = w < 600 ? 20 : w < 1100 ? 40 : 66;
  const playable = games.filter(g => !g.meta.devOnly);
  const rows = Array.from({ length: Math.ceil(playable.length / cols) }, (_, r) => playable.slice(r * cols, r * cols + cols));

  return (
    <View testID="minigame-lobby" style={{ flex: 1, backgroundColor: c.bg }}>
      <View testID="minigame-return-bar" style={[styles.row, { paddingTop: top + (w < 600 ? 20 : 54), paddingLeft: pad, paddingRight: Math.max(14, pad - 40) }]}>
        <T song bold size={w < 600 ? 28 : 42} lines={1} style={{ flex: 1, lineHeight: w < 600 ? 40 : 58 }}>{inGame ? '歇会儿，玩一把' : '人还没齐，玩一把'}</T>
        {unreadTalk > 0 && (
          <View testID="minigame-unread-talk-badge" style={[styles.badge, { backgroundColor: MARK }]}>
            <T bold size={14} style={{ color: INK }}>{unreadTalk > 99 ? '99+' : unreadTalk}</T>
          </View>
        )}
        <IconButton testID="minigame-return-main-btn" icon="x" label={unreadTalk > 0 ? `关闭，有 ${unreadTalk} 条未读公聊` : '关闭'} onPress={onClose} />
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, gap: 20, paddingHorizontal: pad, paddingTop: 34, paddingBottom: 18 }}>
        {rows.map(row => (
          <View key={row[0]!.meta.id} style={{ flexDirection: 'row', flexGrow: 1, gap: 20 }}>
            {row.map(({ meta }) => {
              const tripped = isGameTripped(meta.id);
              return (
                <Tap key={meta.id} testID={`minigame-card-${meta.id}`} disabled={tripped} onPress={() => onSelectGame(meta.id)}
                  accessibilityLabel={tripped ? `${meta.title}，出了几次错，这局先不开` : [meta.title, notes[meta.id]].filter(Boolean).join('，')}
                  style={[styles.card, { backgroundColor: c.sf }]}>
                  <View pointerEvents="none" style={styles.art}><GameArt id={meta.id} /></View>
                  <View style={{ flex: 1 }} />
                  <T song bold size={28} style={{ lineHeight: 38 }}>{meta.title}</T>
                  <T dim={2} style={{ marginTop: 6, minHeight: 23 }}>{tripped ? '出了几次错，这局先不开' : notes[meta.id] ?? ''}</T>
                </Tap>
              );
            })}
          </View>
        ))}
      </ScrollView>

      <View style={[styles.row, { gap: 8, paddingHorizontal: pad, paddingBottom: 24 }]}>
        <T size={17} dim={2} style={{ flex: 1 }}>{inGame ? '有事会在上面提醒你' : '开本了会自动叫你回来'}</T>
        {games.filter(g => g.meta.devOnly).map(({ meta }) => (
          <TextTap key={meta.id} testID={`minigame-card-${meta.id}`} label="故障演练" dim={3} size={15} disabled={isGameTripped(meta.id)} onPress={() => onSelectGame(meta.id)} />
        ))}
        <TextTap testID="minigame-lobby-notices-btn" label="第三方声明" dim={3} size={15} onPress={() => setNoticesOpen(true)} />
      </View>

      <ThirdPartyNoticesModal visible={noticesOpen} onClose={() => setNoticesOpen(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  badge: { minWidth: 28, height: 28, borderRadius: 14, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' },
  card: { flex: 1, minHeight: 340, borderRadius: 24, alignItems: 'center', paddingTop: 44, paddingBottom: 30, paddingHorizontal: 12, overflow: 'hidden' },
  art: { height: 240, alignItems: 'center', justifyContent: 'center' },
});
