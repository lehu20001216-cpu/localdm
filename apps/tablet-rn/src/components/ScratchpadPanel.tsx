import * as Haptics from 'expo-haptics';
import React from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useAppState } from '../data/AppStateContext';
import { DRAFT_PAPER_LABELS, type DraftPaperStyle } from '../data/models';
import { isNativePencilKitAvailable, PencilKitBridge } from '../data/nativeBridge';
import { useTheme } from '../theme/ThemeContext';
import { NativePencilCanvas } from './NativePencilCanvas';
import { AndroidScratchCanvas } from './AndroidScratchCanvas';
import { scratchInkKey } from '../data/androidScratchInk';

const PAPER_STYLES: readonly DraftPaperStyle[] = ['blank', 'lined', 'grid'];

/** 抽屉里的「草稿」内容：多张页签 + 纸张样式 + PencilKit 画布，只用 Apple Pencil 书写。 */
export function ScratchpadPanel() {
  const app = useAppState();
  const palette = useTheme();
  const currentPage = Math.min(app.scratchpadPageCount, Math.max(1, app.scratchpadPage));
  const currentStyle = app.scratchpadStyleFor(currentPage);
  const pageKey = `scratch_${currentPage}`;

  const cycleStyle = () => {
    const idx = PAPER_STYLES.indexOf(currentStyle);
    const next = PAPER_STYLES[(idx + 1) % PAPER_STYLES.length]!;
    app.setScratchpadStyle(currentPage, next);
  };

  return (
    <View style={styles.inner}>
          <View style={styles.header}>
            <View style={[styles.tabs, { backgroundColor: palette.high }]}>
              {Array.from({ length: app.scratchpadPageCount }, (_, i) => i + 1).map((p) => {
                const on = p === currentPage;
                return (
                  <Pressable
                    key={p}
                    onPress={() => app.setScratchpadPage(p)}
                    style={[
                      styles.tabItem,
                      on && { backgroundColor: palette.panel },
                    ]}
                  >
                    <Text
                      style={{
                        color: on ? palette.ink : palette.ink2,
                        fontSize: 13,
                        fontWeight: on ? '600' : '400',
                      }}
                    >
                      第 {p} 张
                    </Text>
                  </Pressable>
                );
              })}
              <Pressable
                onPress={() => {
                  if (Platform.OS !== 'web') void Haptics.selectionAsync();
                  app.addScratchpadPage();
                }}
                style={styles.tabItem}
              >
                <Text style={{ color: palette.ink2, fontSize: 14 }}>＋</Text>
              </Pressable>
            </View>

            <Pressable onPress={cycleStyle} style={[styles.styleBtn, { borderColor: palette.line }]}>
              <Text style={{ color: palette.brass, fontSize: 12 }}>{DRAFT_PAPER_LABELS[currentStyle]}</Text>
            </Pressable>

          </View>

          <View style={[styles.paper, { borderColor: palette.line }]}>
            <NativePencilCanvas
              sessionKey={app.pencilSessionKey}
              roleId={app.pencilRoleKey}
              pageKey={pageKey}
              backgroundStyle={currentStyle}
              nightMode={app.night}
              zoomEnabled
              showToolPicker={app.pencilToolPickerVisible}
            />
            {Platform.OS === 'android' ? (
              <AndroidScratchCanvas
                key={scratchInkKey(app.pencilSessionKey, app.pencilRoleKey, pageKey)}
                storageKey={scratchInkKey(app.pencilSessionKey, app.pencilRoleKey, pageKey)}
              />
            ) : !isNativePencilKitAvailable() ? (
              <View pointerEvents="none" style={styles.fallbackTip}>
                <Text style={[styles.fallbackText, { color: palette.ink3 }]}>
                  第 {currentPage} 张（{DRAFT_PAPER_LABELS[currentStyle]}）· Apple Pencil 手写正式版可用
                </Text>
              </View>
            ) : null}
          </View>

          {isNativePencilKitAvailable() ? (
            <View style={styles.nativeTools}>
              <Pressable onPress={() => app.setPencilToolPickerVisible(!app.pencilToolPickerVisible)}>
                <Text style={{ color: palette.brass, fontSize: 13 }}>
                  {app.pencilToolPickerVisible ? '收起笔盒' : '呼出笔盒'}
                </Text>
              </Pressable>
              <Pressable onPress={() => void PencilKitBridge.undo(pageKey)}>
                <Text style={{ color: palette.ink2, fontSize: 13 }}>撤销</Text>
              </Pressable>
              <Pressable onPress={() => void PencilKitBridge.redo(pageKey)}>
                <Text style={{ color: palette.ink2, fontSize: 13 }}>重做</Text>
              </Pressable>
              <Pressable
                onPress={() =>
                  void PencilKitBridge.clearPage(app.pencilSessionKey, app.pencilRoleKey, pageKey)
                }
              >
                <Text style={{ color: palette.warn, fontSize: 13 }}>清空本页</Text>
              </Pressable>
            </View>
          ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  inner: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 12,
  },
  tabs: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: 18,
    gap: 2,
  },
  tabItem: {
    height: 28,
    paddingHorizontal: 10,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  styleBtn: {
    height: 28,
    paddingHorizontal: 10,
    borderRadius: 14,
    borderWidth: 1,
    justifyContent: 'center',
  },
  paper: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  fallbackTip: {
    position: 'absolute',
    bottom: 14,
    left: 16,
    right: 16,
    alignItems: 'center',
  },
  fallbackText: {
    fontSize: 12,
  },
  nativeTools: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingTop: 10,
  },
});
