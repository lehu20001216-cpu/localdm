import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { INK, MARK, PAPER, SONG, useV3 } from '../../../v3/theme';
import type { GameId } from '../types';

const SUDOKU = '53  7    6  195    98    6 8   6   34  8 3  17   2   6 6    28    419  5    8  79';
const MINES = [1, 0, 0, 2, 9, 1, 1, 1, 2, 9, 3, 1, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0, 0, 1, 2, 9, 1, 0, 0, 9, 2, 1, 1, 0, 0];
const PIECES = [['#e6d35a', 20], ['#7f9a8c', 4], ['#c9836a', 8], ['#8798ad', 2]] as const;
const CARDS = ['7', 'K', '3', '9'];
const chunk = <V,>(list: readonly V[], n: number) => Array.from({ length: list.length / n }, (_, i) => list.slice(i * n, i * n + n));

/** 大厅卡片上露出来的一角棋盘，只是画，点不动。 */
export function GameArt({ id }: { id: GameId }) {
  const { c } = useV3();
  const digit = (size: number, color: string) => ({ fontFamily: SONG, fontWeight: '600' as const, fontSize: size, lineHeight: size * 1.3, color });
  if (id === 'sudoku') return (
    <View style={{ borderWidth: 2, borderColor: c.fg }}>
      {chunk([...SUDOKU.padEnd(81)], 9).map((row, r) => (
        <View key={r} style={styles.row}>
          {row.map((v, k) => {
            const now = r === 4 && k === 4;
            return (
              <View key={k} style={[styles.center, { width: 22, height: 22, borderColor: c.ln2, borderRightWidth: k === 8 ? 0 : k % 3 === 2 ? 2 : 1, borderBottomWidth: r === 8 ? 0 : r % 3 === 2 ? 2 : 1 },
                k % 3 === 2 && { borderRightColor: c.fg }, r % 3 === 2 && { borderBottomColor: c.fg }, now && { backgroundColor: MARK }]}>
                <Text style={digit(13, now ? INK : c.fg)}>{now ? '5' : v.trim()}</Text>
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
  if (id === 'minesweeper') return (
    <View style={{ gap: 4 }}>
      {chunk(MINES, 6).map((row, r) => (
        <View key={r} style={[styles.row, { gap: 4 }]}>
          {row.map((n, k) => (
            <View key={k} style={[styles.center, { width: 32, height: 32, borderRadius: 7, backgroundColor: n === 9 ? c.fg : c.ln }]}>
              {n > 0 && n < 9 && <Text style={digit(16, c.fg)}>{n}</Text>}
            </View>
          ))}
        </View>
      ))}
    </View>
  );
  if (id === 'match3') return (
    <View style={{ gap: 6 }}>
      {chunk(Array.from({ length: 25 }, (_, k) => PIECES[(k * 7 + k % 3) % 4]!), 5).map((row, r) => (
        <View key={r} style={[styles.row, { gap: 6 }]}>
          {row.map(([color, radius], k) => <View key={k} style={{ width: 40, height: 40, borderRadius: radius, backgroundColor: color }} />)}
        </View>
      ))}
    </View>
  );
  if (id === 'spider') return (
    <View style={[styles.row, { gap: 12, alignItems: 'flex-start' }]}>
      {CARDS.map((face, k) => (
        <View key={face} style={{ width: 48, height: 104 + k * 18 }}>
          {Array.from({ length: 3 + k }, (_, j) => (
            <View key={j} style={[styles.card, { top: j * 18, borderColor: c.sf, backgroundColor: j === 2 + k ? PAPER : '#7f9a8c' }]}>
              {j === 2 + k && <Text style={digit(16, INK)}>{face}</Text>}
            </View>
          ))}
        </View>
      ))}
    </View>
  );
  return null;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row' },
  center: { alignItems: 'center', justifyContent: 'center' },
  card: { position: 'absolute', left: 0, width: 48, height: 68, borderRadius: 7, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 3 },
});
