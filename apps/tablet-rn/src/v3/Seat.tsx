import { Image, type ImageSource } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Faces, type FacesProps } from './Faces';
import { Dialog, Face, Hold, IconButton, T, Tap } from './kit';
import { useV3 } from './theme';

export interface SeatProps {
  visible: boolean;
  name: string;
  face: ImageSource | null;
  /** 铺在上面的人物画，没有就不留那一块 */
  art: ImageSource | null;
  /** 换头像那一层要的东西，点开才取 */
  faces: (close: () => void) => FacesProps;
  address: string;
  onChangePc: () => void;
  onSettings: () => void;
  onRelease: () => void;
  onClose: () => void;
}

/** 我的座位（t43）。 */
export function Seat(p: SeatProps) { return p.visible ? <Open {...p} /> : null; }

function Open(p: SeatProps) {
  const { c } = useV3();
  const [faces, setFaces] = useState(false);
  const row = (id: string, label: string, onPress: () => void, value?: string) => (
    <Tap testID={id} accessibilityLabel={value ? `${label}，现在连着 ${value}` : label} onPress={onPress} style={[styles.row, { borderBottomColor: c.ln }]}>
      <T size={18}>{label}</T>{!!value && <T size={18} dim={2}>{value}</T>}
    </Tap>
  );
  return <>
    <Dialog visible title={p.name} width={700} flush testID="role-seat-modal" onClose={p.onClose}>
      <ScrollView showsVerticalScrollIndicator={false} bounces={false} style={{ flexGrow: 0 }}>
        {p.art && <View style={{ height: 250 }}>
          <Image source={p.art} accessible={false} contentFit="cover" contentPosition={{ left: '50%', top: '32%' }} style={StyleSheet.absoluteFill} />
          <LinearGradient pointerEvents="none" colors={[`${c.sf}00`, c.sf]} locations={[0.4, 1]} style={StyleSheet.absoluteFill} />
        </View>}
        <View style={{ paddingHorizontal: 40, paddingBottom: 34, marginTop: p.art ? -74 : 40 }}>
          <View style={styles.who}>
            <Tap testID="role-seat-avatar" accessibilityLabel="换头像" onPress={() => setFaces(true)} style={{ borderRadius: 61, padding: 5, margin: -5, backgroundColor: c.sf }}><Face source={p.face} name={p.name} size={112} /></Tap>
            <T song bold size={40} lines={1} style={{ flexShrink: 1, lineHeight: 56 }}>{p.name}</T>
          </View>
          <View style={{ marginTop: 22 }}>
            {row('role-seat-faces', '换头像', () => setFaces(true))}
            {row('role-seat-change-pc', '换一台主持电脑', p.onChangePc, p.address)}
            {row('role-seat-settings', '设置', p.onSettings)}
          </View>
          <View style={styles.leave}>
            <Hold testID="role-release-hold" look="soft" label="按住让出这个角色" holdMs={1100} onDone={p.onRelease} style={{ height: 54, borderRadius: 14, minWidth: 0 }} />
            <T dim={2}>写的字会留下</T>
          </View>
        </View>
      </ScrollView>
      <View style={[styles.close, p.art && { backgroundColor: 'rgba(20,28,25,.6)' }]}><IconButton testID="role-seat-close" icon="x" label="关闭" onPress={p.onClose} /></View>
    </Dialog>
    {faces && <Faces {...p.faces(() => setFaces(false))} />}
  </>;
}

const styles = StyleSheet.create({
  who: { flexDirection: 'row', alignItems: 'flex-end', gap: 22 },
  row: { minHeight: 62, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1 },
  leave: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 20, rowGap: 10, marginTop: 22 },
  close: { position: 'absolute', right: 14, top: 14, borderRadius: 13 },
});
