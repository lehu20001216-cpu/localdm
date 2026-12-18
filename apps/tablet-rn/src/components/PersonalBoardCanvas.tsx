import React, { useMemo, useRef, useState } from 'react';
import {
  Image,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Svg, { Polyline } from 'react-native-svg';
import { requireNativeViewManager } from 'expo-modules-core';
import { isNativeBoardCanvasAvailable } from '../data/nativeBridge';
import type { NotebookEntry } from '../data/readerNotes';
import {
  resolveBoardEntriesWithLayout,
  type BoardRect,
  type BoardStroke,
  type BoardStrokePoint,
} from '../data/personalBoardStore';
import { V2Pressable } from '../v2/kit';
import { SONG, mix, useV2 } from '../v2/theme';

export type BoardToolMode = 'scroll' | 'pen' | 'eraser';

export interface PersonalBoardCanvasProps {
  entries: readonly NotebookEntry[];
  strokes: readonly BoardStroke[];
  currentPageNum: number | null;
  onlyCurrentPage: boolean;
  toolMode: BoardToolMode;
  penColor: string;
  allowFingerDrawing?: boolean;
  showToolPicker?: boolean;
  hasClipboardItem: boolean;
  focusedEntryId?: string | null;
  onCommitStroke: (points: BoardStrokePoint[]) => void;
  onEraseAt: (x: number, y: number) => void;
  onMoveEntry: (entryId: string, toX: number, toY: number) => void;
  onUpdateEntryText: (entryId: string, text: string) => void;
  onDeleteEntry: (entryId: string) => void;
  onJumpToSource: (entry: NotebookEntry) => void;
  onPasteAt: (x: number, y: number) => void;
  onSystemUndoRedo?: (action: 'undo' | 'redo') => void;
}

const CANVAS_W = 1400;
const CANVAS_H = 1800;
const LONG_PRESS_DRAG_MS = 500;

let CachedNativeBoardView: React.ComponentType<Record<string, unknown>> | null | undefined;
function getNativeBoardView(): React.ComponentType<Record<string, unknown>> | null {
  if (Platform.OS !== 'ios' || !isNativeBoardCanvasAvailable()) return null;
  if (CachedNativeBoardView !== undefined) return CachedNativeBoardView;
  try {
    CachedNativeBoardView = requireNativeViewManager('LocalDmBoardCanvas');
  } catch {
    CachedNativeBoardView = null;
  }
  return CachedNativeBoardView;
}

function isEntryDimmed(entry: NotebookEntry, onlyCurrentPage: boolean, currentPageNum: number | null): boolean {
  if (!onlyCurrentPage || currentPageNum === null) return false;
  return entry.page !== currentPageNum;
}

interface BoardItemCardProps {
  entry: NotebookEntry;
  frame: BoardRect;
  dimmed: boolean;
  highlighted: boolean;
  onMove: (toX: number, toY: number) => void;
  onUpdateText: (text: string) => void;
  onDelete: () => void;
  onJumpToSource: () => void;
}

function BoardItemCard({
  entry,
  frame,
  dimmed,
  highlighted,
  onMove,
  onUpdateText,
  onDelete,
  onJumpToSource,
}: BoardItemCardProps) {
  const { c } = useV2();
  const [dragging, setDragging] = useState(false);
  const [dragOffset, setDragOffset] = useState({ dx: 0, dy: 0 });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(entry.text);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragActiveRef = useRef(false);
  const frameRef = useRef(frame);
  frameRef.current = frame;

  const isCapture = entry.kind === 'capture' || Boolean(entry.imageDataUri);
  const sourceLabel = entry.sourceLabel || (entry.page > 0 ? `角色本 第 ${entry.page} 页` : null);

  const clearHoldTimer = () => {
    if (holdTimerRef.current !== null) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: () => dragActiveRef.current,
        onPanResponderGrant: () => {
          dragActiveRef.current = false;
          clearHoldTimer();
          holdTimerRef.current = setTimeout(() => {
            dragActiveRef.current = true;
            setDragging(true);
          }, LONG_PRESS_DRAG_MS);
        },
        onPanResponderMove: (_, g) => {
          if (!dragActiveRef.current) {
            if (Math.abs(g.dx) > 10 || Math.abs(g.dy) > 10) {
              clearHoldTimer();
            }
            return;
          }
          setDragOffset({ dx: g.dx, dy: g.dy });
        },
        onPanResponderRelease: (_, g) => {
          clearHoldTimer();
          if (dragActiveRef.current) {
            const nextX = Math.max(12, Math.round(frameRef.current.x + g.dx));
            const nextY = Math.max(12, Math.round(frameRef.current.y + g.dy));
            onMove(nextX, nextY);
          }
          dragActiveRef.current = false;
          setDragging(false);
          setDragOffset({ dx: 0, dy: 0 });
        },
        onPanResponderTerminate: () => {
          clearHoldTimer();
          dragActiveRef.current = false;
          setDragging(false);
          setDragOffset({ dx: 0, dy: 0 });
        },
      }),
    [onMove],
  );

  const commitEdit = () => {
    setEditing(false);
    if (draft.trim() && draft.trim() !== entry.text) {
      onUpdateText(draft.trim());
    } else {
      setDraft(entry.text);
    }
  };

  return (
    <View
      testID={`board-item-${entry.id}`}
      style={[
        styles.itemCard,
        {
          left: frame.x + dragOffset.dx,
          top: frame.y + dragOffset.dy,
          width: frame.width,
          minHeight: frame.height,
          opacity: dimmed ? 0.22 : 1,
          backgroundColor: isCapture ? '#f3f1ec' : mix(c.pop, 0.88),
          borderColor: dragging || highlighted ? c.acc : c.hair,
          borderWidth: dragging || highlighted ? 1.5 : StyleSheet.hairlineWidth,
        },
      ]}
      {...panResponder.panHandlers}
    >
      {isCapture && entry.imageDataUri ? (
        <Image
          testID={`board-sticker-img-${entry.id}`}
          source={{ uri: entry.imageDataUri }}
          resizeMode="cover"
          style={styles.stickerImage}
        />
      ) : editing ? (
        <TextInput
          testID={`board-text-input-${entry.id}`}
          accessibilityLabel="编辑黑板文字框"
          multiline
          autoFocus
          value={draft}
          onChangeText={setDraft}
          onBlur={commitEdit}
          style={[styles.textInput, { color: c.ink }]}
        />
      ) : (
        <Pressable
          testID={`board-text-body-${entry.id}`}
          accessibilityRole="button"
          accessibilityLabel={`编辑文字：${entry.text || entry.quote || '空笔记'}`}
          onPress={() => {
            setDraft(entry.text);
            setEditing(true);
          }}
          style={styles.textBody}
        >
          {entry.quote ? (
            <Text style={[styles.quoteText, { color: c.ink2 }]} numberOfLines={2}>
              {entry.speakerName ? `${entry.speakerName}：「${entry.quote}」` : `「${entry.quote}」`}
            </Text>
          ) : null}
          <Text style={[styles.mainText, { color: c.ink }]}>
            {entry.text || (entry.quote ? '' : '点击输入笔记内容')}
          </Text>
        </Pressable>
      )}

      <View style={styles.itemFooter}>
        {sourceLabel ? (
          <V2Pressable
            testID={`board-item-source-${entry.id}`}
            accessibilityRole="button"
            accessibilityLabel={`跳回${sourceLabel}`}
            onPress={onJumpToSource}
            style={[
              styles.sourceBadge,
              {
                backgroundColor: isCapture ? 'rgba(20, 26, 23, 0.82)' : mix(c.bg, 0.72),
                borderColor: c.hair,
              },
            ]}
          >
            <Text style={[styles.sourceText, { color: c.acc }]}>{sourceLabel}</Text>
          </V2Pressable>
        ) : (
          <View />
        )}

        <V2Pressable
          testID={`board-item-delete-${entry.id}`}
          accessibilityRole="button"
          accessibilityLabel="删除该条目"
          onPress={onDelete}
          style={[
            styles.deleteChip,
            { backgroundColor: isCapture ? 'rgba(20, 26, 23, 0.78)' : mix(c.bg, 0.65) },
          ]}
        >
          <Text style={{ fontFamily: SONG, fontSize: 12, color: c.ink2 }}>删除</Text>
        </V2Pressable>
      </View>
    </View>
  );
}

