import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import type { AdminTakeoverResult } from '../data/api';
import { LiveStatusRegion } from '../v2/kit';
import { Dialog, Mark, T, TextTap } from './kit';
import { Keys } from './Keys';
import { MARK, useV3 } from './theme';

const LENGTH = 6;
export interface TakeoverProps { visible: boolean; onClose: () => void; onSubmit: (pin: string) => Promise<AdminTakeoverResult> }

/** 接管管理员（t45）：六位输满自动去试，不对就清空重来。 */
export function Takeover(p: TakeoverProps) { return p.visible ? <Pad {...p} /> : null; }

function Pad({ onClose, onSubmit }: TakeoverProps) {
  const { c, w, h, tall } = useV3();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true), sending = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const type = async (next: string) => {
    if (sending.current) return;
    setPin(next);
    if (next) setError('');
    if (next.length < LENGTH) return;
    sending.current = true;
    setBusy(true);
    let message = '';
    try {
      const result = await onSubmit(next);
      if (!result.ok) message = result.message || '没接管成，再试一次';
    } catch { message = '电脑没回应，看看还连着没有'; }
    if (!alive.current) return;
    if (!message) { onClose(); return; }
    sending.current = false;
    setBusy(false);
    setPin('');
    setError(message);
  };
  const stacked = tall || w < 760, s = Math.max(0.6, Math.min(1, h * 0.9 / (stacked ? 720 : 460)));
  return (
    <Dialog visible title="输入接管码" width={stacked ? 460 : 760} locked={busy} onClose={onClose} testID="admin-takeover-modal">
      <ScrollView showsVerticalScrollIndicator={false} style={{ flexGrow: 0 }}
        contentContainerStyle={stacked ? { gap: 26 * s } : { flexDirection: 'row', alignItems: 'center', gap: 44 }}>
        <View style={stacked ? undefined : { flex: 1 }}>
          <LiveStatusRegion mode={error ? 'alert' : 'status'} testID={error ? 'admin-takeover-error' : undefined}>
            {error ? <View style={{ flexDirection: 'row', marginLeft: -9 }}><Mark size={24}>没接管成</Mark></View>
              : <T song bold size={30 * Math.max(0.8, s)} style={{ lineHeight: 42 * Math.max(0.8, s) }}>{stacked ? '电脑上的六位接管码' : '输入电脑上的\n六位接管码'}</T>}
            <T size={17} dim={2} style={{ lineHeight: 29, marginTop: 14 * s, marginBottom: 30 * s }}>{error || '在电脑的「连接平板」里按住就能看到，三分钟内有效。'}</T>
          </LiveStatusRegion>
          <View testID="admin-takeover-pin" accessible accessibilityLabel={`6 位接管码，已输入 ${pin.length} 位`} accessibilityLiveRegion="polite" style={{ flexDirection: 'row', gap: 10 }}>
            {Array.from({ length: LENGTH }, (_, k) => (
              <View key={k} style={{ width: 42, height: 60, borderBottomWidth: 3, borderBottomColor: k === pin.length ? MARK : c.ln2, justifyContent: 'center' }}>
                <T song bold size={38} style={{ textAlign: 'center', lineHeight: 52 }}>{pin[k] ?? ''}</T>
              </View>
            ))}
          </View>
          {!stacked && <View style={{ flexDirection: 'row', marginTop: 24, marginLeft: -10 }}><TextTap testID="admin-takeover-cancel-btn" label={busy ? '正在接管' : '算了'} disabled={busy} onPress={onClose} /></View>}
        </View>
        <Keys testID="admin-takeover" value={pin} max={LENGTH} onChange={next => void type(next)} disabled={busy} color={c.ln} width={84} s={s} />
        {stacked && <View style={{ flexDirection: 'row', marginLeft: -10, marginTop: -14 }}><TextTap testID="admin-takeover-cancel-btn" label={busy ? '正在接管' : '算了'} disabled={busy} onPress={onClose} /></View>}
      </ScrollView>
    </Dialog>
  );
}
