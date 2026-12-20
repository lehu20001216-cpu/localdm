import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  PanResponder,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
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
import { clampBoardZoom } from './boardConstants';
import { SkiaBoardCanvas } from './SkiaBoardCanvas';
import { WebDialogContainer } from './WebDialogContainer';

export type SharedBoardToolMode = 'scroll' | 'pen' | 'eraser' | 'lasso' | 'text';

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
  onSystemUndoRedo?: (action: 'undo' | 'redo') => void;
}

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
  const [lassoDraft, setLassoDraft] = useState<BoardRect | null>(null);
  const lassoDraftRef = useRef<BoardRect | null>(null);
  const lassoStartRef = useRef<{ x: number; y: number } | null>(null);
  const [lassoDragOffset, setLassoDragOffset] = useState({ dx: 0, dy: 0 });
  const [menu, setMenu] = useState<AttributionMenuState | null>(null);
  const [pasteMenuPos, setPasteMenuPos] = useState<{ x: number; y: number; viewX?: number; viewY?: number } | null>(null);
  const pinchRef = useRef<{ dist: number; startZoom: number } | null>(null);

  const safeScale = clampBoardZoom(zoomScale || 1);

  const clampZoom = clampBoardZoom;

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

  useEffect(() => {
    if (toolMode !== 'lasso') {
      lassoStartRef.current = null;
      lassoDraftRef.current = null;
      setLassoDraft(null);
    }
  }, [toolMode]);

  const drawResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => toolMode === 'lasso' || toolMode === 'text',
        onMoveShouldSetPanResponder: () => toolMode === 'lasso' || toolMode === 'text',
        onPanResponderGrant: (evt) => {
          setMenu(null);
          setPasteMenuPos(null);
          const { x, y } = nativeViewportToWorld(evt.nativeEvent.locationX, evt.nativeEvent.locationY, nativeViewportRef.current);
          if (toolMode === 'lasso' || toolMode === 'text') {
            lassoStartRef.current = { x, y };
            const initialDraft: BoardRect = { x, y, width: 1, height: 1 };
            lassoDraftRef.current = initialDraft;
            setLassoDraft(initialDraft);
          }
        },
        onPanResponderMove: (evt) => {
          if ((toolMode === 'lasso' || toolMode === 'text') && lassoStartRef.current) {
            const { x, y } = nativeViewportToWorld(evt.nativeEvent.locationX, evt.nativeEvent.locationY, nativeViewportRef.current);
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
          if (toolMode === 'lasso' && lassoDraftRef.current) {
            const committedDraft = lassoDraftRef.current;
            if (committedDraft.width >= 16 && committedDraft.height >= 16) {
              onSelectLasso(committedDraft);
            }
            lassoStartRef.current = null;
            lassoDraftRef.current = null;
            setLassoDraft(null);
          } else if (toolMode === 'text' && lassoStartRef.current) {
            const committedDraft = lassoDraftRef.current;
            const start = lassoStartRef.current;
            lassoStartRef.current = null;
            lassoDraftRef.current = null;
            setLassoDraft(null);
            if (committedDraft && committedDraft.width >= 18 && committedDraft.height >= 18) {
              onCreateTextBox?.(committedDraft, false);
            } else {
              onCreateTextBox?.({ x: start.x, y: start.y, width: 140, height: 52 }, true);
            }
          }
        },
        onPanResponderTerminate: () => {
          lassoStartRef.current = null;
          lassoDraftRef.current = null;
          setLassoDraft(null);
        },
      }),
    [toolMode, onSelectLasso, onCreateTextBox],
  );

  const lassoDragResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderMove: (_, g) => {
          const activeScale = Math.max(0.1, nativeViewportRef.current.zoomScale || 1);
          setLassoDragOffset({
            dx: Math.round(g.dx / activeScale),
            dy: Math.round(g.dy / activeScale),
          });
        },
        onPanResponderRelease: (_, g) => {
          const activeScale = Math.max(0.1, nativeViewportRef.current.zoomScale || 1);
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
    [onMoveLasso],
  );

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
          // 苹果笔工具栏停靠在屏幕底部会盖住底部导航：只在开笔/橡皮时弹出
          showToolPicker={Boolean(showToolPicker) && (toolMode === 'pen' || toolMode === 'eraser')}
          readOnly={toolMode === 'lasso' || toolMode === 'text'}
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
          onBlankTap={() => {
            setMenu(null);
            setPasteMenuPos(null);
            if (lassoSelection) {
              onClearLasso();
            }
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

        {/* Native lasso / text creation overlay */}
        {toolMode === 'lasso' || toolMode === 'text' ? (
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
                    accessibilityRole="button"
                    accessibilityLabel="复制套索选中内容"
                    onPress={onCopyLasso}
                    style={[styles.lassoBtn, menuBtnTheme]}
                  >
                    <Text style={[styles.lassoBtnText, { color: c.ink }]}>复制</Text>
                  </V2Pressable>
                  <V2Pressable
                    testID="shared-board-lasso-clear"
                    accessibilityRole="button"
                    accessibilityLabel="取消套索选择"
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
          <WebDialogContainer
            visible
            accessibilityLabel="共享黑板元素操作菜单"
            onClose={() => setMenu(null)}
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
                  accessibilityRole="button"
                  accessibilityLabel="复制该元素"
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
                  accessibilityRole="button"
                  accessibilityLabel="删除该元素"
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
                accessibilityRole="button"
                accessibilityLabel="关闭操作菜单"
                onPress={() => setMenu(null)}
                style={[styles.menuBtn, menuBtnTheme]}
              >
                <Text style={[styles.menuBtnText, { color: c.ink }]}>关闭</Text>
              </V2Pressable>
            </View>
          </WebDialogContainer>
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
              accessibilityRole="button"
              accessibilityLabel="贴到这里"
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
          <WebDialogContainer
            visible
            accessibilityLabel="编辑文字便签"
            onClose={() => setNativeEditElement(null)}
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
                accessibilityLabel="编辑文字便签"
                value={nativeEditDraft}
                onChangeText={setNativeEditDraft}
                multiline
                autoFocus
                style={[styles.textInput, { color: c.ink }]}
              />
              <View style={styles.attributionRow}>
                <V2Pressable
                  testID="shared-board-native-text-cancel"
                  accessibilityRole="button"
                  accessibilityLabel="取消编辑文字便签"
                  onPress={() => setNativeEditElement(null)}
                  style={[styles.menuBtn, menuBtnTheme]}
                >
                  <Text style={[styles.menuBtnText, { color: c.ink }]}>取消</Text>
                </V2Pressable>
                <V2Pressable
                  testID="shared-board-native-text-save"
                  accessibilityRole="button"
                  accessibilityLabel="保存文字便签"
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
          </WebDialogContainer>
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
      <SkiaBoardCanvas
        currentRoleId={currentRoleId}
        elements={elements}
        ownStrokes={ownStrokes}
        otherStrokes={otherStrokes}
        toolMode={toolMode}
        penColor={penColor}
        zoomScale={zoomScale}
        hasClipboardItem={hasClipboardItem}
        lassoSelection={lassoSelection}
        resolveRoleName={resolveRoleName}
        resolveCardDisplay={resolveCardDisplay}
        onCommitStroke={onCommitStroke}
        onEraseAt={onEraseAt}
        onMoveElement={onMoveElement}
        onResizeElement={onResizeElement}
        onCreateTextBox={onCreateTextBox}
        onUpdateElementText={onUpdateElementText}
        onZoomScaleChange={onZoomScaleChange}
        onDeleteElement={onDeleteElement}
        onDeleteStroke={onDeleteStroke}
        onCopyElement={onCopyElement}
        onOpenCard={onOpenCard}
        onJumpToSource={onJumpToSource}
        onSelectLasso={onSelectLasso}
        onSelectLassoExact={onSelectLassoExact}
        onMoveLasso={onMoveLasso}
        onCopyLasso={onCopyLasso}
        onClearLasso={onClearLasso}
        onPasteAt={onPasteAt}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, overflow: 'hidden' },
  nativeContainer: {
    flex: 1,
  },
  textInput: {
    fontSize: 14,
    lineHeight: 21,
    minHeight: 56,
    fontFamily: SONG,
    padding: 0,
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
