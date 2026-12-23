import type { ImageSource } from 'expo-image';
import React from 'react';
import { ScrollView, View } from 'react-native';
import { Dialog, Face, IconButton, Mark, T, TextTap } from './kit';
import { useV3 } from './theme';

export interface Device { id: string; name: string; face: ImageSource | null; isSelf?: boolean; isAdmin?: boolean; online: boolean }
export interface DevicesProps { visible: boolean; devices: readonly Device[]; onClose: () => void; /** 自己不是管理员时才给 */ onTakeover?: () => void }

const count = (n: number) => '零一两三四五六七八九十'[n] ?? String(n);
export function devicesTitle(devices: readonly Device[]) {
  const on = devices.filter(d => d.online).length, off = devices.length - on;
  if (!devices.length) return '还没有平板连上';
  if (off) return on ? `${count(on)}台在，${count(off)}台没连上` : `${count(off)}台都没连上`;
  return on === 1 ? '只连了一台' : `${count(on)}台都在`;
}

/** 谁连着（t42）。 */
export function Devices({ visible, devices, onClose, onTakeover }: DevicesProps) {
  const { c } = useV3(), title = devicesTitle(devices);
  return (
    <Dialog visible={visible} title={title} width={620} testID="devices-modal" onClose={onClose}>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
        <T song bold size={30} style={{ flex: 1, lineHeight: 42 }}>{title}</T>
        <IconButton testID="devices-close-btn" icon="x" label="关闭" onPress={onClose} />
      </View>
      <ScrollView showsVerticalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 1 }}>
        {devices.map(d => (
          <View key={d.id} testID={`device-row-${d.id}`} accessible accessibilityLabel={[d.name, d.isSelf && '这台', d.isAdmin && '管理员', !d.online && '没连上'].filter(Boolean).join('，')}
            style={{ flexDirection: 'row', alignItems: 'center', minHeight: 66, gap: 16, borderTopWidth: 1, borderTopColor: c.ln }}>
            <View style={!d.online && { opacity: 0.35 }}><Face source={d.face} name={d.name} size={42} /></View>
            <T song bold size={18} lines={1} dim={d.online ? undefined : 3} style={{ flexShrink: 1 }}>{d.name}</T>
            {d.isSelf && <T dim={2}>这台</T>}
            <View style={{ flex: 1 }} />
            {!d.online && <T dim={2}>没连上</T>}
            {d.isAdmin && <Mark size={17}>管理员</Mark>}
          </View>
        ))}
      </ScrollView>
      {onTakeover && <View style={{ flexDirection: 'row', marginTop: 14, marginLeft: -10 }}><TextTap testID="devices-takeover-admin-btn" label="换我来当管理员" onPress={onTakeover} /></View>}
    </Dialog>
  );
}
