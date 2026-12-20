import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Svg, { Polyline } from 'react-native-svg';
import { requireNativeViewManager } from 'expo-modules-core';
import { BoardCanvasBridge, isNativeBoardCanvasAvailable } from '../data/nativeBridge';
import type { NotebookEntry } from '../data/readerNotes';
import {
  computeBoardStrokesRenderSignature,
  parseNativeBoardStrokesJson,
  resolveBoardEntriesWithLayout,
  serializeBoardStrokesToNativeJson,
  type BoardRect,
  type BoardStroke,
  type BoardStrokePoint,
} from '../data/personalBoardStore';
import { V2Pressable } from '../v2/kit';
import { SONG, mix, useV2 } from '../v2/theme';
import { BoardSlateSurface } from './BoardSlateSurface';
import { BOARD_MIN_TEXT_HEIGHT, BOARD_MIN_TEXT_WIDTH, clampBoardZoom } from './boardConstants';
import { BoardDotGrid } from './BoardDotGrid';
import { BoardTextResizeHandles, type TextBoxFrame } from './BoardTextResizeHandles';

export type BoardToolMode = 'scroll' | 'pen' | 'eraser' | 'lasso' | 'text';

export interface PersonalBoardLassoSelection {
  rect: BoardRect;
  entryIds: string[];
  strokeIds: string[];
}

export interface PersonalBoardCanvasProps {
  entries: readonly NotebookEntry[];
  strokes: readonly BoardStroke[];
  currentPageNum: number | null;
  onlyCurrentPage: boolean;
  toolMode: BoardToolMode;
  penColor: string;
  allowFingerDrawing?: boolean;
  showToolPicker?: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  hasClipboardItem: boolean;
  focusedEntryId?: string | null;
  onCommitStroke: (points: BoardStrokePoint[]) => void;
  onSyncNativeStrokes?: (strokes: BoardStroke[]) => void;
  onEraseAt: (x: number, y: number) => void;
  onMoveEntry: (entryId: string, toX: number, toY: number) => void;
  onResizeEntry?: (entryId: string, frame: BoardRect, autoWidth: boolean) => void;
  onCreateTextBox?: (rect: BoardRect, autoWidth: boolean) => string | null | void;
  onCopyEntry?: (entry: NotebookEntry) => void;
  onCopyLasso?: (selection: PersonalBoardLassoSelection) => void;
  onUpdateEntryText: (entryId: string, text: string) => void;
  onDeleteEntry: (entryId: string) => void;
  onJumpToSource: (entry: NotebookEntry) => void;
  onPasteAt: (x: number, y: number) => void;
  onSystemUndoRedo?: (action: 'undo' | 'redo') => void;
}

const CANVAS_W = 1400;
const CANVAS_H = 1800;
const LONG_PRESS_DRAG_MS = 500;

function getNativeBoardView(): React.ComponentType<Record<string, unknown>> | null {
  if (Platform.OS !== 'ios' || !isNativeBoardCanvasAvailable()) return null;
  try {
    return requireNativeViewManager('LocalDmBoardCanvas') as React.ComponentType<Record<string, unknown>> | null;
  } catch {
    return null;
  }
}

export function isPersonalBoardNativeActive(): boolean {
  return Boolean(getNativeBoardView());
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
  isSelected: boolean;
  initialEditing?: boolean;
  scale: number;
  onSelect: () => void;
  onDragStateChange?: (dragging: boolean) => void;
  onMove: (toX: number, toY: number) => void;
  onResize?: (frame: BoardRect, autoWidth: boolean) => void;
  onCopy?: () => void;
  onUpdateText: (text: string) => void;
  onDelete: () => void;
  onJumpToSource: () => void;
}

