import * as Haptics from 'expo-haptics';
import React, { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useAppState } from '../data/AppStateContext';
import { DRAFT_PAPER_LABELS, type DraftPaperStyle } from '../data/models';
import { isNativePencilKitAvailable, PencilKitBridge } from '../data/nativeBridge';
import { useTheme } from '../theme/ThemeContext';
import { SHAPE } from '../theme/tokens';
import { GlassModal } from './GlassModal';
import { NativePencilCanvas } from './NativePencilCanvas';
import { AndroidScratchCanvas } from './AndroidScratchCanvas';
import { scratchInkKey } from '../data/androidScratchInk';

const PAPER_STYLES: readonly DraftPaperStyle[] = ['blank', 'lined', 'grid'];

/** 抽屉里的「草稿」内容：多张页签 + 纸张样式 + PencilKit 画布，只用 Apple Pencil 书写。 */
export function ScratchpadPanel() {
  const app = useAppState();
  const palette = useTheme();
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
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
                    accessibilityRole="tab"
                    accessibilityLabel={`草稿第 ${p} 张`}
                    accessibilityState={{ selected: on }}
                    hitSlop={8}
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
                accessibilityRole="button"
                accessibilityLabel="新增草稿页"
                hitSlop={8}
                onPress={() => {
                  if (Platform.OS !== 'web') void Haptics.selectionAsync();
                  app.addScratchpadPage();
                }}
                style={styles.tabItem}
              >
                <Text style={{ color: palette.ink2, fontSize: 14 }}>＋</Text>
              </Pressable>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`切换纸张样式：${DRAFT_PAPER_LABELS[currentStyle]}`}
              hitSlop={8}
              onPress={cycleStyle}
              style={[styles.styleBtn, { borderColor: palette.line }]}
            >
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
              <Pressable accessibilityRole="button" accessibilityLabel={app.pencilToolPickerVisible ? '收起笔盒' : '呼出笔盒'} hitSlop={8} onPress={() => app.setPencilToolPickerVisible(!app.pencilToolPickerVisible)}>
                <Text style={{ color: palette.brass, fontSize: 13 }}>
                  {app.pencilToolPickerVisible ? '收起笔盒' : '呼出笔盒'}
                </Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="撤销草稿笔画" hitSlop={8} onPress={() => void PencilKitBridge.undo(pageKey)}>
                <Text style={{ color: palette.ink2, fontSize: 13 }}>撤销</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="重做草稿笔画" hitSlop={8} onPress={() => void PencilKitBridge.redo(pageKey)}>
                <Text style={{ color: palette.ink2, fontSize: 13 }}>重做</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="清空本页草稿"
                hitSlop={8}
                onPress={() => setConfirmClearOpen(true)}
              >
                <Text style={{ color: palette.warn, fontSize: 13 }}>清空本页</Text>
              </Pressable>
            </View>
          ) : null}

      <GlassModal
        visible={confirmClearOpen}
        variant="dialog"
        onClose={() => setConfirmClearOpen(false)}
      >
        <Text style={[styles.dlgTitle, { color: palette.ink }]}>清空第 {currentPage} 张草稿？</Text>
        <Text style={[styles.dlgBody, { color: palette.ink2 }]}>会清掉这一页上的手写草稿，无法撤销。</Text>
        <View style={styles.dlgBtns}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="取消清空"
            onPress={() => setConfirmClearOpen(false)}
            style={[styles.dlgBtn, { borderColor: palette.line, borderWidth: 1 }]}
          >
            <Text style={{ color: palette.ink2, fontSize: 15 }}>取消</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="确认清空"
            onPress={() => {
              setConfirmClearOpen(false);
              void PencilKitBridge.clearPage(app.pencilSessionKey, app.pencilRoleKey, pageKey);
            }}
            style={[styles.dlgBtn, { backgroundColor: palette.warn }]}
          >
            <Text style={{ color: '#FFF', fontSize: 15, fontWeight: '600' }}>清空</Text>
          </Pressable>
        </View>
      </GlassModal>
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
  dlgTitle: {
    fontSize: 21,
    fontWeight: '500',
    textAlign: 'center',
    marginBottom: 8,
  },
  dlgBody: {
    fontSize: 14,
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 22,
  },
  dlgBtns: {
    flexDirection: 'row',
    gap: 10,
  },
  dlgBtn: {
    flex: 1,
    height: 44,
    borderRadius: SHAPE.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
