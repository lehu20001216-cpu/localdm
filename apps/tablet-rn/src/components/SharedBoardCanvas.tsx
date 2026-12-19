import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import { BoardCanvasBridge, isNativeBoardCanvasAvailable } from '../data/nativeBridge';
import type { CardViewState, ClueCard } from '../data/models';
import { isCardFaceVisible } from '../data/pageImages';
import {
  computeBoardStrokesRenderSignature,
  parseNativeBoardStrokesJson,
  serializeBoardStrokesToNativeJson,
  type BoardRect,
  type BoardStroke,
  type BoardStrokePoint,
} from '../data/personalBoardStore';
import type {
  SharedBoardElement,
  SharedBoardLassoSelection,
  SharedBoardStroke,
} from '../data/sharedBoardStore';
import { V2Pressable } from '../v2/kit';
import { mix, SONG, useV2 } from '../v2/theme';
import { BoardSlateSurface } from './BoardSlateSurface';

export type SharedBoardToolMode = 'scroll' | 'pen' | 'eraser' | 'lasso';

export interface SharedBoardCardDisplay {
  card: ClueCard | null;
  view: CardViewState | null;
  frontUri: string | null;
  frontHeaders?: Record<string, string>;
  backUri: string | null;
  backHeaders?: Record<string, string>;
}

export interface NativeBoardViewport {
  offsetX: number;
  offsetY: number;
  zoomScale: number;
}

export function nativeViewportToWorld(
  vx: number,
  vy: number,
  viewport: NativeBoardViewport,
): { x: number; y: number } {
  const zoom = Number.isFinite(viewport.zoomScale) && viewport.zoomScale > 0 ? viewport.zoomScale : 1;
  return {
    x: Math.round((vx + viewport.offsetX) / zoom),
    y: Math.round((vy + viewport.offsetY) / zoom),
  };
}

export function nativeWorldRectToViewport(
  rect: BoardRect,
  viewport: NativeBoardViewport,
): { left: number; top: number; width: number; height: number } {
  const zoom = Number.isFinite(viewport.zoomScale) && viewport.zoomScale > 0 ? viewport.zoomScale : 1;
  return {
    left: rect.x * zoom - viewport.offsetX,
    top: rect.y * zoom - viewport.offsetY,
    width: rect.width * zoom,
    height: rect.height * zoom,
  };
}

export interface SharedBoardCanvasProps {
  currentRoleId: string | null;
  elements: readonly SharedBoardElement[];
  ownStrokes: readonly SharedBoardStroke[];
  otherStrokes: readonly SharedBoardStroke[];
  toolMode: SharedBoardToolMode;
  penColor: string;
  zoomScale: number;
  onZoomScaleChange?: (nextZoom: number) => void;
  allowFingerDrawing?: boolean;
  showToolPicker?: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  hasClipboardItem: boolean;
  lassoSelection: SharedBoardLassoSelection | null;
  resolveRoleName: (roleId: string) => string;
  resolveCardDisplay: (cardId: string) => SharedBoardCardDisplay;
  onCommitStroke: (points: BoardStrokePoint[]) => void;
  onSyncNativeOwnStrokes?: (strokes: BoardStroke[]) => void;
  onEraseAt: (x: number, y: number) => void;
  onMoveElement: (elementId: string, toX: number, toY: number) => void;
  onUpdateElementText: (elementId: string, text: string) => void;
  onDeleteElement: (elementId: string) => void;
  onDeleteStroke: (strokeId: string) => void;
  onCopyElement: (element: SharedBoardElement) => void;
  onOpenCard?: (cardId: string) => void;
  onJumpToSource?: (element: SharedBoardElement) => void;
  onSelectLasso: (rect: BoardRect) => void;
  onMoveLasso: (dx: number, dy: number) => void;
  onCopyLasso: () => void;
  onClearLasso: () => void;
  onPasteAt: (x: number, y: number) => void;
  onSystemUndoRedo?: (action: 'undo' | 'redo') => void;
}

const CANVAS_W = 2400;
const CANVAS_H = 1800;
const LONG_PRESS_MS = 500;
const STROKE_HIT_RADIUS = 18;

function getNativeBoardView(): React.ComponentType<Record<string, unknown>> | null {
  if (Platform.OS !== 'ios' || !isNativeBoardCanvasAvailable()) return null;
  try {
    return requireNativeViewManager('LocalDmBoardCanvas') as React.ComponentType<Record<string, unknown>> | null;
  } catch {
    return null;
  }
}

export function isSharedBoardNativeActive(): boolean {
  return Boolean(getNativeBoardView());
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
  authorLabel: string;
  cardDisplay: SharedBoardCardDisplay | null;
  onMove: (toX: number, toY: number) => void;
  onUpdateText: (text: string) => void;
  onOpenAttribution: (el: SharedBoardElement) => void;
  onOpenCard?: (cardId: string) => void;
  onJumpToSource?: (el: SharedBoardElement) => void;
}

