import { Image, type ImageSource } from 'expo-image';
import React, { useEffect, useId, useState } from 'react';
import { Platform, StyleSheet, Text, View, type ImageStyle } from 'react-native';
import { useAndroidBack } from '../components/androidSystemUi';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { APP_MOTION } from '../theme/appMotion';
import type { RolePdfExportErrorCode } from '../data/rolePdfExport';
import { Rise, TextButton } from '../v2/kit';
import { V2_LAYERS } from '../v2/layers';
import { COVER, SHADOW, SONG, fade, mix, useV2 } from '../v2/theme';
import { BackdropBlur, V2RoundButton } from './kitExtra';

export type PdfExportStage = 'pick' | 'generating' | 'done' | 'failed';

export interface PdfExportModalProps {
  visible: boolean;
  busy?: boolean;
  error?: string | null;
  errorCode?: RolePdfExportErrorCode | null;
  nativeOnly?: boolean;
  stage: PdfExportStage;
  coverSource: ImageSource | null;
  roleName: string;
  totalPages: number;
  openedPages: number;
  /** 0 到 100 的生成进度 */
  progress: number;
  onExportAll: () => void;
  onExportOpenedWithNotes?: () => void;
  onShare: () => void;
  onRetry: () => void;
  onClose: () => void;
}

const DIM_WEB_FILTER = { filter: 'grayscale(1) brightness(0.35)' } as ImageStyle;