function BoardItemCard({
  entry,
  frame,
  dimmed,
  highlighted,
  isSelected,
  initialEditing = false,
  scale,
  onSelect,
  onDragStateChange,
  onMove,
  onResize,
  onCopy,
  onUpdateText,
  onDelete,
  onJumpToSource,
}: BoardItemCardProps) {
  const { c } = useV2();
  const [dragging, setDragging] = useState(false);
  const [dragOffset, setDragOffset] = useState({ dx: 0, dy: 0 });
  const [resizePreview, setResizePreview] = useState<TextBoxFrame | null>(null);
  const [editing, setEditing] = useState(initialEditing);
  const [draft, setDraft] = useState(entry.text);
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const onDragStateChangeRef = useRef(onDragStateChange);
  onDragStateChangeRef.current = onDragStateChange;
  const frameRef = useRef(frame);
  frameRef.current = frame;
  const scaleRef = useRef(scale);
  scaleRef.current = Math.max(0.1, scale);

  useEffect(() => {
    setDraft(entry.text);
  }, [entry.text]);

  useEffect(() => {
    if (initialEditing) setEditing(true);
  }, [initialEditing]);

  const isCapture = entry.kind === 'capture' || Boolean(entry.imageDataUri);
  const isCard = entry.kind === 'card' && Boolean(entry.cardId);
  const isText = !isCapture && !isCard;
  const sourceLabel = entry.sourceLabel || (entry.page > 0 ? `角色本 第 ${entry.page} 页` : null);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, g) =>
          !editingRef.current && (Math.abs(g.dx) > 6 || Math.abs(g.dy) > 6),
        onPanResponderGrant: () => {
          setDragging(true);
          onDragStateChangeRef.current?.(true);
        },
        onPanResponderMove: (_, g) => {
          setDragOffset({ dx: g.dx / scaleRef.current, dy: g.dy / scaleRef.current });
        },
        onPanResponderRelease: (_, g) => {
          const nextX = Math.round(frameRef.current.x + g.dx / scaleRef.current);
          const nextY = Math.round(frameRef.current.y + g.dy / scaleRef.current);
          onMove(nextX, nextY);
          setDragging(false);
          setDragOffset({ dx: 0, dy: 0 });
          onDragStateChangeRef.current?.(false);
        },
        onPanResponderTerminate: () => {
          setDragging(false);
          setDragOffset({ dx: 0, dy: 0 });
          onDragStateChangeRef.current?.(false);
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

  const activeFrame: TextBoxFrame = resizePreview ?? {
    x: frame.x + dragOffset.dx,
    y: frame.y + dragOffset.dy,
    width: frame.width,
    height: frame.height,
  };
  const showHandles = isText && (isSelected || editing) && Boolean(onResize);
  const autoWrap = isText && Boolean(entry.boardAutoWidth) && !resizePreview;

  return (
    <View
      testID={`board-item-${entry.id}`}
      style={[
        styles.itemCard,
        {
          left: activeFrame.x,
          top: activeFrame.y,
          minWidth: isText ? BOARD_MIN_TEXT_WIDTH : undefined,
          maxWidth: autoWrap ? 640 : undefined,
          width: autoWrap ? undefined : activeFrame.width,
          minHeight: activeFrame.height,
          overflow: showHandles ? 'visible' : 'hidden',
          opacity: dimmed ? 0.22 : 1,
          backgroundColor: isCapture ? c.paper : isCard ? c.pop : mix(c.pop, 0.88),
          borderColor: dragging || highlighted || isSelected || editing ? c.acc : c.hair,
          borderWidth: dragging || highlighted || isSelected || editing ? 1.5 : StyleSheet.hairlineWidth,
        },
      ]}
      {...panResponder.panHandlers}
    >
      {isCapture && entry.imageDataUri ? (
        <Image
          testID={`board-sticker-img-${entry.id}`}
          source={{ uri: entry.imageDataUri }}
          resizeMode="cover"
          style={[styles.stickerImage, { backgroundColor: c.paper }]}
        />
      ) : isCard ? (
        <Pressable
          testID={`board-card-body-${entry.id}`}
          accessibilityRole="button"
          accessibilityLabel={`线索卡：${entry.sourceLabel || entry.cardId}`}
          onPress={() => {
            onSelect();
            onJumpToSource();
          }}
          style={styles.cardBody}
        >
          <View style={[styles.cardBadgeRow, { backgroundColor: mix(c.acc, 0.14) }]}>
            <Text style={{ fontFamily: SONG, fontSize: 11, color: c.acc }}>线索卡</Text>
          </View>
          <Text style={[styles.cardTitleText, { color: c.ink }]}>
            {entry.sourceLabel || entry.cardId}
          </Text>
        </Pressable>
      ) : editing ? (
        <TextInput
          testID={`board-text-input-${entry.id}`}
          accessibilityLabel="编辑黑板文字框"
          multiline
          autoFocus
          value={draft}
          onChangeText={setDraft}
          onBlur={commitEdit}
          placeholderTextColor={c.ink3}
          style={[
            styles.textInput,
            {
              color: c.ink,
              backgroundColor: mix(c.bg, 0.45),
              borderColor: c.hair,
              borderWidth: StyleSheet.hairlineWidth,
              borderRadius: 6,
            },
          ]}
        />
      ) : (
        <Pressable
          testID={`board-text-body-${entry.id}`}
          accessibilityRole="button"
          accessibilityLabel={`编辑文字：${entry.text || entry.quote || '空笔记'}`}
          onPress={() => {
            onSelect();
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
                backgroundColor: isCapture ? mix(c.pop, 0.92) : mix(c.bg, 0.72),
                borderColor: c.hair,
              },
            ]}
          >
            <Text style={[styles.sourceText, { color: c.acc }]}>{sourceLabel}</Text>
          </V2Pressable>
        ) : (
          <View />
        )}

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {onCopy ? (
            <V2Pressable
              testID={`board-item-copy-${entry.id}`}
              accessibilityRole="button"
              accessibilityLabel="复制该条目"
              onPress={onCopy}
              style={[
                styles.deleteChip,
                { backgroundColor: isCapture ? mix(c.pop, 0.88) : mix(c.bg, 0.65) },
              ]}
            >
              <Text style={{ fontFamily: SONG, fontSize: 12, color: c.acc }}>复制</Text>
            </V2Pressable>
          ) : null}
          <V2Pressable
            testID={`board-item-delete-${entry.id}`}
            accessibilityRole="button"
            accessibilityLabel="删除该条目"
            onPress={onDelete}
            style={[
              styles.deleteChip,
              { backgroundColor: isCapture ? mix(c.pop, 0.88) : mix(c.bg, 0.65) },
            ]}
          >
            <Text style={{ fontFamily: SONG, fontSize: 12, color: c.ink2 }}>删除</Text>
          </V2Pressable>
        </View>
      </View>

      {showHandles && onResize ? (
        <BoardTextResizeHandles
          frame={activeFrame}
          scale={scale}
          testIDPrefix={`personal-board-text-${entry.id}`}
          onPreview={setResizePreview}
          onCommit={(next) => {
            setResizePreview(null);
            onResize(next, false);
          }}
        />
      ) : null}
    </View>
  );
}