export function PersonalBoardCanvas(props: PersonalBoardCanvasProps) {
  const { c } = useV2();
  const [draftPoints, setDraftPoints] = useState<BoardStrokePoint[] | null>(null);
  const [pasteMenuPos, setPasteMenuPos] = useState<{ x: number; y: number } | null>(null);
  const draftPointsRef = useRef<BoardStrokePoint[]>([]);

  const laidOut = useMemo(() => resolveBoardEntriesWithLayout(props.entries), [props.entries]);

  const NativeView = getNativeBoardView();
  const elementsJson = useMemo(() => {
    if (!NativeView) return '[]';
    return JSON.stringify(
      laidOut.map(({ entry, frame }) => ({
        id: entry.id,
        kind: entry.kind === 'capture' || Boolean(entry.imageDataUri) ? 'sticker' : 'text',
        x: frame.x,
        y: frame.y,
        width: frame.width,
        height: frame.height,
        text: entry.text,
        imageDataUri: entry.imageDataUri ?? null,
        sourceLabel: entry.sourceLabel ?? (entry.page > 0 ? `角色本 第 ${entry.page} 页` : null),
        dimmed: isEntryDimmed(entry, props.onlyCurrentPage, props.currentPageNum),
      })),
    );
  }, [NativeView, laidOut, props.onlyCurrentPage, props.currentPageNum]);

  const drawPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => props.toolMode === 'pen' || props.toolMode === 'eraser',
        onMoveShouldSetPanResponder: () => props.toolMode === 'pen' || props.toolMode === 'eraser',
        onPanResponderGrant: (e) => {
          const { locationX, locationY } = e.nativeEvent;
          setPasteMenuPos(null);
          if (props.toolMode === 'eraser') {
            props.onEraseAt(locationX, locationY);
            return;
          }
          const pt: BoardStrokePoint = { x: locationX, y: locationY };
          draftPointsRef.current = [pt];
          setDraftPoints([pt]);
        },
        onPanResponderMove: (e) => {
          const { locationX, locationY } = e.nativeEvent;
          if (props.toolMode === 'eraser') {
            props.onEraseAt(locationX, locationY);
            return;
          }
          const next = [...draftPointsRef.current, { x: locationX, y: locationY }];
          draftPointsRef.current = next;
          setDraftPoints(next);
        },
        onPanResponderRelease: () => {
          if (props.toolMode === 'pen' && draftPointsRef.current.length > 0) {
            props.onCommitStroke(draftPointsRef.current);
          }
          draftPointsRef.current = [];
          setDraftPoints(null);
        },
        onPanResponderTerminate: () => {
          draftPointsRef.current = [];
          setDraftPoints(null);
        },
      }),
    [props],
  );

  if (NativeView) {
    return (
      <View testID="personal-board-canvas-native" style={styles.slateRoot}>
        <NativeView
          style={StyleSheet.absoluteFill}
          instanceId="personal"
          allowFingerDrawing={Boolean(props.allowFingerDrawing)}
          showToolPicker={Boolean(props.showToolPicker)}
          elementsJson={elementsJson}
          onElementMoved={(ev: { nativeEvent?: { id?: string; x?: number; y?: number } }) => {
            const payload = ev?.nativeEvent;
            if (payload?.id && typeof payload.x === 'number' && typeof payload.y === 'number') {
              props.onMoveEntry(payload.id, payload.x, payload.y);
            }
          }}
          onSystemUndoRedo={(ev: { nativeEvent?: { action?: string } }) => {
            const action = ev?.nativeEvent?.action;
            if (action === 'undo' || action === 'redo') {
              props.onSystemUndoRedo?.(action);
            }
          }}
        />
      </View>
    );
  }

  return (
    <ScrollView
      testID="personal-board-canvas"
      scrollEnabled={props.toolMode === 'scroll'}
      style={styles.slateRoot}
      contentContainerStyle={styles.canvasScrollContent}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.canvasWorld}>
        <Pressable
          testID="personal-board-blank-surface"
          delayLongPress={LONG_PRESS_DRAG_MS}
          onPress={() => setPasteMenuPos(null)}
          onLongPress={(e) => {
            if (!props.hasClipboardItem) return;
            setPasteMenuPos({
              x: Math.max(24, Math.round(e.nativeEvent.locationX)),
              y: Math.max(24, Math.round(e.nativeEvent.locationY)),
            });
          }}
          style={StyleSheet.absoluteFill}
        />
        {/* Subtle blackboard chalk-grain grid dots */}
        <View pointerEvents="none" style={styles.slateTexture} />

        {/* Elements layer (stickers + text boxes) */}
        {laidOut.map(({ entry, frame }) => (
          <BoardItemCard
            key={entry.id}
            entry={entry}
            frame={frame}
            dimmed={isEntryDimmed(entry, props.onlyCurrentPage, props.currentPageNum)}
            highlighted={props.focusedEntryId === entry.id}
            onMove={(toX, toY) => props.onMoveEntry(entry.id, toX, toY)}
            onUpdateText={(text) => props.onUpdateEntryText(entry.id, text)}
            onDelete={() => props.onDeleteEntry(entry.id)}
            onJumpToSource={() => props.onJumpToSource(entry)}
          />
        ))}

        {/* Ink layer above elements so strokes can annotate stickers */}
        <View
          testID="personal-board-ink-layer"
          pointerEvents={props.toolMode === 'scroll' ? 'none' : 'auto'}
          style={StyleSheet.absoluteFill}
          {...drawPanResponder.panHandlers}
        >
          <Svg width={CANVAS_W} height={CANVAS_H} style={StyleSheet.absoluteFill}>
            {props.strokes.map((stroke) => (
              <Polyline
                key={stroke.id}
                points={stroke.points.map((pt) => `${pt.x},${pt.y}`).join(' ')}
                fill="none"
                stroke={stroke.color}
                strokeWidth={stroke.width}
                strokeOpacity={stroke.highlighter ? 0.35 : 0.94}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ))}
            {draftPoints && draftPoints.length > 0 ? (
              <Polyline
                points={draftPoints.map((pt) => `${pt.x},${pt.y}`).join(' ')}
                fill="none"
                stroke={props.penColor}
                strokeWidth={2.6}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}
          </Svg>
        </View>

        {/* Blank canvas long-press Paste menu */}
        {pasteMenuPos && props.hasClipboardItem && (
          <View
            testID="personal-board-paste-menu"
            style={[
              styles.pasteMenu,
              {
                left: pasteMenuPos.x,
                top: pasteMenuPos.y,
                backgroundColor: mix(c.pop, 0.95),
                borderColor: c.hair,
              },
            ]}
          >
            <V2Pressable
              testID="personal-board-paste-menu-btn"
              accessibilityRole="menuitem"
              accessibilityLabel="粘贴到此处"
              onPress={() => {
                props.onPasteAt(pasteMenuPos.x, pasteMenuPos.y);
                setPasteMenuPos(null);
              }}
              style={styles.pasteMenuBtn}
            >
              <Text style={{ fontFamily: SONG, fontSize: 15, fontWeight: '600', color: c.acc }}>粘贴</Text>
            </V2Pressable>
          </View>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  slateRoot: {
    flex: 1,
    backgroundColor: '#151c19',
  },
  canvasScrollContent: {
    minHeight: CANVAS_H,
  },
  canvasWorld: {
    width: CANVAS_W,
    height: CANVAS_H,
    position: 'relative',
  },
  slateTexture: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(28, 38, 34, 0.42)',
  },
  itemCard: {
    position: 'absolute',
    borderRadius: 10,
    overflow: 'hidden',
    padding: 10,
    gap: 8,
  },
  stickerImage: {
    width: '100%',
    height: 104,
    borderRadius: 6,
    backgroundColor: '#ebe7dc',
  },
  textBody: {
    minHeight: 54,
    gap: 4,
  },
  textInput: {
    fontFamily: SONG,
    fontSize: 15,
    lineHeight: 22,
    minHeight: 60,
    padding: 4,
  },
  quoteText: {
    fontFamily: SONG,
    fontSize: 13,
    lineHeight: 19,
  },
  mainText: {
    fontFamily: SONG,
    fontSize: 15,
    lineHeight: 22,
  },
  itemFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sourceBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  sourceText: {
    fontFamily: SONG,
    fontSize: 12,
    fontWeight: '600',
  },
  deleteChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  pasteMenu: {
    position: 'absolute',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    elevation: 6,
  },
  pasteMenuBtn: {
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
});