/** 导出角色本 PDF 弹窗（对应设计稿 .dg > .pdf）。 */
export function PdfExportModal(p: PdfExportModalProps) {
  const { c, w } = useV2();
  const titleId = useId();
  const [coverFailed, setCoverFailed] = useState(false);

  const coverKey = (() => {
    const src = p.coverSource;
    if (typeof src === 'string') return src;
    if (typeof src === 'number') return `asset:${src}`;
    if (src && typeof src === 'object' && 'uri' in src && typeof src.uri === 'string') {
      const headers = 'headers' in src && src.headers && typeof src.headers === 'object'
        ? Object.entries(src.headers as Record<string, string>)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => `${k}:${v}`)
            .join('|')
        : '';
      return headers ? `${src.uri}#${headers}` : src.uri;
    }
    return null;
  })();

  useEffect(() => {
    setCoverFailed(false);
  }, [coverKey]);

  const isGenerating = p.stage === 'generating';
  const isBusy = isGenerating || Boolean(p.busy);

  useAndroidBack(62, p.visible, () => {
    if (!isGenerating) p.onClose();
    return true;
  });

  if (!p.visible) return null;

  const dialogW = Math.min(640, w - 48);
  const clamped = Math.max(0, Math.min(100, p.progress));
  const q = p.stage === 'pick' || p.stage === 'done' ? 100 : p.stage === 'failed' ? 30 : clamped;
  const currentPageNum = Math.max(1, Math.min(p.totalPages, Math.round((p.totalPages * clamped) / 100)));

  const nativeOnly = p.stage === 'failed' && (Boolean(p.nativeOnly) || p.errorCode === 'NATIVE_ONLY');
  const title =
    p.stage === 'pick'
      ? '导出角色本'
      : p.stage === 'generating'
        ? '正在生成'
        : p.stage === 'done'
          ? 'PDF 已生成'
          : nativeOnly ? '需用设备端导出' : '生成失败，请重试';

  const subtitle =
    p.stage === 'generating'
      ? `第 ${currentPageNum} / ${p.totalPages} 页`
      : p.error
        ? p.error
        : `共 ${p.totalPages} 页`;

  const actionLabel = p.stage === 'done' ? '分享' : isGenerating ? '生成中' : nativeOnly ? '知道了' : p.stage === 'failed' ? '重试' : '生成';
  const handleAction = p.stage === 'done' ? p.onShare : nativeOnly ? p.onClose : p.stage === 'failed' ? p.onRetry : p.onExportAll;

  return (
    <WebDialogContainer
      visible={p.visible}
      onClose={p.onClose}
      dismissible={!isGenerating}
      labelledBy={titleId}
      accessibilityLabel={title}
      testID="pdf-export-modal"
      accessibilityViewIsModal
      style={[StyleSheet.absoluteFill, styles.center, { zIndex: V2_LAYERS.modal }]}
    >
      <BackdropBlur opacity={0.6} blurPx={10} onPress={isGenerating ? undefined : p.onClose} label="关闭导出" />
      <Rise
        from={22}
        duration={APP_MOTION.ringEnter.duration}
        style={[
          styles.dialog,
          {
            width: dialogW,
            backgroundColor: c.pop,
            boxShadow: `${SHADOW.dialog}, 0 0 0 1px ${c.hair}`,
          },
        ]}
      >
        <View style={styles.grid}>
          <View style={[styles.coverBox, { backgroundColor: COVER.mid }]}>
            {p.coverSource && !coverFailed ? (
              <>
                <Image
                  source={p.coverSource}
                  alt={`${p.roleName}角色本封面`}
                  accessibilityLabel={`${p.roleName}角色本封面`}
                  contentFit="cover"
                  transition={0}
                  cachePolicy="memory-disk"
                  onError={() => setCoverFailed(true)}
                  style={[StyleSheet.absoluteFill, Platform.OS === 'web' ? DIM_WEB_FILTER : null]}
                />
                {Platform.OS !== 'web' && (
                  <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: fade(0.65) }]} />
                )}
                <View pointerEvents="none" style={[styles.revealClip, { height: `${q}%` }]}>
                  <Image
                    source={p.coverSource}
                    alt=""
                    accessibilityLabel=""
                    accessible={false}
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                    contentFit="cover"
                    transition={0}
                    cachePolicy="memory-disk"
                    onError={() => setCoverFailed(true)}
                    style={styles.coverFull}
                  />
                </View>
              </>
            ) : (
              <View testID="pdf-cover-fallback" style={styles.coverFallback}>
                <Text style={{ fontFamily: SONG, fontSize: 22, fontWeight: '600', color: COVER.ink }}>
                  {p.roleName}
                </Text>
              </View>
            )}
          </View>

          <View style={styles.rightCol}>
            <Text id={titleId} nativeID={titleId} accessibilityRole="header" style={[styles.title, { color: c.ink }]}>
              {title}
            </Text>
            <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 18, color: c.ink2 }}>
              {subtitle}
            </Text>
            {p.stage !== 'generating' && p.onExportOpenedWithNotes && (
              <View style={{ marginTop: 14 }}>
                <TextButton
                  testID="pdf-export-opened-btn"
                  text={`分享已拆的 ${p.openedPages} 页，含手写批注`}
                  disabled={Boolean(p.busy) || p.openedPages === 0}
                  onPress={p.onExportOpenedWithNotes}
                  textStyle={{ color: c.acc, fontSize: 18 }}
                />
              </View>
            )}
            <View style={styles.actions}>
              <TextButton
                testID="pdf-cancel-btn"
                text={p.stage === 'done' ? '关闭' : isGenerating ? '取消生成' : '取消'}
                onPress={p.onClose}
                textStyle={{ fontSize: 19 }}
              />
              <V2RoundButton
                testID="pdf-action-btn"
                text={actionLabel}
                size={104}
                fontSize={isGenerating ? 18 : 21}
                busy={isBusy}
                onPress={handleAction}
              />
            </View>
          </View>
        </View>
      </Rise>
    </WebDialogContainer>
  );
}

const styles = StyleSheet.create({
  center: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialog: {
    borderRadius: 28,
    paddingVertical: 34,
    paddingHorizontal: 40,
  },
  grid: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 38,
  },
  coverBox: {
    width: 190,
    height: 268,
    borderRadius: 5,
    overflow: 'hidden',
    position: 'relative',
  },
  revealClip: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  coverFull: {
    width: 190,
    height: 268,
  },
  coverFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  rightCol: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontFamily: SONG,
    fontWeight: '600',
    fontSize: 27,
    marginBottom: 14,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 40,
    marginTop: 26,
  },
});
