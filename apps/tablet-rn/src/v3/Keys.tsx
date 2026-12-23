import React, { useEffect, useRef } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Icon, T, Tap } from './kit';
import { useV3 } from './theme';

export interface KeysProps { value: string; max: number; onChange: (value: string) => void; disabled?: boolean; color: string; width?: number; s?: number; testID: string }

/** 数字键盘，房间码和接管码共用。接了键盘的平板和网页上，直接敲也行。 */
export function Keys(p: KeysProps) {
  const { c } = useV3(), { s = 1, width = 104 * s } = p;
  const key = (k: string) => {
    if (p.disabled) return;
    if (k === 'del') p.onChange(p.value.slice(0, -1));
    else if (p.value.length < p.max) p.onChange(p.value + k);
  };
  const latest = useRef(key);
  useEffect(() => { latest.current = key; });
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const down = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement | null)?.tagName === 'INPUT') return;
      if (/^\d$/.test(e.key)) latest.current(e.key);
      else if (e.key === 'Backspace') latest.current('del');
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, []);
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 * s, width: Math.ceil(width * 3 + 24 * s) + 1 }}>
      {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'].map((k, i) => k ? (
        <Tap key={i} testID={`${p.testID}-key-${k}`} accessibilityLabel={k === 'del' ? '删掉一位' : k} disabled={p.disabled} onPress={() => key(k)}
          style={[styles.key, { width, height: 76 * s, backgroundColor: p.color }]}>
          {k === 'del' ? <Icon name="del" color={c.fg} /> : <T size={30 * s} style={{ fontWeight: '600' }}>{k}</T>}
        </Tap>
      ) : <View key={i} style={{ width }} />)}
    </View>
  );
}

const styles = StyleSheet.create({ key: { borderRadius: 18, alignItems: 'center', justifyContent: 'center' } });