export function PersonalBoardCanvas(props: PersonalBoardCanvasProps) {
  const { c, dark } = useV2();
  const [draftPoints, setDraftPoints] = useState<BoardStrokePoint[] | null>(null);
  const [pasteMenuPos, setPasteMenuPos] = useState<{ x: number; y: number; viewX?: number; viewY?: number } | null>(null);
  const [nativeEditEntryId, setNativeEditEntryId] = useState<string | null>(null);
  const [nativeEditDraft, setNativeEditDraft] = useState('');
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const [zoomScale, setZoomScale] = useState(1);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [autoEditEntryId, setAutoEditEntryId] = useState<string | null>(null);
  const [textDraftRect, setTextDraftRect] = useState<BoardRect | null>(null);
  const [lassoDraftRect, setLassoDraftRect] = useState<BoardRect | null>(null);
  const [lassoSelection, setLassoSelection] = useState<PersonalBoardLassoSelection | null>(null);

  const panOffsetRef = useRef(panOffset);
  panOffsetRef.current = panOffset;
  const zoomScaleRef = useRef(zoomScale);
  zoomScaleRef.current = zoomScale;
  const panStartRef = useRef<{ x: number; y: number } | null>(null);
  const pinchRef = useRef<{ dist: number; startZoom: number } | null>(null);
  const textDraftStartRef = useRef<{ x: number; y: number } | null>(null);
  const textDraftRectRef = useRef<BoardRect | null>(null);
  const lassoStartRef = useRef<{ x: number; y: number } | null>(null);
  const lassoDraftRef = useRef<BoardRect | null>(null);
  const draftPointsRef = useRef<BoardStrokePoint[]>([]);
  const lastNativeStrokeSigRef = useRef<string | null>(null);

  const laidOut = useMemo(() => resolveBoardEntriesWithLayout(props.entries), [props.entries]);
  const laidOutRef = useRef(laidOut);
  laidOutRef.current = laidOut;
  const strokesRef = useRef(props.strokes);
  strokesRef.current = props.strokes;

  useEffect(() => {
    if (props.toolMode !== 'lasso') {
      lassoStartRef.current = null;
      lassoDraftRef.current = null;
      setLassoDraftRect(null);
      setLassoSelection(null);
    }
    if (props.toolMode !== 'text') {
      textDraftStartRef.current = null;
      textDraftRectRef.current = null;
      setTextDraftRect(null);
    }
  }, [props.toolMode]);

  const NativeView = getNativeBoardView();
  const nativeActive = Boolean(NativeView);
  const elementsJson = useMemo(() => {
    if (!nativeActive) return '[]';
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
  }, [nativeActive, laidOut, props.onlyCurrentPage, props.currentPageNum]);

  const strokesRenderSignature = useMemo(
    () => (nativeActive ? computeBoardStrokesRenderSignature(props.strokes) : ''),
    [nativeActive, props.strokes],
  );

  // Sync JS stroke state (undo/redo/move-bound/clear/initial load) -> native PKCanvasView
  // Compare pure render signature (ignoring id/boundEntryId/authorRoleId) so native draws never echo back.
  useEffect(() => {
    if (!nativeActive) return;
    if (lastNativeStrokeSigRef.current === strokesRenderSignature) return;
    lastNativeStrokeSigRef.current = strokesRenderSignature;
    if (props.strokes.length === 0) {
      void BoardCanvasBridge.clearCanvas('personal');
    } else {
      void BoardCanvasBridge.applyStrokes('personal', serializeBoardStrokesToNativeJson(props.strokes));
    }
  }, [nativeActive, props.strokes, strokesRenderSignature]);

  // Sync unified undo/redo availability -> native LocalDmBoardBridgedUndoManager
  useEffect(() => {
    if (!nativeActive) return;
    void BoardCanvasBridge.syncUndoState('personal', Boolean(props.canUndo), Boolean(props.canRedo));
  }, [nativeActive, props.canUndo, props.canRedo]);

  // Scroll native PKCanvasView to focused entry when jumping from Page List
  useEffect(() => {
    if (!nativeActive || !props.focusedEntryId) return;
    const target = laidOut.find((item) => item.entry.id === props.focusedEntryId);
    if (!target) return;
    void BoardCanvasBridge.scrollToPoint('personal', target.frame.x, target.frame.y);
  }, [nativeActive, props.focusedEntryId, laidOut]);

  const toWorldPoint = (evt: { nativeEvent: { locationX: number; locationY: number } }) => ({
    x: Math.round((evt.nativeEvent.locationX - panOffsetRef.current.x) / zoomScaleRef.current),
    y: Math.round((evt.nativeEvent.locationY - panOffsetRef.current.y) / zoomScaleRef.current),
  });

  const cardDraggingRef = useRef(false);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [scrollbarsVisible, setScrollbarsVisible] = useState(false);
  const scrollbarHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const revealScrollbars = () => {
    setScrollbarsVisible(true);
    if (scrollbarHideTimerRef.current !== null) {
      clearTimeout(scrollbarHideTimerRef.current);
    }
    scrollbarHideTimerRef.current = setTimeout(() => {
      scrollbarHideTimerRef.current = null;
      setScrollbarsVisible(false);
    }, 900);
  };

  useEffect(
    () => () => {
      if (scrollbarHideTimerRef.current !== null) {
        clearTimeout(scrollbarHideTimerRef.current);
      }
    },
    [],
  );

  const panZoomResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, g) =>
          props.toolMode === 'scroll' && !cardDraggingRef.current && (Math.abs(g.dx) > 4 || Math.abs(g.dy) > 4),
        onPanResponderGrant: () => {
          panStartRef.current = { ...panOffsetRef.current };
          revealScrollbars();
        },
        onPanResponderMove: (_, g) => {
          if (!panStartRef.current) return;
          revealScrollbars();
          setPanOffset({
            x: Math.round(panStartRef.current.x + g.dx),
            y: Math.round(panStartRef.current.y + g.dy),
          });
        },
        onPanResponderRelease: () => {
          panStartRef.current = null;
        },
        onPanResponderTerminate: () => {
          panStartRef.current = null;
        },
      }),
    [props.toolMode],
  );

  const drawPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () =>
          props.toolMode === 'pen' ||
          props.toolMode === 'eraser' ||
          props.toolMode === 'lasso' ||
          props.toolMode === 'text',
        onMoveShouldSetPanResponder: () =>
          props.toolMode === 'pen' ||
          props.toolMode === 'eraser' ||
          props.toolMode === 'lasso' ||
          props.toolMode === 'text',
        onPanResponderGrant: (e) => {
          const { x, y } = toWorldPoint(e);
          setPasteMenuPos(null);
          if (props.toolMode === 'eraser') {
            props.onEraseAt(x, y);
            return;
          }
          if (props.toolMode === 'text') {
            textDraftStartRef.current = { x, y };
            const initial: BoardRect = { x, y, width: 1, height: 1 };
            textDraftRectRef.current = initial;
            setTextDraftRect(initial);
            return;
          }
          if (props.toolMode === 'lasso') {
            lassoStartRef.current = { x, y };
            const initial: BoardRect = { x, y, width: 1, height: 1 };
            lassoDraftRef.current = initial;
            setLassoDraftRect(initial);
            return;
          }
          const pt: BoardStrokePoint = { x, y };
          draftPointsRef.current = [pt];
          setDraftPoints([pt]);
        },
        onPanResponderMove: (e) => {
          const { x, y } = toWorldPoint(e);
          if (props.toolMode === 'eraser') {
            props.onEraseAt(x, y);
            return;
          }
          if (props.toolMode === 'text' && textDraftStartRef.current) {
            const s = textDraftStartRef.current;
            const nextRect: BoardRect = {
              x: Math.min(s.x, x),
              y: Math.min(s.y, y),
              width: Math.abs(x - s.x),
              height: Math.abs(y - s.y),
            };
            textDraftRectRef.current = nextRect;
            setTextDraftRect(nextRect);
            return;
          }
          if (props.toolMode === 'lasso' && lassoStartRef.current) {
            const s = lassoStartRef.current;
            const nextRect: BoardRect = {
              x: Math.min(s.x, x),
              y: Math.min(s.y, y),
              width: Math.max(2, Math.abs(x - s.x)),
              height: Math.max(2, Math.abs(y - s.y)),
            };
            lassoDraftRef.current = nextRect;
            setLassoDraftRect(nextRect);
            return;
          }
          const next = [...draftPointsRef.current, { x, y }];
          draftPointsRef.current = next;
          setDraftPoints(next);
        },
        onPanResponderRelease: () => {
          if (props.toolMode === 'pen' && draftPointsRef.current.length > 0) {
            props.onCommitStroke(draftPointsRef.current);
          } else if (props.toolMode === 'text' && textDraftStartRef.current) {
            const rect = textDraftRectRef.current;
            const start = textDraftStartRef.current;
            textDraftStartRef.current = null;
            textDraftRectRef.current = null;
            setTextDraftRect(null);
            if (rect && rect.width >= 18 && rect.height >= 18) {
              const id = props.onCreateTextBox?.(
                {
                  x: rect.x,
                  y: rect.y,
                  width: Math.max(BOARD_MIN_TEXT_WIDTH, rect.width),
                  height: Math.max(BOARD_MIN_TEXT_HEIGHT, rect.height),
                },
                false,
              );
              if (typeof id === 'string') {
                setSelectedEntryId(id);
                setAutoEditEntryId(id);
              }
            } else {
              const id = props.onCreateTextBox?.(
                { x: start.x, y: start.y, width: 140, height: 52 },
                true,
              );
              if (typeof id === 'string') {
                setSelectedEntryId(id);
                setAutoEditEntryId(id);
              }
            }
          } else if (props.toolMode === 'lasso' && lassoDraftRef.current) {
            const rect = lassoDraftRef.current;
            lassoStartRef.current = null;
            lassoDraftRef.current = null;
            setLassoDraftRect(null);
            if (rect.width >= 16 && rect.height >= 16) {
              const entryIds = laidOutRef.current
                .filter(
                  ({ frame }) =>
                    frame.x <= rect.x + rect.width &&
                    frame.x + frame.width >= rect.x &&
                    frame.y <= rect.y + rect.height &&
                    frame.y + frame.height >= rect.y,
                )
                .map(({ entry }) => entry.id);
              const strokeIds = strokesRef.current
                .filter((s) =>
                  s.points.some(
                    (pt) =>
                      pt.x >= rect.x &&
                      pt.x <= rect.x + rect.width &&
                      pt.y >= rect.y &&
                      pt.y <= rect.y + rect.height,
                  ),
                )
                .map((s) => s.id);
              if (entryIds.length > 0 || strokeIds.length > 0) {
                setLassoSelection({ rect, entryIds, strokeIds });
              } else {
                setLassoSelection(null);
              }
            }
          }
          draftPointsRef.current = [];
          setDraftPoints(null);
        },
        onPanResponderTerminate: () => {
          draftPointsRef.current = [];
          setDraftPoints(null);
          textDraftStartRef.current = null;
          textDraftRectRef.current = null;
          setTextDraftRect(null);
          lassoStartRef.current = null;
          lassoDraftRef.current = null;
          setLassoDraftRect(null);
        },
      }),
    [props],
  );

  if (NativeView) {
    const editingEntry = nativeEditEntryId
      ? props.entries.find((e) => e.id === nativeEditEntryId) ?? null
      : null;
    const isEditingSticker = Boolean(editingEntry && (editingEntry.kind === 'capture' || editingEntry.imageDataUri));

    return (
      <View testID="personal-board-canvas-native" style={[styles.slateRoot, { backgroundColor: dark ? '#141d19' : c.bg }]}>
        <BoardSlateSurface testID="personal-board-slate-bg-native" />
        <NativeView
          style={StyleSheet.absoluteFill}
          instanceId="personal"
          allowFingerDrawing={Boolean(props.allowFingerDrawing)}
          showToolPicker={Boolean(props.showToolPicker)}
          elementsJson={elementsJson}
          onDrawingCommitted={(ev: { nativeEvent?: { json?: string } }) => {
            const rawJson = ev?.nativeEvent?.json;
            if (typeof rawJson !== 'string') return;
            const parsed = parseNativeBoardStrokesJson(rawJson);
            lastNativeStrokeSigRef.current = computeBoardStrokesRenderSignature(parsed);
            if (props.onSyncNativeStrokes) {
              props.onSyncNativeStrokes(parsed);
            } else if (parsed.length > props.strokes.length) {
              const latest = parsed[parsed.length - 1];
              if (latest?.points.length) {
                props.onCommitStroke(latest.points);
              }
            }
          }}
          onElementMoved={(ev: { nativeEvent?: { id?: string; x?: number; y?: number } }) => {
            const payload = ev?.nativeEvent;
            if (payload?.id && typeof payload.x === 'number' && typeof payload.y === 'number') {
              props.onMoveEntry(payload.id, payload.x, payload.y);
            }
          }}
          onElementJumpSource={(ev: { nativeEvent?: { id?: string } }) => {
            const id = ev?.nativeEvent?.id;
            if (!id) return;
            const found = props.entries.find((e) => e.id === id);
            if (found) props.onJumpToSource(found);
          }}
          onElementDeleteRequested={(ev: { nativeEvent?: { id?: string } }) => {
            const id = ev?.nativeEvent?.id;
            if (id) props.onDeleteEntry(id);
          }}
          onElementSelected={(ev: { nativeEvent?: { id?: string } }) => {
            const id = ev?.nativeEvent?.id;
            if (!id) return;
            const found = props.entries.find((e) => e.id === id);
            if (!found) return;
            setPasteMenuPos(null);
            setNativeEditEntryId(found.id);
            setNativeEditDraft(found.text);
          }}
          onElementLongPress={(ev: { nativeEvent?: { id?: string } }) => {
            const id = ev?.nativeEvent?.id;
            if (!id) return;
            const found = props.entries.find((e) => e.id === id);
            if (!found) return;
            setPasteMenuPos(null);
            setNativeEditEntryId(found.id);
            setNativeEditDraft(found.text);
          }}
          onBlankLongPress={(ev: { nativeEvent?: { x?: number; y?: number; viewX?: number; viewY?: number } }) => {
            if (!props.hasClipboardItem) return;
            const payload = ev?.nativeEvent;
            const x = typeof payload?.x === 'number' ? Math.max(12, Math.round(payload.x)) : 48;
            const y = typeof payload?.y === 'number' ? Math.max(12, Math.round(payload.y)) : 48;
            const viewX = typeof payload?.viewX === 'number' ? Math.max(16, Math.round(payload.viewX)) : 48;
            const viewY = typeof payload?.viewY === 'number' ? Math.max(16, Math.round(payload.viewY)) : 48;
            setNativeEditEntryId(null);
            setPasteMenuPos({ x, y, viewX, viewY });
          }}
          onSystemUndoRedo={(ev: { nativeEvent?: { action?: string } }) => {
            const action = ev?.nativeEvent?.action;
            if (action === 'undo' || action === 'redo') {
              props.onSystemUndoRedo?.(action);
            }
          }}
        />

        {pasteMenuPos && props.hasClipboardItem && (
          <View
            testID="personal-board-paste-menu"
            style={[
              styles.pasteMenu,
              {
                left: pasteMenuPos.viewX ?? pasteMenuPos.x,
                top: pasteMenuPos.viewY ?? pasteMenuPos.y,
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

        {editingEntry && (
          <View
            testID="native-board-element-editor"
            style={[
              styles.nativeEditorSheet,
              { backgroundColor: mix(c.pop, 0.96), borderColor: c.hair },
            ]}
          >
            {!isEditingSticker && (
              <TextInput
                testID="native-board-element-editor-input"
                accessibilityLabel="编辑黑板文字框"
                multiline
                autoFocus
                value={nativeEditDraft}
                onChangeText={setNativeEditDraft}
                placeholderTextColor={c.ink3}
                style={[
                  styles.textInput,
                  {
                    color: c.ink,
                    backgroundColor: mix(c.bg, 0.55),
                    borderColor: c.hair,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderRadius: 8,
                  },
                ]}
              />
            )}
            <View style={styles.nativeEditorActions}>
              {!isEditingSticker && (
                <V2Pressable
                  testID="native-board-element-editor-save"
                  accessibilityRole="button"
                  accessibilityLabel="保存文字修改"
                  onPress={() => {
                    if (nativeEditDraft.trim() && nativeEditDraft.trim() !== editingEntry.text) {
                      props.onUpdateEntryText(editingEntry.id, nativeEditDraft.trim());
                    }
                    setNativeEditEntryId(null);
                  }}
                  style={[styles.pasteMenuBtn, { backgroundColor: c.acc, borderRadius: 8 }]}
                >
                  <Text style={{ fontFamily: SONG, fontSize: 14, fontWeight: '700', color: c.on }}>保存</Text>
                </V2Pressable>
              )}
              {editingEntry.page > 0 && (
                <V2Pressable
                  testID="native-board-element-editor-jump"
                  accessibilityRole="button"
                  accessibilityLabel="跳回出处"
                  onPress={() => {
                    props.onJumpToSource(editingEntry);
                    setNativeEditEntryId(null);
                  }}
                  style={[styles.pasteMenuBtn, { borderRadius: 8, backgroundColor: mix(c.bg, 0.72) }]}
                >
                  <Text style={{ fontFamily: SONG, fontSize: 14, color: c.acc }}>跳回出处</Text>
                </V2Pressable>
              )}
              <V2Pressable
                testID="native-board-element-editor-delete"
                accessibilityRole="button"
                accessibilityLabel="删除该条目"
                onPress={() => {
                  props.onDeleteEntry(editingEntry.id);
                  setNativeEditEntryId(null);
                }}
                style={[styles.pasteMenuBtn, { borderRadius: 8, backgroundColor: mix(c.bg, 0.72) }]}
              >
                <Text style={{ fontFamily: SONG, fontSize: 14, color: c.ink2 }}>删除</Text>
              </V2Pressable>
              <V2Pressable
                testID="native-board-element-editor-cancel"
                accessibilityRole="button"
                accessibilityLabel="取消"
                onPress={() => setNativeEditEntryId(null)}
                style={styles.pasteMenuBtn}
              >
                <Text style={{ fontFamily: SONG, fontSize: 14, color: c.ink3 }}>关闭</Text>
              </V2Pressable>
            </View>
          </View>
        )}
      </View>
    );
  }

  return (
    <View
      testID="personal-board-canvas"
      style={[styles.slateRoot, { backgroundColor: dark ? '#141d19' : c.bg, overflow: 'hidden', position: 'relative' }]}
      onLayout={(evt) => {
        const { width, height } = evt.nativeEvent.layout;
        setViewportSize({ width, height });
      }}
      onTouchStart={(evt: { nativeEvent?: { touches?: ReadonlyArray<{ pageX: number; pageY: number }> } }) => {
        if (props.toolMode !== 'scroll') return;
        const touches = evt.nativeEvent?.touches;
        if (touches && touches.length >= 2) {
          const dx = touches[0]!.pageX - touches[1]!.pageX;
          const dy = touches[0]!.pageY - touches[1]!.pageY;
          pinchRef.current = { dist: Math.hypot(dx, dy), startZoom: zoomScaleRef.current };
        }
      }}
      onTouchMove={(evt: { nativeEvent?: { touches?: ReadonlyArray<{ pageX: number; pageY: number }> } }) => {
        if (!pinchRef.current) return;
        const touches = evt.nativeEvent?.touches;
        if (!touches || touches.length < 2 || pinchRef.current.dist <= 1) return;
        const dx = touches[0]!.pageX - touches[1]!.pageX;
        const dy = touches[0]!.pageY - touches[1]!.pageY;
        revealScrollbars();
        setZoomScale(clampBoardZoom(pinchRef.current.startZoom * (Math.hypot(dx, dy) / pinchRef.current.dist)));
      }}
      onTouchEnd={() => {
        pinchRef.current = null;
      }}
      {...panZoomResponder.panHandlers}
      {...(Platform.OS === 'web'
        ? ({
            onWheel: (e: {
              ctrlKey?: boolean;
              metaKey?: boolean;
              deltaX?: number;
              deltaY?: number;
              preventDefault?: () => void;
            }) => {
              if (e.ctrlKey || e.metaKey) {
                e.preventDefault?.();
                const delta = (e.deltaY ?? 0) < 0 ? 0.12 : -0.12;
                revealScrollbars();
                setZoomScale((z) => clampBoardZoom(z + delta));
                return;
              }
              if (props.toolMode === 'scroll') {
                revealScrollbars();
                setPanOffset((prev) => ({
                  x: Math.round(prev.x - (e.deltaX ?? 0)),
                  y: Math.round(prev.y - (e.deltaY ?? 0)),
                }));
              }
            },
          } as object)
        : null)}
    >
      <BoardSlateSurface testID="personal-board-slate-bg" />
      <BoardDotGrid
        testID="personal-board-dot-grid"
        offsetX={panOffset.x}
        offsetY={panOffset.y}
        zoomScale={zoomScale}
      />

      <Pressable
        testID="personal-board-blank-surface"
        delayLongPress={LONG_PRESS_DRAG_MS}
        onPress={() => {
          setPasteMenuPos(null);
          setSelectedEntryId(null);
          setAutoEditEntryId(null);
          setLassoSelection(null);
        }}
        onLongPress={(e) => {
          if (!props.hasClipboardItem) return;
          const pt = toWorldPoint(e);
          setPasteMenuPos({ x: pt.x, y: pt.y });
        }}
        style={StyleSheet.absoluteFill}
      />

      <View
        pointerEvents="box-none"
        style={[
          styles.canvasWorld,
          {
            position: 'absolute',
            left: 0,
            top: 0,
            transform: [
              { translateX: panOffset.x + ((zoomScale - 1) * CANVAS_W) / 2 },
              { translateY: panOffset.y + ((zoomScale - 1) * CANVAS_H) / 2 },
              { scale: zoomScale },
            ],
          },
          // 文字模式下框要在绘制覆盖层（zIndex 15）之上，否则点「删除」会穿透成新建文本框。
          props.toolMode === 'text' ? { zIndex: 16 } : null,
        ]}
      >
        {/* Elements layer (stickers, cards + text boxes) */}
        {laidOut.map(({ entry, frame }) => (
          <BoardItemCard
            key={entry.id}
            entry={entry}
            frame={frame}
            dimmed={isEntryDimmed(entry, props.onlyCurrentPage, props.currentPageNum)}
            highlighted={props.focusedEntryId === entry.id}
            isSelected={selectedEntryId === entry.id}
            initialEditing={autoEditEntryId === entry.id}
            scale={zoomScale}
            onSelect={() => setSelectedEntryId(entry.id)}
            onDragStateChange={(d) => {
              cardDraggingRef.current = d;
            }}
            onMove={(toX, toY) => props.onMoveEntry(entry.id, toX, toY)}
            onResize={
              props.onResizeEntry
                ? (nextFrame, autoWidth) => props.onResizeEntry?.(entry.id, nextFrame, autoWidth)
                : undefined
            }
            onCopy={props.onCopyEntry ? () => props.onCopyEntry?.(entry) : undefined}
            onUpdateText={(text) => props.onUpdateEntryText(entry.id, text)}
            onDelete={() => props.onDeleteEntry(entry.id)}
            onJumpToSource={() => props.onJumpToSource(entry)}
          />
        ))}

        {/* Ink layer above elements so strokes can annotate stickers */}
        <View
          testID="personal-board-ink-layer"
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
        >
          <Svg width={CANVAS_W} height={CANVAS_H} style={[StyleSheet.absoluteFill, { overflow: 'visible' }]}>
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

        {/* Text box drag preview */}
        {textDraftRect && (textDraftRect.width > 4 || textDraftRect.height > 4) ? (
          <View
            testID="personal-board-text-draft"
            pointerEvents="none"
            style={[
              styles.selectionBox,
              {
                borderColor: c.acc,
                backgroundColor: mix(c.acc, 0.1),
                left: textDraftRect.x,
                top: textDraftRect.y,
                width: Math.max(4, textDraftRect.width),
                height: Math.max(4, textDraftRect.height),
              },
            ]}
          />
        ) : null}

        {/* Lasso draft */}
        {lassoDraftRect && (lassoDraftRect.width > 4 || lassoDraftRect.height > 4) ? (
          <View
            testID="personal-board-lasso-draft"
            pointerEvents="none"
            style={[
              styles.selectionBox,
              {
                borderColor: c.acc,
                backgroundColor: mix(c.acc, 0.08),
                left: lassoDraftRect.x,
                top: lassoDraftRect.y,
                width: lassoDraftRect.width,
                height: lassoDraftRect.height,
              },
            ]}
          />
        ) : null}

        {/* Committed lasso box with Copy / Cancel */}
        {lassoSelection ? (
          <View
            testID="personal-board-lasso-box"
            style={[
              styles.selectionBox,
              {
                borderColor: c.acc,
                backgroundColor: mix(c.acc, 0.08),
                left: lassoSelection.rect.x,
                top: lassoSelection.rect.y,
                width: lassoSelection.rect.width,
                height: lassoSelection.rect.height,
                zIndex: 25,
              },
            ]}
          >
            <View
              style={[
                styles.lassoActions,
                { backgroundColor: c.pop, borderColor: mix(c.acc, 0.36) },
              ]}
            >
              <Text style={{ fontFamily: SONG, fontSize: 11, color: c.acc }}>
                已选 {lassoSelection.entryIds.length} 张 · {lassoSelection.strokeIds.length} 笔
              </Text>
              {props.onCopyLasso ? (
                <V2Pressable
                  testID="personal-board-lasso-copy"
                  onPress={() => {
                    props.onCopyLasso?.(lassoSelection);
                    setLassoSelection(null);
                  }}
                  style={[styles.lassoBtn, { backgroundColor: c.soft }]}
                >
                  <Text style={{ fontFamily: SONG, fontSize: 11, color: c.ink }}>复制</Text>
                </V2Pressable>
              ) : null}
              <V2Pressable
                testID="personal-board-lasso-clear"
                onPress={() => setLassoSelection(null)}
                style={[styles.lassoBtn, { backgroundColor: c.soft }]}
              >
                <Text style={{ fontFamily: SONG, fontSize: 11, color: c.ink }}>取消</Text>
              </V2Pressable>
            </View>
          </View>
        ) : null}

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
                zIndex: 30,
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

      {/* Interactive draw/text/lasso overlay */}
      {props.toolMode !== 'scroll' ? (
        <View
          testID="personal-board-draw-overlay"
          style={[StyleSheet.absoluteFill, { zIndex: 15 }]}
          {...drawPanResponder.panHandlers}
        />
      ) : null}

      {/* Notability-style dual-axis scrollbars (visible on pan/zoom, hidden at rest) */}
      {scrollbarsVisible && viewportSize.width > 40 && viewportSize.height > 40 ? (() => {
        const visX = -panOffset.x / Math.max(0.1, zoomScale);
        const visY = -panOffset.y / Math.max(0.1, zoomScale);
        const visW = viewportSize.width / Math.max(0.1, zoomScale);
        const visH = viewportSize.height / Math.max(0.1, zoomScale);
        let minX = visX;
        let minY = visY;
        let maxX = visX + visW;
        let maxY = visY + visH;
        for (const { frame } of laidOut) {
          minX = Math.min(minX, frame.x);
          minY = Math.min(minY, frame.y);
          maxX = Math.max(maxX, frame.x + frame.width);
          maxY = Math.max(maxY, frame.y + frame.height);
        }
        for (const stroke of props.strokes) {
          for (const pt of stroke.points) {
            minX = Math.min(minX, pt.x);
            minY = Math.min(minY, pt.y);
            maxX = Math.max(maxX, pt.x);
            maxY = Math.max(maxY, pt.y);
          }
        }
        const contentW = Math.max(visW, maxX - minX);
        const contentH = Math.max(visH, maxY - minY);
        const inset = 16;
        const minThumb = 36;
        const trackW = Math.max(minThumb, viewportSize.width - inset * 2 - 12);
        const thumbW = Math.max(minThumb, trackW * Math.min(1, visW / contentW));
        const hRange = Math.max(0, contentW - visW);
        const hProg = hRange > 1 ? Math.min(1, Math.max(0, (visX - minX) / hRange)) : 0;
        const thumbX = inset + (trackW - thumbW) * hProg;

        const trackH = Math.max(minThumb, viewportSize.height - inset * 2 - 12);
        const thumbH = Math.max(minThumb, trackH * Math.min(1, visH / contentH));
        const vRange = Math.max(0, contentH - visH);
        const vProg = vRange > 1 ? Math.min(1, Math.max(0, (visY - minY) / vRange)) : 0;
        const thumbY = inset + (trackH - thumbH) * vProg;

        const thumbColor = mix(c.ink, dark ? 0.5 : 0.36);
        return (
          <>
            <View
              testID="personal-board-scrollbar-h"
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: thumbX,
                bottom: 8,
                width: thumbW,
                height: 5,
                borderRadius: 2.5,
                backgroundColor: thumbColor,
              }}
            />
            <View
              testID="personal-board-scrollbar-v"
              pointerEvents="none"
              style={{
                position: 'absolute',
                right: 8,
                top: thumbY,
                width: 5,
                height: thumbH,
                borderRadius: 2.5,
                backgroundColor: thumbColor,
              }}
            />
          </>
        );
      })() : null}
    </View>
  );
}

const styles = StyleSheet.create({
  slateRoot: {
    flex: 1,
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
  cardBody: {
    minHeight: 72,
    gap: 8,
    justifyContent: 'center',
  },
  cardBadgeRow: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  cardTitleText: {
    fontFamily: SONG,
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 22,
  },
  selectionBox: {
    position: 'absolute',
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderRadius: 8,
  },
  lassoActions: {
    position: 'absolute',
    top: -36,
    left: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  lassoBtn: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  nativeEditorSheet: {
    position: 'absolute',
    left: 16,
    right: 16,
    top: 16,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    gap: 10,
    elevation: 8,
  },
  nativeEditorActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
  },
});
