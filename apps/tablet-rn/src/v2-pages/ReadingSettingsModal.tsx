import React, { useEffect, useId, useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useAndroidBack } from '../components/androidSystemUi';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { APP_MOTION } from '../theme/appMotion';
import { IconButton, Rise, TextButton } from '../v2/kit';
import { V2_LAYERS } from '../v2/layers';
import { SHADOW, SONG, mix, useV2 } from '../v2/theme';
import { BackdropBlur } from './kitExtra';

export type ReadingLayoutMode = 'orig' | 'fit' | 'two';
export type ThemePrefMode = 'night' | 'day' | 'sys';
export type PaperToneMode = 'orig' | 'eye' | 'nr';
export type FlipPrefMode = 'swipe' | 'tap';
export type GlassPrefMode = 'clear' | 'regular' | 'solid';

export interface ReadingSettingsModalProps {
  visible: boolean;
  layout: ReadingLayoutMode;
  onChangeLayout: (layout: ReadingLayoutMode) => void;
  themeMode: ThemePrefMode;
  onChangeThemeMode: (mode: ThemePrefMode) => void;
  paperTone: PaperToneMode;
  onChangePaperTone: (tone: PaperToneMode) => void;
  flipMode: FlipPrefMode;
  onChangeFlipMode: (mode: FlipPrefMode) => void;
  glass: GlassPrefMode;
  onChangeGlass: (glass: GlassPrefMode) => void;
  offlineStatusText?: string;
  wallpaperUri?: string | null;
  wallpaperError?: string | null;
  wallpaperBusy?: boolean;
  offlineBusy?: boolean;
  canCheck?: boolean;
  sharing?: boolean;
  onPickWallpaper?: () => void;
  onResetWallpaper?: () => void;
  onCheckOffline?: () => void;
  onClearOffline?: () => void;
  onExportLeaderboard?: () => void;
  onExportData?: () => void;
  onOpenMinigames?: () => void;
  factoryResetBusy?: boolean;
  onFactoryReset?: () => void | Promise<void>;
  initialExpanded?: boolean;
  onClose: () => void;
}

