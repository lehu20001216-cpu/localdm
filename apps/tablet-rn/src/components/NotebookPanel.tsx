import React, { useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useAppState } from '../data/AppStateContext';
import type { NotebookEntry } from '../data/readerNotes';
import { useTheme } from '../theme/ThemeContext';
import { FONT, SHAPE } from '../theme/tokens';
import { playSfx } from '../utils/sfx';
import { GlassModal } from './GlassModal';
import { COLORS, alpha as designAlpha } from '../theme/design';
import { APP_COLORS } from '../theme/appColors';
import { designAnimation } from '../theme/designAnimation';
import { MotionView } from '../theme/cssMotion';
import { useAppReducedMotion } from '../theme/motion';

function formatNoteTime(raw?: string): string {
  if (!raw) return '刚刚';
  if (/^\d{1,2}:\d{2}$/.test(raw)) return raw;
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    const h = String(parsed.getHours()).padStart(2, '0');
    const m = String(parsed.getMinutes()).padStart(2, '0');
    return `${h}:${m}`;
  }
  return raw;
}

/**
 * 随记笔记面板（t4s3）：
 * - 顶部快捷输入区：当前 · 第 N 页 + 记下按钮
 * - 左侧贯穿竖线 + 阶段圆环分组时间线 + 卡片内可点击「• 第 N 页」回跳并点亮阅读页金光外框
 */
