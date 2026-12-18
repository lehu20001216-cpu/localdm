import { Image, type ImageSource } from 'expo-image';
import React, { useId } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useAndroidBack } from '../components/androidSystemUi';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { APP_MOTION } from '../theme/appMotion';
import { IconButton, Rise, TextButton, V2Pressable } from '../v2/kit';
import { V2_LAYERS } from '../v2/layers';
import { SHADOW, SONG, useV2 } from '../v2/theme';
import { formatModelName, inferModelVendor, ModelLogo } from './icons';
import { BackdropBlur } from './kitExtra';

export interface AvatarPickerOption {
  id: string;
  label: string;
  kind: 'model' | 'image' | 'initials';
  source?: ImageSource | null;
  vendor?: 'codex' | 'claude' | 'gemini' | 'deepseek';
}

export interface AvatarPickerModalProps {
  visible: boolean;
  target: 'me' | 'host';
  selectedId: string;
  modelLabel?: string;
  featured: readonly AvatarPickerOption[];
  mbti: readonly AvatarPickerOption[];
  busy?: boolean;
  error?: string | null;
  onSelect: (id: string) => void;
  onPickPhoto: () => void;
  onReset: () => void;
  onClose: () => void;
}

/** 头像选择弹窗：模型/本局角色头像 + 32 格 MBTI + 相册/恢复默认（对照 .dg.w / .avs）。 */
export function AvatarPickerModal(p: AvatarPickerModalProps) {
  const { c, w, h, tall } = useV2();
  const titleId = useId();
  useAndroidBack(65, p.visible, () => {
    if (!p.busy) p.onClose();
    return true;
  });
  if (!p.visible) return null;

  const dialogW = Math.min(720, w - 40);
  const featuredCols = tall ? 4 : 6;
  const mbtiCols = tall ? 6 : 8;
  const innerW = dialogW - 80;
  const featuredCellW = Math.floor((innerW - 10 * (featuredCols - 1)) / featuredCols);
  const mbtiCellW = Math.floor((innerW - 10 * (mbtiCols - 1)) / mbtiCols);

  const renderTile = (opt: AvatarPickerOption, size: number, cellW: number, fontSize: number) => {
    const selected = opt.id === p.selectedId;
    const vendor = opt.vendor ?? inferModelVendor(p.modelLabel);
    return (
      <V2Pressable
        key={opt.id}
        testID={`avatar-option-${opt.id}`}
        accessibilityRole="radio"
        accessibilityLabel={opt.label}
        accessibilityState={{ checked: selected, disabled: !!p.busy }}
        disabled={p.busy}
        onPress={() => p.onSelect(opt.id)}
        style={[styles.cell, { width: cellW }]}
      >
        <View
          style={[
            styles.avatarCircle,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: c.soft,
              boxShadow: selected
                ? `0 0 0 3px ${c.pop}, 0 0 0 5px ${c.acc}`
                : `inset 0 0 0 1px ${c.hair}`,
            },
          ]}
        >
          {opt.kind === 'model' ? (
            <ModelLogo vendor={vendor} size={Math.round(size * 0.44)} />
          ) : opt.kind === 'image' && opt.source ? (
            <Image
              source={opt.source}
              alt=""
              accessibilityLabel=""
              accessible={false}
              accessibilityElementsHidden
              importantForAccessibility="no"
              contentFit="cover"
              transition={0}
              cachePolicy="memory-disk"
              style={StyleSheet.absoluteFill}
            />
          ) : (
            <Text allowFontScaling={false} style={{ fontFamily: SONG, fontWeight: '600', fontSize: size * 0.38, color: c.ink2 }}>
              {[...opt.label.trim()][0] ?? '角'}
            </Text>
          )}
        </View>
        <Text
          numberOfLines={1}
          style={{
            fontFamily: SONG,
            fontSize,
            fontWeight: '500',
            color: c.ink2,
            textAlign: 'center',
          }}
        >
          {opt.kind === 'model' && p.modelLabel ? formatModelName(p.modelLabel) : opt.label}
        </Text>
      </V2Pressable>
    );
  };

  return (
    <WebDialogContainer
      visible={p.visible}
      onClose={p.onClose}
      dismissible={!p.busy}
      labelledBy={titleId}
      accessibilityLabel={p.target === 'host' ? '主持人头像' : '我的头像'}
      accessibilityViewIsModal
      testID="avatar-picker-modal"
      style={[StyleSheet.absoluteFill, styles.center, { zIndex: V2_LAYERS.modal }]}
    >
      <BackdropBlur opacity={0.6} blurPx={10} onPress={() => !p.busy && p.onClose()} label="关闭头像选择" />
      <Rise
        from={22}
        duration={APP_MOTION.ringEnter.duration}
        style={[
          styles.dialog,
          {
            width: dialogW,
            maxHeight: h * 0.92,
            backgroundColor: c.pop,
            boxShadow: `${SHADOW.dialog}, 0 0 0 1px ${c.hair}`,
          },
        ]}
      >
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.dialogScrollContent}>
          <View style={styles.header}>
            <Text id={titleId} nativeID={titleId} accessibilityRole="header" style={{ fontFamily: SONG, fontWeight: '600', fontSize: 27, color: c.ink }}>
              {p.target === 'host' ? '主持人头像' : '我的头像'}
            </Text>
            <View style={styles.headerRight}>
              {p.busy && <ActivityIndicator size="small" color={c.acc} />}
              <IconButton icon="x" label="关闭" onPress={() => !p.busy && p.onClose()} />
            </View>
          </View>

          <View style={[styles.grid, { borderBottomColor: c.hair, paddingBottom: 18, marginBottom: 18, borderBottomWidth: 1, rowGap: 14 }]}>
            {p.featured.map(opt => renderTile(opt, 68, featuredCellW, 16))}
          </View>
          <View style={[styles.grid, { rowGap: 14 }]}>
            {p.mbti.map(opt => renderTile(opt, 56, mbtiCellW, 12))}
          </View>

          {!!p.error && (
            <Text testID="avatar-picker-error" style={{ fontFamily: SONG, fontSize: 15, color: c.acc, marginTop: 10 }}>
              {p.error}
            </Text>
          )}

          <View style={styles.footer}>
            <TextButton testID="avatar-pick-photo-btn" text="从相册选" disabled={p.busy} onPress={p.onPickPhoto} textStyle={{ fontSize: 18 }} />
            <TextButton testID="avatar-reset-default-btn" text="恢复默认" disabled={p.busy} onPress={p.onReset} textStyle={{ fontSize: 18 }} />
          </View>
        </ScrollView>
      </Rise>
    </WebDialogContainer>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  dialog: {
    borderRadius: 28,
    overflow: 'hidden',
  },
  dialogScrollContent: {
    paddingVertical: 34,
    paddingHorizontal: 40,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 10,
  },
  cell: {
    alignItems: 'center',
    gap: 5,
  },
  avatarCircle: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 24,
    marginTop: 18,
  },
});
