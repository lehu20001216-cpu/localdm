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
import type { CardViewState, ClueCard } from '../data/models';
import { isCardFaceVisible } from '../data/pageImages';
import type { BoardRect, BoardStrokePoint } from '../data/personalBoardStore';
import type {
  SharedBoardElement,
  SharedBoardLassoSelection,
  SharedBoardStroke,
} from '../data/sharedBoardStore';
import { V2Pressable } from '../v2/kit';
import { mix, SONG, useV2 } from '../v2/theme';
import {
  attachComputedWidthsToPoints,
  normalizePressure,
  selectInPolygon,
  simplifyPolygon,
  type Vec2,
} from './boardStrokeGeometry';
import { BOARD_MIN_TEXT_HEIGHT, BOARD_MIN_TEXT_WIDTH, clampBoardZoom } from './boardConstants';
import { BoardDotGrid } from './BoardDotGrid';
import { BoardTextResizeHandles, type TextBoxFrame } from './BoardTextResizeHandles';
import type { SkiaStrokeLayerProps } from './SkiaStrokeLayer';

export type SkiaBoardToolMode = 'scroll' | 'pen' | 'eraser' | 'lasso' | 'text';

export interface SkiaBoardCardDisplay {
  card: ClueCard | null;
  view: CardViewState | null;
  frontUri: string | null;
  frontHeaders?: Record<string, string>;
  backUri: string | null;
  backHeaders?: Record<string, string>;
}

export interface SkiaBoardCanvasProps {
  currentRoleId: string | null;
  elements: readonly SharedBoardElement[];
  ownStrokes: readonly SharedBoardStroke[];
  otherStrokes: readonly SharedBoardStroke[];
  toolMode: SkiaBoardToolMode;
  penColor: string;
  zoomScale: number;
  hasClipboardItem: boolean;
  lassoSelection: SharedBoardLassoSelection | null;
  resolveRoleName: (roleId: string) => string;
  resolveCardDisplay: (cardId: string) => SkiaBoardCardDisplay;
  onCommitStroke: (points: BoardStrokePoint[]) => void;
  onEraseAt: (x: number, y: number) => void;
  onMoveElement: (elementId: string, toX: number, toY: number) => void;
  onResizeElement?: (elementId: string, frame: BoardRect, autoWidth: boolean) => void;
  onCreateTextBox?: (rect: BoardRect, autoWidth: boolean) => string | null | void;
  onUpdateElementText: (elementId: string, text: string) => void;
  onDeleteElement: (elementId: string) => void;
  onDeleteStroke: (strokeId: string) => void;
  onCopyElement: (element: SharedBoardElement) => void;
  onOpenCard?: (cardId: string) => void;
  onJumpToSource?: (element: SharedBoardElement) => void;
  onSelectLasso: (rect: BoardRect) => void;
  onSelectLassoExact?: (selection: SharedBoardLassoSelection) => void;
  onMoveLasso: (dx: number, dy: number) => void;
  onCopyLasso: () => void;
  onClearLasso: () => void;
  onPasteAt: (x: number, y: number) => void;
  onZoomScaleChange?: (nextZoom: number) => void;
}

const CANVAS_W = 2400;
const CANVAS_H = 1800;
const LONG_PRESS_MS = 500;
const STROKE_HIT_RADIUS = 18;
const BASE_PEN_WIDTH = 3.2;

type StrokeLayerComponent = React.ComponentType<SkiaStrokeLayerProps>;

let webSkiaLoadPromise: Promise<StrokeLayerComponent | null> | null = null;
let cachedStrokeLayer: StrokeLayerComponent | null = null;

function loadSkiaStrokeLayerForWeb(): Promise<StrokeLayerComponent | null> {
  if (cachedStrokeLayer) return Promise.resolve(cachedStrokeLayer);
  if (webSkiaLoadPromise) return webSkiaLoadPromise;
  webSkiaLoadPromise = (async () => {
    try {
      const skiaWeb = await import('@shopify/react-native-skia/lib/module/web');
      await skiaWeb.LoadSkiaWeb({
        locateFile: (file: string) => `/${file}`,
      });
      const mod = await import('./SkiaStrokeLayer');
      cachedStrokeLayer = mod.SkiaStrokeLayer;
      return cachedStrokeLayer;
    } catch {
      return null;
    }
  })();
  return webSkiaLoadPromise;
}