export function NotebookPanel() {
  const app = useAppState();
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [newNoteId, setNewNoteId] = useState<string | null>(null);

  const currentPage = app.section === 'manual' ? app.handbookPage : app.page;
  const fallbackPhase = app.ui.phaseTitle || '第一轮搜证';

  const handleSubmit = () => {
    const trimmed = app.readerNotes.draftText.trim();
    if (trimmed.length === 0) return;
    playSfx('tap');
    if (!app.readerNotes.isBound) {
      void app.bindReaderNotes().then(() => {
        app.readerNotes.addText(trimmed, currentPage, fallbackPhase);
        setNewNoteId(app.readerNotes.entries[0]?.id ?? null);
        app.readerNotes.setDraftText('');
      });
    } else {
      app.readerNotes.addText(trimmed, currentPage, fallbackPhase);
      setNewNoteId(app.readerNotes.entries[0]?.id ?? null);
      app.readerNotes.setDraftText('');
    }
  };

  const noteDropMotion = useMemo(
    () => newNoteId ? designAnimation('t4s3drop', '#t4s3 .ncard.spring', { reducedMotion }) : null,
    [newNoteId, reducedMotion],
  );

  const groups = useMemo(() => {
    const result: { label: string; items: NotebookEntry[] }[] = [];
    for (const entry of app.readerNotes.entries) {
      const label = entry.phaseTitle || fallbackPhase;
      const tail = result[result.length - 1];
      if (!tail || tail.label !== label) {
        result.push({ label, items: [entry] });
      } else {
        tail.items.push(entry);
      }
    }
    return result;
  }, [app.readerNotes.entries, fallbackPhase]);

  const hasText = app.readerNotes.draftText.trim().length > 0;
  const nodeFill = palette.isDark ? APP_COLORS.tint241215 : palette.bg;

  return (
    <>
      <View style={styles.root}>
        <View
          style={[
            styles.compose,
            {
              borderColor: designAlpha(palette.ink, 0.14),
              backgroundColor: palette.isDark
                ? designAlpha(palette.deep ?? COLORS.night.deep, 0.4)
                : designAlpha(palette.paper ?? COLORS.day.paper, 0.88),
            },
          ]}
        >
          <TextInput
            value={app.readerNotes.draftText}
            onChangeText={(text) => app.readerNotes.setDraftText(text)}
            placeholder={`在第 ${currentPage} 页记一条…`}
            placeholderTextColor={palette.ink3}
            multiline
            style={[
              styles.composeInput,
              { color: palette.ink, fontFamily: FONT.sans },
              Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as Record<string, unknown>) : null,
            ]}
          />
          <View style={styles.composeFoot}>
            <View
              style={[
                styles.curPageBadge,
                { backgroundColor: designAlpha(palette.ink, 0.06) },
              ]}
            >
              <Text style={[styles.curPageText, { color: palette.ink3, fontFamily: FONT.sans }, FONT.tabularNums]}>
                当前 · 第 {currentPage} 页
              </Text>
            </View>
            <Pressable
              testID="notebook-submit"
              accessibilityRole="button"
              accessibilityLabel="记下笔记"
              accessibilityState={{ disabled: !hasText }}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              disabled={!hasText}
              onPress={handleSubmit}
              style={[
                styles.submitBtn,
                hasText
                  ? { backgroundColor: palette.brass }
                  : { backgroundColor: designAlpha(palette.ink, 0.1) },
              ]}
            >
              <Text
                style={[
                  styles.submitText,
                  {
                    color: hasText ? palette.on : palette.ink3,
                    fontWeight: hasText ? '600' : '400',
                    fontFamily: FONT.sans,
                  },
                ]}
              >
                记下
              </Text>
            </Pressable>
          </View>
        </View>

        <ScrollView
          style={[styles.scroll, Platform.OS === 'web' ? ({ touchAction: 'pan-y' } as never) : null]}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
        >
          {app.readerNotes.entries.length === 0 ? (
            <Text style={[styles.empty, { color: palette.ink3, fontFamily: FONT.sans }]}>
              还没有笔记，写一条记在当前页吧。
            </Text>
          ) : (
            <View style={styles.timeline}>
              <View style={[styles.timelineAxis, { backgroundColor: designAlpha(palette.ink, 0.14) }]} />
              {groups.map((grp, gIdx) => (
                <View key={`${grp.label}-${gIdx}`} style={gIdx > 0 ? styles.groupGap : undefined}>
                  <View style={styles.ghd}>
                    <View
                      style={[
                        styles.ghdRing,
                        { borderColor: palette.brass, backgroundColor: nodeFill },
                      ]}
                    />
                    <Text style={[styles.ghdText, { color: palette.ink3, fontFamily: FONT.sans }]}>
                      {grp.label}
                    </Text>
                    <View style={[styles.ghdRule, { backgroundColor: designAlpha(palette.ink, 0.1) }]} />
                  </View>

                  {grp.items.map((entry) => {
                    const isFocused = app.readerNotes.activeNoteEntryId === entry.id;
                    return (
                      <MotionView
                        key={entry.id}
                        testID={newNoteId === entry.id ? 'notebook-note-drop' : undefined}
                        style={newNoteId === entry.id ? noteDropMotion : null}
                      >
                        <View
                          style={[
                            styles.ncard,
                            {
                              borderColor: designAlpha(palette.ink, 0.09),
                              backgroundColor: designAlpha(palette.ink, 0.05),
                            },
                          ]}
                        >
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`笔记第 ${entry.page} 页${entry.text ? `，${entry.text}` : ''}，长按可删除`}
                            onLongPress={() => setConfirmDeleteId(entry.id)}
                          >
                            {entry.quote ? (
                              <Text style={[styles.noteQuote, { color: palette.ink2, fontFamily: FONT.sans }]}>
                                {entry.quote}
                              </Text>
                            ) : null}
                            {entry.text ? (
                              <Text style={[styles.noteText, { color: palette.ink, fontFamily: FONT.sans }]}>
                                {entry.text}
                              </Text>
                            ) : null}
                          </Pressable>
                          <View style={styles.ncardFoot}>
                            <Pressable
                              testID={`note-jump-${entry.id}`}
                              accessibilityRole="button"
                              accessibilityLabel={`跳转到第 ${entry.page} 页`}
                              accessibilityState={{ selected: isFocused }}
                              hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
                              onPress={() => {
                                playSfx('done');
                                if (app.section === 'manual') {
                                  app.setHandbookPage(entry.page);
                                } else {
                                  app.setPage(entry.page);
                                }
                                app.readerNotes.triggerNoteFlash(entry.id);
                              }}
                              style={[
                                styles.pageChip,
                                isFocused
                                  ? {
                                      borderColor: palette.brass,
                                      backgroundColor: designAlpha(palette.brass, 0.14),
                                    }
                                  : {
                                      borderColor: designAlpha(palette.ink, 0.15),
                                      backgroundColor: designAlpha(palette.panel, 0.6),
                                    },
                              ]}
                            >
                              <View
                                style={[
                                  styles.pageChipDot,
                                  { backgroundColor: isFocused ? palette.brass : palette.ink3 },
                                ]}
                              />
                              <Text
                                style={[
                                  styles.pageChipText,
                                  {
                                    color: isFocused ? palette.brass : palette.ink2,
                                    fontFamily: FONT.sans,
                                  },
                                  FONT.tabularNums,
                                ]}
                              >
                                第 {entry.page} 页
                              </Text>
                            </Pressable>
                            <Text
                              style={[
                                styles.noteTime,
                                { color: palette.ink3, fontFamily: FONT.sans },
                                FONT.tabularNums,
                              ]}
                            >
                              {formatNoteTime(entry.createdAt)}
                            </Text>
                          </View>
                        </View>
                      </MotionView>
                    );
                  })}
                </View>
              ))}
            </View>
          )}
        </ScrollView>
      </View>

      <GlassModal
        visible={confirmDeleteId !== null}
        variant="dialog"
        onClose={() => setConfirmDeleteId(null)}
      >
        <Text style={[styles.dlgTitle, { color: palette.ink }]}>删除这条笔记？</Text>
        <Text style={[styles.dlgBody, { color: palette.ink2 }]}>删除后无法恢复。</Text>
        <View style={styles.dlgBtns}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="取消删除"
            hitSlop={{ top: 2, bottom: 2 }}
            onPress={() => setConfirmDeleteId(null)}
            style={[styles.dlgBtn, { borderColor: palette.line, borderWidth: 1 }]}
          >
            <Text style={{ color: palette.ink2, fontSize: 15 }}>取消</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="确认删除"
            hitSlop={{ top: 2, bottom: 2 }}
            onPress={() => {
              if (confirmDeleteId) app.readerNotes.removeEntry(confirmDeleteId);
              setConfirmDeleteId(null);
            }}
            style={[styles.dlgBtn, { backgroundColor: palette.warn }]}
          >
            <Text style={{ color: APP_COLORS.white, fontSize: 15, fontWeight: '600' }}>删除</Text>
          </Pressable>
        </View>
      </GlassModal>
    </>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  compose: {
    borderRadius: 16,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 16,
  },
  composeInput: {
    minHeight: 46,
    fontSize: 14,
    lineHeight: 21.7,
    padding: 0,
    textAlignVertical: 'top',
  },
  composeFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  curPageBadge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  curPageText: {
    fontSize: 12,
  },
  submitBtn: {
    height: 28,
    paddingHorizontal: 14,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitText: {
    fontSize: 12,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 20,
  },
  empty: {
    fontSize: 13,
    textAlign: 'center',
    marginTop: 32,
  },
  timeline: {
    paddingLeft: 18,
    position: 'relative',
  },
  timelineAxis: {
    position: 'absolute',
    left: 5,
    top: 8,
    bottom: 8,
    width: 1,
  },
  groupGap: {
    marginTop: 6,
  },
  ghd: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
    position: 'relative',
  },
  ghdRing: {
    position: 'absolute',
    left: -16,
    width: 7,
    height: 7,
    borderRadius: 3.5,
    borderWidth: 1.5,
  },
  ghdText: {
    fontSize: 11,
    letterSpacing: 1.98,
    marginRight: 10,
  },
  ghdRule: {
    flex: 1,
    height: 1,
  },
  ncard: {
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 11,
    paddingHorizontal: 13,
    marginBottom: 8,
  },
  noteQuote: {
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 4,
    fontStyle: 'italic',
  },
  noteText: {
    fontSize: 13.5,
    lineHeight: 21,
    marginBottom: 8,
  },
  ncardFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 0,
  },
  pageChip: {
    height: 24,
    paddingHorizontal: 10,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  pageChipDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  pageChipText: {
    fontSize: 11.5,
  },
  noteTime: {
    fontSize: 11,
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
