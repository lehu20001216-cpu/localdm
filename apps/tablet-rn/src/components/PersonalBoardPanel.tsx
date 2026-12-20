import React, { useMemo, useState } from 'react';
import { Image, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { NotebookEntry } from '../data/readerNotes';
import type { BoardRect, BoardStroke, BoardStrokePoint } from '../data/personalBoardStore';
import { ExtraIconButton } from '../v2-pages/icons';
import { IconButton, V2Pressable } from '../v2/kit';
import { SONG, mix, useV2 } from '../v2/theme';
import {
  isPersonalBoardNativeActive,
  PersonalBoardCanvas,
  type BoardToolMode,
  type PersonalBoardLassoSelection,
} from './PersonalBoardCanvas';

export type PersonalBoardViewMode = 'canvas' | 'list';

export interface PersonalBoardPanelProps {
  entries: readonly NotebookEntry[];
  strokes: readonly BoardStroke[];
  currentPageNum: number | null;
  canUndo: boolean;
  canRedo: boolean;
  hasClipboardItem: boolean;
  allowFingerDrawing?: boolean;
  showToolPicker?: boolean;
  embeddedInReader?: boolean;
  onAddTextBox: (text: string, pageNum: number) => void;
  onCreateTextBox?: (rect: BoardRect, autoWidth: boolean) => string | null | void;
  onResizeEntry?: (entryId: string, frame: BoardRect, autoWidth: boolean) => void;
  onCopyEntry?: (entry: NotebookEntry) => void;
  onCopyLasso?: (selection: PersonalBoardLassoSelection) => void;
  onCommitStroke: (points: BoardStrokePoint[], color: string) => void;
  onSyncNativeStrokes?: (strokes: BoardStroke[]) => void;
  onEraseAt: (x: number, y: number) => void;
  onMoveEntry: (entryId: string, toX: number, toY: number) => void;
  onUpdateEntryText: (entryId: string, text: string) => void;
  onDeleteEntry: (entryId: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClearBoard: () => void;
  onPasteFromClipboard: (x?: number, y?: number) => void;
  onJumpToSource: (entry: NotebookEntry) => void;
  onClose: () => void;
}

interface PageGroup {
  key: string;
  title: string;
  pageNum: number | null;
  items: NotebookEntry[];
}

function buildPageGroups(
  entries: readonly NotebookEntry[],
  onlyCurrentPage: boolean,
  currentPageNum: number | null,
): PageGroup[] {
  const byPage = new Map<number, NotebookEntry[]>();
  const cardItems: NotebookEntry[] = [];
  const messageItems: NotebookEntry[] = [];
  const otherItems: NotebookEntry[] = [];

  for (const entry of entries) {
    if (onlyCurrentPage && currentPageNum !== null && entry.page !== currentPageNum) {
      continue;
    }
    if (entry.page > 0) {
      const list = byPage.get(entry.page) ?? [];
      list.push(entry);
      byPage.set(entry.page, list);
    } else if (entry.sourceChannel === 'card' || entry.cardId) {
      cardItems.push(entry);
    } else if (entry.sourceChannel === 'talk' || entry.sourceChannel === 'whisper' || entry.quote) {
      messageItems.push(entry);
    } else {
      otherItems.push(entry);
    }
  }

  const groups: PageGroup[] = [];
  const sortedPages = Array.from(byPage.keys()).sort((a, b) => a - b);
  for (const pg of sortedPages) {
    groups.push({
      key: `page-${pg}`,
      title: `角色本 ${pg}`,
      pageNum: pg,
      items: byPage.get(pg) ?? [],
    });
  }
  if (!onlyCurrentPage) {
    if (cardItems.length > 0) {
      groups.push({ key: 'cards', title: '线索', pageNum: null, items: cardItems });
    }
    if (messageItems.length > 0) {
      groups.push({ key: 'messages', title: '对话摘录', pageNum: null, items: messageItems });
    }
    if (otherItems.length > 0) {
      groups.push({ key: 'other', title: '没有出处', pageNum: null, items: otherItems });
    }
  }
  return groups;
}

export function PersonalBoardPanel(props: PersonalBoardPanelProps) {
  const { c, dark, dt, db } = useV2();
  const penColors = useMemo(
    () => (dark ? (['#f4ece1', c.acc, '#f0a08c'] as const) : (['#241815', c.acc, '#a63621'] as const)),
    [dark, c.acc],
  );
  const [viewMode, setViewMode] = useState<PersonalBoardViewMode>('canvas');
  const [onlyCurrentPage, setOnlyCurrentPage] = useState(false);
  const [toolMode, setToolMode] = useState<BoardToolMode>('scroll');
  const [penColorIndex, setPenColorIndex] = useState<number>(0);
  const penColor = penColors[penColorIndex] ?? penColors[0];
  const [composerOpen, setComposerOpen] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [focusedEntryId, setFocusedEntryId] = useState<string | null>(null);
  const nativeActive = isPersonalBoardNativeActive();

  const pageGroups = useMemo(
    () => buildPageGroups(props.entries, onlyCurrentPage, props.currentPageNum),
    [props.entries, onlyCurrentPage, props.currentPageNum],
  );

  const handleSaveDraft = () => {
    const trimmed = draftText.trim();
    if (!trimmed) return;
    props.onAddTextBox(trimmed, props.currentPageNum ?? 0);
    setDraftText('');
    setComposerOpen(false);
  };

  // 黑板页里画布铺满（和共享一致），工具条让开顶部切换条和底部导航。
  const topBarOffset = props.embeddedInReader ? dt + 4 : dt + 64;
  const bottomBarOffset = props.embeddedInReader ? 72 + db : 80 + db;

  return (
    <View
      testID="personal-board-panel"
      style={[
        styles.root,
        {
          backgroundColor: dark ? '#141d19' : c.bg,
          borderLeftColor: c.hair,
        },
      ]}
    >
      {/* Main content rendered underneath floating controls so slate fills panel cleanly */}
      {viewMode === 'canvas' ? (
        <View style={styles.body}>
          <PersonalBoardCanvas
            entries={props.entries}
            strokes={props.strokes}
            currentPageNum={props.currentPageNum}
            onlyCurrentPage={onlyCurrentPage}
            toolMode={toolMode}
            penColor={penColor}
            allowFingerDrawing={false}
            showToolPicker={props.showToolPicker}
            canUndo={props.canUndo}
            canRedo={props.canRedo}
            hasClipboardItem={props.hasClipboardItem}
            focusedEntryId={focusedEntryId}
            onCommitStroke={(pts) => props.onCommitStroke(pts, penColor)}
            onSyncNativeStrokes={props.onSyncNativeStrokes}
            onEraseAt={props.onEraseAt}
            onMoveEntry={props.onMoveEntry}
            onResizeEntry={props.onResizeEntry}
            onCreateTextBox={props.onCreateTextBox}
            onCopyEntry={props.onCopyEntry}
            onCopyLasso={props.onCopyLasso}
            onUpdateEntryText={props.onUpdateEntryText}
            onDeleteEntry={props.onDeleteEntry}
            onJumpToSource={props.onJumpToSource}
            onPasteAt={(x, y) => props.onPasteFromClipboard(x, y)}
            onSystemUndoRedo={(action) => {
              if (action === 'undo') props.onUndo();
              else props.onRedo();
            }}
          />

          {/* Compact bottom tool bar: trimmed to hint + clear when native PKToolPicker is active */}
          <View
            testID="personal-board-toolbar"
            style={[
              styles.bottomToolbar,
              {
                bottom: bottomBarOffset,
                backgroundColor: mix(c.pop, 0.9),
                borderColor: c.hair,
              },
              Platform.OS === 'web'
                ? ({ backdropFilter: 'blur(18px)', WebkitBackdropFilter: 'blur(18px)' } as object)
                : null,
            ]}
          >
            {nativeActive ? (
              <Text
                testID="personal-board-native-hint"
                style={{ fontFamily: SONG, fontSize: 12, color: c.ink3, paddingHorizontal: 6 }}
              >
                手写笔直写
              </Text>
            ) : (
              <>
                <V2Pressable
                  testID="personal-board-tool-scroll"
                  accessibilityRole="button"
                  accessibilityLabel="滚动模式"
                  onPress={() => setToolMode('scroll')}
                  style={[styles.toolChip, toolMode === 'scroll' ? { backgroundColor: mix(c.acc, 0.2) } : null]}
                >
                  <Text style={{ fontFamily: SONG, fontSize: 13, color: toolMode === 'scroll' ? c.acc : c.ink2 }}>
                    浏览
                  </Text>
                </V2Pressable>
                <V2Pressable
                  testID="personal-board-tool-pen"
                  accessibilityRole="button"
                  accessibilityLabel="黑板写字"
                  onPress={() => setToolMode('pen')}
                  style={[styles.toolChip, toolMode === 'pen' ? { backgroundColor: mix(c.acc, 0.2) } : null]}
                >
                  <Text style={{ fontFamily: SONG, fontSize: 13, color: toolMode === 'pen' ? c.acc : c.ink2 }}>
                    写字
                  </Text>
                </V2Pressable>
                <V2Pressable
                  testID="personal-board-tool-eraser"
                  accessibilityRole="button"
                  accessibilityLabel="黑板橡皮"
                  onPress={() => setToolMode('eraser')}
                  style={[styles.toolChip, toolMode === 'eraser' ? { backgroundColor: mix(c.acc, 0.2) } : null]}
                >
                  <Text style={{ fontFamily: SONG, fontSize: 13, color: toolMode === 'eraser' ? c.acc : c.ink2 }}>
                    橡皮
                  </Text>
                </V2Pressable>
                <V2Pressable
                  testID="personal-board-tool-lasso"
                  accessibilityRole="button"
                  accessibilityLabel="套索选择"
                  onPress={() => setToolMode(toolMode === 'lasso' ? 'scroll' : 'lasso')}
                  style={[styles.toolChip, toolMode === 'lasso' ? { backgroundColor: mix(c.acc, 0.2) } : null]}
                >
                  <Text style={{ fontFamily: SONG, fontSize: 13, color: toolMode === 'lasso' ? c.acc : c.ink2 }}>
                    整理
                  </Text>
                </V2Pressable>
                <View style={styles.colorRow}>
                  {penColors.map((hex, idx) => (
                    <V2Pressable
                      key={hex}
                      testID={`personal-board-color-${hex.slice(1)}`}
                      accessibilityRole="radio"
                      accessibilityLabel={`选择笔色 ${hex}`}
                      accessibilityState={{ checked: penColorIndex === idx }}
                      hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                      onPress={() => {
                        setPenColorIndex(idx);
                        setToolMode('pen');
                      }}
                      style={styles.colorDotHit}
                    >
                      <View
                        style={[
                          styles.colorDot,
                          {
                            backgroundColor: hex,
                            borderColor: penColorIndex === idx ? c.acc : c.hair,
                            borderWidth: penColorIndex === idx ? 2 : 1,
                          },
                        ]}
                      />
                    </V2Pressable>
                  ))}
                </View>
              </>
            )}
            <V2Pressable
              testID="personal-board-clear-btn"
              accessibilityRole="button"
              accessibilityLabel="清空个人黑板"
              onPress={props.onClearBoard}
              style={styles.toolChip}
            >
              <Text style={{ fontFamily: SONG, fontSize: 13, color: c.ink3 }}>清空</Text>
            </V2Pressable>
          </View>
        </View>
      ) : (
        <ScrollView
          testID="personal-board-page-list"
          style={[styles.listRoot, { backgroundColor: dark ? '#141d19' : c.bg }]}
          contentContainerStyle={[styles.listContent, { paddingTop: topBarOffset + 66, paddingBottom: 88 + db }]}
          showsVerticalScrollIndicator={false}
        >
          {pageGroups.length === 0 ? (
            <View testID="personal-board-list-empty" style={styles.emptyBox}>
              <Text style={{ fontFamily: SONG, fontSize: 16, color: c.ink3 }}>
                {onlyCurrentPage && props.currentPageNum
                  ? `第 ${props.currentPageNum} 页还没有记录`
                  : '个人黑板还没有记录，可在上方新建文字框或从角色本截取'}
              </Text>
            </View>
          ) : (
            pageGroups.map((group) => (
              <View key={group.key} testID={`personal-board-group-${group.key}`} style={styles.groupBlock}>
                <Text style={[styles.groupTitle, { color: c.ink3 }]}>{group.title}</Text>
                {group.items.map((entry) => {
                  const isCapture = entry.kind === 'capture' || Boolean(entry.imageDataUri);
                  return (
                    <View
                      key={entry.id}
                      testID={`personal-board-list-item-${entry.id}`}
                      style={[styles.listItem, { borderBottomColor: c.hair }]}
                    >
                      <V2Pressable
                        testID={`personal-board-list-locate-${entry.id}`}
                        accessibilityRole="button"
                        accessibilityLabel={`在画布中定位：${entry.text || entry.sourceLabel || '截取片段'}`}
                        onPress={() => {
                          setFocusedEntryId(entry.id);
                          setViewMode('canvas');
                        }}
                        style={styles.listItemBody}
                      >
                        {isCapture && entry.imageDataUri ? (
                          <Image
                            source={{ uri: entry.imageDataUri }}
                            resizeMode="cover"
                            style={[styles.listThumb, { backgroundColor: c.paper }]}
                          />
                        ) : null}
                        <View style={styles.listTextCol}>
                          {entry.quote ? (
                            <Text style={{ fontFamily: SONG, fontSize: 13, color: c.ink2 }} numberOfLines={2}>
                              {entry.speakerName ? `${entry.speakerName}：「${entry.quote}」` : `「${entry.quote}」`}
                            </Text>
                          ) : null}
                          <Text style={{ fontFamily: SONG, fontSize: 16, lineHeight: 24, color: c.ink }}>
                            {entry.text || (isCapture ? `${entry.sourceLabel ?? '角色本截取'}` : '')}
                          </Text>
                          {entry.createdAt ? (
                            <Text style={{ fontFamily: SONG, fontSize: 12, color: c.ink3 }}>{entry.createdAt}</Text>
                          ) : null}
                        </View>
                      </V2Pressable>
                      {entry.page > 0 && (
                        <V2Pressable
                          testID={`personal-board-list-jump-${entry.id}`}
                          accessibilityRole="button"
                          accessibilityLabel={`跳回第 ${entry.page} 页`}
                          onPress={() => props.onJumpToSource(entry)}
                          style={[styles.jumpChip, { borderColor: c.hair, backgroundColor: mix(c.pop, 0.72) }]}
                        >
                          <Text style={{ fontFamily: SONG, fontSize: 12, color: c.acc }}>跳回</Text>
                        </V2Pressable>
                      )}
                    </View>
                  );
                })}
              </View>
            ))
          )}
        </ScrollView>
      )}

      {/* Floating top control bar: matches design `.sw` (green toggle) + circular list button, no heavy divider */}
      <View
        testID="personal-board-header"
        pointerEvents="box-none"
        style={[
          styles.header,
          {
            top: topBarOffset + (props.embeddedInReader ? 10 : 10),
          },
        ]}
      >
        <View style={styles.headerLeft}>
          <V2Pressable
            testID="personal-board-page-only-toggle"
            accessibilityRole="switch"
            accessibilityLabel="只看本页"
            accessibilityState={{ checked: onlyCurrentPage }}
            onPress={() => setOnlyCurrentPage((prev) => !prev)}
            style={styles.switchRow}
          >
            <View
              style={[
                styles.switchTrack,
                {
                  backgroundColor: onlyCurrentPage ? c.toggleOn : 'rgba(255,255,255,0.18)',
                  borderColor: onlyCurrentPage ? c.toggleOn : c.hair,
                },
              ]}
            >
              <View
                style={[
                  styles.switchThumb,
                  {
                    backgroundColor: '#ffffff',
                    transform: [{ translateX: onlyCurrentPage ? 16 : 0 }],
                  },
                ]}
              />
            </View>
            <Text style={[styles.switchLabel, { color: onlyCurrentPage ? c.ink : c.ink2 }]}>
              本页
            </Text>
          </V2Pressable>

          <View
            style={[
              styles.listTogglePill,
              {
                backgroundColor: viewMode === 'list' ? mix(c.acc, 0.16) : mix(c.pop, 0.55),
                borderColor: c.hair,
              },
              Platform.OS === 'web'
                ? ({ backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)' } as object)
                : null,
            ]}
          >
            <ExtraIconButton
              testID="personal-board-view-toggle"
              icon="list"
              label={viewMode === 'list' ? '切回画布' : '按页列表'}
              on={viewMode === 'list'}
              size={38}
              iconSize={19}
              onPress={() => setViewMode((m) => (m === 'canvas' ? 'list' : 'canvas'))}
            />
          </View>
        </View>

        <View
          style={[
            styles.headerRight,
            !props.embeddedInReader ? { marginRight: 44 } : null,
            {
              backgroundColor: mix(c.pop, 0.55),
              borderColor: c.hair,
            },
            Platform.OS === 'web'
              ? ({ backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)' } as object)
              : null,
          ]}
        >
          <ExtraIconButton
            testID="personal-board-add-text-btn"
            icon="textBox"
            label="新建文字框"
            on={toolMode === 'text' || composerOpen}
            size={36}
            iconSize={18}
            onPress={() => {
              if (viewMode === 'canvas' && props.onCreateTextBox) {
                setComposerOpen(false);
                setToolMode((m) => (m === 'text' ? 'scroll' : 'text'));
              } else {
                setComposerOpen((prev) => !prev);
              }
            }}
          />
          {props.hasClipboardItem && (
            <V2Pressable
              testID="personal-board-paste-btn"
              accessibilityRole="button"
              accessibilityLabel="粘贴到个人黑板"
              onPress={() => props.onPasteFromClipboard()}
              style={[styles.pillBtn, { borderColor: c.acc, backgroundColor: mix(c.acc, 0.14) }]}
            >
              <Text style={{ fontFamily: SONG, fontSize: 13, fontWeight: '600', color: c.acc }}>粘贴</Text>
            </V2Pressable>
          )}
          <ExtraIconButton
            testID="personal-board-undo-btn"
            icon="undo"
            label="撤销"
            size={36}
            iconSize={18}
            disabled={!props.canUndo}
            accessibilityState={{ disabled: !props.canUndo }}
            onPress={props.onUndo}
          />
          <ExtraIconButton
            testID="personal-board-redo-btn"
            icon="redo"
            label="重做"
            size={36}
            iconSize={18}
            disabled={!props.canRedo}
            accessibilityState={{ disabled: !props.canRedo }}
            onPress={props.onRedo}
          />
          <IconButton
            testID="personal-board-close-btn"
            icon="x"
            label="收起个人黑板"
            size={18}
            onPress={props.onClose}
          />
        </View>
      </View>

      {/* Inline quick text box composer */}
      {composerOpen && (
        <View
          testID="personal-board-text-composer"
          style={[
            styles.composerBar,
            {
              top: topBarOffset + 62,
              backgroundColor: mix(c.pop, 0.94),
              borderColor: c.hair,
            },
          ]}
        >
          <TextInput
            testID="personal-board-text-draft"
            accessibilityLabel="输入黑板文字"
            placeholder={props.currentPageNum ? `写下关于第 ${props.currentPageNum} 页的推理…` : '写下推理文字…'}
            placeholderTextColor={c.ink3}
            value={draftText}
            onChangeText={setDraftText}
            multiline
            style={[styles.composerInput, { color: c.ink, borderColor: c.hair, backgroundColor: mix(c.bg, 0.78) }]}
          />
          <V2Pressable
            testID="personal-board-text-submit"
            accessibilityRole="button"
            accessibilityLabel="贴上文字框"
            disabled={!draftText.trim()}
            onPress={handleSaveDraft}
            style={[
              styles.composerSubmit,
              { backgroundColor: draftText.trim() ? c.acc : c.soft },
            ]}
          >
            <Text
              style={{
                fontFamily: SONG,
                fontSize: 14,
                fontWeight: '700',
                color: draftText.trim() ? c.on : c.ink3,
              }}
            >
              贴上
            </Text>
          </V2Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    position: 'relative',
    borderLeftWidth: StyleSheet.hairlineWidth,
  },
  header: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 22,
    gap: 8,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  listTogglePill: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
    paddingHorizontal: 4,
  },
  switchTrack: {
    width: 38,
    height: 22,
    borderRadius: 11,
    padding: 2,
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  switchThumb: {
    width: 18,
    height: 18,
    borderRadius: 9,
  },
  switchLabel: {
    fontFamily: SONG,
    fontSize: 15,
    fontWeight: '600',
  },
  pillBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 36,
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  composerBar: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 15,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  composerInput: {
    flex: 1,
    fontFamily: SONG,
    fontSize: 14,
    lineHeight: 20,
    minHeight: 44,
    maxHeight: 96,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  composerSubmit: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
  },
  body: {
    flex: 1,
    position: 'relative',
  },
  bottomToolbar: {
    position: 'absolute',
    left: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  toolChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    minHeight: 36,
    justifyContent: 'center',
    borderRadius: 999,
  },
  colorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 2,
  },
  colorDotHit: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 16,
  },
  colorDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
  },
  listRoot: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 22,
    paddingTop: 18,
  },
  emptyBox: {
    paddingVertical: 64,
    alignItems: 'center',
  },
  groupBlock: {
    marginBottom: 24,
  },
  groupTitle: {
    fontFamily: SONG,
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 8,
  },
  listItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  listItemBody: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  listThumb: {
    width: 96,
    height: 54,
    borderRadius: 6,
  },
  listTextCol: {
    flex: 1,
    gap: 3,
  },
  jumpChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 36,
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