/** 阅读设置居中弹窗（对应设计稿 .dg 与 ReadingSheet.tsx）。 */
export function ReadingSettingsModal(p: ReadingSettingsModalProps) {
  const { c, w, h } = useV2();
  const titleId = useId();
  const [moreOpen, setMoreOpen] = useState(Boolean(p.initialExpanded));
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);

  useEffect(() => {
    if (p.initialExpanded !== undefined) setMoreOpen(p.initialExpanded);
  }, [p.initialExpanded]);

  useEffect(() => {
    if (!p.visible) setResetConfirmOpen(false);
  }, [p.visible]);

  useAndroidBack(62, p.visible, () => {
    p.onClose();
    return true;
  });

  if (!p.visible) return null;

  const dialogW = Math.min(620, w - 48);

  const renderChoices = <T extends string>(
    rowKey: string,
    title: string,
    value: T,
    options: ReadonlyArray<readonly [T, string]>,
    onSelect: (v: T) => void,
  ) => (
    <View key={rowKey} style={[styles.row, { borderTopColor: c.hair }]}>
      <Text style={[styles.rowLabel, { color: c.ink }]}>{title}</Text>
      {options.map(([optVal, label]) => (
        <TextButton
          key={optVal}
          testID={`rset-${rowKey}-${optVal}`}
          text={label}
          on={value === optVal}
          onPress={() => onSelect(optVal)}
          textStyle={styles.optionText}
        />
      ))}
    </View>
  );

  return (
    <WebDialogContainer
      visible={p.visible}
      onClose={p.onClose}
      labelledBy={titleId}
      accessibilityLabel="阅读设置"
      testID="reading-settings-modal"
      accessibilityViewIsModal
      style={[StyleSheet.absoluteFill, styles.center, { zIndex: V2_LAYERS.modal }]}
    >
      <BackdropBlur opacity={0.6} blurPx={10} onPress={p.onClose} label="关闭阅读设置" />
      <Rise
        from={22}
        duration={APP_MOTION.ringEnter.duration}
        style={[
          styles.dialog,
          {
            width: dialogW,
            maxHeight: Math.round(h * 0.92),
            backgroundColor: mix(c.pop, 0.97),
            boxShadow: `${SHADOW.dialog}, 0 0 0 1px ${c.hair}`,
          },
        ]}
      >
        <View style={styles.header}>
          <Text id={titleId} nativeID={titleId} accessibilityRole="header" style={[styles.title, { color: c.ink }]}>
            阅读设置
          </Text>
          <IconButton testID="rset-close-btn" icon="x" label="关闭" onPress={p.onClose} />
        </View>
        <ScrollView showsVerticalScrollIndicator={false}>
          {renderChoices(
            'layout',
            '原稿阅读',
            p.layout,
            [
              ['orig', '原样'],
              ['fit', '适宽'],
              ['two', '双页'],
            ],
            p.onChangeLayout,
          )}
          {renderChoices(
            'theme',
            '界面',
            p.themeMode,
            [
              ['night', '夜场'],
              ['day', '日场'],
              ['sys', '跟随系统'],
            ],
            p.onChangeThemeMode,
          )}
          {renderChoices(
            'paper',
            '纸张',
            p.paperTone,
            [
              ['orig', '原色'],
              ['eye', '护眼'],
              ['nr', '夜读'],
            ],
            p.onChangePaperTone,
          )}
          {renderChoices(
            'flip',
            '翻页',
            p.flipMode,
            [
              ['swipe', '滑动'],
              ['tap', '点击'],
            ],
            p.onChangeFlipMode,
          )}

          {moreOpen && (
            <>
              {renderChoices(
                'glass',
                '玻璃',
                p.glass,
                [
                  ['clear', '清透'],
                  ['regular', '常规'],
                  ['solid', '实色'],
                ],
                p.onChangeGlass,
              )}
              <View style={[styles.row, { borderTopColor: c.hair }]}>
                <Text style={[styles.rowLabel, { color: c.ink }]}>背景壁纸</Text>
                {p.wallpaperUri ? (
                  <Image
                    source={{ uri: p.wallpaperUri }}
                    alt="当前背景壁纸预览"
                    accessibilityLabel="当前背景壁纸预览"
                    style={{ width: 40, height: 40, borderRadius: 8 }}
                  />
                ) : null}
                <TextButton disabled={p.wallpaperBusy} text={p.wallpaperBusy ? '处理中' : '选照片'} onPress={p.onPickWallpaper} textStyle={styles.optionText} />
                <TextButton disabled={p.wallpaperBusy || !p.wallpaperUri} text="恢复默认" onPress={p.onResetWallpaper} textStyle={styles.optionText} />
              </View>
              {p.wallpaperError ? (
                <Text testID="rset-wallpaper-error" accessibilityRole="alert" style={[styles.errorText, { color: c.acc }]}>
                  {p.wallpaperError}
                </Text>
              ) : null}
              <View testID="rset-offline-row" style={[styles.row, styles.offlineRow, { borderTopColor: c.hair }]}>
                <Text style={[styles.rowLabel, styles.offlineLabel, { color: c.ink }]}>离线阅读</Text>
                <Text style={[styles.offlineStatus, { color: c.ink2 }]}>
                  {p.offlineStatusText ?? '都存好了'}
                </Text>
                <View style={styles.offlineActions}>
                  <TextButton disabled={!p.offlineBusy && p.canCheck === false} text={p.offlineBusy ? '取消下载' : '检查'} onPress={p.onCheckOffline} textStyle={styles.optionText} />
                  <TextButton disabled={p.offlineBusy} text="清除" onPress={p.onClearOffline} textStyle={styles.optionText} />
                </View>
              </View>
              <View style={[styles.row, { borderTopColor: c.hair }]}>
                <Text style={[styles.rowLabel, { color: c.ink }]}>本局体验记录</Text>
                <TextButton disabled={p.sharing} text="导出榜单" onPress={p.onExportLeaderboard} textStyle={styles.optionText} />
                <TextButton disabled={p.sharing} text="导出数据" onPress={p.onExportData} textStyle={styles.optionText} />
              </View>
            </>
          )}

          {p.onOpenMinigames ? (
            <View testID="rset-minigame-row" style={[styles.row, { borderTopColor: c.hair }]}>
              <Text style={[styles.rowLabel, { color: c.ink }]}>小游戏</Text>
              <TextButton
                testID="rset-minigame-open-btn"
                text="打开"
                onPress={() => {
                  p.onClose();
                  p.onOpenMinigames?.();
                }}
                textStyle={styles.optionText}
              />
            </View>
          ) : null}

          <View style={[styles.row, { borderTopColor: c.hair }]}>
            <TextButton
              testID="rset-more-toggle"
              text={moreOpen ? '收起外观与离线管理' : '展开外观与离线管理'}
              onPress={() => setMoreOpen(v => !v)}
              textStyle={styles.optionText}
            />
          </View>

          {p.onFactoryReset ? (
            <View testID="rset-factory-reset-row" style={[styles.row, { borderTopColor: c.hair }]}>
              <Text style={[styles.rowLabel, { color: c.ink }]}>恢复默认</Text>
              <TextButton
                testID="rset-factory-reset-btn"
                disabled={p.factoryResetBusy}
                text={p.factoryResetBusy ? '清空中...' : '恢复默认（清空所有记忆）'}
                onPress={() => setResetConfirmOpen(true)}
                textStyle={[styles.optionText, { color: c.acc }]}
              />
            </View>
          ) : null}

          {resetConfirmOpen && p.onFactoryReset ? (
            <View
              testID="rset-factory-reset-confirm"
              accessibilityRole="alert"
              style={[
                styles.resetConfirmBox,
                {
                  borderColor: c.acc,
                  backgroundColor: mix(c.pop, 0.94),
                },
              ]}
            >
              <Text style={[styles.resetConfirmTitle, { color: c.ink }]}>
                确认恢复默认并清空所有本地记忆？
              </Text>
              <Text style={[styles.resetConfirmDesc, { color: c.ink2 }]}>
                将永久清除本机所有阅读偏好、手写笔迹、批注书签、时间线、白板笔记、翻卡记录、离线缓存与自定义壁纸，恢复到首次打开时的默认状态，此操作不可撤销。
              </Text>
              <View style={styles.resetConfirmActions}>
                <TextButton
                  testID="rset-factory-reset-cancel"
                  disabled={p.factoryResetBusy}
                  text="取消"
                  onPress={() => setResetConfirmOpen(false)}
                  textStyle={styles.optionText}
                />
                <TextButton
                  testID="rset-factory-reset-confirm-btn"
                  disabled={p.factoryResetBusy}
                  text={p.factoryResetBusy ? '正在清空...' : '确认清空'}
                  onPress={() => {
                    setResetConfirmOpen(false);
                    void p.onFactoryReset?.();
                  }}
                  textStyle={[styles.optionText, { color: c.acc, fontWeight: '700' }]}
                />
              </View>
            </View>
          ) : null}
        </ScrollView>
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  title: {
    fontFamily: SONG,
    fontWeight: '600',
    fontSize: 27,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 60,
    borderTopWidth: 1,
    gap: 22,
  },
  rowLabel: {
    flex: 1,
    fontFamily: SONG,
    fontWeight: '600',
    fontSize: 18,
  },
  optionText: {
    fontSize: 18,
  },
  errorText: {
    fontFamily: SONG,
    fontSize: 15,
    lineHeight: 22,
    paddingBottom: 10,
  },
  offlineRow: {
    flexWrap: 'wrap',
    rowGap: 6,
    columnGap: 16,
    paddingVertical: 8,
  },
  offlineLabel: {
    flexShrink: 0,
  },
  offlineStatus: {
    flexShrink: 1,
    fontFamily: SONG,
    fontSize: 16,
    lineHeight: 22,
  },
  offlineActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    flexShrink: 0,
  },
  resetConfirmBox: {
    marginTop: 8,
    marginBottom: 8,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    gap: 10,
  },
  resetConfirmTitle: {
    fontFamily: SONG,
    fontWeight: '700',
    fontSize: 17,
  },
  resetConfirmDesc: {
    fontFamily: SONG,
    fontSize: 14,
    lineHeight: 21,
  },
  resetConfirmActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 20,
    marginTop: 4,
  },
});
