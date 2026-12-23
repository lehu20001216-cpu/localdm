import { Image, type ImageSource } from 'expo-image';
import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { inferModelVendor, ModelLogo } from '../v2-pages/icons';
import { LiveStatusRegion } from '../v2/kit';
import { Dialog, Icon, IconButton, Mark, T, Tap, TextTap } from './kit';
import { MARK, useV3 } from './theme';

export interface FaceOption {
  id: string;
  label: string;
  kind: 'model' | 'image' | 'initials';
  source?: ImageSource | null;
  vendor?: 'codex' | 'claude' | 'gemini' | 'deepseek';
}
export interface FacesProps {
  visible: boolean;
  target: 'me' | 'host';
  selectedId: string;
  modelLabel?: string;
  /** 这局的角色，主持人还有模型标志 */
  featured: readonly FaceOption[];
  mbti: readonly FaceOption[];
  busy?: boolean;
  error?: string | null;
  onSelect: (id: string) => void;
  onPickPhoto: () => void;
  onReset: () => void;
  onClose: () => void;
}

/** 换头像（t34）：自己的和主持人的共用。 */
export function Faces(p: FacesProps) {
  const { c, w } = useV3();
  const inner = Math.min(860, w - 48) - 68;
  const small = Math.min(78, (inner - 16 * 7) / 8), cols = small < 52 ? 6 : 8;
  const size = small < 52 ? Math.min(78, (inner - 16 * 5) / 6) : small;
  // 一排放得下就一排，放不下排两排
  const fit = (n: number) => (inner - 22 * (n - 1)) / n, n = Math.max(6, p.featured.length);
  const big = Math.min(104, fit(n) >= 76 ? fit(n) : fit(6) >= 76 ? fit(6) : fit(4));
  const title = p.target === 'host' ? '给主持人换张脸' : '换张脸';
  const face = (o: FaceOption, d: number) => {
    const on = o.id === p.selectedId;
    return (
      <Tap key={o.id} testID={`avatar-option-${o.id}`} accessibilityRole="radio" accessibilityLabel={o.label} accessibilityState={{ checked: on, disabled: !!p.busy }} disabled={p.busy}
        onPress={() => p.onSelect(o.id)} style={{ width: d, height: d, borderRadius: d / 2 }}>
        <View style={[StyleSheet.absoluteFill, styles.face, { borderRadius: d / 2, backgroundColor: c.ln }]}>
          {o.kind === 'model' ? <ModelLogo vendor={o.vendor ?? inferModelVendor(p.modelLabel)} size={Math.round(d * 0.44)} />
            : o.kind === 'image' && o.source ? <Image source={o.source} accessible={false} contentFit="cover" cachePolicy="memory-disk" style={StyleSheet.absoluteFill} />
              : <T song size={d * 0.38}>{o.label.trim().slice(0, 1) || '角'}</T>}
        </View>
        {on && <View pointerEvents="none" style={[styles.ring, { borderRadius: d / 2 + 8 }]} />}
      </Tap>
    );
  };
  return (
    <Dialog visible={p.visible} title={title} width={860} locked={p.busy} testID="avatar-picker-modal" onClose={p.onClose}>
      <View style={styles.row}>
        <T song bold size={30} style={{ flex: 1, lineHeight: 42 }}>{title}</T>
        <IconButton testID="avatar-close" icon="x" label="关闭" disabled={p.busy} onPress={p.onClose} />
      </View>
      <ScrollView showsVerticalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 1, marginHorizontal: -8 }} contentContainerStyle={{ paddingHorizontal: 8, paddingTop: 20, paddingBottom: 8 }}>
        <View style={[styles.wrap, { gap: 22, marginBottom: 28 }]}>{p.featured.map(o => face(o, big))}</View>
        <View style={[styles.wrap, { gap: 16, justifyContent: 'space-between', width: Math.ceil(cols * size + 16 * (cols - 1)) + 1, maxWidth: '100%' }, inner >= 760 && { width: '100%' }]}>{p.mbti.map(o => face(o, size))}</View>
      </ScrollView>
      {!!p.error && <LiveStatusRegion mode="alert"><View style={{ flexDirection: 'row', marginTop: 14 }}><Mark testID="avatar-picker-error">{p.error}</Mark></View></LiveStatusRegion>}
      <View style={[styles.row, { gap: 14, marginTop: 14, marginLeft: -10 }]}>
        <Tap testID="avatar-pick-photo-btn" accessibilityLabel="从相册选" disabled={p.busy} onPress={p.onPickPhoto} style={[styles.row, styles.pick]}><Icon name="pic" size={20} color={c.fg2} /><T size={17} dim={2}>从相册选</T></Tap>
        <TextTap testID="avatar-reset-default-btn" label="用回原来的" disabled={p.busy} onPress={p.onReset} />
        {p.busy && <T size={17} dim={2} style={{ marginLeft: 'auto' }}>正在换</T>}
      </View>
    </Dialog>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap' },
  face: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', top: -8, right: -8, bottom: -8, left: -8, borderWidth: 4, borderColor: MARK },
  pick: { minHeight: 46, paddingHorizontal: 10, gap: 8 },
});