function useSkiaStrokeLayer(): StrokeLayerComponent | null {
  const [layer, setLayer] = useState<StrokeLayerComponent | null>(() => {
    if (Platform.OS === 'web') return cachedStrokeLayer;
    try {
      // On native Android/iOS, Skia is initialized synchronously.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('./SkiaStrokeLayer') as { SkiaStrokeLayer?: StrokeLayerComponent };
      return mod.SkiaStrokeLayer ?? null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    if (Platform.OS !== 'web' || layer) return;
    let active = true;
    void loadSkiaStrokeLayerForWeb().then((loaded) => {
      if (active && loaded) {
        setLayer(() => loaded);
      }
    });
    return () => {
      active = false;
    };
  }, [layer]);

  return layer;
}

function findStrokeNearPoint(
  strokes: readonly SharedBoardStroke[],
  x: number,
  y: number,
  radius: number,
): SharedBoardStroke | null {
  const rSq = radius * radius;
  for (let i = strokes.length - 1; i >= 0; i--) {
    const stroke = strokes[i]!;
    for (const pt of stroke.points) {
      const dx = pt.x - x;
      const dy = pt.y - y;
      if (dx * dx + dy * dy <= rSq) {
        return stroke;
      }
    }
  }
  return null;
}

interface ElementMenuState {
  kind: 'element';
  element: SharedBoardElement;
  x: number;
  y: number;
}

interface StrokeMenuState {
  kind: 'stroke';
  stroke: SharedBoardStroke;
  x: number;
  y: number;
}

type AttributionMenuState = ElementMenuState | StrokeMenuState;

interface SharedElementCardProps {
  element: SharedBoardElement;
  isMine: boolean;
  isLassoSelected: boolean;
  isSelected: boolean;
  initialEditing?: boolean;
  scale: number;
  authorLabel: string;
  cardDisplay: SkiaBoardCardDisplay | null;
  onSelect: () => void;
  onMove: (toX: number, toY: number) => void;
  onResize?: (frame: BoardRect, autoWidth: boolean) => void;
  onUpdateText: (text: string) => void;
  onOpenAttribution: (el: SharedBoardElement) => void;
  onOpenCard?: (cardId: string) => void;
  onJumpToSource?: (el: SharedBoardElement) => void;
}

function SharedElementCard({
  element,
  isMine,
  isLassoSelected,
  isSelected,
  initialEditing = false,
  scale,
  authorLabel,
  cardDisplay,
  onSelect,
  onMove,
  onResize,
  onUpdateText,
  onOpenAttribution,
  onOpenCard,
  onJumpToSource,
}: SharedElementCardProps) {
  const { c, dark } = useV2();
  const [dragging, setDragging] = useState(false);
  const [dragOffset, setDragOffset] = useState({ dx: 0, dy: 0 });
  const [resizePreview, setResizePreview] = useState<TextBoxFrame | null>(null);
  const [editing, setEditing] = useState(initialEditing);
  const [draft, setDraft] = useState(element.text ?? '');
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragActiveRef = useRef(false);
  const movedDuringDragRef = useRef(false);
  const elemRef = useRef(element);
  elemRef.current = element;
  const scaleRef = useRef(scale);
  scaleRef.current = Math.max(0.1, scale);

  useEffect(() => {
    setDraft(element.text ?? '');
  }, [element.text]);

  useEffect(() => {
    if (initialEditing) setEditing(true);
  }, [initialEditing]);

  const clearHoldTimer = () => {
    if (holdTimerRef.current !== null) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  useEffect(() => () => clearHoldTimer(), []);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: () => dragActiveRef.current,
        onPanResponderGrant: () => {
          dragActiveRef.current = false;
          movedDuringDragRef.current = false;
          clearHoldTimer();
          holdTimerRef.current = setTimeout(() => {
            dragActiveRef.current = true;
            setDragging(true);
          }, LONG_PRESS_MS);
        },
        onPanResponderMove: (_, g) => {
          if (!dragActiveRef.current) {
            if (Math.abs(g.dx) > 10 || Math.abs(g.dy) > 10) {
              clearHoldTimer();
            }
            return;
          }
          if (Math.abs(g.dx) > 4 || Math.abs(g.dy) > 4) {
            movedDuringDragRef.current = true;
          }
          setDragOffset({ dx: g.dx / scaleRef.current, dy: g.dy / scaleRef.current });
        },
        onPanResponderRelease: (_, g) => {
          clearHoldTimer();
          if (dragActiveRef.current) {
            if (movedDuringDragRef.current) {
              const nextX = Math.round(elemRef.current.x + g.dx / scaleRef.current);
              const nextY = Math.round(elemRef.current.y + g.dy / scaleRef.current);
              onMove(nextX, nextY);
            } else {
              onOpenAttribution(elemRef.current);
            }
          }
          dragActiveRef.current = false;
          movedDuringDragRef.current = false;
          setDragging(false);
          setDragOffset({ dx: 0, dy: 0 });
        },
        onPanResponderTerminate: () => {
          clearHoldTimer();
          dragActiveRef.current = false;
          movedDuringDragRef.current = false;
          setDragging(false);
          setDragOffset({ dx: 0, dy: 0 });
        },
      }),
    [onMove, onOpenAttribution],
  );

  const commitEdit = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed !== (element.text ?? '') && trimmed.length > 0) {
      onUpdateText(trimmed);
    } else if (!trimmed && !(element.text ?? '').trim()) {
      setDraft('');
    } else {
      setDraft(element.text ?? '');
    }
  };

  const isCard = element.kind === 'card';
  const isSticker = element.kind === 'sticker';
  const isText = element.kind === 'text';
  const card = cardDisplay?.card ?? null;
  const cardRecalled = isCard && !card;
  const rawShowBack = Boolean(cardDisplay?.view?.showBack);
  const faceVisible = Boolean(card && isCardFaceVisible(card, rawShowBack));
  const showBackFace = Boolean(faceVisible && card?.hasBack && rawShowBack);
  const cardImageUri = !faceVisible
    ? null
    : showBackFace
      ? (cardDisplay?.backUri ?? null)
      : (cardDisplay?.frontUri ?? null);
  const cardImageHeaders = !faceVisible
    ? undefined
    : showBackFace
      ? cardDisplay?.backHeaders
      : cardDisplay?.frontHeaders;

  const activeFrame: TextBoxFrame = resizePreview ?? {
    x: element.x + dragOffset.dx,
    y: element.y + dragOffset.dy,
    width: element.width,
    height: element.height,
  };
  const showHandles = isText && (isSelected || editing) && Boolean(onResize);
  const autoWrap = isText && element.autoWidth && !resizePreview;

  return (
    <View
      testID={`shared-board-element-${element.id}`}
      style={[
        styles.elementCard,
        {
          left: activeFrame.x,
          top: activeFrame.y,
          minWidth: isText ? BOARD_MIN_TEXT_WIDTH : undefined,
          maxWidth: autoWrap ? 640 : undefined,
          width: autoWrap ? undefined : activeFrame.width,
          minHeight: activeFrame.height,
          overflow: showHandles ? 'visible' : 'hidden',
          borderColor: isLassoSelected || isSelected || editing
            ? c.acc
            : dragging
              ? c.acc
              : isMine
                ? mix(c.acc, 0.38)
                : c.hair,
          backgroundColor: isCard
            ? c.pop
            : isSticker
              ? c.paper
              : mix(c.pop, dark ? 0.96 : 0.98),
        },
      ]}
      {...panResponder.panHandlers}
    >
      <Pressable
        testID={`shared-board-element-trigger-${element.id}`}
        onLongPress={(evt) => {
          evt?.stopPropagation?.();
          onOpenAttribution(element);
        }}
        delayLongPress={LONG_PRESS_MS}
        onPress={(evt) => {
          evt?.stopPropagation?.();
          onSelect();
          if (isCard && card && element.cardId && onOpenCard) {
            onOpenCard(element.cardId);
          } else if (isText) {
            setEditing(true);
          }
        }}
        style={styles.elementInner}
      >
        {isCard ? (
          cardRecalled ? (
            <View testID={`shared-card-recalled-${element.id}`} style={[styles.recalledBox, { backgroundColor: c.soft }]}>
              <Text style={[styles.recalledTitle, { color: c.ink2 }]}>已收回</Text>
              <Text style={[styles.recalledSub, { color: c.ink3 }]}>
                {element.sourceLabel || '这张线索卡已被主持人收回'}
              </Text>
            </View>
          ) : (
            <View testID={`shared-card-live-${element.id}`} style={styles.cardBody}>
              {cardImageUri ? (
                <Image
                  source={cardImageHeaders ? { uri: cardImageUri, headers: cardImageHeaders } : { uri: cardImageUri }}
                  style={[styles.cardImage, { backgroundColor: mix(c.bg, 0.45) }]}
                  resizeMode="cover"
                />
              ) : (
                <View
                  testID={!faceVisible ? `shared-card-unflipped-${element.id}` : undefined}
                  style={[styles.cardPlaceholder, { backgroundColor: c.soft }]}
                >
                  <Text style={[styles.cardPlaceholderText, { color: c.ink2 }]}>
                    {!faceVisible ? '未翻开' : showBackFace ? '背面线索' : '正面线索'}
                  </Text>
                </View>
              )}
              <View style={styles.cardFooter}>
                <Text numberOfLines={1} style={[styles.cardTitle, { color: c.ink }]}>
                  {card?.displayName || element.sourceLabel || '线索卡'}
                </Text>
                {showBackFace ? (
                  <Text style={[styles.cardFaceTag, { color: c.acc, backgroundColor: mix(c.acc, 0.16) }]}>背面</Text>
                ) : null}
              </View>
            </View>
          )
        ) : isSticker ? (
          <View style={styles.stickerBody}>
            {element.imageDataUri ? (
              <Image
                source={{ uri: element.imageDataUri }}
                style={[styles.stickerImage, { backgroundColor: mix(c.paperInk, 0.12) }]}
                resizeMode="cover"
              />
            ) : null}
            {element.text ? (
              <Text style={[styles.stickerText, { color: c.paperInk }]}>{element.text}</Text>
            ) : null}
            {element.sourceLabel ? (
              onJumpToSource && (element.sourcePage ?? 0) > 0 ? (
                <V2Pressable
                  testID={`shared-board-source-${element.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={`跳回${element.sourceLabel}`}
                  onPress={() => onJumpToSource(element)}
                  style={[styles.stickerSourceBtn, { backgroundColor: mix(c.paperInk, 0.08) }]}
                >
                  <Text numberOfLines={1} style={[styles.stickerSourceLink, { color: dark ? '#7c5a1c' : c.acc }]}>
                    {element.sourceLabel}
                  </Text>
                </V2Pressable>
              ) : (
                <Text numberOfLines={1} style={[styles.stickerSource, { color: mix(c.paperInk, 0.65) }]}>
                  {element.sourceLabel}
                </Text>
              )
            ) : null}
          </View>
        ) : (
          <View style={styles.textBody}>
            {editing ? (
              <TextInput
                testID={`shared-board-element-input-${element.id}`}
                value={draft}
                onChangeText={setDraft}
                multiline
                autoFocus
                onBlur={commitEdit}
                style={[styles.textInput, { color: c.ink }]}
              />
            ) : (
              <Text style={[styles.noteText, { color: c.ink }]}>
                {element.text || '空白便签'}
              </Text>
            )}
            {element.sourceLabel ? (
              onJumpToSource && (element.sourcePage ?? 0) > 0 ? (
                <V2Pressable
                  testID={`shared-board-source-${element.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={`跳回${element.sourceLabel}`}
                  onPress={() => onJumpToSource(element)}
                  style={[styles.textSourceBtn, { backgroundColor: mix(c.acc, 0.14) }]}
                >
                  <Text numberOfLines={1} style={[styles.textSourceLink, { color: c.acc }]}>
                    {element.sourceLabel}
                  </Text>
                </V2Pressable>
              ) : (
                <Text
                  testID={`shared-board-source-${element.id}`}
                  numberOfLines={1}
                  style={[styles.textSource, { color: mix(c.acc, 0.82) }]}
                >
                  {element.sourceLabel}
                </Text>
              )
            ) : null}
          </View>
        )}

        <View style={styles.authorStrip}>
          <Text
            testID={`shared-board-author-${element.id}`}
            numberOfLines={1}
            style={[
              styles.authorBadge,
              { color: isSticker ? mix(c.paperInk, 0.62) : c.ink3 },
            ]}
          >
            {authorLabel}
          </Text>
          {dragging ? <Text style={[styles.draggingTag, { color: c.acc }]}>拖动中</Text> : null}
        </View>
      </Pressable>

      {showHandles && onResize ? (
        <BoardTextResizeHandles
          frame={activeFrame}
          scale={scale}
          testIDPrefix={`shared-board-text-${element.id}`}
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

/**
 * 读取触控笔压力（若可用）。
 * 浏览器鼠标按住常报恒定 0.5，不算真实压感，仅在 pointerType === 'pen' 或存在 force 时采信。
 */
function extractStylusPressure(nativeEvent: unknown): number | undefined {
  if (!nativeEvent || typeof nativeEvent !== 'object') return undefined;
  const ev = nativeEvent as Record<string, unknown>;
  const pointerType = ev.pointerType;
  if (pointerType === 'pen' || pointerType === 1) {
    return normalizePressure(ev.pressure ?? ev.force);
  }
  if (typeof ev.force === 'number' && ev.force > 0 && ev.force <= 1 && pointerType !== 'mouse') {
    return normalizePressure(ev.force);
  }
  return undefined;
}

export function SkiaBoardCanvas({
  currentRoleId,
  elements,
  ownStrokes,
  otherStrokes,
  toolMode,
  penColor,
  zoomScale,
  hasClipboardItem,
  lassoSelection,
  resolveRoleName,
  resolveCardDisplay,
  onCommitStroke,
  onEraseAt,
  onMoveElement,
  onResizeElement,
  onCreateTextBox,
  onUpdateElementText,
  onDeleteElement,
  onDeleteStroke,
  onCopyElement,
  onOpenCard,
  onJumpToSource,
  onSelectLasso,
  onSelectLassoExact,
  onMoveLasso,
  onCopyLasso,
  onClearLasso,
  onPasteAt,
  onZoomScaleChange,
}: SkiaBoardCanvasProps) {
  const { c, dark } = useV2();
  const StrokeLayer = useSkiaStrokeLayer();
  const dangerTone = dark ? '#f0a08c' : '#a63621';
  const menuCardTheme = {
    backgroundColor: c.pop,
    borderColor: mix(c.acc, dark ? 0.34 : 0.38),
  };
  const menuBtnTheme = {
    backgroundColor: c.soft,
  };
  const menuDangerTheme = {
    backgroundColor: mix(dangerTone, dark ? 0.18 : 0.12),
    borderWidth: 1,
    borderColor: mix(dangerTone, dark ? 0.42 : 0.38),
  };
  const lassoActionsTheme = {
    backgroundColor: c.pop,
    borderColor: mix(c.acc, 0.36),
  };

  const [livePoints, setLivePoints] = useState<BoardStrokePoint[]>([]);
  const [livePressures, setLivePressures] = useState<Array<number | undefined>>([]);
  const livePointsRef = useRef<BoardStrokePoint[]>([]);
  const livePressuresRef = useRef<Array<number | undefined>>([]);
  const strokeStartMsRef = useRef<number>(0);

  const [lassoDraftPoly, setLassoDraftPoly] = useState<Vec2[]>([]);
  const lassoDraftPolyRef = useRef<Vec2[]>([]);
  const [committedLassoPoly, setCommittedLassoPoly] = useState<Vec2[] | null>(null);
  const [exactLassoSelection, setExactLassoSelection] = useState<SharedBoardLassoSelection | null>(null);
  const [lassoDragOffset, setLassoDragOffset] = useState({ dx: 0, dy: 0 });
  const [menu, setMenu] = useState<AttributionMenuState | null>(null);
  const [pasteMenuPos, setPasteMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);
  const [autoEditElementId, setAutoEditElementId] = useState<string | null>(null);
  const [textDraftRect, setTextDraftRect] = useState<BoardRect | null>(null);
  const textDraftStartRef = useRef<{ x: number; y: number } | null>(null);
  const textDraftRectRef = useRef<BoardRect | null>(null);
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const panOffsetRef = useRef(panOffset);
  panOffsetRef.current = panOffset;

  const safeScale = clampBoardZoom(zoomScale || 1);

  // Clear local polygon highlight when external lasso selection is cleared or tool mode changes.
  useEffect(() => {
    if (!lassoSelection) {
      setCommittedLassoPoly(null);
      setExactLassoSelection(null);
    }
  }, [lassoSelection]);

  useEffect(() => {
    if (toolMode !== 'lasso') {
      lassoDraftPolyRef.current = [];
      setLassoDraftPoly([]);
      setCommittedLassoPoly(null);
      setExactLassoSelection(null);
    }
    if (toolMode !== 'text') {
      textDraftStartRef.current = null;
      textDraftRectRef.current = null;
      setTextDraftRect(null);
    }
  }, [toolMode]);

  const elementsRef = useRef(elements);
  elementsRef.current = elements;
  const ownStrokesRef = useRef(ownStrokes);
  ownStrokesRef.current = ownStrokes;
  const otherStrokesRef = useRef(otherStrokes);
  otherStrokesRef.current = otherStrokes;

  const authorCaption = (roleId: string, verb: '贴的' | '写的') => {
    if (currentRoleId && roleId === currentRoleId) {
      return `我${verb}`;
    }
    return `${resolveRoleName(roleId)} ${verb}`;
  };

  const activeSelection = exactLassoSelection && lassoSelection ? exactLassoSelection : lassoSelection;
  const lassoElementSet = useMemo(
    () => new Set(activeSelection?.elementIds ?? []),
    [activeSelection],
  );

  const panZoomResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, g) =>
          toolMode === 'scroll' && (Math.abs(g.dx) > 4 || Math.abs(g.dy) > 4),
        onPanResponderGrant: () => {
          panStartRef.current = { ...panOffsetRef.current };
        },
        onPanResponderMove: (_, g) => {
          if (!panStartRef.current) return;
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
    [toolMode],
  );
  const panStartRef = useRef<{ x: number; y: number } | null>(null);

  const drawResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () =>
          toolMode === 'pen' || toolMode === 'eraser' || toolMode === 'lasso' || toolMode === 'text',
        onMoveShouldSetPanResponder: () =>
          toolMode === 'pen' || toolMode === 'eraser' || toolMode === 'lasso' || toolMode === 'text',
        onPanResponderGrant: (evt) => {
          setMenu(null);
          setPasteMenuPos(null);
          const x = Math.round(evt.nativeEvent.locationX);
          const y = Math.round(evt.nativeEvent.locationY);
          if (toolMode === 'pen') {
            strokeStartMsRef.current = Date.now();
            const pt: BoardStrokePoint = { x, y, timeOffset: 0 };
            const p = extractStylusPressure(evt.nativeEvent);
            livePointsRef.current = [pt];
            livePressuresRef.current = [p];
            setLivePoints([pt]);
            setLivePressures([p]);
          } else if (toolMode === 'eraser') {
            onEraseAt(x, y);
          } else if (toolMode === 'lasso') {
            const poly: Vec2[] = [{ x, y }];
            lassoDraftPolyRef.current = poly;
            setLassoDraftPoly(poly);
          } else if (toolMode === 'text') {
            textDraftStartRef.current = { x, y };
            const initial: BoardRect = { x, y, width: 1, height: 1 };
            textDraftRectRef.current = initial;
            setTextDraftRect(initial);
          }
        },
        onPanResponderMove: (evt) => {
          const x = Math.round(evt.nativeEvent.locationX);
          const y = Math.round(evt.nativeEvent.locationY);
          if (toolMode === 'pen') {
            const elapsed = Math.max(0, (Date.now() - strokeStartMsRef.current) / 1000);
            const pt: BoardStrokePoint = { x, y, timeOffset: elapsed };
            const p = extractStylusPressure(evt.nativeEvent);
            const nextPts = [...livePointsRef.current, pt];
            const nextPs = [...livePressuresRef.current, p];
            livePointsRef.current = nextPts;
            livePressuresRef.current = nextPs;
            setLivePoints(nextPts);
            setLivePressures(nextPs);
          } else if (toolMode === 'eraser') {
            onEraseAt(x, y);
          } else if (toolMode === 'lasso') {
            const prev = lassoDraftPolyRef.current;
            const last = prev[prev.length - 1];
            if (!last || Math.hypot(x - last.x, y - last.y) >= 4) {
              const next = [...prev, { x, y }];
              lassoDraftPolyRef.current = next;
              setLassoDraftPoly(next);
            }
          } else if (toolMode === 'text' && textDraftStartRef.current) {
            const start = textDraftStartRef.current;
            const nextRect: BoardRect = {
              x: Math.min(start.x, x),
              y: Math.min(start.y, y),
              width: Math.abs(x - start.x),
              height: Math.abs(y - start.y),
            };
            textDraftRectRef.current = nextRect;
            setTextDraftRect(nextRect);
          }
        },
        onPanResponderRelease: () => {
          if (toolMode === 'pen' && livePointsRef.current.length > 0) {
            const rawPts = livePointsRef.current;
            const rawPs = livePressuresRef.current;
            livePointsRef.current = [];
            livePressuresRef.current = [];
            setLivePoints([]);
            setLivePressures([]);
            const committed = attachComputedWidthsToPoints(rawPts, BASE_PEN_WIDTH, {
              pressures: rawPs,
            });
            onCommitStroke(committed);
          } else if (toolMode === 'lasso' && lassoDraftPolyRef.current.length >= 3) {
            const simplified = simplifyPolygon(lassoDraftPolyRef.current, 4);
            lassoDraftPolyRef.current = [];
            setLassoDraftPoly([]);
            const allStrokes = [...otherStrokesRef.current, ...ownStrokesRef.current];
            const sel = selectInPolygon(elementsRef.current, allStrokes, simplified);
            if (sel.rect.width >= 16 && sel.rect.height >= 16) {
              setCommittedLassoPoly(simplified);
              setExactLassoSelection(sel);
              if (onSelectLassoExact) {
                onSelectLassoExact(sel);
              } else {
                onSelectLasso(sel.rect);
              }
            }
          } else if (toolMode === 'text' && textDraftStartRef.current) {
            const rect = textDraftRectRef.current;
            const start = textDraftStartRef.current;
            textDraftStartRef.current = null;
            textDraftRectRef.current = null;
            setTextDraftRect(null);
            if (rect && rect.width >= 18 && rect.height >= 18) {
              const createdId = onCreateTextBox?.(
                {
                  x: rect.x,
                  y: rect.y,
                  width: Math.max(BOARD_MIN_TEXT_WIDTH, rect.width),
                  height: Math.max(BOARD_MIN_TEXT_HEIGHT, rect.height),
                },
                false,
              );
              if (typeof createdId === 'string') {
                setSelectedElementId(createdId);
                setAutoEditElementId(createdId);
              }
            } else {
              const createdId = onCreateTextBox?.(
                { x: start.x, y: start.y, width: 140, height: 52 },
                true,
              );
              if (typeof createdId === 'string') {
                setSelectedElementId(createdId);
                setAutoEditElementId(createdId);
              }
            }
          } else {
            lassoDraftPolyRef.current = [];
            setLassoDraftPoly([]);
          }
        },
        onPanResponderTerminate: () => {
          livePointsRef.current = [];
          livePressuresRef.current = [];
          setLivePoints([]);
          setLivePressures([]);
          lassoDraftPolyRef.current = [];
          setLassoDraftPoly([]);
          textDraftStartRef.current = null;
          textDraftRectRef.current = null;
          setTextDraftRect(null);
        },
      }),
    [toolMode, onCommitStroke, onEraseAt, onSelectLasso, onSelectLassoExact, onCreateTextBox],
  );

  const lassoDragResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderMove: (_, g) => {
          setLassoDragOffset({
            dx: Math.round(g.dx / safeScale),
            dy: Math.round(g.dy / safeScale),
          });
        },
        onPanResponderRelease: (_, g) => {
          const dx = Math.round(g.dx / safeScale);
          const dy = Math.round(g.dy / safeScale);
          setLassoDragOffset({ dx: 0, dy: 0 });
          if (Math.abs(dx) >= 4 || Math.abs(dy) >= 4) {
            setCommittedLassoPoly((prev) =>
              prev ? prev.map((pt) => ({ x: pt.x + dx, y: pt.y + dy })) : null,
            );
            setExactLassoSelection((prev) =>
              prev
                ? {
                    ...prev,
                    rect: {
                      ...prev.rect,
                      x: prev.rect.x + dx,
                      y: prev.rect.y + dy,
                    },
                  }
                : null,
            );
            onMoveLasso(dx, dy);
          }
        },
        onPanResponderTerminate: () => {
          setLassoDragOffset({ dx: 0, dy: 0 });
        },
      }),
    [safeScale, onMoveLasso],
  );

  const handleCanvasLongPress = (evt: { nativeEvent: { locationX: number; locationY: number } }) => {
    const x = Math.round((evt.nativeEvent.locationX - panOffsetRef.current.x) / safeScale);
    const y = Math.round((evt.nativeEvent.locationY - panOffsetRef.current.y) / safeScale);
    const hitOwn = findStrokeNearPoint(ownStrokes, x, y, STROKE_HIT_RADIUS);
    if (hitOwn) {
      setPasteMenuPos(null);
      setMenu({ kind: 'stroke', stroke: hitOwn, x, y });
      return;
    }
    const hitOther = findStrokeNearPoint(otherStrokes, x, y, STROKE_HIT_RADIUS);
    if (hitOther) {
      setPasteMenuPos(null);
      setMenu({ kind: 'stroke', stroke: hitOther, x, y });
      return;
    }
    setMenu(null);
    if (hasClipboardItem) {
      setPasteMenuPos({ x, y });
    }
  };

  const handleBlankPress = () => {
    setMenu(null);
    setPasteMenuPos(null);
    setSelectedElementId(null);
    setAutoEditElementId(null);
    if (lassoSelection || committedLassoPoly || exactLassoSelection) {
      setCommittedLassoPoly(null);
      setExactLassoSelection(null);
      onClearLasso();
    }
  };

  const lassoStrokeColor = c.acc;
  const lassoFillColor = mix(c.acc, 0.14);

  return (
    <View
      testID="shared-board-skia"
      style={[styles.root, { backgroundColor: 'transparent', overflow: 'hidden' }]}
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
                if (onZoomScaleChange) {
                  const delta = (e.deltaY ?? 0) < 0 ? 0.12 : -0.12;
                  onZoomScaleChange(clampBoardZoom(safeScale + delta));
                }
                return;
              }
              if (toolMode === 'scroll') {
                setPanOffset((prev) => ({
                  x: Math.round(prev.x - (e.deltaX ?? 0)),
                  y: Math.round(prev.y - (e.deltaY ?? 0)),
                }));
              }
            },
          } as object)
        : null)}
    >
      {/* 无限点阵背景：随平移与缩放实时移动 */}
      <BoardDotGrid
        testID="shared-board-dot-grid"
        offsetX={panOffset.x}
        offsetY={panOffset.y}
        zoomScale={safeScale}
      />

      <Pressable
        testID="shared-board-surface"
        onPress={handleBlankPress}
        onLongPress={handleCanvasLongPress}
        delayLongPress={LONG_PRESS_MS}
        style={[
          StyleSheet.absoluteFill,
          styles.surface,
          { backgroundColor: 'transparent' },
        ]}
      />

      <View
        pointerEvents="box-none"
        style={[
          styles.scaledCanvas,
          {
            position: 'absolute',
            left: 0,
            top: 0,
            backgroundColor: 'transparent',
            width: CANVAS_W,
            height: CANVAS_H,
            transform: [
              { translateX: panOffset.x + ((safeScale - 1) * CANVAS_W) / 2 },
              { translateY: panOffset.y + ((safeScale - 1) * CANVAS_H) / 2 },
              { scale: safeScale },
            ],
          },
        ]}
      >

          {/* Bottom read-only layer: other players' strokes (Skia) */}
          {StrokeLayer ? (
            <StrokeLayer
              testID="shared-board-others-strokes"
              width={CANVAS_W}
              height={CANVAS_H}
              strokes={otherStrokes}
              opacity={0.92}
            />
          ) : (
            <View testID="shared-board-others-strokes" pointerEvents="none" style={StyleSheet.absoluteFill} />
          )}

          {/* Elements layer (stickers, text notes, live clue cards) */}
          {elements.map((el) => {
            const isMine = Boolean(currentRoleId && el.authorRoleId === currentRoleId);
            const verb = el.kind === 'text' ? '写的' : '贴的';
            return (
              <SharedElementCard
                key={el.id}
                element={el}
                isMine={isMine}
                isLassoSelected={lassoElementSet.has(el.id)}
                isSelected={selectedElementId === el.id}
                initialEditing={autoEditElementId === el.id}
                scale={safeScale}
                authorLabel={authorCaption(el.authorRoleId, verb)}
                cardDisplay={el.kind === 'card' && el.cardId ? resolveCardDisplay(el.cardId) : null}
                onSelect={() => setSelectedElementId(el.id)}
                onMove={(toX, toY) => onMoveElement(el.id, toX, toY)}
                onResize={
                  onResizeElement
                    ? (frame, autoWidth) => onResizeElement(el.id, frame, autoWidth)
                    : undefined
                }
                onUpdateText={(text) => onUpdateElementText(el.id, text)}
                onOpenAttribution={(target) => {
                  setPasteMenuPos(null);
                  setMenu({
                    kind: 'element',
                    element: target,
                    x: target.x + Math.min(target.width, 180),
                    y: Math.max(16, target.y - 12),
                  });
                }}
                onOpenCard={onOpenCard}
                onJumpToSource={onJumpToSource}
              />
            );
          })}

          {/* Top editable layer: own strokes + live drawing stroke + freehand lasso paths (Skia) */}
          {StrokeLayer ? (
            <StrokeLayer
              testID="shared-board-own-strokes"
              width={CANVAS_W}
              height={CANVAS_H}
              strokes={ownStrokes}
              livePoints={livePoints}
              livePressures={livePressures}
              liveColor={penColor}
              liveWidth={BASE_PEN_WIDTH}
              lassoDraftPolygon={lassoDraftPoly.length >= 2 ? lassoDraftPoly : undefined}
              lassoCommittedPolygon={lassoSelection && committedLassoPoly ? committedLassoPoly : undefined}
              lassoDragOffset={lassoDragOffset}
              lassoStrokeColor={lassoStrokeColor}
              lassoFillColor={lassoFillColor}
            />
          ) : (
            <View testID="shared-board-own-strokes" pointerEvents="none" style={StyleSheet.absoluteFill} />
          )}

          {/* Interactive gesture capture overlay for pen / eraser / lasso / text (before lasso-box so Copy/Clear sit on top) */}
          {toolMode !== 'scroll' ? (
            <View
              testID="shared-board-draw-overlay"
              // 文字模式压到元素下面：点框上的按钮不会穿透成新建文本框，点空白仍落到这里。
              style={[StyleSheet.absoluteFill, { zIndex: toolMode === 'text' ? -1 : 15 }]}
              {...drawResponder.panHandlers}
            />
          ) : null}

          {/* 文本框拖拽预览框 */}
          {textDraftRect && (textDraftRect.width > 4 || textDraftRect.height > 4) ? (
            <View
              testID="shared-board-text-draft"
              pointerEvents="none"
              style={[
                styles.lassoSelectionBox,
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

          {/* Active freehand lasso draft indicator (test anchor) */}
          {lassoDraftPoly.length >= 2 ? (
            <View testID="shared-board-lasso-draft" pointerEvents="none" style={StyleSheet.absoluteFill} />
          ) : null}

          {/* Committed lasso drag region & action bar (above draw-overlay so drag & Copy/Cancel work) */}
          {activeSelection ? (
            <View
              testID="shared-board-lasso-box"
              style={[
                styles.lassoSelectionBox,
                {
                  borderColor: committedLassoPoly ? 'transparent' : c.acc,
                  backgroundColor: committedLassoPoly ? 'transparent' : mix(c.acc, 0.08),
                  left: activeSelection.rect.x + lassoDragOffset.dx,
                  top: activeSelection.rect.y + lassoDragOffset.dy,
                  width: activeSelection.rect.width,
                  height: activeSelection.rect.height,
                  zIndex: 25,
                },
              ]}
              {...lassoDragResponder.panHandlers}
            >
              <View style={[styles.lassoActions, lassoActionsTheme]}>
                <Text style={[styles.lassoSummary, { color: c.acc }]}>
                  已选 {activeSelection.elementIds.length} 张 · {(activeSelection.strokeIds ?? activeSelection.ownStrokeIds).length} 笔
                </Text>
                <V2Pressable
                  testID="shared-board-lasso-copy"
                  onPress={onCopyLasso}
                  style={[styles.lassoBtn, menuBtnTheme]}
                >
                  <Text style={[styles.lassoBtnText, { color: c.ink }]}>复制</Text>
                </V2Pressable>
                <V2Pressable
                  testID="shared-board-lasso-clear"
                  onPress={() => {
                    setCommittedLassoPoly(null);
                    setExactLassoSelection(null);
                    onClearLasso();
                  }}
                  style={[styles.lassoBtn, menuBtnTheme]}
                >
                  <Text style={[styles.lassoBtnText, { color: c.ink }]}>取消</Text>
                </V2Pressable>
              </View>
            </View>
          ) : null}

          {/* Long-press author attribution & owner-only action menu */}
          {menu ? (
            <View
              testID="shared-board-attribution-menu"
              style={[
                styles.attributionMenu,
                menuCardTheme,
                {
                  left: menu.x,
                  top: menu.y,
                  zIndex: 30,
                },
              ]}
            >
              <Text
                testID="shared-board-attribution-author"
                style={[styles.attributionTitle, { color: c.acc }]}
              >
                {menu.kind === 'element'
                  ? authorCaption(
                      menu.element.authorRoleId,
                      menu.element.kind === 'text' ? '写的' : '贴的',
                    )
                  : authorCaption(menu.stroke.authorRoleId, '写的')}
              </Text>
              <View style={styles.attributionRow}>
                {menu.kind === 'element' ? (
                  <V2Pressable
                    testID="shared-board-menu-copy"
                    onPress={() => {
                      onCopyElement(menu.element);
                      setMenu(null);
                    }}
                    style={[styles.menuBtn, menuBtnTheme]}
                  >
                    <Text style={[styles.menuBtnText, { color: c.ink }]}>复制</Text>
                  </V2Pressable>
                ) : null}
                {currentRoleId &&
                (menu.kind === 'element'
                  ? menu.element.authorRoleId === currentRoleId
                  : menu.stroke.authorRoleId === currentRoleId) ? (
                  <V2Pressable
                    testID="shared-board-menu-delete"
                    onPress={() => {
                      if (menu.kind === 'element') {
                        onDeleteElement(menu.element.id);
                      } else {
                        onDeleteStroke(menu.stroke.id);
                      }
                      setMenu(null);
                    }}
                    style={[styles.menuBtn, menuDangerTheme]}
                  >
                    <Text style={[styles.menuBtnDangerText, { color: dangerTone }]}>删除</Text>
                  </V2Pressable>
                ) : null}
                <V2Pressable
                  testID="shared-board-menu-close"
                  onPress={() => setMenu(null)}
                  style={[styles.menuBtn, menuBtnTheme]}
                >
                  <Text style={[styles.menuBtnText, { color: c.ink }]}>关闭</Text>
                </V2Pressable>
              </View>
            </View>
          ) : null}

          {/* Long-press blank canvas paste popover */}
          {pasteMenuPos && hasClipboardItem ? (
            <View
              testID="shared-board-paste-menu"
              style={[
                styles.pasteMenu,
                menuCardTheme,
                {
                  left: pasteMenuPos.x,
                  top: pasteMenuPos.y,
                  zIndex: 30,
                },
              ]}
            >
              <V2Pressable
                testID="shared-board-paste-here"
                onPress={() => {
                  onPasteAt(pasteMenuPos.x, pasteMenuPos.y);
                  setPasteMenuPos(null);
                }}
                style={[styles.menuBtn, menuBtnTheme]}
              >
                <Text style={[styles.menuBtnText, { color: c.acc }]}>贴到这里</Text>
              </V2Pressable>
            </View>
          ) : null}
        </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
  },
  surface: {
    position: 'relative',
    overflow: 'hidden',
  },
  scaledCanvas: {
    position: 'relative',
  },
  boardGrid: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderWidth: 1,
  },
  elementCard: {
    position: 'absolute',
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.34,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
  elementInner: {
    flex: 1,
    padding: 10,
    gap: 6,
  },
  stickerBody: {
    gap: 6,
  },
  stickerImage: {
    width: '100%',
    height: 112,
    borderRadius: 6,
  },
  stickerText: {
    fontSize: 13,
    lineHeight: 19,
    fontFamily: SONG,
  },
  stickerSource: {
    fontSize: 11,
  },
  stickerSourceBtn: {
    alignSelf: 'flex-start',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  stickerSourceLink: {
    fontSize: 11,
    fontWeight: '600',
  },
  cardBody: {
    gap: 6,
  },
  cardImage: {
    width: '100%',
    height: 138,
    borderRadius: 8,
  },
  cardPlaceholder: {
    width: '100%',
    height: 116,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardPlaceholderText: {
    fontSize: 12,
  },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  cardTitle: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    fontFamily: SONG,
  },
  cardFaceTag: {
    fontSize: 10,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
  },
  recalledBox: {
    paddingVertical: 22,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 8,
  },
  recalledTitle: {
    fontSize: 15,
    fontWeight: '600',
    fontFamily: SONG,
  },
  recalledSub: {
    fontSize: 11,
    textAlign: 'center',
  },
  textBody: {
    gap: 6,
  },
  noteText: {
    fontSize: 14,
    lineHeight: 21,
    fontFamily: SONG,
  },
  textInput: {
    fontSize: 14,
    lineHeight: 21,
    minHeight: 56,
    fontFamily: SONG,
    padding: 0,
  },
  textSource: {
    fontSize: 11,
  },
  textSourceBtn: {
    alignSelf: 'flex-start',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  textSourceLink: {
    fontSize: 11,
    fontWeight: '600',
  },
  authorStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  authorBadge: {
    fontSize: 10,
  },
  draggingTag: {
    fontSize: 10,
  },
  lassoSelectionBox: {
    position: 'absolute',
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderRadius: 10,
  },
  lassoActions: {
    position: 'absolute',
    top: -38,
    left: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  lassoSummary: {
    fontSize: 11,
    marginRight: 4,
  },
  lassoBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  lassoBtnText: {
    fontSize: 11,
  },
  attributionMenu: {
    position: 'absolute',
    minWidth: 180,
    padding: 10,
    borderRadius: 14,
    borderWidth: 1,
    gap: 8,
    shadowColor: '#000',
    shadowOpacity: 0.45,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
  },
  attributionTitle: {
    fontSize: 12,
    fontWeight: '600',
  },
  attributionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  menuBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  menuBtnText: {
    fontSize: 12,
  },
  menuBtnDangerText: {
    fontSize: 12,
    fontWeight: '600',
  },
  pasteMenu: {
    position: 'absolute',
    padding: 6,
    borderRadius: 12,
    borderWidth: 1,
  },
});