function SharedElementCard({
  element,
  isMine,
  isLassoSelected,
  authorLabel,
  cardDisplay,
  onMove,
  onUpdateText,
  onOpenAttribution,
  onOpenCard,
  onJumpToSource,
}: SharedElementCardProps) {
  const { c, dark } = useV2();
  const [dragging, setDragging] = useState(false);
  const [dragOffset, setDragOffset] = useState({ dx: 0, dy: 0 });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(element.text ?? '');
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragActiveRef = useRef(false);
  const movedDuringDragRef = useRef(false);
  const elemRef = useRef(element);
  elemRef.current = element;

  useEffect(() => {
    setDraft(element.text ?? '');
  }, [element.text]);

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
          setDragOffset({ dx: g.dx, dy: g.dy });
        },
        onPanResponderRelease: (_, g) => {
          clearHoldTimer();
          if (dragActiveRef.current) {
            if (movedDuringDragRef.current) {
              const nextX = Math.max(12, Math.round(elemRef.current.x + g.dx));
              const nextY = Math.max(12, Math.round(elemRef.current.y + g.dy));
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
    if (trimmed && trimmed !== (element.text ?? '')) {
      onUpdateText(trimmed);
    } else {
      setDraft(element.text ?? '');
    }
  };

  const isCard = element.kind === 'card';
  const isSticker = element.kind === 'sticker';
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

  return (
    <View
      testID={`shared-board-element-${element.id}`}
      style={[
        styles.elementCard,
        {
          left: element.x + dragOffset.dx,
          top: element.y + dragOffset.dy,
          width: element.width,
          minHeight: element.height,
          borderColor: isLassoSelected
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
        onPress={() => {
          if (isCard && card && element.cardId && onOpenCard) {
            onOpenCard(element.cardId);
          } else if (element.kind === 'text') {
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
    </View>
  );
}

export function SharedBoardCanvas({
  currentRoleId,
  elements,
  ownStrokes,
  otherStrokes,
  toolMode,
  penColor,
  zoomScale,
  onZoomScaleChange,
  allowFingerDrawing = true,
  showToolPicker = false,
  canUndo = false,
  canRedo = false,
  hasClipboardItem,
  lassoSelection,
  resolveRoleName,
  resolveCardDisplay,
  onCommitStroke,
  onSyncNativeOwnStrokes,
  onEraseAt,
  onMoveElement,
  onUpdateElementText,
  onDeleteElement,
  onDeleteStroke,
  onCopyElement,
  onOpenCard,
  onJumpToSource,
  onSelectLasso,
  onMoveLasso,
  onCopyLasso,
  onClearLasso,
  onPasteAt,
  onSystemUndoRedo,
}: SharedBoardCanvasProps) {
  const { c, dark } = useV2();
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
  const lassoDraftTheme = {
    borderColor: c.acc,
    backgroundColor: mix(c.acc, 0.1),
  };
  const lassoBoxTheme = {
    borderColor: c.acc,
    backgroundColor: mix(c.acc, 0.08),
  };
  const lassoActionsTheme = {
    backgroundColor: c.pop,
    borderColor: mix(c.acc, 0.36),
  };
  const NativeBoardView = useMemo(() => getNativeBoardView(), []);
  const nativeInstanceId = useMemo(
    () => `shared-board-${Math.random().toString(36).slice(2, 10)}`,
    [],
  );
  const lastAppliedOwnSigRef = useRef<string | null>(null);
  const [nativeReady, setNativeReady] = useState(false);
  const [nativeViewport, setNativeViewport] = useState<NativeBoardViewport>({
    offsetX: 0,
    offsetY: 0,
    zoomScale: 1,
  });
  const nativeViewportRef = useRef<NativeBoardViewport>(nativeViewport);
  nativeViewportRef.current = nativeViewport;
  const [nativeContainerSize, setNativeContainerSize] = useState({ width: 0, height: 0 });
  const [nativeEditElement, setNativeEditElement] = useState<SharedBoardElement | null>(null);
  const [nativeEditDraft, setNativeEditDraft] = useState('');
  const [livePoints, setLivePoints] = useState<BoardStrokePoint[]>([]);
  const livePointsRef = useRef<BoardStrokePoint[]>([]);
  const [lassoDraft, setLassoDraft] = useState<BoardRect | null>(null);
  const lassoDraftRef = useRef<BoardRect | null>(null);
  const lassoStartRef = useRef<{ x: number; y: number } | null>(null);
  const [lassoDragOffset, setLassoDragOffset] = useState({ dx: 0, dy: 0 });
  const [menu, setMenu] = useState<AttributionMenuState | null>(null);
  const [pasteMenuPos, setPasteMenuPos] = useState<{ x: number; y: number; viewX?: number; viewY?: number } | null>(null);
  const pinchRef = useRef<{ dist: number; startZoom: number } | null>(null);

  const safeScale = Math.max(0.6, Math.min(2.2, zoomScale || 1));

  const clampZoom = (z: number) => Math.max(0.6, Math.min(2.2, Number(z.toFixed(2))));

  const handleFallbackTouchStart = (evt: { nativeEvent?: { touches?: ReadonlyArray<{ pageX: number; pageY: number }> } }) => {
    if (!onZoomScaleChange || toolMode !== 'scroll') return;
    const touches = evt.nativeEvent?.touches;
    if (touches && touches.length >= 2) {
      const dx = touches[0]!.pageX - touches[1]!.pageX;
      const dy = touches[0]!.pageY - touches[1]!.pageY;
      pinchRef.current = { dist: Math.hypot(dx, dy), startZoom: safeScale };
    }
  };

  const handleFallbackTouchMove = (evt: { nativeEvent?: { touches?: ReadonlyArray<{ pageX: number; pageY: number }> } }) => {
    if (!onZoomScaleChange || !pinchRef.current) return;
    const touches = evt.nativeEvent?.touches;
    if (!touches || touches.length < 2 || pinchRef.current.dist <= 1) return;
    const dx = touches[0]!.pageX - touches[1]!.pageX;
    const dy = touches[0]!.pageY - touches[1]!.pageY;
    const cur = Math.hypot(dx, dy);
    onZoomScaleChange(clampZoom(pinchRef.current.startZoom * (cur / pinchRef.current.dist)));
  };

  const handleFallbackTouchEnd = () => {
    pinchRef.current = null;
  };

  const fallbackWheelProps =
    Platform.OS === 'web' && onZoomScaleChange
      ? ({
          onWheel: (e: { ctrlKey?: boolean; metaKey?: boolean; deltaY?: number; preventDefault?: () => void }) => {
            if (!e.ctrlKey && !e.metaKey) return;
            e.preventDefault?.();
            const delta = (e.deltaY ?? 0) < 0 ? 0.12 : -0.12;
            onZoomScaleChange(clampZoom(safeScale + delta));
          },
        } as object)
      : null;

  const updateNativeViewport = (payload?: { offsetX?: number; offsetY?: number; zoomScale?: number }) => {
    if (!payload) return;
    const offsetX = typeof payload.offsetX === 'number' && Number.isFinite(payload.offsetX) ? payload.offsetX : undefined;
    const offsetY = typeof payload.offsetY === 'number' && Number.isFinite(payload.offsetY) ? payload.offsetY : undefined;
    const zoom =
      typeof payload.zoomScale === 'number' && Number.isFinite(payload.zoomScale) && payload.zoomScale > 0
        ? payload.zoomScale
        : undefined;
    if (offsetX === undefined && offsetY === undefined && zoom === undefined) return;
    setNativeViewport((prev) => {
      const next: NativeBoardViewport = {
        offsetX: offsetX ?? prev.offsetX,
        offsetY: offsetY ?? prev.offsetY,
        zoomScale: zoom ?? prev.zoomScale,
      };
      nativeViewportRef.current = next;
      return next;
    });
  };

  // Native iOS: apply own strokes only when signature changes (prevents write-back loops)
  const ownStrokesSig = useMemo(
    () => computeBoardStrokesRenderSignature(ownStrokes),
    [ownStrokes],
  );
  const ownStrokesJson = useMemo(
    () => serializeBoardStrokesToNativeJson(ownStrokes),
    [ownStrokes],
  );
  const readOnlyStrokesJson = useMemo(
    () => serializeBoardStrokesToNativeJson(otherStrokes),
    [otherStrokes],
  );

  useEffect(() => {
    if (!NativeBoardView) return;
    if (ownStrokesSig === lastAppliedOwnSigRef.current) return;
    lastAppliedOwnSigRef.current = ownStrokesSig;
    if (ownStrokes.length === 0) {
      void BoardCanvasBridge.clearCanvas(nativeInstanceId);
    } else {
      void BoardCanvasBridge.applyStrokes(nativeInstanceId, ownStrokesJson);
    }
  }, [NativeBoardView, nativeInstanceId, nativeReady, ownStrokes.length, ownStrokesSig, ownStrokesJson]);

  useEffect(() => {
    if (!NativeBoardView) return;
    void BoardCanvasBridge.syncUndoState(nativeInstanceId, Boolean(canUndo), Boolean(canRedo));
  }, [NativeBoardView, nativeInstanceId, nativeReady, canUndo, canRedo]);

  const authorCaption = (roleId: string, verb: '贴的' | '写的') => {
    if (currentRoleId && roleId === currentRoleId) {
      return `我${verb}`;
    }
    return `${resolveRoleName(roleId)} ${verb}`;
  };

  const nativeElementsJson = useMemo(() => {
    const dtos = elements.map((el) => {
      const verb = el.kind === 'text' ? '写的' : '贴的';
      const authorLabel =
        currentRoleId && el.authorRoleId === currentRoleId
          ? `我${verb}`
          : `${resolveRoleName(el.authorRoleId)} ${verb}`;
      if (el.kind === 'card') {
        const display = el.cardId ? resolveCardDisplay(el.cardId) : null;
        const card = display?.card ?? null;
        const recalled = !card;
        const rawShowBack = Boolean(display?.view?.showBack);
        const faceVisible = Boolean(card && isCardFaceVisible(card, rawShowBack));
        const showBackFace = Boolean(faceVisible && card?.hasBack && rawShowBack);
        const cardImageUri = !faceVisible
          ? null
          : showBackFace
            ? (display?.backUri ?? null)
            : (display?.frontUri ?? null);
        const cardImageHeaders = !faceVisible
          ? undefined
          : showBackFace
            ? display?.backHeaders
            : display?.frontHeaders;
        const title = card?.displayName || el.sourceLabel || '线索卡';
        return {
          id: el.id,
          kind: 'card',
          x: el.x,
          y: el.y,
          width: el.width,
          height: el.height,
          text: recalled ? '已收回' : !faceVisible ? `${title}（未翻开）` : title,
          imageDataUri: recalled || !faceVisible ? undefined : (cardImageUri ?? undefined),
          imageHeaders: recalled || !faceVisible ? undefined : cardImageHeaders,
          sourceLabel: recalled
            ? (el.sourceLabel || '已收回')
            : !faceVisible
              ? `${title} · 未翻开`
              : showBackFace
                ? `${title} · 背面`
                : (card?.displayName || el.sourceLabel || undefined),
          recalled,
          showBack: showBackFace,
          authorLabel,
          canDelete: Boolean(currentRoleId && el.authorRoleId === currentRoleId),
        };
      }
      return {
        id: el.id,
        kind: el.kind === 'sticker' ? 'sticker' : 'text',
        x: el.x,
        y: el.y,
        width: el.width,
        height: el.height,
        text: el.text ?? '',
        imageDataUri: el.imageDataUri ?? undefined,
        sourceLabel: el.sourceLabel ?? undefined,
        authorLabel,
        canDelete: Boolean(currentRoleId && el.authorRoleId === currentRoleId),
      };
    });
    return JSON.stringify(dtos);
  }, [elements, currentRoleId, resolveRoleName, resolveCardDisplay]);

  const lassoElementSet = useMemo(
    () => new Set(lassoSelection?.elementIds ?? []),
    [lassoSelection],
  );

  const isNativeMode = Boolean(NativeBoardView);

  const drawResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => toolMode === 'pen' || toolMode === 'eraser' || toolMode === 'lasso',
        onMoveShouldSetPanResponder: () => toolMode === 'pen' || toolMode === 'eraser' || toolMode === 'lasso',
        onPanResponderGrant: (evt) => {
          setMenu(null);
          setPasteMenuPos(null);
          const { x, y } = isNativeMode
            ? nativeViewportToWorld(evt.nativeEvent.locationX, evt.nativeEvent.locationY, nativeViewportRef.current)
            : {
                x: Math.round(evt.nativeEvent.locationX / safeScale),
                y: Math.round(evt.nativeEvent.locationY / safeScale),
              };
          if (toolMode === 'pen') {
            const pt: BoardStrokePoint = { x, y };
            livePointsRef.current = [pt];
            setLivePoints([pt]);
          } else if (toolMode === 'eraser') {
            onEraseAt(x, y);
          } else if (toolMode === 'lasso') {
            lassoStartRef.current = { x, y };
            const initialDraft: BoardRect = { x, y, width: 1, height: 1 };
            lassoDraftRef.current = initialDraft;
            setLassoDraft(initialDraft);
          }
        },
        onPanResponderMove: (evt) => {
          const { x, y } = isNativeMode
            ? nativeViewportToWorld(evt.nativeEvent.locationX, evt.nativeEvent.locationY, nativeViewportRef.current)
            : {
                x: Math.round(evt.nativeEvent.locationX / safeScale),
                y: Math.round(evt.nativeEvent.locationY / safeScale),
              };
          if (toolMode === 'pen') {
            const next = [...livePointsRef.current, { x, y }];
            livePointsRef.current = next;
            setLivePoints(next);
          } else if (toolMode === 'eraser') {
            onEraseAt(x, y);
          } else if (toolMode === 'lasso' && lassoStartRef.current) {
            const start = lassoStartRef.current;
            const nextDraft: BoardRect = {
              x: Math.min(start.x, x),
              y: Math.min(start.y, y),
              width: Math.max(2, Math.abs(x - start.x)),
              height: Math.max(2, Math.abs(y - start.y)),
            };
            lassoDraftRef.current = nextDraft;
            setLassoDraft(nextDraft);
          }
        },
        onPanResponderRelease: () => {
          if (toolMode === 'pen' && livePointsRef.current.length > 0) {
            const committed = livePointsRef.current;
            livePointsRef.current = [];
            setLivePoints([]);
            onCommitStroke(committed);
          } else if (toolMode === 'lasso' && lassoDraftRef.current) {
            const committedDraft = lassoDraftRef.current;
            if (committedDraft.width >= 16 && committedDraft.height >= 16) {
              onSelectLasso(committedDraft);
            }
            lassoStartRef.current = null;
            lassoDraftRef.current = null;
            setLassoDraft(null);
          }
        },
        onPanResponderTerminate: () => {
          livePointsRef.current = [];
          setLivePoints([]);
          lassoStartRef.current = null;
          lassoDraftRef.current = null;
          setLassoDraft(null);
        },
      }),
    [isNativeMode, toolMode, safeScale, onCommitStroke, onEraseAt, onSelectLasso],
  );

  const lassoDragResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderMove: (_, g) => {
          const activeScale = isNativeMode
            ? Math.max(0.1, nativeViewportRef.current.zoomScale || 1)
            : safeScale;
          setLassoDragOffset({
            dx: Math.round(g.dx / activeScale),
            dy: Math.round(g.dy / activeScale),
          });
        },
        onPanResponderRelease: (_, g) => {
          const activeScale = isNativeMode
            ? Math.max(0.1, nativeViewportRef.current.zoomScale || 1)
            : safeScale;
          const dx = Math.round(g.dx / activeScale);
          const dy = Math.round(g.dy / activeScale);
          setLassoDragOffset({ dx: 0, dy: 0 });
          if (Math.abs(dx) >= 4 || Math.abs(dy) >= 4) {
            onMoveLasso(dx, dy);
          }
        },
        onPanResponderTerminate: () => {
          setLassoDragOffset({ dx: 0, dy: 0 });
        },
      }),
    [isNativeMode, safeScale, onMoveLasso],
  );

  const handleCanvasLongPress = (evt: { nativeEvent: { locationX: number; locationY: number } }) => {
    const x = Math.round(evt.nativeEvent.locationX / safeScale);
    const y = Math.round(evt.nativeEvent.locationY / safeScale);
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

  if (NativeBoardView) {
    const lassoStrokeCount = lassoSelection
      ? (lassoSelection.strokeIds ?? lassoSelection.ownStrokeIds).length
      : 0;
    const nativeDraftBox = lassoDraft ? nativeWorldRectToViewport(lassoDraft, nativeViewport) : null;
    const nativeSelectionBox = lassoSelection
      ? nativeWorldRectToViewport(
          {
            x: lassoSelection.rect.x + lassoDragOffset.dx,
            y: lassoSelection.rect.y + lassoDragOffset.dy,
            width: lassoSelection.rect.width,
            height: lassoSelection.rect.height,
          },
          nativeViewport,
        )
      : null;
    const nativeMenuMaxLeft =
      nativeContainerSize.width > 0 ? Math.max(16, nativeContainerSize.width - 220) : Number.POSITIVE_INFINITY;
    const nativeMenuMaxTop =
      nativeContainerSize.height > 0 ? Math.max(16, nativeContainerSize.height - 120) : Number.POSITIVE_INFINITY;
    return (
      <View
        testID="shared-board-native-container"
        style={[styles.nativeContainer, { backgroundColor: c.bg }]}
        onLayout={(evt) => {
          const { width, height } = evt.nativeEvent.layout;
          setNativeContainerSize({ width, height });
        }}
      >
        <NativeBoardView
          instanceId={nativeInstanceId}
          style={StyleSheet.absoluteFill}
          allowFingerDrawing={Boolean(allowFingerDrawing) && toolMode === 'pen'}
          showToolPicker={Boolean(showToolPicker) && toolMode !== 'lasso'}
          readOnly={toolMode === 'lasso'}
          elementsJson={nativeElementsJson}
          readOnlyStrokesJson={readOnlyStrokesJson}
          onReady={(event?: { nativeEvent?: { offsetX?: number; offsetY?: number; zoomScale?: number } }) => {
            setNativeReady(true);
            updateNativeViewport(event?.nativeEvent);
            lastAppliedOwnSigRef.current = ownStrokesSig;
            if (ownStrokes.length === 0) {
              void BoardCanvasBridge.clearCanvas(nativeInstanceId);
            } else {
              void BoardCanvasBridge.applyStrokes(nativeInstanceId, ownStrokesJson);
            }
            void BoardCanvasBridge.syncUndoState(nativeInstanceId, Boolean(canUndo), Boolean(canRedo));
          }}
          onViewportChanged={(event: { nativeEvent?: { offsetX?: number; offsetY?: number; zoomScale?: number } }) => {
            updateNativeViewport(event?.nativeEvent);
          }}
          onDrawingCommitted={(event: { nativeEvent?: { json?: string } }) => {
            const raw = event?.nativeEvent?.json;
            if (typeof raw !== 'string' || !onSyncNativeOwnStrokes) return;
            const parsed = parseNativeBoardStrokesJson(raw);
            lastAppliedOwnSigRef.current = computeBoardStrokesRenderSignature(parsed);
            onSyncNativeOwnStrokes(parsed);
          }}
          onElementMoved={(event: { nativeEvent?: { id?: string; x?: number; y?: number } }) => {
            const id = event?.nativeEvent?.id;
            const x = event?.nativeEvent?.x;
            const y = event?.nativeEvent?.y;
            if (typeof id === 'string' && typeof x === 'number' && typeof y === 'number') {
              onMoveElement(id, x, y);
            }
          }}
          onElementDeleteRequested={(event: { nativeEvent?: { id?: string } }) => {
            const id = event?.nativeEvent?.id;
            if (typeof id === 'string') {
              const target = elements.find((el) => el.id === id);
              if (target && currentRoleId && target.authorRoleId === currentRoleId) {
                onDeleteElement(id);
              }
            }
          }}
          onElementLongPress={(event: { nativeEvent?: { id?: string; x?: number; y?: number; viewX?: number; viewY?: number } }) => {
            const payload = event?.nativeEvent;
            const id = payload?.id;
            if (typeof id !== 'string') return;
            const target = elements.find((el) => el.id === id);
            if (!target) return;
            setPasteMenuPos(null);
            setNativeEditElement(null);
            setMenu({
              kind: 'element',
              element: target,
              x:
                typeof payload?.viewX === 'number'
                  ? payload.viewX
                  : typeof payload?.x === 'number'
                    ? payload.x
                    : target.x,
              y:
                typeof payload?.viewY === 'number'
                  ? payload.viewY
                  : typeof payload?.y === 'number'
                    ? payload.y
                    : target.y,
            });
          }}
          onBlankLongPress={(event: { nativeEvent?: { x?: number; y?: number; viewX?: number; viewY?: number } }) => {
            if (!hasClipboardItem) return;
            const payload = event?.nativeEvent;
            const x = typeof payload?.x === 'number' ? Math.max(12, Math.round(payload.x)) : 48;
            const y = typeof payload?.y === 'number' ? Math.max(12, Math.round(payload.y)) : 48;
            const viewX = typeof payload?.viewX === 'number' ? Math.max(16, Math.round(payload.viewX)) : 48;
            const viewY = typeof payload?.viewY === 'number' ? Math.max(16, Math.round(payload.viewY)) : 48;
            setMenu(null);
            setNativeEditElement(null);
            setPasteMenuPos({ x, y, viewX, viewY });
          }}
          onElementSelected={(event: { nativeEvent?: { id?: string } }) => {
            const id = event?.nativeEvent?.id;
            if (typeof id !== 'string') return;
            const target = elements.find((el) => el.id === id);
            if (!target) return;
            setMenu(null);
            setPasteMenuPos(null);
            if (target.kind === 'card' && target.cardId && onOpenCard) {
              const display = resolveCardDisplay(target.cardId);
              if (display.card) {
                onOpenCard(target.cardId);
              }
            } else if (target.kind === 'text') {
              setNativeEditElement(target);
              setNativeEditDraft(target.text ?? '');
            }
          }}
          onElementJumpSource={(event: { nativeEvent?: { id?: string } }) => {
            const id = event?.nativeEvent?.id;
            if (typeof id !== 'string' || !onJumpToSource) return;
            const target = elements.find((el) => el.id === id);
            if (target) {
              onJumpToSource(target);
            }
          }}
          onSystemUndoRedo={(event: { nativeEvent?: { action?: string } }) => {
            const action = event?.nativeEvent?.action;
            if (action === 'undo' || action === 'redo') {
              onSystemUndoRedo?.(action);
            }
          }}
        />

        {/* Native lasso overlay: disables PencilKit drawing (readOnly=true) and lets user box-select & drag elements + all strokes */}
        {toolMode === 'lasso' ? (
          <View
            testID="shared-board-native-lasso-overlay"
            style={StyleSheet.absoluteFill}
            {...drawResponder.panHandlers}
          >
            {nativeDraftBox ? (
              <View
                testID="shared-board-lasso-draft"
                pointerEvents="none"
                style={[
                  styles.lassoDraft,
                  lassoDraftTheme,
                  {
                    left: nativeDraftBox.left,
                    top: nativeDraftBox.top,
                    width: nativeDraftBox.width,
                    height: nativeDraftBox.height,
                  },
                ]}
              />
            ) : null}
            {lassoSelection && nativeSelectionBox ? (
              <View
                testID="shared-board-lasso-box"
                style={[
                  styles.lassoSelectionBox,
                  lassoBoxTheme,
                  {
                    left: nativeSelectionBox.left,
                    top: nativeSelectionBox.top,
                    width: nativeSelectionBox.width,
                    height: nativeSelectionBox.height,
                  },
                ]}
                {...lassoDragResponder.panHandlers}
              >
                <View style={[styles.lassoActions, lassoActionsTheme]}>
                  <Text style={[styles.lassoSummary, { color: c.acc }]}>
                    已选 {lassoSelection.elementIds.length} 张 · {lassoStrokeCount} 笔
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
                    onPress={onClearLasso}
                    style={[styles.lassoBtn, menuBtnTheme]}
                  >
                    <Text style={[styles.lassoBtnText, { color: c.ink }]}>取消</Text>
                  </V2Pressable>
                </View>
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Native long-press attribution & action menu */}
        {menu ? (
          <View
            testID="shared-board-attribution-menu"
            style={[
              styles.attributionMenu,
              menuCardTheme,
              {
                left: Math.max(16, Math.min(nativeMenuMaxLeft, menu.x)),
                top: Math.max(16, Math.min(nativeMenuMaxTop, menu.y)),
              },
            ]}
          >
            <Text testID="shared-board-attribution-author" style={[styles.attributionTitle, { color: c.acc }]}>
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

        {/* Native blank long-press paste popover */}
        {pasteMenuPos && hasClipboardItem ? (
          <View
            testID="shared-board-paste-menu"
            style={[
              styles.pasteMenu,
              menuCardTheme,
              {
                left: pasteMenuPos.viewX ?? pasteMenuPos.x,
                top: pasteMenuPos.viewY ?? pasteMenuPos.y,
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

        {/* Native inline text edit overlay */}
        {nativeEditElement ? (
          <View
            testID="shared-board-native-text-editor"
            style={[
              styles.nativeEditorOverlay,
              { backgroundColor: dark ? 'rgba(9, 12, 11, 0.56)' : 'rgba(36, 24, 21, 0.38)' },
            ]}
          >
            <View style={[styles.nativeEditorCard, menuCardTheme]}>
              <Text style={[styles.attributionTitle, { color: c.acc }]}>编辑文字便签</Text>
              <TextInput
                testID="shared-board-native-text-input"
                value={nativeEditDraft}
                onChangeText={setNativeEditDraft}
                multiline
                autoFocus
                style={[styles.textInput, { color: c.ink }]}
              />
              <View style={styles.attributionRow}>
                <V2Pressable
                  testID="shared-board-native-text-cancel"
                  onPress={() => setNativeEditElement(null)}
                  style={[styles.menuBtn, menuBtnTheme]}
                >
                  <Text style={[styles.menuBtnText, { color: c.ink }]}>取消</Text>
                </V2Pressable>
                <V2Pressable
                  testID="shared-board-native-text-save"
                  onPress={() => {
                    const trimmed = nativeEditDraft.trim();
                    if (trimmed && trimmed !== (nativeEditElement.text ?? '')) {
                      onUpdateElementText(nativeEditElement.id, trimmed);
                    }
                    setNativeEditElement(null);
                  }}
                  style={[styles.menuBtn, menuBtnTheme]}
                >
                  <Text style={[styles.menuBtnText, { color: c.acc }]}>保存</Text>
                </V2Pressable>
              </View>
            </View>
          </View>
        ) : null}
      </View>
    );
  }

  return (
    <View
      testID="shared-board-canvas"
      style={[styles.root, { backgroundColor: dark ? '#141d19' : c.bg }]}
      onTouchStart={handleFallbackTouchStart}
      onTouchMove={handleFallbackTouchMove}
      onTouchEnd={handleFallbackTouchEnd}
      {...fallbackWheelProps}
    >
      <BoardSlateSurface testID="shared-board-slate-bg" />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        scrollEnabled={toolMode === 'scroll'}
        horizontal
        bounces
        showsHorizontalScrollIndicator={false}
      >
        <ScrollView
          nestedScrollEnabled
          scrollEnabled={toolMode === 'scroll'}
          bounces
          showsVerticalScrollIndicator={false}
        >
          <Pressable
            testID="shared-board-surface"
            onPress={() => {
              setMenu(null);
              setPasteMenuPos(null);
            }}
            onLongPress={handleCanvasLongPress}
            delayLongPress={LONG_PRESS_MS}
            style={[
              styles.surface,
              {
                backgroundColor: 'transparent',
                width: CANVAS_W * safeScale,
                height: CANVAS_H * safeScale,
              },
            ]}
          >
            <View
              style={[
                styles.scaledCanvas,
                {
                  backgroundColor: 'transparent',
                  width: CANVAS_W,
                  height: CANVAS_H,
                  transform: [
                    { translateX: ((safeScale - 1) * CANVAS_W) / 2 },
                    { translateY: ((safeScale - 1) * CANVAS_H) / 2 },
                    { scale: safeScale },
                  ],
                },
              ]}
            >
              {/* Bottom read-only layer: other players' strokes */}
              <Svg
                testID="shared-board-others-strokes"
                pointerEvents="none"
                width={CANVAS_W}
                height={CANVAS_H}
                style={StyleSheet.absoluteFill}
              >
                {otherStrokes.map((stroke) => (
                  <Polyline
                    key={stroke.id}
                    points={stroke.points.map((pt) => `${pt.x},${pt.y}`).join(' ')}
                    fill="none"
                    stroke={stroke.color}
                    strokeWidth={stroke.width}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    opacity={0.92}
                  />
                ))}
              </Svg>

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
                    authorLabel={authorCaption(el.authorRoleId, verb)}
                    cardDisplay={el.kind === 'card' && el.cardId ? resolveCardDisplay(el.cardId) : null}
                    onMove={(toX, toY) => onMoveElement(el.id, toX, toY)}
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

              {/* Top editable layer: own strokes + live drawing stroke */}
              <Svg
                testID="shared-board-own-strokes"
                pointerEvents="none"
                width={CANVAS_W}
                height={CANVAS_H}
                style={StyleSheet.absoluteFill}
              >
                {ownStrokes.map((stroke) => (
                  <Polyline
                    key={stroke.id}
                    points={stroke.points.map((pt) => `${pt.x},${pt.y}`).join(' ')}
                    fill="none"
                    stroke={stroke.color}
                    strokeWidth={stroke.width}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ))}
                {livePoints.length > 0 ? (
                  <Polyline
                    points={livePoints.map((pt) => `${pt.x},${pt.y}`).join(' ')}
                    fill="none"
                    stroke={penColor}
                    strokeWidth={3.2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ) : null}
              </Svg>

              {/* Interactive gesture capture overlay for pen / eraser / lasso (below committed lasso selection box so drag & buttons remain interactive) */}
              {toolMode !== 'scroll' ? (
                <View
                  testID="shared-board-draw-overlay"
                  style={StyleSheet.absoluteFill}
                  {...drawResponder.panHandlers}
                />
              ) : null}

              {/* Active lasso draft box */}
              {lassoDraft ? (
                <View
                  testID="shared-board-lasso-draft"
                  pointerEvents="none"
                  style={[
                    styles.lassoDraft,
                    lassoDraftTheme,
                    {
                      left: lassoDraft.x,
                      top: lassoDraft.y,
                      width: lassoDraft.width,
                      height: lassoDraft.height,
                    },
                  ]}
                />
              ) : null}

              {/* Committed lasso selection box (above draw-overlay so users can drag selection or tap Copy/Cancel) */}
              {lassoSelection ? (
                <View
                  testID="shared-board-lasso-box"
                  style={[
                    styles.lassoSelectionBox,
                    lassoBoxTheme,
                    {
                      left: lassoSelection.rect.x + lassoDragOffset.dx,
                      top: lassoSelection.rect.y + lassoDragOffset.dy,
                      width: lassoSelection.rect.width,
                      height: lassoSelection.rect.height,
                    },
                  ]}
                  {...lassoDragResponder.panHandlers}
                >
                  <View style={[styles.lassoActions, lassoActionsTheme]}>
                    <Text style={[styles.lassoSummary, { color: c.acc }]}>
                      已选 {lassoSelection.elementIds.length} 张 · {(lassoSelection.strokeIds ?? lassoSelection.ownStrokeIds).length} 笔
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
                      onPress={onClearLasso}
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
                      left: Math.min(CANVAS_W - 220, Math.max(16, menu.x)),
                      top: Math.min(CANVAS_H - 120, Math.max(16, menu.y)),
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
                      left: Math.min(CANVAS_W - 140, Math.max(16, pasteMenuPos.x)),
                      top: Math.min(CANVAS_H - 64, Math.max(16, pasteMenuPos.y)),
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
          </Pressable>
        </ScrollView>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  nativeContainer: {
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
  lassoDraft: {
    position: 'absolute',
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderRadius: 8,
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
  nativeEditorOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  nativeEditorCard: {
    width: '100%',
    maxWidth: 360,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    gap: 10,
  },
});
