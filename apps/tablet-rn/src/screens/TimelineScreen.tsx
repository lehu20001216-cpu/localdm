import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type GestureResponderEvent,
} from 'react-native';
import { Image } from 'expo-image';
import { useAppState } from '../data/AppStateContext';
import {
  cardImageSource,
  isCardFaceVisible,
  seatImageSource,
} from '../data/pageImages';
import { validateSourceJumpBack, type BoardStroke, type BoardStrokePoint } from '../data/personalBoardStore';
import {
  buildTimelineRangeExport,
  computeAutoRowHeight,
  computeCellGeometry,
  computeLaneEventRows,
  TIMELINE_DEFAULT_COL_W,
  TIMELINE_HEADER_H,
  TIMELINE_MIN_COL_W,
  TIMELINE_MIN_ROW_H,
  timelineCellKey,
  type PositionedLaneEvent,
  type TimelineCellStroke,
  type TimelineEvent,
  type TimelineLane,
  type TimelineTick,
} from '../data/personalTimelineStore';
import {
  canNativeTouchDraw,
  canPointerDraw,
  TIMELINE_INK_COLORS,
  TimelineActiveCellCanvas,
  TimelineStaticStrokes,
  type TimelinePenTool,
} from '../components/TimelineStrokeSurface';
import { CardRelatedRecordsSheet } from '../components/CardRelatedRecordsSheet';
import { Frame } from '../v2/Frame';
import { FadeMask } from '../v2/FadeMask';
import { Avatar, Icon, IconButton, V2Pressable } from '../v2/kit';
import { V2_LAYERS } from '../v2/layers';
import { SONG, mix, useV2 } from '../v2/theme';
import { ReadingSettingsModal } from '../v2-pages/ReadingSettingsModal';
import { RoleSeatModal } from '../v2-pages/RoleSeatModal';
import { useSessionFrame } from './ReaderPort';
import { V2Screen } from './V2Screen';
import { MODAL_ORIENTATIONS } from '../utils/modalOrientations';

export interface TimelineScreenProps {
  justReconnected?: boolean;
  onDevices?: () => void;
}

const STACK_HEIGHT = 92;
const LANE_LINE_OFFSET = 22;
const LANE_TOP_PAD = 34;
const LANE_BOTTOM_PAD = 16;
const AXIS_LINE_Y = 52;
const COL_PAD = 24;
const ZOOM_OUT_SCALE = 0.52;

type InlineEditorState =
  | { mode: 'create'; laneId: string; tickId: string; place: string; text: string }
  | { mode: 'edit'; eventId: string; laneId: string; tickId: string; place: string; text: string };

interface ToastState {
  message: string;
  undoable: boolean;
}

function touchDistance(e: GestureResponderEvent): number | null {
  const touches = e.nativeEvent.touches;
  if (!touches || touches.length < 2) return null;
  const dx = touches[0]!.pageX - touches[1]!.pageX;
  const dy = touches[0]!.pageY - touches[1]!.pageY;
  return Math.hypot(dx, dy);
}

interface ResizeHandleProps {
  testID: string;
  startSize: number;
  minSize: number;
  scale: number;
  axis: 'x' | 'y';
  accentColor: string;
  onPreview: (nextSize: number | null) => void;
  onCommit: (nextSize: number) => void;
}

function GridResizeHandle({
  testID,
  startSize,
  minSize,
  scale,
  axis,
  accentColor,
  onPreview,
  onCommit,
}: ResizeHandleProps) {
  const [dragging, setDragging] = useState(false);
  const startRef = useRef(startSize);
  startRef.current = startSize;
  const scaleRef = useRef(Math.max(0.1, scale));
  scaleRef.current = Math.max(0.1, scale);
  const onPreviewRef = useRef(onPreview);
  onPreviewRef.current = onPreview;
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          setDragging(true);
        },
        onPanResponderMove: (_, g) => {
          const delta = (axis === 'x' ? g.dx : g.dy) / scaleRef.current;
          const next = Math.max(minSize, Math.round(startRef.current + delta));
          onPreviewRef.current(next);
        },
        onPanResponderRelease: (_, g) => {
          setDragging(false);
          const delta = (axis === 'x' ? g.dx : g.dy) / scaleRef.current;
          const next = Math.max(minSize, Math.round(startRef.current + delta));
          onPreviewRef.current(null);
          onCommitRef.current(next);
        },
        onPanResponderTerminate: () => {
          setDragging(false);
          onPreviewRef.current(null);
        },
      }),
    [axis, minSize],
  );

  const webCursor = Platform.OS === 'web'
    ? ({ cursor: axis === 'x' ? 'col-resize' : 'row-resize' } as object)
    : null;

  return (
    <View
      testID={testID}
      style={[
        axis === 'x' ? styles.colResizeHit : styles.rowResizeHit,
        webCursor,
      ]}
      {...panResponder.panHandlers}
    >
      <View
        style={[
          axis === 'x' ? styles.colResizeBar : styles.rowResizeBar,
          { backgroundColor: accentColor, opacity: dragging ? 0.9 : 0.25 },
        ]}
      />
    </View>
  );
}

function TimelineScreenContent({
  justReconnected = false,
  onDevices = () => {},
}: TimelineScreenProps) {
  const app = useAppState();
  const { frame, seatModal, controls } = useSessionFrame(justReconnected, onDevices);
  const { c, dark, w, tall, dt, db } = useV2();
  const dangerInk = dark ? '#f0a08c' : '#a63621';
  const popoverSurface = mix(c.pop, 0.96);
  const bannerSurface = mix(c.pop, 0.94);
  const editMenuSurface = mix(c.pop, 0.96);
  const spanBarColor = mix(c.ink, 0.55);
  const laneLineColor = mix(c.ink, dark ? 0.2 : 0.22);

  const timeline = app.personalTimeline;
  const clipboard = app.appClipboard;
  const scope = app.boardIsolationScope;

  const watchStores = useCallback(
    (listener: () => void) => {
      const u1 = timeline.subscribe(listener);
      const u2 = clipboard.subscribe(listener);
      return () => {
        u1();
        u2();
      };
    },
    [timeline, clipboard],
  );
  const readRevision = useCallback(
    () => `${timeline.revision}:${clipboard.revision}`,
    [timeline, clipboard],
  );
  useSyncExternalStore(watchStores, readRevision, readRevision);

  useEffect(() => {
    if (!timeline.isBound && (app.myRoleId || app.catalog.mine)) {
      void app.bindReaderNotes();
    }
  }, [app, timeline.isBound]);

  // Interactive UI states covering all 14 mockup states
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [selectedEventLaneId, setSelectedEventLaneId] = useState<string | null>(null);
  const [eventMenuExpanded, setEventMenuExpanded] = useState(false);
  const [mountEventId, setMountEventId] = useState<string | null>(null);
  const [spanEventId, setSpanEventId] = useState<string | null>(null);
  const [moveEventState, setMoveEventState] = useState<{ eventId: string; fromLaneId: string } | null>(null);
  const [inlineEditor, setInlineEditor] = useState<InlineEditorState | null>(null);
  const [editingTickId, setEditingTickId] = useState<string | null>(null);
  const [tickDraft, setTickDraft] = useState('');
  const [tickMenuId, setTickMenuId] = useState<string | null>(null);
  const [draggingTickId, setDraggingTickId] = useState<string | null>(null);
  const [laneMenuId, setLaneMenuId] = useState<string | null>(null);
  const [roleNotesLane, setRoleNotesLane] = useState<TimelineLane | null>(null);
  const [, setNotesRev] = useState(0);
  const [pasteMenuCell, setPasteMenuCell] = useState<{ laneId: string; tickId: string } | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [customRoleName, setCustomRoleName] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);
  const [cropActive, setCropActive] = useState(false);
  const [cropAnchor, setCropAnchor] = useState<{ laneIdx: number; tickIdx: number } | null>(null);
  const [cropRange, setCropRange] = useState<{
    startLaneIdx: number;
    endLaneIdx: number;
    startTickIdx: number;
    endTickIdx: number;
  } | null>(null);
  const [zoomedOut, setZoomedOut] = useState(false);
  const [localFingerWriting, setLocalFingerWriting] = useState(false);
  const fingerWriting = typeof app.fingerWriting === 'boolean' ? app.fingerWriting : localFingerWriting;
  const handleToggleFingerWriting = useCallback(() => {
    const next = !fingerWriting;
    setLocalFingerWriting(next);
    app.setFingerWriting?.(next);
  }, [app, fingerWriting]);

  // 手写格单格激活状态：任意时刻最多只有一个格子挂载原生 PencilKit 画布
  const [activeSurface, setActiveSurface] = useState<
    | { kind: 'cell'; laneId: string; tickId: string }
    | { kind: 'head'; tickId: string }
    | { kind: 'name'; laneId: string }
    | null
  >(null);
  const [penTool, setPenTool] = useState<TimelinePenTool>('pen');
  const [penColor, setPenColor] = useState<string>(TIMELINE_INK_COLORS.chalk);
  const [resizeColPreview, setResizeColPreview] = useState<{ tickId: string; width: number } | null>(null);
  const [resizeRowPreview, setResizeRowPreview] = useState<{ laneId: string; height: number } | null>(null);
  const [inactiveDraft, setInactiveDraft] = useState<{ key: string; points: BoardStrokePoint[] } | null>(null);
  const inactiveDraftRef = useRef<{
    kind: 'cell' | 'head';
    laneId?: string;
    tickId: string;
    isPlaceholder: boolean;
    isAppend: boolean;
    tIdx: number;
    clampedSpan: number;
    key: string;
    points: BoardStrokePoint[];
    responderStart?: { pageX: number; pageY: number; locX: number; locY: number };
  } | null>(null);
  const headerDidDrawRef = useRef(false);
  const cellDidDrawRef = useRef(false);

  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pinchStartDistRef = useRef<number | null>(null);

  useEffect(() => {
    const notes = app.readerNotes;
    if (!notes || typeof notes.subscribe !== 'function') return;
    return notes.subscribe(() => setNotesRev((n) => n + 1));
  }, [app.readerNotes]);

  useEffect(() => () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
  }, []);

  const showToast = useCallback((message: string, undoable = false, ms = 3000) => {
    setToast({ message, undoable });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), ms);
  }, []);

  const clearPopovers = useCallback(() => {
    setSelectedEventId(null);
    setSelectedEventLaneId(null);
    setEventMenuExpanded(false);
    setMountEventId(null);
    setSpanEventId(null);
    setMoveEventState(null);
    setEditingTickId(null);
    setTickMenuId(null);
    setDraggingTickId(null);
    setLaneMenuId(null);
    setRoleNotesLane(null);
    setPasteMenuCell(null);
    setAddOpen(false);
    setMoreOpen(false);
  }, []);

  const commitTickDraftAndClose = useCallback(() => {
    if (!editingTickId) return;
    timeline.updateTickLabel(editingTickId, tickDraft);
    setEditingTickId(null);
  }, [editingTickId, tickDraft, timeline]);

  const commitInlineEditor = useCallback(() => {
    if (!inlineEditor) return;
    const place = inlineEditor.place.trim();
    const text = inlineEditor.text.trim();
    if (!place && !text) {
      setInlineEditor(null);
      return;
    }
    if (inlineEditor.mode === 'create') {
      let targetTickId = inlineEditor.tickId;
      if (timeline.isEmpty || targetTickId.startsWith('__placeholder_')) {
        const created = timeline.insertTick({ label: '时间 1' });
        targetTickId = created.id;
      }
      timeline.addEvent({
        laneIds: [inlineEditor.laneId],
        startTickId: targetTickId,
        place,
        text,
      });
    } else {
      timeline.updateEvent(inlineEditor.eventId, { place, text });
    }
    setInlineEditor(null);
  }, [inlineEditor, timeline]);

  const commitActiveEdits = useCallback(() => {
    commitTickDraftAndClose();
    commitInlineEditor();
  }, [commitTickDraftAndClose, commitInlineEditor]);

  // Keyboard undo/redo on Web & iPad hardware keyboard
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'z') {
        ev.preventDefault();
        if (ev.shiftKey) {
          timeline.redo();
        } else {
          timeline.undo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [timeline]);

  const ticks = timeline.getTicks();
  const visibleLanes = timeline.getVisibleLanes();
  const events = timeline.getEvents();
  const isEmpty = timeline.isEmpty;

  const currentRoleId = app.myRoleId ?? app.catalog.mine ?? null;

  const roleById = useMemo(() => {
    const m = new Map<string, { displayName: string; seatImage?: string | null }>();
    for (const r of app.catalog.roles) {
      m.set(r.roleId, { displayName: r.displayName, seatImage: r.seatImage });
    }
    return m;
  }, [app.catalog.roles]);

  const resolveAvatar = useCallback(
    (lane: TimelineLane) => {
      if (lane.isCustom) return null;
      const rid = lane.isSelf ? currentRoleId : lane.roleId;
      if (!rid) return null;
      const role = roleById.get(rid);
      if (!role?.seatImage) return null;
      return seatImageSource(app.api, role.seatImage) ?? null;
    },
    [app.api, currentRoleId, roleById],
  );

  // Live clue card catalog & flip view snapshot (always reactive even if catalog.cards mutates in place)
  const catalogCardsRef = useRef(app.catalog.cards);
  catalogCardsRef.current = app.catalog.cards;

  const findLiveCard = useCallback((cardId: string) => {
    const found = catalogCardsRef.current.find((card) => card.cardId === cardId);
    return found && found.isAvailable !== false ? found : null;
  }, []);

  const cardViewsSignature = app.catalog.cards
    .map((card) => {
      const view = app.cardViews.get(card.cardId);
      return `${card.cardId}:${view?.showBack ? 1 : 0}:${view?.seen ? 1 : 0}:${view?.version ?? 0}`;
    })
    .join('|');

  const cardViewsSnapshot = useMemo(() => {
    const snap = new Map<string, { seen: boolean; showBack: boolean; version: number }>();
    for (const part of cardViewsSignature.split('|')) {
      if (!part) continue;
      const tokens = part.split(':');
      if (tokens.length < 4) continue;
      const version = Number(tokens.pop() ?? 0);
      const seen = tokens.pop() === '1';
      const showBack = tokens.pop() === '1';
      const cardId = tokens.join(':');
      snap.set(cardId, { seen, showBack, version });
    }
    return snap;
  }, [cardViewsSignature]);

  // Responsive dimensions: handwritten grid with per-column widths, auto row heights, and trailing empty column
  const scale = zoomedOut ? ZOOM_OUT_SCALE : 1;
  const baseNameColW = tall ? 132 : 176;
  const nameColW = Math.round(baseNameColW * scale);
  const baseTickW = Math.max(TIMELINE_DEFAULT_COL_W, Math.min(272, Math.floor((w - baseNameColW - 48) / 4)));
  const tickW = Math.round(baseTickW * scale);
  const colPad = Math.round(COL_PAD * scale);
  const stackH = Math.round(STACK_HEIGHT * scale);
  const laneTopPad = Math.round(LANE_TOP_PAD * scale);
  const laneBottomPad = Math.round(LANE_BOTTOM_PAD * scale);
  const laneLineOffset = Math.round(LANE_LINE_OFFSET * scale);
  const axisLineY = Math.round(AXIS_LINE_Y * scale);
  const axisHeaderH = Math.round(TIMELINE_HEADER_H * scale);

  const displayTicks: readonly TimelineTick[] = useMemo(() => {
    if (!isEmpty) return ticks;
    return [
      { id: '__placeholder_0', label: '' },
      { id: '__placeholder_1', label: '' },
      { id: '__placeholder_2', label: '' },
    ];
  }, [isEmpty, ticks]);

  const allColWidths = timeline.getAllColWidths();
  const allRowHeights = timeline.getAllRowHeights();
  const allCellStrokes = timeline.getAllCellStrokes();
  const allCellSpans = timeline.getAllCellSpans();

  const colWidthsBase = useMemo(() => {
    return displayTicks.map((t) => {
      if (resizeColPreview && resizeColPreview.tickId === t.id) {
        return Math.max(TIMELINE_MIN_COL_W, resizeColPreview.width);
      }
      if (t.id.startsWith('__placeholder_')) return baseTickW;
      return Math.max(TIMELINE_MIN_COL_W, allColWidths[t.id] || baseTickW);
    });
  }, [displayTicks, resizeColPreview, allColWidths, baseTickW]);

  const colWidthsScaled = useMemo(
    () => colWidthsBase.map((cw) => Math.round(cw * scale)),
    [colWidthsBase, scale],
  );

  const colOffsetsScaled = useMemo(() => {
    const offsets: number[] = [];
    let acc = 0;
    for (const cw of colWidthsScaled) {
      offsets.push(acc);
      acc += cw;
    }
    return offsets;
  }, [colWidthsScaled]);

  const totalTicksWidthScaled = useMemo(
    () => colWidthsScaled.reduce((s, cw) => s + cw, 0),
    [colWidthsScaled],
  );

  // 右侧永远保留一个空列用于落笔追加新时间点（不设数量上限）
  const appendColWidthScaled = Math.round(TIMELINE_DEFAULT_COL_W * scale);

  const rows = useMemo(() => {
    let cursorY = 0;
    const effectiveRowHeights: Record<string, number> = { ...allRowHeights };
    if (resizeRowPreview) {
      effectiveRowHeights[resizeRowPreview.laneId] = Math.max(TIMELINE_MIN_ROW_H, resizeRowPreview.height);
    }
    const effectiveColWidths: Record<string, number> = { ...allColWidths };
    if (resizeColPreview) {
      effectiveColWidths[resizeColPreview.tickId] = Math.max(TIMELINE_MIN_COL_W, resizeColPreview.width);
    }

    return visibleLanes.map((lane) => {
      const computed = isEmpty
        ? { items: [] as PositionedLaneEvent[], trackCount: 1 }
        : computeLaneEventRows(ticks, lane.id, events);
      const eventBaseH = laneTopPad + computed.trackCount * stackH + laneBottomPad;
      const autoH = isEmpty
        ? TIMELINE_MIN_ROW_H
        : computeAutoRowHeight({
            laneId: lane.id,
            ticks,
            colWidths: effectiveColWidths,
            rowHeights: effectiveRowHeights,
            cellStrokes: allCellStrokes,
            cellSpans: allCellSpans,
          });
      const height = Math.max(
        eventBaseH,
        Math.round(autoH * scale),
      );
      const row = {
        lane,
        y: cursorY,
        height,
        lineY: cursorY + laneLineOffset,
        items: computed.items,
        trackCount: computed.trackCount,
      };
      cursorY += height;
      return row;
    });
  }, [
    visibleLanes,
    isEmpty,
    ticks,
    events,
    laneTopPad,
    stackH,
    laneBottomPad,
    laneLineOffset,
    allRowHeights,
    allColWidths,
    allCellStrokes,
    allCellSpans,
    resizeRowPreview,
    resizeColPreview,
    scale,
  ]);

  const totalRowsH = rows.reduce((sum, r) => sum + r.height, 0);
  // 无论空态还是已有列，右侧始终保留一个空列并留出可右滑空间
  const contentWidth = Math.max(
    w - nameColW + Math.round(appendColWidthScaled * 0.5),
    totalTicksWidthScaled + appendColWidthScaled + Math.round(60 * scale),
  );

  // ---- 手写格落笔激活与占位/尾部空列自动建列 ----

  const ensureRealTickForWrite = useCallback(
    (tickId: string, isPlaceholder: boolean, isAppend: boolean): string => {
      if (!isPlaceholder && !isAppend) return tickId;
      const created = timeline.insertTick({ label: '' });
      return created.id;
    },
    [timeline],
  );

  const eraseCellStrokeAt = useCallback(
    (laneId: string, tickId: string, tIdx: number, clampedSpan: number, x: number, y: number) => {
      const lx = x / scale;
      const ly = y / scale;
      const r2 = 16 * 16;
      const cur = timeline.getCellStrokes(laneId, tickId);
      if (cur.length === 0) return;
      const geo = computeCellGeometry({
        ticks,
        startTickIndex: tIdx,
        span: clampedSpan,
        colWidths: resizeColPreview
          ? { ...allColWidths, [resizeColPreview.tickId]: resizeColPreview.width }
          : allColWidths,
        strokes: cur,
      });
      const remaining = cur.filter((s) => {
        const col = geo.cols.find((gc) => gc.tickId === (s.anchorTickId || tickId)) ?? geo.cols[0];
        const ox = col?.left ?? 0;
        const cs = col?.scale ?? 1;
        return !s.points.some((pt) => {
          const px = ox + pt.x * cs;
          const py = pt.y * cs;
          return (px - lx) ** 2 + (py - ly) ** 2 <= r2;
        });
      });
      if (remaining.length !== cur.length) {
        timeline.setCellStrokes(laneId, tickId, remaining);
      }
    },
    [scale, timeline, ticks, resizeColPreview, allColWidths],
  );

  const commitCellStrokeAt = useCallback(
    (params: {
      laneId: string;
      tickId: string;
      tIdx: number;
      clampedSpan: number;
      rawPoints: readonly BoardStrokePoint[];
      isPlaceholder: boolean;
      isAppend: boolean;
    }) => {
      const { laneId, tickId, tIdx, clampedSpan, rawPoints, isPlaceholder, isAppend } = params;
      if (rawPoints.length === 0) return;
      const localPts = rawPoints.map((p) => ({
        x: p.x / scale,
        y: p.y / scale,
      }));
      const realTickId = ensureRealTickForWrite(tickId, isPlaceholder, isAppend);
      let anchorTickId = realTickId;
      let anchorOffsetX = 0;

      if (!isPlaceholder && !isAppend) {
        const firstX = localPts[0]?.x ?? 0;
        let accW = 0;
        for (let k = 0; k < clampedSpan; k++) {
          const t = ticks[tIdx + k];
          const cw = colWidthsBase[tIdx + k] ?? baseTickW;
          if (firstX < accW + cw || k === clampedSpan - 1) {
            if (t) anchorTickId = t.id;
            anchorOffsetX = accW;
            break;
          }
          accW += cw;
        }
      }

      timeline.addCellStroke(laneId, realTickId, {
        color: penColor,
        width: penTool === 'marker' ? 13 : 2.6,
        highlighter: penTool === 'marker',
        anchorTickId,
        points: localPts.map((p) => ({
          x: p.x - anchorOffsetX,
          y: p.y,
        })),
      });
      setActiveSurface({ kind: 'cell', laneId, tickId: realTickId });
    },
    [scale, ensureRealTickForWrite, ticks, colWidthsBase, baseTickW, timeline, penColor, penTool],
  );

  const commitHeadStrokeAt = useCallback(
    (params: {
      tickId: string;
      rawPoints: readonly BoardStrokePoint[];
      isPlaceholder: boolean;
      isAppend: boolean;
    }) => {
      const { tickId, rawPoints, isPlaceholder, isAppend } = params;
      if (rawPoints.length === 0) return;
      const localPts = rawPoints.map((p) => ({
        x: p.x / scale,
        y: p.y / scale,
      }));
      const realTickId = ensureRealTickForWrite(tickId, isPlaceholder, isAppend);
      timeline.addTickStroke(realTickId, {
        color: penColor,
        width: penTool === 'marker' ? 13 : 2.6,
        highlighter: penTool === 'marker',
        points: localPts,
      });
      setActiveSurface({ kind: 'head', tickId: realTickId });
    },
    [scale, ensureRealTickForWrite, timeline, penColor, penTool],
  );

  const buildInactiveCellDrawHandlers = useCallback(
    (
      laneId: string,
      tickId: string,
      tIdx: number,
      clampedSpan: number,
      isPlaceholder: boolean,
      isAppend: boolean,
    ): Record<string, unknown> => {
      if (cropActive || moveEventState || spanEventId || draggingTickId) return {};
      const draftKey = `cell:${laneId}:${tickId}`;

      if (Platform.OS === 'web') {
        return {
          onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
            if (e.button === 2) return;
            if (!canPointerDraw(e.pointerType, fingerWriting)) return;
            e.stopPropagation();
            e.preventDefault();
            commitActiveEdits();
            clearPopovers();
            const rect = e.currentTarget.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const y = e.clientY - rect.top;
            cellDidDrawRef.current = true;
            try {
              e.currentTarget.setPointerCapture?.(e.pointerId);
            } catch {
              // ignore
            }
            if (!isPlaceholder && !isAppend) {
              setActiveSurface({ kind: 'cell', laneId, tickId });
            }
            if (penTool === 'eraser') {
              if (!isPlaceholder && !isAppend) {
                eraseCellStrokeAt(laneId, tickId, tIdx, clampedSpan, x, y);
              }
              inactiveDraftRef.current = {
                kind: 'cell',
                laneId,
                tickId,
                isPlaceholder,
                isAppend,
                tIdx,
                clampedSpan,
                key: draftKey,
                points: [],
              };
              return;
            }
            const pt: BoardStrokePoint = { x, y };
            inactiveDraftRef.current = {
              kind: 'cell',
              laneId,
              tickId,
              isPlaceholder,
              isAppend,
              tIdx,
              clampedSpan,
              key: draftKey,
              points: [pt],
            };
            setInactiveDraft({ key: draftKey, points: [pt] });
          },
          onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
            const cur = inactiveDraftRef.current;
            if (!cur || cur.key !== draftKey) return;
            e.stopPropagation();
            e.preventDefault();
            const rect = e.currentTarget.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const y = e.clientY - rect.top;
            if (penTool === 'eraser') {
              if (!isPlaceholder && !isAppend) {
                eraseCellStrokeAt(laneId, tickId, tIdx, clampedSpan, x, y);
              }
              return;
            }
            const next = [...cur.points, { x, y }];
            cur.points = next;
            setInactiveDraft({ key: draftKey, points: next });
          },
          onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => {
            const cur = inactiveDraftRef.current;
            if (!cur || cur.key !== draftKey) return;
            e.stopPropagation();
            inactiveDraftRef.current = null;
            setInactiveDraft(null);
            if (penTool !== 'eraser' && cur.points.length > 0) {
              commitCellStrokeAt({
                laneId,
                tickId,
                tIdx,
                clampedSpan,
                rawPoints: cur.points,
                isPlaceholder,
                isAppend,
              });
            }
          },
          onPointerCancel: () => {
            if (inactiveDraftRef.current?.key === draftKey) {
              inactiveDraftRef.current = null;
              setInactiveDraft(null);
            }
          },
        };
      }

      return {
        onStartShouldSetResponder: (e: { nativeEvent?: { touchType?: string; pointerType?: string; touches?: ReadonlyArray<{ touchType?: string; pointerType?: string }> } }) => {
          if (!canNativeTouchDraw(e?.nativeEvent, fingerWriting)) return false;
          return true;
        },
        onResponderGrant: (e: { nativeEvent: { locationX: number; locationY: number; pageX: number; pageY: number } }) => {
          commitActiveEdits();
          clearPopovers();
          cellDidDrawRef.current = true;
          const { locationX, locationY, pageX, pageY } = e.nativeEvent;
          if (!isPlaceholder && !isAppend) {
            setActiveSurface({ kind: 'cell', laneId, tickId });
          }
          if (penTool === 'eraser') {
            if (!isPlaceholder && !isAppend) {
              eraseCellStrokeAt(laneId, tickId, tIdx, clampedSpan, locationX, locationY);
            }
            inactiveDraftRef.current = {
              kind: 'cell',
              laneId,
              tickId,
              isPlaceholder,
              isAppend,
              tIdx,
              clampedSpan,
              key: draftKey,
              points: [],
              responderStart: { pageX, pageY, locX: locationX, locY: locationY },
            };
            return;
          }
          const pt: BoardStrokePoint = { x: locationX, y: locationY };
          inactiveDraftRef.current = {
            kind: 'cell',
            laneId,
            tickId,
            isPlaceholder,
            isAppend,
            tIdx,
            clampedSpan,
            key: draftKey,
            points: [pt],
            responderStart: { pageX, pageY, locX: locationX, locY: locationY },
          };
          setInactiveDraft({ key: draftKey, points: [pt] });
        },
        onResponderMove: (e: { nativeEvent: { locationX: number; locationY: number; pageX: number; pageY: number } }) => {
          const cur = inactiveDraftRef.current;
          if (!cur || cur.key !== draftKey) return;
          const start = cur.responderStart;
          const x = start ? start.locX + (e.nativeEvent.pageX - start.pageX) : e.nativeEvent.locationX;
          const y = start ? start.locY + (e.nativeEvent.pageY - start.pageY) : e.nativeEvent.locationY;
          if (penTool === 'eraser') {
            if (!isPlaceholder && !isAppend) {
              eraseCellStrokeAt(laneId, tickId, tIdx, clampedSpan, x, y);
            }
            return;
          }
          const next = [...cur.points, { x, y }];
          cur.points = next;
          setInactiveDraft({ key: draftKey, points: next });
        },
        onResponderRelease: () => {
          const cur = inactiveDraftRef.current;
          if (!cur || cur.key !== draftKey) return;
          inactiveDraftRef.current = null;
          setInactiveDraft(null);
          if (penTool !== 'eraser' && cur.points.length > 0) {
            commitCellStrokeAt({
              laneId,
              tickId,
              tIdx,
              clampedSpan,
              rawPoints: cur.points,
              isPlaceholder,
              isAppend,
            });
          }
        },
        onResponderTerminate: () => {
          if (inactiveDraftRef.current?.key === draftKey) {
            inactiveDraftRef.current = null;
            setInactiveDraft(null);
          }
        },
      };
    },
    [
      cropActive,
      moveEventState,
      spanEventId,
      draggingTickId,
      fingerWriting,
      commitActiveEdits,
      clearPopovers,
      penTool,
      eraseCellStrokeAt,
      commitCellStrokeAt,
    ],
  );

  const buildHeaderDrawHandlers = useCallback(
    (tickId: string, isPlaceholder: boolean, isAppend: boolean): Record<string, unknown> => {
      if (cropActive || moveEventState || spanEventId || draggingTickId) return {};
      const draftKey = `head:${tickId}`;

      if (Platform.OS === 'web') {
        return {
          onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
            if (e.button === 2) return;
            if (!canPointerDraw(e.pointerType, fingerWriting)) return;
            e.stopPropagation();
            e.preventDefault();
            commitActiveEdits();
            clearPopovers();
            const rect = e.currentTarget.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const y = e.clientY - rect.top;
            headerDidDrawRef.current = true;
            try {
              e.currentTarget.setPointerCapture?.(e.pointerId);
            } catch {
              // ignore
            }
            if (!isPlaceholder && !isAppend) {
              setActiveSurface({ kind: 'head', tickId });
            }
            if (penTool === 'eraser') {
              inactiveDraftRef.current = {
                kind: 'head',
                tickId,
                isPlaceholder,
                isAppend,
                tIdx: 0,
                clampedSpan: 1,
                key: draftKey,
                points: [],
              };
              return;
            }
            const pt: BoardStrokePoint = { x, y };
            inactiveDraftRef.current = {
              kind: 'head',
              tickId,
              isPlaceholder,
              isAppend,
              tIdx: 0,
              clampedSpan: 1,
              key: draftKey,
              points: [pt],
            };
            setInactiveDraft({ key: draftKey, points: [pt] });
          },
          onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
            const cur = inactiveDraftRef.current;
            if (!cur || cur.key !== draftKey) return;
            e.stopPropagation();
            e.preventDefault();
            const rect = e.currentTarget.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const y = e.clientY - rect.top;
            if (penTool === 'eraser') return;
            const next = [...cur.points, { x, y }];
            cur.points = next;
            setInactiveDraft({ key: draftKey, points: next });
          },
          onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => {
            const cur = inactiveDraftRef.current;
            if (!cur || cur.key !== draftKey) return;
            e.stopPropagation();
            inactiveDraftRef.current = null;
            setInactiveDraft(null);
            if (penTool !== 'eraser' && cur.points.length > 0) {
              commitHeadStrokeAt({ tickId, rawPoints: cur.points, isPlaceholder, isAppend });
            }
          },
          onPointerCancel: () => {
            if (inactiveDraftRef.current?.key === draftKey) {
              inactiveDraftRef.current = null;
              setInactiveDraft(null);
            }
          },
        };
      }

      return {
        onStartShouldSetResponder: (e: { nativeEvent?: { touchType?: string; pointerType?: string; touches?: ReadonlyArray<{ touchType?: string; pointerType?: string }> } }) =>
          canNativeTouchDraw(e?.nativeEvent, fingerWriting),
        onResponderGrant: (e: { nativeEvent: { locationX: number; locationY: number; pageX: number; pageY: number } }) => {
          commitActiveEdits();
          clearPopovers();
          headerDidDrawRef.current = true;
          const { locationX, locationY, pageX, pageY } = e.nativeEvent;
          if (!isPlaceholder && !isAppend) {
            setActiveSurface({ kind: 'head', tickId });
          }
          const pt: BoardStrokePoint = { x: locationX, y: locationY };
          inactiveDraftRef.current = {
            kind: 'head',
            tickId,
            isPlaceholder,
            isAppend,
            tIdx: 0,
            clampedSpan: 1,
            key: draftKey,
            points: penTool === 'eraser' ? [] : [pt],
            responderStart: { pageX, pageY, locX: locationX, locY: locationY },
          };
          if (penTool !== 'eraser') {
            setInactiveDraft({ key: draftKey, points: [pt] });
          }
        },
        onResponderMove: (e: { nativeEvent: { locationX: number; locationY: number; pageX: number; pageY: number } }) => {
          const cur = inactiveDraftRef.current;
          if (!cur || cur.key !== draftKey || penTool === 'eraser') return;
          const start = cur.responderStart;
          const x = start ? start.locX + (e.nativeEvent.pageX - start.pageX) : e.nativeEvent.locationX;
          const y = start ? start.locY + (e.nativeEvent.pageY - start.pageY) : e.nativeEvent.locationY;
          const next = [...cur.points, { x, y }];
          cur.points = next;
          setInactiveDraft({ key: draftKey, points: next });
        },
        onResponderRelease: () => {
          const cur = inactiveDraftRef.current;
          if (!cur || cur.key !== draftKey) return;
          inactiveDraftRef.current = null;
          setInactiveDraft(null);
          if (penTool !== 'eraser' && cur.points.length > 0) {
            commitHeadStrokeAt({ tickId, rawPoints: cur.points, isPlaceholder, isAppend });
          }
        },
        onResponderTerminate: () => {
          if (inactiveDraftRef.current?.key === draftKey) {
            inactiveDraftRef.current = null;
            setInactiveDraft(null);
          }
        },
      };
    },
    [cropActive, moveEventState, spanEventId, draggingTickId, fingerWriting, commitActiveEdits, clearPopovers, penTool, commitHeadStrokeAt],
  );

  // Roles available to add in「加一个人」popover
  const addableRoles = useMemo(() => {
    const visibleRoleIds = new Set(
      visibleLanes
        .filter((l) => !l.isCustom && l.roleId)
        .map((l) => l.roleId!),
    );
    return app.catalog.roles.filter(
      (r) => r.roleId !== currentRoleId && !visibleRoleIds.has(r.roleId),
    );
  }, [app.catalog.roles, currentRoleId, visibleLanes]);

  // ---- Handlers ----

  const handleToggleAdd = useCallback(() => {
    setAddOpen((prev) => {
      const next = !prev;
      if (next) {
        commitActiveEdits();
        setMoreOpen(false);
        setCropActive(false);
        setCropAnchor(null);
        setCropRange(null);
        setSelectedEventId(null);
        setMountEventId(null);
        setTickMenuId(null);
        setLaneMenuId(null);
      }
      return next;
    });
  }, [commitActiveEdits]);

  const handleToggleCrop = useCallback(() => {
    if (ticks.length === 0 || visibleLanes.length === 0) {
      showToast('时间线还没有可框选的内容', false, 2000);
      return;
    }
    setCropActive((prev) => {
      const next = !prev;
      if (next) {
        clearPopovers();
        setCropAnchor(null);
        setCropRange({
          startLaneIdx: 0,
          endLaneIdx: Math.min(visibleLanes.length - 1, 2),
          startTickIdx: 0,
          endTickIdx: Math.min(ticks.length - 1, 2),
        });
      } else {
        setCropAnchor(null);
        setCropRange(null);
      }
      return next;
    });
  }, [ticks.length, visibleLanes.length, clearPopovers, showToast]);

  const handleToggleMore = useCallback(() => {
    setMoreOpen((prev) => {
      const next = !prev;
      if (next) {
        commitActiveEdits();
        setAddOpen(false);
        setSelectedEventId(null);
        setMountEventId(null);
        setTickMenuId(null);
        setLaneMenuId(null);
      }
      return next;
    });
  }, [commitActiveEdits]);

  const handleTapEmptyPlaceholderTick = useCallback(
    (index: number) => {
      commitActiveEdits();
      clearPopovers();
      const created = timeline.insertTick({ label: '', index });
      setEditingTickId(created.id);
      setTickDraft('');
    },
    [commitActiveEdits, clearPopovers, timeline],
  );

  const handleTapCell = useCallback(
    (laneId: string, tickId: string) => {
      setPasteMenuCell(null);
      setLaneMenuId(null);
      setTickMenuId(null);
      setAddOpen(false);
      setMoreOpen(false);

      if (cropActive) {
        const lIdx = visibleLanes.findIndex((l) => l.id === laneId);
        const tIdx = ticks.findIndex((t) => t.id === tickId);
        if (lIdx >= 0 && tIdx >= 0) {
          if (!cropAnchor) {
            setCropAnchor({ laneIdx: lIdx, tickIdx: tIdx });
            setCropRange({
              startLaneIdx: lIdx,
              endLaneIdx: lIdx,
              startTickIdx: tIdx,
              endTickIdx: tIdx,
            });
          } else {
            setCropRange({
              startLaneIdx: Math.min(cropAnchor.laneIdx, lIdx),
              endLaneIdx: Math.max(cropAnchor.laneIdx, lIdx),
              startTickIdx: Math.min(cropAnchor.tickIdx, tIdx),
              endTickIdx: Math.max(cropAnchor.tickIdx, tIdx),
            });
            setCropAnchor(null);
          }
        }
        return;
      }

      if (moveEventState) {
        timeline.moveEvent(moveEventState.eventId, {
          fromLaneId: moveEventState.fromLaneId,
          toLaneId: laneId,
          toStartTickId: tickId,
        });
        setMoveEventState(null);
        setSelectedEventId(null);
        setSelectedEventLaneId(null);
        setMountEventId(null);
        return;
      }

      if (spanEventId) {
        timeline.resizeEventSpan(spanEventId, tickId);
        setSpanEventId(null);
        setSelectedEventId(null);
        setSelectedEventLaneId(null);
        setMountEventId(null);
        return;
      }

      if (editingTickId) {
        timeline.updateTickLabel(editingTickId, tickDraft);
        setEditingTickId(null);
      }

      // 如果正在编辑其他格子，先保存当前格再切换
      if (
        inlineEditor &&
        (inlineEditor.mode !== 'create' ||
          inlineEditor.laneId !== laneId ||
          inlineEditor.tickId !== tickId)
      ) {
        commitInlineEditor();
      } else if (
        inlineEditor?.mode === 'create' &&
        inlineEditor.laneId === laneId &&
        inlineEditor.tickId === tickId
      ) {
        return;
      }

      setSelectedEventId(null);
      setSelectedEventLaneId(null);
      setMountEventId(null);
      setInlineEditor({
        mode: 'create',
        laneId,
        tickId,
        place: '',
        text: '',
      });
    },
    [
      cropActive,
      cropAnchor,
      visibleLanes,
      ticks,
      moveEventState,
      spanEventId,
      editingTickId,
      tickDraft,
      inlineEditor,
      commitInlineEditor,
      timeline,
    ],
  );

  const handleLongPressCell = useCallback(
    (laneId: string, tickId: string) => {
      if (cropActive) return;
      const clip = clipboard.read(scope);
      if (!clip) {
        showToast('剪贴板为空，可先在线索卡或读本中复制', false, 2000);
        return;
      }
      clearPopovers();
      setPasteMenuCell({ laneId, tickId });
    },
    [cropActive, clipboard, scope, clearPopovers, showToast],
  );

  const handleConfirmPasteCell = useCallback(() => {
    if (!pasteMenuCell) return;
    const clip = clipboard.read(scope);
    if (!clip) {
      setPasteMenuCell(null);
      return;
    }
    let realTickId = pasteMenuCell.tickId;
    if (isEmpty || realTickId.startsWith('__placeholder_')) {
      const created = timeline.insertTick({ label: '时间 1' });
      realTickId = created.id;
    }
    timeline.pasteClipboardItem(clip, pasteMenuCell.laneId, realTickId);
    setPasteMenuCell(null);
  }, [pasteMenuCell, clipboard, scope, isEmpty, timeline]);

  const handleCommitInlineEditor = commitInlineEditor;

  const handleTapTick = useCallback(
    (tick: TimelineTick, idx: number) => {
      if (isEmpty || tick.id.startsWith('__placeholder_')) {
        handleTapEmptyPlaceholderTick(idx);
        return;
      }
      if (draggingTickId) {
        if (draggingTickId !== tick.id) {
          timeline.reorderTick(draggingTickId, idx);
        }
        setDraggingTickId(null);
        return;
      }
      // 先保存正在编辑的时间点或事件，再切换到目标时间点
      commitInlineEditor();
      if (editingTickId && editingTickId !== tick.id) {
        timeline.updateTickLabel(editingTickId, tickDraft);
      }
      clearPopovers();
      setEditingTickId(tick.id);
      setTickDraft(tick.label);
    },
    [
      isEmpty,
      handleTapEmptyPlaceholderTick,
      draggingTickId,
      commitInlineEditor,
      editingTickId,
      tickDraft,
      timeline,
      clearPopovers,
    ],
  );

  const handleLongPressTick = useCallback(
    (tick: TimelineTick) => {
      if (isEmpty || tick.id.startsWith('__placeholder_')) return;
      commitActiveEdits();
      clearPopovers();
      setTickMenuId(tick.id);
    },
    [isEmpty, commitActiveEdits, clearPopovers],
  );

  const handleCommitTickDraft = useCallback(() => {
    if (!editingTickId) return;
    timeline.updateTickLabel(editingTickId, tickDraft);
  }, [editingTickId, tickDraft, timeline]);

  const handleCloseTickEdit = commitTickDraftAndClose;

  const handleDeleteTick = useCallback(
    (tickId: string) => {
      const feedback = timeline.deleteTick(tickId);
      setEditingTickId(null);
      setTickMenuId(null);
      if (feedback?.toast) {
        showToast(feedback.toast, Boolean(feedback.undoableToast), 3000);
      }
    },
    [timeline, showToast],
  );

  const handleHideLane = useCallback(
    (laneId: string) => {
      const feedback = timeline.hideLane(laneId);
      setLaneMenuId(null);
      if (feedback?.toast) {
        showToast(feedback.toast, Boolean(feedback.undoableToast), 3000);
      }
    },
    [timeline, showToast],
  );

  const handleClearTimeline = useCallback(() => {
    setMoreOpen(false);
    const feedback = timeline.clearTimeline();
    clearPopovers();
    if (feedback?.toast) {
      showToast(feedback.toast, Boolean(feedback.undoableToast), 3000);
    }
  }, [timeline, clearPopovers, showToast]);

  const handleCopyEvent = useCallback(
    (ev: TimelineEvent) => {
      if (ev.kind === 'card' && ev.cardId) {
        clipboard.write(scope, {
          kind: 'card',
          cardId: ev.cardId,
          text: ev.cardId,
          sourcePage: ev.sourcePage ?? 0,
          sourceRoleId: ev.sourceRoleId ?? currentRoleId,
          sourceLabel: ev.sourceLabel ?? ev.cardId,
        });
      } else {
        clipboard.write(scope, {
          kind: 'text',
          text: [ev.place, ev.text].filter(Boolean).join('：'),
          sourcePage: ev.sourcePage ?? 0,
          sourceRoleId: ev.sourceRoleId ?? currentRoleId,
          sourceLabel: ev.sourceLabel ?? '个人时间线',
        });
      }
      setSelectedEventId(null);
      showToast('已复制，可贴到黑板或时间线', false, 2000);
    },
    [clipboard, scope, currentRoleId, showToast],
  );

  const handleCropAction = useCallback(
    (action: 'copy' | 'share') => {
      if (!cropRange) return;
      const selectedLanes = visibleLanes.slice(
        Math.min(cropRange.startLaneIdx, cropRange.endLaneIdx),
        Math.max(cropRange.startLaneIdx, cropRange.endLaneIdx) + 1,
      );
      const selectedTicks = ticks.slice(
        Math.min(cropRange.startTickIdx, cropRange.endTickIdx),
        Math.max(cropRange.startTickIdx, cropRange.endTickIdx) + 1,
      );
      const exported = buildTimelineRangeExport(
        timeline.getSnapshot(),
        {
          laneIds: selectedLanes.map((l) => l.id),
          tickIds: selectedTicks.map((t) => t.id),
        },
        (cardId) => findLiveCard(cardId)?.displayName ?? cardId,
      );

      if (action === 'copy') {
        clipboard.write(scope, {
          kind: 'text',
          text: exported.summaryText,
          sourcePage: 0,
          sourceRoleId: currentRoleId,
          sourceLabel: exported.sourceLabel,
          width: exported.width,
          height: exported.height,
        });
        showToast('已复制时间线片段', false, 2200);
      } else {
        app.sharedBoardQueue.enqueue(scope, {
          kind: 'text',
          text: exported.summaryText,
          sourcePage: 0,
          sourceRoleId: currentRoleId,
          sourceLabel: exported.sourceLabel,
          width: exported.width,
          height: exported.height,
        });
        showToast('已贴到共享黑板', false, 2500);
      }

      setCropActive(false);
      setCropAnchor(null);
      setCropRange(null);
    },
    [cropRange, visibleLanes, ticks, timeline, findLiveCard, clipboard, scope, currentRoleId, app.sharedBoardQueue, showToast],
  );

  const handleJumpEventSource = useCallback(
    (ev: TimelineEvent) => {
      if (ev.kind === 'card' && ev.cardId) {
        const card = findLiveCard(ev.cardId);
        if (!card) {
          showToast('该线索卡已被收回', false, 2000);
          return;
        }
        const view = cardViewsSnapshot.get(card.cardId) ?? app.cardViews.get(card.cardId);
        if (!isCardFaceVisible(card, Boolean(view?.showBack))) {
          showToast('该线索卡尚未翻开，请前往线索页翻开后查看', false, 2200);
          return;
        }
        if (typeof app.jumpToCard === 'function') {
          app.jumpToCard(card.cardId);
        } else {
          void app.inspectCard(card.cardId, 'cards');
          app.select('cards');
        }
        return;
      }

      if (ev.sourcePage && ev.sourcePage > 0) {
        const check = validateSourceJumpBack({
          entry: { page: ev.sourcePage, sourceRoleId: ev.sourceRoleId ?? null },
          currentRoleId,
          openedPages: app.openedPages ?? 0,
          totalPages: app.rolePageCount ?? 0,
        });
        if (!check.allowed) {
          showToast(check.message ?? '当前无法跳转至该出处', false, 2400);
          return;
        }
        app.setPage(ev.sourcePage);
        app.select('book');
      }
    },
    [app, findLiveCard, cardViewsSnapshot, currentRoleId, showToast],
  );

  const handleAddCustomRole = useCallback(() => {
    const trimmed = customRoleName.trim();
    if (!trimmed) return;
    timeline.addCustomLane(trimmed);
    setCustomRoleName('');
    setAddOpen(false);
  }, [customRoleName, timeline]);

  // Two-finger pinch gesture on stage
  const handleTouchStart = useCallback((e: GestureResponderEvent) => {
    const d = touchDistance(e);
    if (d !== null) {
      pinchStartDistRef.current = d;
    }
  }, []);

  const handleTouchMove = useCallback((e: GestureResponderEvent) => {
    const start = pinchStartDistRef.current;
    if (start === null) return;
    const cur = touchDistance(e);
    if (cur === null) return;
    if (cur < start * 0.78 && !zoomedOut) {
      setZoomedOut(true);
      pinchStartDistRef.current = cur;
    } else if (cur > start * 1.25 && zoomedOut) {
      setZoomedOut(false);
      pinchStartDistRef.current = cur;
    }
  }, [zoomedOut]);

  const handleTouchEnd = useCallback(() => {
    pinchStartDistRef.current = null;
  }, []);

  const visibleLaneIdSet = useMemo(() => new Set(visibleLanes.map((l) => l.id)), [visibleLanes]);
  const laneById = useMemo(() => new Map(visibleLanes.map((l) => [l.id, l])), [visibleLanes]);

  const topTools = (
    <>
      <IconButton
        testID="timeline-toolbar-undo-btn"
        icon="undo"
        label="撤销"
        disabled={!timeline.canUndo}
        onPress={() => timeline.undo()}
      />
      <IconButton
        testID="timeline-add-btn"
        icon="userPlus"
        label="加一个人"
        on={addOpen}
        onPress={handleToggleAdd}
      />
      <IconButton
        testID="timeline-crop-btn"
        icon="lasso"
        label="框选一段"
        on={cropActive}
        onPress={handleToggleCrop}
      />
      <IconButton
        testID="timeline-more-btn"
        icon="more"
        label="更多"
        on={moreOpen}
        onPress={handleToggleMore}
      />
    </>
  );

  const overlay = (
    <>
      {(addOpen || moreOpen) && (
        <Pressable
          testID="timeline-overlay-backdrop"
          accessibilityRole="button"
          accessibilityLabel="收起菜单"
          onPress={() => {
            setAddOpen(false);
            setMoreOpen(false);
          }}
          style={[StyleSheet.absoluteFill, { zIndex: V2_LAYERS.frameChrome + 9 }]}
        />
      )}
      {/* 加一个人弹层：单行横排（头像 + 手写风输入） */}
      {addOpen && (
        <View
          testID="timeline-add-popover"
          style={[
            styles.popover,
            {
              top: 76 + dt,
              right: 64,
              backgroundColor: popoverSurface,
              borderColor: c.hair,
            },
          ]}
        >
          {addableRoles.map((role) => (
            <V2Pressable
              key={role.roleId}
              testID={`timeline-add-role-${role.roleId}`}
              accessibilityRole="button"
              accessibilityLabel={`加入${role.displayName}`}
              onPress={() => {
                timeline.addRoleLane(role.roleId, role.displayName);
                setAddOpen(false);
              }}
              style={styles.popRoleItem}
            >
              <Avatar
                source={role.seatImage ? seatImageSource(app.api, role.seatImage) ?? null : null}
                name={role.displayName}
                size={46}
              />
              <Text style={[styles.popRoleLabel, { color: c.ink2 }]}>{role.displayName}</Text>
            </V2Pressable>
          ))}
          <View style={styles.customRoleWrap}>
            <View style={[styles.customRoleInputRow, { borderBottomColor: c.hair }]}>
              <Icon name="pen" size={18} color={c.ink3} />
              <TextInput
                testID="timeline-custom-name-input"
                value={customRoleName}
                onChangeText={setCustomRoleName}
                placeholder="写一个名字"
                placeholderTextColor={c.ink3}
                onSubmitEditing={handleAddCustomRole}
                style={[styles.customRoleInput, { color: c.ink }]}
              />
              {customRoleName.trim().length > 0 ? (
                <V2Pressable
                  testID="timeline-custom-name-submit"
                  accessibilityRole="button"
                  accessibilityLabel="加入自定义角色"
                  onPress={handleAddCustomRole}
                  style={[styles.customRoleBtn, { borderColor: c.acc }]}
                >
                  <Text style={[styles.customRoleBtnText, { color: c.acc }]}>加入</Text>
                </V2Pressable>
              ) : null}
            </View>
          </View>
        </View>
      )}

      {/* 更多菜单（撤销、重做、全局缩小、清空时间线） */}
      {moreOpen && (
        <View
          testID="timeline-more-popover"
          style={[
            styles.moreMenu,
            {
              top: 76 + dt,
              right: 64,
              backgroundColor: popoverSurface,
              borderColor: c.hair,
            },
          ]}
        >
          <V2Pressable
            testID="timeline-undo-btn"
            disabled={!timeline.canUndo}
            accessibilityRole="button"
            accessibilityLabel="撤销"
            onPress={() => {
              timeline.undo();
              setMoreOpen(false);
            }}
            style={styles.moreItem}
          >
            <Icon name="undo" size={18} color={c.ink} />
            <Text style={[styles.moreItemText, { color: c.ink }]}>撤销</Text>
          </V2Pressable>
          <V2Pressable
            testID="timeline-redo-btn"
            disabled={!timeline.canRedo}
            accessibilityRole="button"
            accessibilityLabel="重做"
            onPress={() => {
              timeline.redo();
              setMoreOpen(false);
            }}
            style={styles.moreItem}
          >
            <Icon name="redo" size={18} color={c.ink} />
            <Text style={[styles.moreItemText, { color: c.ink }]}>重做</Text>
          </V2Pressable>
          <V2Pressable
            testID="timeline-zoom-toggle-btn"
            accessibilityRole="button"
            accessibilityLabel={zoomedOut ? '恢复原大' : '缩小看全局'}
            onPress={() => {
              setZoomedOut((v) => !v);
              setMoreOpen(false);
            }}
            style={styles.moreItem}
          >
            <Icon name={zoomedOut ? 'zoomIn' : 'zoomOut'} size={18} color={c.ink} />
            <Text style={[styles.moreItemText, { color: c.ink }]}>
              {zoomedOut ? '恢复原大' : '缩小看全局'}
            </Text>
          </V2Pressable>
          <V2Pressable
            testID="timeline-finger-writing-toggle"
            accessibilityRole="switch"
            accessibilityState={{ checked: fingerWriting }}
            accessibilityLabel="手指书写"
            onPress={handleToggleFingerWriting}
            style={[styles.moreItem, styles.moreSwitchRow]}
          >
            <Text style={[styles.moreItemText, { color: c.ink }]}>手指书写</Text>
            <View
              style={[
                styles.switchTrack,
                { backgroundColor: fingerWriting ? '#34c759' : mix(c.ink, 0.28) },
              ]}
            >
              <View
                style={[
                  styles.switchThumb,
                  { transform: [{ translateX: fingerWriting ? 18 : 0 }] },
                ]}
              />
            </View>
          </V2Pressable>
          <V2Pressable
            testID="timeline-clear-btn"
            accessibilityRole="button"
            accessibilityLabel="清空时间线"
            onPress={handleClearTimeline}
            style={styles.moreItem}
          >
            <Text style={[styles.moreItemText, { color: dangerInk }]}>清空时间线</Text>
          </V2Pressable>
        </View>
      )}

      {/* 极简笔工具栏（仅在网页预览/Expo Go 激活格子书写时出现；iOS 原生端由 PKToolPicker 接管） */}
      {activeSurface && (
        <View
          testID="timeline-pen-picker"
          style={[
            styles.penPickerBar,
            {
              bottom: 92 + db,
              backgroundColor: popoverSurface,
              borderColor: c.hair,
            },
          ]}
        >
          {(['pen', 'marker', 'eraser'] as const).map((tk) => (
            <V2Pressable
              key={tk}
              testID={`timeline-tool-${tk}`}
              accessibilityRole="button"
              accessibilityLabel={tk === 'pen' ? '钢笔' : tk === 'marker' ? '荧光笔' : '橡皮'}
              onPress={() => setPenTool(tk)}
              style={[
                styles.penToolChip,
                penTool === tk && { backgroundColor: mix(c.acc, 0.2), borderColor: c.acc },
              ]}
            >
              <Text style={[styles.penToolText, { color: penTool === tk ? c.acc : c.ink2 }]}>
                {tk === 'pen' ? '笔' : tk === 'marker' ? '荧光' : '橡皮'}
              </Text>
            </V2Pressable>
          ))}
          <View style={styles.penColorsRow}>
            {Object.values(TIMELINE_INK_COLORS).map((hex) => (
              <Pressable
                key={hex}
                testID={`timeline-color-${hex.slice(1)}`}
                accessibilityRole="button"
                accessibilityLabel={`颜色 ${hex}`}
                onPress={() => {
                  setPenColor(hex);
                  if (penTool === 'eraser') setPenTool('pen');
                }}
                style={[
                  styles.penColorDot,
                  { backgroundColor: hex },
                  penColor === hex && penTool !== 'eraser' && { borderColor: '#fff', borderWidth: 2 },
                ]}
              />
            ))}
          </View>
          <V2Pressable
            testID="timeline-pen-done"
            accessibilityRole="button"
            accessibilityLabel="完成书写"
            onPress={() => setActiveSurface(null)}
            style={styles.penDoneBtn}
          >
            <Text style={[styles.penDoneText, { color: c.acc }]}>完成</Text>
          </V2Pressable>
        </View>
      )}

      {/* 底部 3 秒「撤销」Toast（删列 / 移出泳道 / 清空）或提示 Toast */}
      {toast && (
        <View
          testID="timeline-undo-toast"
          style={[
            styles.undoToast,
            {
              bottom: 78 + db,
              backgroundColor: bannerSurface,
              borderColor: c.hair,
            },
          ]}
        >
          <Text style={[styles.undoToastText, { color: c.ink }]}>{toast.message}</Text>
          {toast.undoable && (
            <V2Pressable
              testID="timeline-undo-toast-btn"
              accessibilityRole="button"
              accessibilityLabel="撤销"
              onPress={() => {
                timeline.undo();
                setToast(null);
              }}
            >
              <Text style={[styles.undoToastAction, { color: c.acc }]}>撤销</Text>
            </V2Pressable>
          )}
        </View>
      )}
    </>
  );

  // Compute crop overlay rectangle in right-scroll coordinates
  const cropBoxRect = useMemo(() => {
    if (!cropActive || !cropRange || rows.length === 0 || ticks.length === 0) return null;
    const loL = Math.max(0, Math.min(rows.length - 1, Math.min(cropRange.startLaneIdx, cropRange.endLaneIdx)));
    const hiL = Math.max(0, Math.min(rows.length - 1, Math.max(cropRange.startLaneIdx, cropRange.endLaneIdx)));
    const loT = Math.max(0, Math.min(ticks.length - 1, Math.min(cropRange.startTickIdx, cropRange.endTickIdx)));
    const hiT = Math.max(0, Math.min(ticks.length - 1, Math.max(cropRange.startTickIdx, cropRange.endTickIdx)));
    const topRow = rows[loL]!;
    const botRow = rows[hiL]!;
    const left = colOffsetsScaled[loT] ?? loT * tickW;
    const rightEdge = (colOffsetsScaled[hiT] ?? hiT * tickW) + (colWidthsScaled[hiT] ?? tickW);
    return {
      left,
      top: axisHeaderH + topRow.y,
      width: Math.max(tickW, rightEdge - left),
      height: botRow.y + botRow.height - topRow.y,
    };
  }, [cropActive, cropRange, rows, ticks.length, colOffsetsScaled, colWidthsScaled, tickW, axisHeaderH]);

  return (
    <Frame {...frame} section="timeline" tools={topTools} overlay={overlay}>
      <View
        testID="timeline-stage"
        style={[
          styles.stage,
          {
            top: 84 + dt,
            bottom: 68 + db,
          },
        ]}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      >
        {/* 移动 / 拉长 / 重排 模式提示条 */}
        {(moveEventState || spanEventId || draggingTickId) && (
          <View
            testID="timeline-mode-banner"
            style={[
              styles.modeBanner,
              {
                backgroundColor: bannerSurface,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: c.hair,
              },
            ]}
          >
            <Text style={[styles.modeBannerText, { color: c.acc }]}>
              {moveEventState
                ? '点击目标格子以移动该事件'
                : spanEventId
                  ? '点击目标时间点以拉长或缩短时段'
                  : '点击目标时间点位置以完成重排'}
            </Text>
            <V2Pressable
              testID="timeline-mode-cancel"
              onPress={() => {
                setMoveEventState(null);
                setSpanEventId(null);
                setDraggingTickId(null);
              }}
            >
              <Text style={[styles.modeBannerCancel, { color: c.ink2 }]}>完成</Text>
            </V2Pressable>
          </View>
        )}

        <ScrollView
          testID="timeline-vertical-scroll"
          style={styles.flex1}
          contentContainerStyle={{ flexGrow: 1, minHeight: axisHeaderH + totalRowsH + 60 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.splitRow}>
            {/* 左侧固定人名列 */}
            <View
              testID="timeline-names-column"
              style={[
                styles.namesCol,
                {
                  width: nameColW,
                  paddingTop: axisHeaderH,
                  backgroundColor: dark ? 'rgba(10,14,12,0.93)' : mix(c.pop, 0.92),
                  borderRightWidth: StyleSheet.hairlineWidth,
                  borderRightColor: mix(c.ink, dark ? 0.22 : 0.18),
                },
              ]}
            >
              {rows.map((row) => {
                const { lane } = row;
                const avatarSrc = resolveAvatar(lane);
                const menuOpen = laneMenuId === lane.id;
                return (
                  <View
                    key={lane.id}
                    testID={`timeline-lane-name-${lane.id}`}
                    style={[
                      styles.laneNameCell,
                      {
                        height: row.height,
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: mix(c.ink, dark ? 0.1 : 0.1),
                      },
                    ]}
                  >
                    <V2Pressable
                      accessibilityRole="button"
                      accessibilityLabel={lane.isSelf ? '我，点击记笔记' : `${lane.name}，点击打开菜单`}
                      onPress={() => {
                        commitActiveEdits();
                        setTickMenuId(null);
                        setSelectedEventId(null);
                        setSelectedEventLaneId(null);
                        setLaneMenuId((prev) => (prev === lane.id ? null : lane.id));
                      }}
                      onLongPress={() => {
                        commitActiveEdits();
                        clearPopovers();
                        setLaneMenuId(lane.id);
                      }}
                      style={[
                        styles.laneNameBtn,
                        { top: Math.max(0, laneLineOffset - Math.round(23 * scale)) },
                      ]}
                    >
                      {!lane.isCustom && (
                        <Avatar
                          source={avatarSrc}
                          name={lane.name}
                          size={Math.max(24, Math.round(46 * scale))}
                          decorative
                        />
                      )}
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.laneNameText,
                          {
                            fontSize: Math.max(12, Math.round((lane.isCustom ? 24 : 19) * scale)),
                            color: lane.isSelf ? c.acc : c.ink,
                            fontStyle: lane.isCustom ? 'italic' : 'normal',
                          },
                        ]}
                      >
                        {lane.name}
                      </Text>
                    </V2Pressable>

                    {menuOpen && (
                      <View
                        testID="timeline-lane-menu"
                        style={[
                          styles.editMenu,
                          styles.laneMenuWide,
                          {
                            left: 26,
                            top: Math.max(0, laneLineOffset - 46),
                            backgroundColor: editMenuSurface,
                            borderColor: c.hair,
                          },
                        ]}
                      >
                        <V2Pressable
                          testID="timeline-lane-notes-btn"
                          accessibilityRole="button"
                          accessibilityLabel={`关于${lane.name}的笔记`}
                          onPress={() => {
                            setLaneMenuId(null);
                            setRoleNotesLane(lane);
                          }}
                          style={[styles.editMenuBtn, styles.editMenuBtnNoWrap]}
                        >
                          <Text numberOfLines={1} style={[styles.editMenuText, { color: c.ink }]}>
                            关于 TA 的笔记
                          </Text>
                        </V2Pressable>
                        {!lane.isSelf && (
                          <V2Pressable
                            testID="timeline-lane-hide-btn"
                            accessibilityRole="button"
                            accessibilityLabel={`移出${lane.name}`}
                            onPress={() => handleHideLane(lane.id)}
                            style={[
                              styles.editMenuBtn,
                              styles.editMenuBtnNoWrap,
                              styles.editMenuBorder,
                              { borderLeftColor: c.hair },
                            ]}
                          >
                            <Text numberOfLines={1} style={[styles.editMenuText, { color: dangerInk }]}>
                              移出
                            </Text>
                          </V2Pressable>
                        )}
                      </View>
                    )}

                    {/* 自定义手写人名笔迹（静态 SVG） */}
                    {lane.isCustom && (
                      <TimelineStaticStrokes
                        testID={`timeline-name-strokes-${lane.id}`}
                        strokes={timeline.getLaneNameStrokes(lane.id)}
                        width={nameColW}
                        height={row.height}
                        scale={scale}
                      />
                    )}

                    {/* 仅人名格下缘可拖动改行高 */}
                    <GridResizeHandle
                      testID={`timeline-row-resize-${lane.id}`}
                      startSize={Math.max(TIMELINE_MIN_ROW_H, Math.round(row.height / scale))}
                      minSize={TIMELINE_MIN_ROW_H}
                      scale={scale}
                      axis="y"
                      accentColor={c.acc}
                      onPreview={(nextH) =>
                        setResizeRowPreview(nextH !== null ? { laneId: lane.id, height: nextH } : null)
                      }
                      onCommit={(nextH) => timeline.setRowHeight(lane.id, nextH)}
                    />
                  </View>
                );
              })}
            </View>

            {/* 右侧横向滚动 + 两头渐隐 */}
            <FadeMask
              style={styles.flex1}
              fades={
                zoomedOut || cropActive
                  ? []
                  : [{ axis: 'x', stops: [[0, 0], [0.04, 1], [0.92, 1], [1, 0]] }]
              }
            >
              <ScrollView
                testID="timeline-horizontal-scroll"
                horizontal
                keyboardShouldPersistTaps="handled"
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{
                  width: contentWidth,
                  minHeight: axisHeaderH + totalRowsH + 60,
                }}
              >
                <View style={{ width: contentWidth, minHeight: axisHeaderH + totalRowsH + 60 }}>
                  {/* 右侧画布空白区点击：保存并关闭编辑态与浮层 */}
                  <Pressable
                    accessibilityRole="none"
                    onPress={() => {
                      commitActiveEdits();
                      clearPopovers();
                    }}
                    style={[StyleSheet.absoluteFill, { zIndex: 0 }]}
                  />

                  {/* 顶部时间轴细线 */}
                  <View
                    style={[
                      styles.axisLine,
                      { top: axisLineY, width: contentWidth, backgroundColor: c.hair },
                    ]}
                  />

                  {/* 左上角表头格背景 */}
                  <View
                    pointerEvents="none"
                    style={[
                      styles.headerBandBg,
                      {
                        width: contentWidth,
                        height: axisHeaderH,
                        backgroundColor: dark ? 'rgba(13,18,16,0.92)' : mix(c.pop, 0.92),
                        borderBottomColor: mix(c.ink, dark ? 0.22 : 0.18),
                      },
                    ]}
                  />

                  {/* 长按拖动时间点时的整列抬起高亮 */}
                  {draggingTickId && (() => {
                    const dIdx = displayTicks.findIndex((t) => t.id === draggingTickId);
                    if (dIdx < 0) return null;
                    const liftLeft = colOffsetsScaled[dIdx] ?? dIdx * tickW;
                    const liftW = colWidthsScaled[dIdx] ?? tickW;
                    return (
                      <View
                        testID="timeline-tick-lift"
                        pointerEvents="none"
                        style={[
                          styles.tickLift,
                          {
                            left: liftLeft,
                            width: Math.max(40, liftW - 6),
                            height: axisHeaderH + totalRowsH + 8,
                            backgroundColor: mix(c.acc, 0.1),
                          },
                        ]}
                      />
                    );
                  })()}

                  {/* 时间点圆点与文字 + 表头手写笔迹 + 右缘拖列宽 + 间隙插点 */}
                  {displayTicks.map((tick, idx) => {
                    const cellLeft = colOffsetsScaled[idx] ?? idx * tickW;
                    const cellW = colWidthsScaled[idx] ?? tickW;
                    const x = cellLeft + colPad;
                    const isEditing = editingTickId === tick.id;
                    const isMenuOpen = tickMenuId === tick.id;
                    const isDragging = draggingTickId === tick.id;
                    const tickStrokesList = tick.id.startsWith('__placeholder_')
                      ? []
                      : timeline.getTickStrokes(tick.id);
                    const hasTickStrokes = tickStrokesList.length > 0;
                    const isTickEmpty = isEmpty || (!tick.label && !hasTickStrokes);
                    const headDraftKey = `head:${tick.id}`;
                    const headDraft = inactiveDraft?.key === headDraftKey ? inactiveDraft.points : null;
                    const isPlaceholderTick = tick.id.startsWith('__placeholder_');
                    const headDrawHandlers = buildHeaderDrawHandlers(tick.id, isPlaceholderTick, false);
                    const headTouchStyle = Platform.OS === 'web'
                      ? ({ touchAction: fingerWriting ? 'none' : 'pan-x pan-y' } as object)
                      : null;
                    return (
                      <React.Fragment key={tick.id}>
                        {/* 表头格竖线与手写笔迹（落笔即可直接书写） */}
                        <View
                          testID={`timeline-header-cell-${tick.id}`}
                          style={[
                            styles.headerGridCell,
                            {
                              left: cellLeft,
                              width: cellW,
                              height: axisHeaderH,
                              borderRightColor: mix(c.ink, dark ? 0.12 : 0.1),
                            },
                            headTouchStyle,
                          ]}
                          {...headDrawHandlers}
                        >
                          {tickStrokesList.length > 0 && (
                            <TimelineStaticStrokes
                              testID={`timeline-tick-strokes-${tick.id}`}
                              strokes={tickStrokesList}
                              width={cellW}
                              height={axisHeaderH}
                              scale={scale}
                            />
                          )}
                          {headDraft && headDraft.length > 0 && (
                            <TimelineStaticStrokes
                              testID={`timeline-tick-draft-${tick.id}`}
                              strokes={[{
                                id: '__head_draft',
                                color: penColor,
                                width: penTool === 'marker' ? 13 : 2.6,
                                highlighter: penTool === 'marker',
                                points: headDraft,
                              }]}
                              width={cellW}
                              height={axisHeaderH}
                              scale={1}
                            />
                          )}
                        </View>

                        {/* 仅表头格右缘可拖动改整列宽 */}
                        {!isEmpty && !tick.id.startsWith('__placeholder_') && (
                          <View
                            style={{
                              position: 'absolute',
                              left: cellLeft + cellW - 8,
                              top: 0,
                              width: 16,
                              height: axisHeaderH,
                              zIndex: 15,
                            }}
                          >
                            <GridResizeHandle
                              testID={`timeline-col-resize-${tick.id}`}
                              startSize={colWidthsBase[idx] ?? baseTickW}
                              minSize={TIMELINE_MIN_COL_W}
                              scale={scale}
                              axis="x"
                              accentColor={c.acc}
                              onPreview={(nextW) =>
                                setResizeColPreview(nextW !== null ? { tickId: tick.id, width: nextW } : null)
                              }
                              onCommit={(nextW) => timeline.setColWidth(tick.id, nextW)}
                            />
                          </View>
                        )}

                        {/* 轴上空隙点击插入新时间点 */}
                        {!isEmpty && (
                          <Pressable
                            testID={`timeline-axis-gap-${idx}`}
                            accessibilityRole="button"
                            accessibilityLabel="在此插入时间点"
                            onPress={() => {
                              commitActiveEdits();
                              clearPopovers();
                              const inserted = timeline.insertTick({ label: '', index: idx });
                              setEditingTickId(inserted.id);
                              setTickDraft('');
                            }}
                            style={[
                              styles.axisGapHit,
                              { left: Math.max(0, cellLeft - 10), top: 0, height: axisHeaderH },
                            ]}
                          />
                        )}

                        {isEditing ? (
                          <View style={[styles.tickEditWrap, { left: x - 6, top: 2 }]}>
                            <TextInput
                              testID="timeline-tick-input"
                              value={tickDraft}
                              onChangeText={setTickDraft}
                              onSubmitEditing={handleCloseTickEdit}
                              onBlur={handleCommitTickDraft}
                              placeholder="写时间"
                              placeholderTextColor={c.ink3}
                              autoFocus
                              style={[
                                styles.tickEditInput,
                                {
                                  color: c.ink,
                                  borderColor: c.acc,
                                  backgroundColor: mix(c.acc, dark ? 0.1 : 0.06),
                                  fontSize: Math.max(12, Math.round(20 * scale)),
                                },
                              ]}
                            />
                          </View>
                        ) : (hasTickStrokes && !tick.label) ? null : (
                          <V2Pressable
                            testID={isEmpty ? `timeline-empty-tick-${idx}` : `timeline-tick-${tick.id}`}
                            accessibilityRole="button"
                            accessibilityLabel={tick.label || '写时间'}
                            onPress={() => handleTapTick(tick, idx)}
                            onLongPress={() => handleLongPressTick(tick)}
                            style={[
                              styles.tickLabelBtn,
                              { left: x - 6, top: 4 },
                              isTickEmpty
                                ? {
                                    borderWidth: 1,
                                    borderStyle: 'dashed',
                                    borderColor: mix(c.ink, dark ? 0.28 : 0.24),
                                    backgroundColor: mix(c.ink, dark ? 0.03 : 0.025),
                                  }
                                : {
                                    borderWidth: StyleSheet.hairlineWidth,
                                    borderStyle: 'solid',
                                    borderColor: isDragging || isMenuOpen
                                      ? c.acc
                                      : mix(c.ink, dark ? 0.2 : 0.18),
                                    backgroundColor: isDragging || isMenuOpen
                                      ? mix(c.acc, dark ? 0.14 : 0.09)
                                      : mix(c.ink, dark ? 0.05 : 0.04),
                                  },
                            ]}
                          >
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.tickLabelText,
                                {
                                  fontSize: Math.max(11, Math.round(20 * scale)),
                                  color: isDragging || isMenuOpen
                                    ? c.acc
                                    : isTickEmpty
                                      ? c.ink3
                                      : c.ink,
                                  fontWeight: isTickEmpty ? '500' : '600',
                                },
                              ]}
                            >
                              {tick.label || '写时间'}
                            </Text>
                          </V2Pressable>
                        )}

                        {/* 时间轴圆点 */}
                        <View
                          style={[
                            styles.axisDot,
                            {
                              left: x - 3.5,
                              top: axisLineY - 3.5,
                              backgroundColor: isEditing || isDragging || isMenuOpen ? c.acc : c.ink3,
                            },
                          ]}
                        />

                        {/* 时间点长按操作菜单 */}
                        {isMenuOpen && (
                          <View
                            testID="timeline-tick-menu"
                            style={[
                              styles.editMenu,
                              {
                                left: Math.max(8, x - 48),
                                top: axisLineY + 14,
                                backgroundColor: editMenuSurface,
                                borderColor: c.hair,
                              },
                            ]}
                          >
                            <V2Pressable
                              testID="timeline-tick-insert-before"
                              onPress={() => {
                                const t = timeline.insertTickRelative(tick.id, 'before', '');
                                setTickMenuId(null);
                                setEditingTickId(t.id);
                                setTickDraft('');
                              }}
                              style={styles.editMenuBtn}
                            >
                              <Text style={[styles.editMenuText, { color: c.ink }]}>前面加一格</Text>
                            </V2Pressable>
                            <V2Pressable
                              testID="timeline-tick-insert-after"
                              onPress={() => {
                                const t = timeline.insertTickRelative(tick.id, 'after', '');
                                setTickMenuId(null);
                                setEditingTickId(t.id);
                                setTickDraft('');
                              }}
                              style={[styles.editMenuBtn, styles.editMenuBorder, { borderLeftColor: c.hair }]}
                            >
                              <Text style={[styles.editMenuText, { color: c.ink }]}>后面加一格</Text>
                            </V2Pressable>
                            {idx > 0 && (
                              <V2Pressable
                                testID="timeline-tick-move-left"
                                onPress={() => {
                                  timeline.reorderTick(tick.id, idx - 1);
                                  setTickMenuId(null);
                                }}
                                style={[styles.editMenuBtn, styles.editMenuBorder, { borderLeftColor: c.hair }]}
                              >
                                <Text style={[styles.editMenuText, { color: c.ink }]}>左移</Text>
                              </V2Pressable>
                            )}
                            {idx < ticks.length - 1 && (
                              <V2Pressable
                                testID="timeline-tick-move-right"
                                onPress={() => {
                                  timeline.reorderTick(tick.id, idx + 1);
                                  setTickMenuId(null);
                                }}
                                style={[styles.editMenuBtn, styles.editMenuBorder, { borderLeftColor: c.hair }]}
                              >
                                <Text style={[styles.editMenuText, { color: c.ink }]}>右移</Text>
                              </V2Pressable>
                            )}
                            <V2Pressable
                              testID="timeline-tick-reorder"
                              onPress={() => {
                                setTickMenuId(null);
                                setDraggingTickId(tick.id);
                              }}
                              style={[styles.editMenuBtn, styles.editMenuBorder, { borderLeftColor: c.hair }]}
                            >
                              <Text style={[styles.editMenuText, { color: c.ink }]}>重排</Text>
                            </V2Pressable>
                            <V2Pressable
                              testID="timeline-tick-delete"
                              onPress={() => handleDeleteTick(tick.id)}
                              style={[styles.editMenuBtn, styles.editMenuBorder, { borderLeftColor: c.hair }]}
                            >
                              <Text style={[styles.editMenuText, { color: dangerInk }]}>删掉</Text>
                            </V2Pressable>
                          </View>
                        )}
                      </React.Fragment>
                    );
                  })}

                  {/* 轴末端空列：无论空态或非空态永远保留，落笔/点击即可新增时间点（无数量上限） */}
                  {(() => {
                    const appendHeadKey = 'head:__append__';
                    const appendHeadDraft = inactiveDraft?.key === appendHeadKey ? inactiveDraft.points : null;
                    const appendHeadDrawHandlers = buildHeaderDrawHandlers('__append__', false, true);
                    const appendTouchStyle = Platform.OS === 'web'
                      ? ({ touchAction: fingerWriting ? 'none' : 'pan-x pan-y' } as object)
                      : null;
                    return (
                      <Pressable
                        testID="timeline-tick-append"
                        accessibilityRole="button"
                        accessibilityLabel="点击时间轴末尾追加时间点"
                        onPress={() => {
                          if (headerDidDrawRef.current) {
                            headerDidDrawRef.current = false;
                            return;
                          }
                          commitActiveEdits();
                          clearPopovers();
                          const created = timeline.insertTick({ label: '' });
                          setEditingTickId(created.id);
                          setTickDraft('');
                        }}
                        style={[
                          styles.appendEmptyHeaderCol,
                          {
                            left: totalTicksWidthScaled,
                            top: 0,
                            width: appendColWidthScaled,
                            height: axisHeaderH,
                            borderRightColor: mix(c.ink, dark ? 0.08 : 0.08),
                          },
                          appendTouchStyle,
                        ]}
                        {...appendHeadDrawHandlers}
                      >
                        <Text style={[styles.appendEmptyColHint, { color: c.ink3, fontSize: Math.max(10, Math.round(14 * scale)) }]}>
                          + 时间
                        </Text>
                        {appendHeadDraft && appendHeadDraft.length > 0 && (
                          <TimelineStaticStrokes
                            testID="timeline-tick-draft-append"
                            strokes={[{
                              id: '__append_head_draft',
                              color: penColor,
                              width: penTool === 'marker' ? 13 : 2.6,
                              highlighter: penTool === 'marker',
                              points: appendHeadDraft,
                            }]}
                            width={appendColWidthScaled}
                            height={axisHeaderH}
                            scale={1}
                          />
                        )}
                      </Pressable>
                    );
                  })()}

                  {/* 空态引导文案 */}
                  {isEmpty && (
                    <Pressable
                      testID="timeline-empty-lane-tap"
                      onPress={() => handleTapCell(visibleLanes[0]?.id ?? 'lane-me', '__placeholder_0')}
                      style={[styles.emptyHintWrap, { left: colPad, top: axisHeaderH + 64 }]}
                    >
                      <Text testID="timeline-empty-hint" style={[styles.emptyHintText, { color: c.ink3 }]}>
                        点线上记一件事
                      </Text>
                    </Pressable>
                  )}

                  {/* 每条泳道：一条横向细线 + 格子点击热区 + 事件点/线段/卡片 */}
                  {rows.map((row) => {
                    const rowTop = axisHeaderH + row.y;
                    const lineAbsY = rowTop + laneLineOffset;
                    return (
                      <React.Fragment key={row.lane.id}>
                        {/* 泳道横向细线 */}
                        <View
                          style={[
                            styles.laneLine,
                            { top: lineAbsY, width: contentWidth, backgroundColor: laneLineColor },
                          ]}
                        />

                        {/* 泳道格子（支持跨列 span 不画中间竖线、单格锚定静态笔迹与单格激活原生画布） */}
                        {(() => {
                          const cellNodes: React.ReactNode[] = [];
                          const gridBorderColor = mix(c.ink, dark ? 0.1 : 0.1);
                          for (let tIdx = 0; tIdx < displayTicks.length; tIdx++) {
                            const tick = displayTicks[tIdx]!;
                            const isPlaceholder = tick.id.startsWith('__placeholder_');
                            const cKey = timelineCellKey(row.lane.id, tick.id);
                            const span = isPlaceholder ? 1 : (allCellSpans[cKey] ?? 1);
                            const clampedSpan = Math.max(1, Math.min(span, displayTicks.length - tIdx));
                            const cellLeft = colOffsetsScaled[tIdx] ?? tIdx * tickW;
                            let cellW = 0;
                            for (let k = 0; k < clampedSpan; k++) {
                              cellW += colWidthsScaled[tIdx + k] ?? tickW;
                            }
                            const strokes = isPlaceholder ? [] : (allCellStrokes[cKey] ?? []);
                            const geo = !isPlaceholder && strokes.length > 0
                              ? computeCellGeometry({
                                  ticks,
                                  startTickIndex: tIdx,
                                  span: clampedSpan,
                                  colWidths: resizeColPreview
                                    ? { ...allColWidths, [resizeColPreview.tickId]: resizeColPreview.width }
                                    : allColWidths,
                                  strokes,
                                })
                              : undefined;
                            const isActiveCanvasCell =
                              !isPlaceholder &&
                              activeSurface?.kind === 'cell' &&
                              activeSurface.laneId === row.lane.id &&
                              activeSurface.tickId === tick.id;
                            const cellDraftKey = `cell:${row.lane.id}:${tick.id}`;
                            const cellDraft = !isActiveCanvasCell && inactiveDraft?.key === cellDraftKey
                              ? inactiveDraft.points
                              : null;
                            const cellDrawHandlers = !isActiveCanvasCell
                              ? buildInactiveCellDrawHandlers(
                                  row.lane.id,
                                  tick.id,
                                  tIdx,
                                  clampedSpan,
                                  isPlaceholder,
                                  false,
                                )
                              : {};
                            const cellTouchStyle = Platform.OS === 'web'
                              ? ({ touchAction: fingerWriting ? 'none' : 'pan-x pan-y' } as object)
                              : null;

                            cellNodes.push(
                              <Pressable
                                key={`${row.lane.id}-${tick.id}`}
                                testID={`timeline-cell-${row.lane.id}-${tick.id}`}
                                accessibilityRole="button"
                                accessibilityLabel={`${row.lane.name} ${tick.label || '时间格'}`}
                                onPress={() => {
                                  if (cellDidDrawRef.current) {
                                    cellDidDrawRef.current = false;
                                    return;
                                  }
                                  if (activeSurface?.kind === 'cell' && activeSurface.laneId === row.lane.id && activeSurface.tickId === tick.id) {
                                    return;
                                  }
                                  handleTapCell(row.lane.id, tick.id);
                                }}
                                onLongPress={() => handleLongPressCell(row.lane.id, tick.id)}
                                style={({ pressed }) => [
                                  styles.cellHit,
                                  {
                                    left: cellLeft,
                                    top: rowTop,
                                    width: cellW,
                                    height: row.height,
                                    borderRightWidth: StyleSheet.hairlineWidth,
                                    borderRightColor: gridBorderColor,
                                    borderBottomWidth: StyleSheet.hairlineWidth,
                                    borderBottomColor: gridBorderColor,
                                    backgroundColor: pressed
                                      ? mix(c.ink, dark ? 0.04 : 0.03)
                                      : 'transparent',
                                  },
                                  cellTouchStyle,
                                ]}
                                {...cellDrawHandlers}
                              >
                                {!isPlaceholder && strokes.length > 0 && (
                                  <TimelineStaticStrokes
                                    testID={`timeline-cell-strokes-${row.lane.id}-${tick.id}`}
                                    strokes={strokes}
                                    width={cellW}
                                    height={row.height}
                                    geo={geo}
                                    scale={scale}
                                  />
                                )}
                                {cellDraft && cellDraft.length > 0 && (
                                  <TimelineStaticStrokes
                                    testID={`timeline-cell-draft-${row.lane.id}-${tick.id}`}
                                    strokes={[{
                                      id: '__cell_draft',
                                      color: penColor,
                                      width: penTool === 'marker' ? 13 : 2.6,
                                      highlighter: penTool === 'marker',
                                      points: cellDraft,
                                    }]}
                                    width={cellW}
                                    height={row.height}
                                    scale={1}
                                  />
                                )}
                                {isActiveCanvasCell && (
                                  <TimelineActiveCellCanvas
                                    instanceId={`timeline-${row.lane.id}-${tick.id}`}
                                    width={cellW}
                                    height={row.height}
                                    strokes={strokes}
                                    allowFingerDrawing={fingerWriting}
                                    tool={penTool}
                                    penColor={penColor}
                                    onSyncNativeStrokes={(nextNative) => {
                                      const mapped: TimelineCellStroke[] = nextNative.map((s: BoardStroke) => ({
                                        ...s,
                                        anchorTickId: tick.id,
                                      }));
                                      timeline.setCellStrokes(row.lane.id, tick.id, mapped);
                                    }}
                                    onCommitStroke={(pts: BoardStrokePoint[]) => {
                                      commitCellStrokeAt({
                                        laneId: row.lane.id,
                                        tickId: tick.id,
                                        tIdx,
                                        clampedSpan,
                                        rawPoints: pts,
                                        isPlaceholder: false,
                                        isAppend: false,
                                      });
                                    }}
                                    onEraseAt={(x, y) => {
                                      eraseCellStrokeAt(row.lane.id, tick.id, tIdx, clampedSpan, x, y);
                                    }}
                                  />
                                )}
                              </Pressable>,
                            );

                            tIdx += clampedSpan - 1;
                          }
                          return cellNodes;
                        })()}

                        {/* 泳道行尾空白延伸格（无论空态或非空态永远保留，落笔自动建列并存笔迹） */}
                        {(() => {
                          const appendCellKey = `cell:${row.lane.id}:__append__`;
                          const appendCellDraft = inactiveDraft?.key === appendCellKey ? inactiveDraft.points : null;
                          const appendDrawHandlers = buildInactiveCellDrawHandlers(
                            row.lane.id,
                            '__append__',
                            displayTicks.length,
                            1,
                            false,
                            true,
                          );
                          const appendTouchStyle = Platform.OS === 'web'
                            ? ({ touchAction: fingerWriting ? 'none' : 'pan-x pan-y' } as object)
                            : null;
                          return (
                            <Pressable
                              testID={`timeline-cell-${row.lane.id}-__append__`}
                              accessibilityRole="button"
                              accessibilityLabel={`${row.lane.name} 新增时间格`}
                              onPress={() => {
                                if (cellDidDrawRef.current) {
                                  cellDidDrawRef.current = false;
                                  return;
                                }
                                commitActiveEdits();
                                clearPopovers();
                                const created = timeline.insertTick({ label: '' });
                                handleTapCell(row.lane.id, created.id);
                              }}
                              style={[
                                styles.cellHit,
                                {
                                  left: totalTicksWidthScaled,
                                  top: rowTop,
                                  width: appendColWidthScaled,
                                  height: row.height,
                                  borderRightWidth: StyleSheet.hairlineWidth,
                                  borderRightColor: mix(c.ink, dark ? 0.08 : 0.08),
                                  borderBottomWidth: StyleSheet.hairlineWidth,
                                  borderBottomColor: mix(c.ink, dark ? 0.1 : 0.1),
                                },
                                appendTouchStyle,
                              ]}
                              {...appendDrawHandlers}
                            >
                              {appendCellDraft && appendCellDraft.length > 0 && (
                                <TimelineStaticStrokes
                                  testID={`timeline-cell-draft-${row.lane.id}-__append__`}
                                  strokes={[{
                                    id: '__append_cell_draft',
                                    color: penColor,
                                    width: penTool === 'marker' ? 13 : 2.6,
                                    highlighter: penTool === 'marker',
                                    points: appendCellDraft,
                                  }]}
                                  width={appendColWidthScaled}
                                  height={row.height}
                                  scale={1}
                                />
                              )}
                            </Pressable>
                          );
                        })()}

                        {/* 长按空格弹出「粘贴」菜单 */}
                        {pasteMenuCell &&
                          pasteMenuCell.laneId === row.lane.id && (() => {
                            const tIdx = displayTicks.findIndex((t) => t.id === pasteMenuCell.tickId);
                            const clip = clipboard.read(scope);
                            if (tIdx < 0 || !clip) return null;
                            const px = (colOffsetsScaled[tIdx] ?? tIdx * tickW) + colPad;
                            return (
                              <View
                                testID="timeline-cell-paste-menu"
                                style={[
                                  styles.editMenu,
                                  {
                                    left: Math.max(8, px - 24),
                                    top: Math.max(0, lineAbsY - 48),
                                    backgroundColor: editMenuSurface,
                                    borderColor: c.hair,
                                  },
                                ]}
                              >
                                <V2Pressable
                                  testID="timeline-cell-paste-btn"
                                  onPress={handleConfirmPasteCell}
                                  style={styles.editMenuBtn}
                                >
                                  <Text style={[styles.editMenuText, { color: c.ink }]}>
                                    {clip.kind === 'card' ? '粘贴线索卡' : '粘贴'}
                                  </Text>
                                </V2Pressable>
                              </View>
                            );
                          })()}

                        {/* 泳道上的事件与线索卡 */}
                        {row.items.map((item) => {
                          const ev = item.event;
                          const x1 = (colOffsetsScaled[item.startIndex] ?? item.startIndex * tickW) + colPad;
                          const x2 = (colOffsetsScaled[item.endIndex] ?? item.endIndex * tickW) + colPad;
                          const startColW = colWidthsScaled[item.startIndex] ?? tickW;
                          const endColW = colWidthsScaled[item.endIndex] ?? tickW;
                          const cardTop = lineAbsY + Math.round(18 * scale) + item.track * stackH;
                          const isSelected =
                            (selectedEventId === ev.id && selectedEventLaneId === row.lane.id) ||
                            mountEventId === ev.id ||
                            spanEventId === ev.id;
                          const isSpanning = spanEventId === ev.id;
                          const isEditingThis =
                            inlineEditor?.mode === 'edit' &&
                            inlineEditor.eventId === ev.id &&
                            inlineEditor.laneId === row.lane.id;

                          const otherMountedLanes = ev.laneIds
                            .filter((id) => id !== row.lane.id && visibleLaneIdSet.has(id))
                            .map((id) => laneById.get(id))
                            .filter((l): l is TimelineLane => Boolean(l));

                          const cardWidth = Math.max(
                            Math.round((startColW - 48 * scale)),
                            x2 - x1 + Math.round(endColW - 60 * scale),
                          );

                          // Live clue card resolution
                          const liveCard = ev.kind === 'card' && ev.cardId ? findLiveCard(ev.cardId) : null;
                          const liveView = ev.kind === 'card' && ev.cardId
                            ? cardViewsSnapshot.get(ev.cardId) ?? app.cardViews.get(ev.cardId) ?? null
                            : null;
                          const isRetractedCard = ev.kind === 'card' && !liveCard;
                          const cardFaceVisible = Boolean(
                            liveCard && isCardFaceVisible(liveCard, Boolean(liveView?.showBack)),
                          );
                          const cardFaceSide: 'front' | 'back' =
                            liveCard?.hasBack && liveView?.showBack ? 'back' : 'front';
                          const cardThumbSource =
                            liveCard && cardFaceVisible
                              ? cardImageSource(app, liveCard.cardId, cardFaceSide)
                              : null;

                          return (
                            <React.Fragment key={`${row.lane.id}-${ev.id}`}>
                              {/* 轨道 0：横线上的实心点与跨时段加粗线段 */}
                              {item.track === 0 ? (
                                <>
                                  {x2 > x1 && (
                                    <>
                                      <View
                                        testID={`timeline-span-bar-${ev.id}`}
                                        style={[
                                          styles.spanBar,
                                          {
                                            left: x1,
                                            width: x2 - x1,
                                            top: lineAbsY - 1,
                                            backgroundColor: isSelected
                                              ? c.acc
                                              : spanBarColor,
                                          },
                                        ]}
                                      />
                                      <View
                                        style={[
                                          styles.dotSolid,
                                          {
                                            left: x2 - 5.5,
                                            top: lineAbsY - 5.5,
                                            backgroundColor: isSelected ? c.acc : c.ink,
                                          },
                                        ]}
                                      />
                                    </>
                                  )}
                                  <View
                                    testID={`timeline-dot-solid-${row.lane.id}-${ev.id}`}
                                    style={[
                                      styles.dotSolid,
                                      {
                                        left: x1 - 5.5,
                                        top: lineAbsY - 5.5,
                                        backgroundColor: isSelected ? c.acc : c.ink,
                                      },
                                    ]}
                                  />
                                </>
                              ) : (
                                /* 轨道 >= 1：一格多条叠放用空心点，跨多列同样绘制加粗线段 */
                                (() => {
                                  const stackedDotY = cardTop + Math.round(10 * scale);
                                  return (
                                    <>
                                      {x2 > x1 && (
                                        <>
                                          <View
                                            testID={`timeline-span-bar-${ev.id}`}
                                            style={[
                                              styles.spanBar,
                                              {
                                                left: x1 + 5.5,
                                                width: Math.max(0, x2 - x1 - 11),
                                                top: stackedDotY + 4,
                                                backgroundColor: isSelected
                                                  ? c.acc
                                                  : spanBarColor,
                                              },
                                            ]}
                                          />
                                          <View
                                            style={[
                                              styles.dotHollow,
                                              {
                                                left: x2 - 5.5,
                                                top: stackedDotY,
                                                borderColor: isSelected ? c.acc : c.ink2,
                                              },
                                            ]}
                                          />
                                        </>
                                      )}
                                      <View
                                        testID={`timeline-dot-hollow-${row.lane.id}-${ev.id}`}
                                        style={[
                                          styles.dotHollow,
                                          {
                                            left: x1 - 5.5,
                                            top: stackedDotY,
                                            borderColor: isSelected ? c.acc : c.ink2,
                                          },
                                        ]}
                                      />
                                    </>
                                  );
                                })()
                              )}

                              {/* 拉长手柄 + 虚线预览（状态：拖右边缘） */}
                              {isSpanning && (
                                <>
                                  <View
                                    testID="timeline-span-handle"
                                    style={[
                                      styles.spanHandle,
                                      {
                                        left: x2 - 6,
                                        top: lineAbsY - 15,
                                        backgroundColor: c.acc,
                                      },
                                    ]}
                                  />
                                  {item.endIndex < ticks.length - 1 && (
                                    <>
                                      <View
                                        testID="timeline-span-ghost"
                                        style={[
                                          styles.spanGhost,
                                          {
                                            left: x2 + 10,
                                            width: Math.max(12, tickW - 10),
                                            top: lineAbsY - 1,
                                            borderColor: mix(c.acc, 0.65),
                                          },
                                        ]}
                                      />
                                      <Pressable
                                        testID="timeline-span-extend-next"
                                        accessibilityRole="button"
                                        accessibilityLabel="拉长到下一格"
                                        onPress={() => {
                                          const nextTick = ticks[item.endIndex + 1];
                                          if (nextTick) {
                                            timeline.resizeEventSpan(ev.id, nextTick.id);
                                            if (item.endIndex + 1 >= ticks.length - 1) {
                                              setSpanEventId(null);
                                            }
                                          }
                                        }}
                                        style={[
                                          styles.dotHollow,
                                          {
                                            left: x2 + tickW - 5.5,
                                            top: lineAbsY - 5.5,
                                            borderColor: c.acc,
                                          },
                                        ]}
                                      />
                                    </>
                                  )}
                                </>
                              )}

                              {/* 事件卡片正文 / 行内编辑 */}
                              {isEditingThis && inlineEditor ? (
                                <View
                                  testID="timeline-inline-editor"
                                  style={[
                                    styles.inlineEditor,
                                    {
                                      left: x1 - 6,
                                      top: cardTop,
                                      width: cardWidth,
                                      backgroundColor: popoverSurface,
                                      borderColor: mix(c.acc, 0.35),
                                    },
                                  ]}
                                >
                                  <TextInput
                                    testID="timeline-editor-place"
                                    value={inlineEditor.place}
                                    onChangeText={(val) =>
                                      setInlineEditor((prev) => (prev ? { ...prev, place: val } : null))
                                    }
                                    placeholder="地点"
                                    placeholderTextColor={c.ink3}
                                    autoFocus
                                    style={[styles.editorPlaceInput, { color: c.acc }]}
                                  />
                                  <TextInput
                                    testID="timeline-editor-text"
                                    value={inlineEditor.text}
                                    onChangeText={(val) =>
                                      setInlineEditor((prev) => (prev ? { ...prev, text: val } : null))
                                    }
                                    placeholder="发生了什么"
                                    placeholderTextColor={c.ink3}
                                    onSubmitEditing={handleCommitInlineEditor}
                                    style={[styles.editorTextInput, { color: c.ink }]}
                                  />
                                  <View style={styles.editorActions}>
                                    <V2Pressable
                                      testID="timeline-editor-save"
                                      onPress={handleCommitInlineEditor}
                                    >
                                      <Text style={[styles.editorActionText, { color: c.acc }]}>完成</Text>
                                    </V2Pressable>
                                    <V2Pressable
                                      testID="timeline-editor-cancel"
                                      onPress={() => setInlineEditor(null)}
                                    >
                                      <Text style={[styles.editorActionText, { color: c.ink3 }]}>取消</Text>
                                    </V2Pressable>
                                  </View>
                                </View>
                              ) : (
                                <View
                                  pointerEvents={
                                    moveEventState || spanEventId || cropActive ? 'none' : 'auto'
                                  }
                                  style={[
                                    styles.eventCard,
                                    {
                                      left: x1 + (item.track > 0 ? Math.round(16 * scale) : -6),
                                      top: cardTop,
                                      width: cardWidth,
                                    },
                                  ]}
                                >
                                  {ev.kind === 'card' ? (
                                    <View style={styles.clueCardRow}>
                                      <V2Pressable
                                        testID={`timeline-event-${row.lane.id}-${ev.id}`}
                                        accessibilityRole="button"
                                        accessibilityLabel={ev.sourceLabel || '线索卡'}
                                        onPress={() => {
                                          if (moveEventState || spanEventId || cropActive) {
                                            handleTapCell(row.lane.id, ev.startTickId);
                                            return;
                                          }
                                          commitActiveEdits();
                                          if (selectedEventId === ev.id && selectedEventLaneId === row.lane.id) {
                                            setSelectedEventId(null);
                                            setSelectedEventLaneId(null);
                                            setMountEventId(null);
                                          } else {
                                            clearPopovers();
                                            setSelectedEventId(ev.id);
                                            setSelectedEventLaneId(row.lane.id);
                                          }
                                        }}
                                        onLongPress={() => {
                                          if (moveEventState || spanEventId || cropActive) return;
                                          commitActiveEdits();
                                          clearPopovers();
                                          setSelectedEventId(ev.id);
                                          setSelectedEventLaneId(row.lane.id);
                                        }}
                                      >
                                        {isRetractedCard ? (
                                          <View
                                            testID={`timeline-card-retracted-${ev.id}`}
                                            style={[
                                              styles.clueCardPlaceholder,
                                              { borderColor: c.ink3, backgroundColor: mix(c.pop, 0.85) },
                                            ]}
                                          >
                                            <Text style={[styles.clueCardStateText, { color: c.ink3 }]}>
                                              已收回
                                            </Text>
                                          </View>
                                        ) : !cardFaceVisible ? (
                                          <View
                                            testID={`timeline-card-covered-${ev.id}`}
                                            style={[
                                              styles.clueCardPlaceholder,
                                              { borderColor: c.acc, backgroundColor: mix(c.pop, 0.85) },
                                            ]}
                                          >
                                            <Text style={[styles.clueCardStateText, { color: c.ink2 }]}>
                                              未翻开
                                            </Text>
                                          </View>
                                        ) : (
                                          <View
                                            testID={`timeline-card-visible-${ev.id}-${cardFaceSide}`}
                                            style={[styles.clueCardThumbWrap, { backgroundColor: c.soft }]}
                                          >
                                            {cardThumbSource && cardThumbSource.kind === 'uri' && cardThumbSource.uri ? (
                                              <Image
                                                source={{
                                                  uri: cardThumbSource.uri,
                                                  headers: cardThumbSource.headers,
                                                }}
                                                style={styles.clueCardThumb}
                                                contentFit="cover"
                                              />
                                            ) : (
                                              <View
                                                style={[
                                                  styles.clueCardPlaceholder,
                                                  { borderColor: c.ink2, backgroundColor: mix(c.pop, 0.85) },
                                                ]}
                                              >
                                                <Text style={[styles.clueCardStateText, { color: c.ink }]}>
                                                  {liveCard?.displayName ?? '线索卡'}
                                                </Text>
                                              </View>
                                            )}
                                          </View>
                                        )}
                                      </V2Pressable>
                                      <View style={styles.clueCardMeta}>
                                        <View style={styles.eventTitleRow}>
                                          <Text
                                            numberOfLines={1}
                                            style={[
                                              styles.eventSourceText,
                                              { color: isRetractedCard ? c.ink3 : c.ink2 },
                                            ]}
                                          >
                                            {isRetractedCard
                                              ? `${ev.sourceLabel || '线索卡'}（已收回）`
                                              : ev.sourceLabel || liveCard?.displayName || '线索卡'}
                                          </Text>
                                          {otherMountedLanes.length > 0 && (
                                            <View
                                              testID={`timeline-mounted-avatars-${ev.id}`}
                                              style={styles.mountedAvatars}
                                            >
                                              {otherMountedLanes.map((ol) => (
                                                <View key={ol.id} style={styles.miniAvatarWrap}>
                                                  <Avatar
                                                    source={resolveAvatar(ol)}
                                                    name={ol.name}
                                                    size={Math.max(14, Math.round(22 * scale))}
                                                    decorative
                                                  />
                                                </View>
                                              ))}
                                            </View>
                                          )}
                                        </View>
                                        {!isRetractedCard && (
                                          <V2Pressable
                                            testID={`timeline-card-jump-${ev.id}`}
                                            accessibilityRole="button"
                                            accessibilityLabel="查看出处"
                                            onPress={() => handleJumpEventSource(ev)}
                                          >
                                            <Text style={[styles.jumpLinkText, { color: c.acc }]}>
                                              查看出处
                                            </Text>
                                          </V2Pressable>
                                        )}
                                      </View>
                                    </View>
                                  ) : (
                                    <>
                                      <V2Pressable
                                        testID={`timeline-event-${row.lane.id}-${ev.id}`}
                                        accessibilityRole="button"
                                        accessibilityLabel={`${ev.place} ${ev.text}`.trim()}
                                        style={[
                                          styles.eventCardInner,
                                          {
                                            borderColor: isSelected
                                              ? mix(c.acc, 0.5)
                                              : mix(c.ink, dark ? 0.14 : 0.12),
                                            backgroundColor: isSelected
                                              ? mix(c.acc, dark ? 0.12 : 0.07)
                                              : mix(c.ink, dark ? 0.045 : 0.03),
                                          },
                                        ]}
                                        onPress={() => {
                                          if (moveEventState || spanEventId || cropActive) {
                                            handleTapCell(row.lane.id, ev.startTickId);
                                            return;
                                          }
                                          commitActiveEdits();
                                          if (selectedEventId === ev.id && selectedEventLaneId === row.lane.id) {
                                            setSelectedEventId(null);
                                            setSelectedEventLaneId(null);
                                            setMountEventId(null);
                                          } else {
                                            clearPopovers();
                                            setSelectedEventId(ev.id);
                                            setSelectedEventLaneId(row.lane.id);
                                          }
                                        }}
                                        onLongPress={() => {
                                          if (moveEventState || spanEventId || cropActive) return;
                                          commitActiveEdits();
                                          clearPopovers();
                                          setSelectedEventId(ev.id);
                                          setSelectedEventLaneId(row.lane.id);
                                        }}
                                      >
                                        {(ev.place || otherMountedLanes.length > 0) && (
                                          <View style={styles.eventTitleRow}>
                                            {!!ev.place && (
                                              <Text
                                                numberOfLines={1}
                                                style={[
                                                  styles.eventPlaceText,
                                                  {
                                                    fontSize: Math.max(12, Math.round(21 * scale)),
                                                    color: isSelected ? c.acc : c.ink,
                                                  },
                                                ]}
                                              >
                                                {ev.place}
                                              </Text>
                                            )}
                                            {otherMountedLanes.length > 0 && (
                                              <View
                                                testID={`timeline-mounted-avatars-${ev.id}`}
                                                style={styles.mountedAvatars}
                                              >
                                                {otherMountedLanes.map((ol) => (
                                                  <View key={ol.id} style={styles.miniAvatarWrap}>
                                                    <Avatar
                                                      source={resolveAvatar(ol)}
                                                      name={ol.name}
                                                      size={Math.max(14, Math.round(22 * scale))}
                                                      decorative
                                                    />
                                                  </View>
                                                ))}
                                              </View>
                                            )}
                                          </View>
                                        )}
                                        {!!ev.text && (
                                          <Text
                                            numberOfLines={2}
                                            style={[
                                              styles.eventBodyText,
                                              {
                                                fontSize: Math.max(10, Math.round(16 * scale)),
                                                color: c.ink2,
                                              },
                                            ]}
                                          >
                                            {ev.text}
                                          </Text>
                                        )}
                                      </V2Pressable>
                                      {!!ev.sourceLabel && (
                                        <V2Pressable
                                          testID={`timeline-event-source-${ev.id}`}
                                          disabled={!ev.sourcePage}
                                          dimWhenDisabled={false}
                                          onPress={() => handleJumpEventSource(ev)}
                                        >
                                          <Text
                                            numberOfLines={1}
                                            style={[
                                              styles.eventSourceText,
                                              {
                                                fontSize: Math.max(9, Math.round(14 * scale)),
                                                color: ev.sourcePage ? c.acc : c.ink3,
                                              },
                                            ]}
                                          >
                                            {ev.sourceLabel}
                                          </Text>
                                        </V2Pressable>
                                      )}
                                    </>
                                  )}
                                </View>
                              )}

                              {/* 选中/长按事件操作菜单：主排照稿精简为 复制 / 挂到别人 / 删除，其余收进「更多」 */}
                              {selectedEventId === ev.id &&
                                selectedEventLaneId === row.lane.id &&
                                !mountEventId &&
                                !spanEventId && (
                                  <View
                                    testID="timeline-event-menu"
                                    style={[
                                      styles.editMenu,
                                      {
                                        left: Math.max(8, x1 - 36),
                                        top: Math.max(0, lineAbsY - 52),
                                        backgroundColor: editMenuSurface,
                                        borderColor: c.hair,
                                      },
                                    ]}
                                  >
                                    {eventMenuExpanded ? (
                                      <>
                                        {ev.kind !== 'card' && (
                                          <V2Pressable
                                            testID="timeline-ev-edit"
                                            onPress={() => {
                                              setSelectedEventId(null);
                                              setEventMenuExpanded(false);
                                              setInlineEditor({
                                                mode: 'edit',
                                                eventId: ev.id,
                                                laneId: row.lane.id,
                                                tickId: ev.startTickId,
                                                place: ev.place,
                                                text: ev.text,
                                              });
                                            }}
                                            style={styles.editMenuBtn}
                                          >
                                            <Text style={[styles.editMenuText, { color: c.ink }]}>编辑</Text>
                                          </V2Pressable>
                                        )}
                                        <V2Pressable
                                          testID="timeline-ev-span"
                                          onPress={() => {
                                            setSelectedEventId(null);
                                            setEventMenuExpanded(false);
                                            setSpanEventId(ev.id);
                                          }}
                                          style={[
                                            styles.editMenuBtn,
                                            ev.kind !== 'card' && styles.editMenuBorder,
                                            ev.kind !== 'card' && { borderLeftColor: c.hair },
                                          ]}
                                        >
                                          <Text style={[styles.editMenuText, { color: c.ink }]}>拉长</Text>
                                        </V2Pressable>
                                        <V2Pressable
                                          testID="timeline-ev-move"
                                          onPress={() => {
                                            setSelectedEventId(null);
                                            setEventMenuExpanded(false);
                                            setMoveEventState({ eventId: ev.id, fromLaneId: row.lane.id });
                                          }}
                                          style={[styles.editMenuBtn, styles.editMenuBorder, { borderLeftColor: c.hair }]}
                                        >
                                          <Text style={[styles.editMenuText, { color: c.ink }]}>移动</Text>
                                        </V2Pressable>
                                        <V2Pressable
                                          testID="timeline-ev-back"
                                          onPress={() => setEventMenuExpanded(false)}
                                          style={[styles.editMenuBtn, styles.editMenuBorder, { borderLeftColor: c.hair }]}
                                        >
                                          <Text style={[styles.editMenuText, { color: c.ink3 }]}>返回</Text>
                                        </V2Pressable>
                                      </>
                                    ) : (
                                      <>
                                        <V2Pressable
                                          testID="timeline-ev-copy"
                                          onPress={() => {
                                            setEventMenuExpanded(false);
                                            handleCopyEvent(ev);
                                          }}
                                          style={styles.editMenuBtn}
                                        >
                                          <Text style={[styles.editMenuText, { color: c.ink }]}>复制</Text>
                                        </V2Pressable>
                                        <V2Pressable
                                          testID="timeline-ev-mount"
                                          onPress={() => {
                                            setEventMenuExpanded(false);
                                            setMountEventId(ev.id);
                                          }}
                                          style={[styles.editMenuBtn, styles.editMenuBorder, { borderLeftColor: c.hair }]}
                                        >
                                          <Text style={[styles.editMenuText, { color: c.ink }]}>挂到别人</Text>
                                        </V2Pressable>
                                        <V2Pressable
                                          testID="timeline-ev-delete"
                                          onPress={() => {
                                            // 删单个事件：直接删进命令栈，不弹底部 Toast
                                            timeline.deleteEvent(ev.id);
                                            setSelectedEventId(null);
                                            setEventMenuExpanded(false);
                                          }}
                                          style={[styles.editMenuBtn, styles.editMenuBorder, { borderLeftColor: c.hair }]}
                                        >
                                          <Text style={[styles.editMenuText, { color: dangerInk }]}>删除</Text>
                                        </V2Pressable>
                                        <V2Pressable
                                          testID="timeline-ev-more"
                                          accessibilityRole="button"
                                          accessibilityLabel="更多事件操作"
                                          onPress={() => setEventMenuExpanded(true)}
                                          style={[styles.editMenuBtn, styles.editMenuBorder, { borderLeftColor: c.hair }]}
                                        >
                                          <Text style={[styles.editMenuText, { color: c.ink3 }]}>更多</Text>
                                        </V2Pressable>
                                      </>
                                    )}
                                  </View>
                                )}

                              {/* 挂到别人头像弹层 */}
                              {mountEventId === ev.id && selectedEventLaneId === row.lane.id && (
                                <View
                                  testID="timeline-mount-popover"
                                  style={[
                                    styles.mountPopover,
                                    {
                                      left: Math.max(8, x1 - 40),
                                      top: cardTop + 72,
                                      backgroundColor: popoverSurface,
                                      borderColor: c.hair,
                                    },
                                  ]}
                                >
                                  {visibleLanes.map((ml) => {
                                    const mounted = ev.laneIds.includes(ml.id);
                                    return (
                                      <V2Pressable
                                        key={ml.id}
                                        testID={`timeline-mount-toggle-${ml.id}`}
                                        accessibilityRole="button"
                                        accessibilityLabel={`${mounted ? '取消挂到' : '挂到'}${ml.name}`}
                                        onPress={() => {
                                          const wasMounted = ev.laneIds.includes(ml.id);
                                          const toggled = timeline.toggleEventLane(ev.id, ml.id);
                                          if (toggled && wasMounted && ml.id === row.lane.id) {
                                            setMountEventId(null);
                                            setSelectedEventId(null);
                                            setSelectedEventLaneId(null);
                                          }
                                        }}
                                        style={styles.popRoleItem}
                                      >
                                        <View
                                          style={[
                                            styles.mountAvatarRing,
                                            mounted
                                              ? { borderColor: c.acc, opacity: 1 }
                                              : { borderColor: 'transparent', opacity: 0.45 },
                                          ]}
                                        >
                                          {ml.isCustom ? (
                                            <View style={[styles.customInitialBadge, { backgroundColor: c.soft }]}>
                                              <Text style={[styles.customInitialText, { color: c.ink }]}>
                                                {ml.name.slice(0, 1)}
                                              </Text>
                                            </View>
                                          ) : (
                                            <Avatar
                                              source={resolveAvatar(ml)}
                                              name={ml.name}
                                              size={42}
                                              decorative
                                            />
                                          )}
                                        </View>
                                        <Text
                                          style={[
                                            styles.popRoleLabel,
                                            { color: mounted ? c.ink : c.ink2 },
                                          ]}
                                        >
                                          {ml.name}
                                        </Text>
                                      </V2Pressable>
                                    );
                                  })}
                                  <V2Pressable
                                    testID="timeline-mount-close"
                                    accessibilityRole="button"
                                    accessibilityLabel="完成挂载"
                                    onPress={() => {
                                      setMountEventId(null);
                                      setSelectedEventId(null);
                                      setSelectedEventLaneId(null);
                                    }}
                                    style={[styles.mountCloseBtn, { borderColor: c.acc }]}
                                  >
                                    <Text style={[styles.mountCloseText, { color: c.acc }]}>完成</Text>
                                  </V2Pressable>
                                </View>
                              )}
                            </React.Fragment>
                          );
                        })}

                        {/* 点空格新建行内编辑器 */}
                        {inlineEditor?.mode === 'create' &&
                          inlineEditor.laneId === row.lane.id && (() => {
                            const tIdx = displayTicks.findIndex((t) => t.id === inlineEditor.tickId);
                            if (tIdx < 0) return null;
                            const ex = (colOffsetsScaled[tIdx] ?? tIdx * tickW) + colPad;
                            return (
                              <>
                                <View
                                  style={[
                                    styles.dotSolid,
                                    {
                                      left: ex - 5.5,
                                      top: lineAbsY - 5.5,
                                      backgroundColor: c.acc,
                                    },
                                  ]}
                                />
                                <View
                                  testID="timeline-inline-editor"
                                  style={[
                                    styles.inlineEditor,
                                    {
                                      left: ex - 6,
                                      top: lineAbsY + Math.round(18 * scale),
                                      width: Math.max(160, tickW - 32),
                                      backgroundColor: popoverSurface,
                                      borderColor: mix(c.acc, 0.35),
                                    },
                                  ]}
                                >
                                  <TextInput
                                    testID="timeline-editor-place"
                                    value={inlineEditor.place}
                                    onChangeText={(val) =>
                                      setInlineEditor((prev) => (prev ? { ...prev, place: val } : null))
                                    }
                                    placeholder="地点"
                                    placeholderTextColor={c.ink3}
                                    autoFocus
                                    style={[styles.editorPlaceInput, { color: c.acc }]}
                                  />
                                  <TextInput
                                    testID="timeline-editor-text"
                                    value={inlineEditor.text}
                                    onChangeText={(val) =>
                                      setInlineEditor((prev) => (prev ? { ...prev, text: val } : null))
                                    }
                                    placeholder="发生了什么"
                                    placeholderTextColor={c.ink3}
                                    onSubmitEditing={handleCommitInlineEditor}
                                    style={[styles.editorTextInput, { color: c.ink }]}
                                  />
                                  <View style={styles.editorActions}>
                                    <V2Pressable
                                      testID="timeline-editor-save"
                                      onPress={handleCommitInlineEditor}
                                    >
                                      <Text style={[styles.editorActionText, { color: c.acc }]}>完成</Text>
                                    </V2Pressable>
                                    <V2Pressable
                                      testID="timeline-editor-cancel"
                                      onPress={() => setInlineEditor(null)}
                                    >
                                      <Text style={[styles.editorActionText, { color: c.ink3 }]}>取消</Text>
                                    </V2Pressable>
                                  </View>
                                </View>
                              </>
                            );
                          })()}
                      </React.Fragment>
                    );
                  })}

                  {/* 框选一段选框 + 菜单（复制 · 贴到共享） */}
                  {cropBoxRect && (
                    <>
                      <View
                        testID="timeline-crop-box"
                        pointerEvents="none"
                        style={[
                          styles.cropBox,
                          {
                            left: cropBoxRect.left,
                            top: cropBoxRect.top,
                            width: cropBoxRect.width,
                            height: cropBoxRect.height,
                            borderColor: c.acc,
                            backgroundColor: mix(c.acc, 0.08),
                          },
                        ]}
                      >
                        <View style={[styles.cropHandle, { left: -6, top: -6, backgroundColor: c.pop, borderColor: c.acc }]} />
                        <View style={[styles.cropHandle, { right: -6, top: -6, backgroundColor: c.pop, borderColor: c.acc }]} />
                        <View style={[styles.cropHandle, { left: -6, bottom: -6, backgroundColor: c.pop, borderColor: c.acc }]} />
                        <View style={[styles.cropHandle, { right: -6, bottom: -6, backgroundColor: c.pop, borderColor: c.acc }]} />
                      </View>
                      <View
                        testID="timeline-crop-menu"
                        style={[
                          styles.editMenu,
                          {
                            left: Math.max(8, cropBoxRect.left + cropBoxRect.width / 2 - 72),
                            top: cropBoxRect.top <= axisHeaderH + 46
                              ? cropBoxRect.top + 8
                              : cropBoxRect.top - 52,
                            backgroundColor: editMenuSurface,
                            borderColor: c.hair,
                          },
                        ]}
                      >
                        <V2Pressable
                          testID="timeline-crop-copy"
                          onPress={() => handleCropAction('copy')}
                          style={styles.editMenuBtn}
                        >
                          <Text style={[styles.editMenuText, { color: c.ink }]}>复制</Text>
                        </V2Pressable>
                        <V2Pressable
                          testID="timeline-crop-share"
                          onPress={() => handleCropAction('share')}
                          style={[styles.editMenuBtn, styles.editMenuBorder, { borderLeftColor: c.hair }]}
                        >
                          <Text style={[styles.editMenuText, { color: c.acc }]}>贴到共享</Text>
                        </V2Pressable>
                      </View>
                    </>
                  )}

                  {/* 弹出菜单透明遮罩：点菜单外收起 */}
                  {(tickMenuId || selectedEventId || pasteMenuCell || laneMenuId) && (
                    <Pressable
                      testID="timeline-menu-backdrop"
                      accessibilityRole="button"
                      accessibilityLabel="收起菜单"
                      onPress={() => {
                        commitActiveEdits();
                        clearPopovers();
                      }}
                      style={[StyleSheet.absoluteFill, { zIndex: 24 }]}
                    />
                  )}
                </View>
              </ScrollView>
            </FadeMask>
          </View>
          {/* 舞台下方空白区：铺满剩余屏幕高度，点击保存并退出编辑态/收起浮层 */}
          <Pressable
            testID="timeline-stage-blank"
            accessibilityRole="none"
            onPress={() => {
              commitActiveEdits();
              clearPopovers();
            }}
            style={styles.stageBlankFill}
          />
        </ScrollView>
      </View>

      <RoleSeatModal {...seatModal} />
      {roleNotesLane && (
        <Modal supportedOrientations={MODAL_ORIENTATIONS}
          visible
          transparent
          animationType="fade"
          statusBarTranslucent
          onRequestClose={() => setRoleNotesLane(null)}
        >
          <View
            testID="timeline-role-notes-overlay"
            pointerEvents="box-none"
            style={[StyleSheet.absoluteFill, { zIndex: V2_LAYERS.modal + 10 }]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="关闭人物笔记"
              onPress={() => setRoleNotesLane(null)}
              style={StyleSheet.absoluteFill}
            />
            <CardRelatedRecordsSheet
              title={`关于 ${roleNotesLane.name} 的笔记`}
              showMessagesSection={false}
              notesSectionTitle="笔记"
              messages={[]}
              notes={app.readerNotes?.entriesForRole?.(roleNotesLane.roleId ?? roleNotesLane.id) ?? []}
              onJumpToChannel={() => {}}
              onAddNote={(text) => {
                const targetRoleId = roleNotesLane.roleId ?? roleNotesLane.id;
                const entry = app.readerNotes?.addRoleNote?.(targetRoleId, text, {
                  phaseTitle: app.ui?.phaseTitle ?? null,
                  speakerName: roleNotesLane.name,
                });
                return Boolean(entry);
              }}
              onClose={() => setRoleNotesLane(null)}
            />
          </View>
        </Modal>
      )}
      <ReadingSettingsModal {...controls.settings} />
    </Frame>
  );
}

export function TimelineScreen(props: TimelineScreenProps) {
  return (
    <V2Screen>
      <TimelineScreenContent {...props} />
    </V2Screen>
  );
}

const styles = StyleSheet.create({
  flex1: { flex: 1 },
  stage: {
    position: 'absolute',
    left: 0,
    right: 0,
    overflow: 'hidden',
  },
  splitRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  stageBlankFill: {
    flexGrow: 1,
    minHeight: 160,
  },
  namesCol: {
    zIndex: 40,
    overflow: 'visible',
  },
  laneNameCell: {
    position: 'relative',
    justifyContent: 'flex-start',
    overflow: 'visible',
  },
  laneNameBtn: {
    position: 'absolute',
    left: 24,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  laneNameText: {
    fontFamily: SONG,
    fontWeight: '600',
    flexShrink: 1,
  },
  axisLine: {
    position: 'absolute',
    left: 0,
    height: 1,
  },
  axisDot: {
    position: 'absolute',
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  axisGapHit: {
    position: 'absolute',
    width: 24,
    zIndex: 4,
  },
  tickLabelBtn: {
    position: 'absolute',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 8,
    minWidth: 72,
    zIndex: 6,
  },
  tickLabelText: {
    fontFamily: SONG,
  },
  tickEditWrap: {
    position: 'absolute',
    zIndex: 12,
  },
  tickEditInput: {
    fontFamily: SONG,
    fontWeight: '600',
    minWidth: 110,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
  },
  tickLift: {
    position: 'absolute',
    top: -4,
    borderRadius: 14,
  },
  appendTickBtn: {
    position: 'absolute',
    paddingVertical: 4,
    paddingHorizontal: 8,
    zIndex: 6,
  },
  laneLine: {
    position: 'absolute',
    left: 0,
    height: 1,
  },
  cellHit: {
    position: 'absolute',
    zIndex: 2,
  },
  spanBar: {
    position: 'absolute',
    height: 3,
    borderRadius: 2,
    zIndex: 4,
  },
  dotSolid: {
    position: 'absolute',
    width: 11,
    height: 11,
    borderRadius: 6,
    zIndex: 5,
  },
  dotHollow: {
    position: 'absolute',
    width: 11,
    height: 11,
    borderRadius: 6,
    borderWidth: 1.6,
    backgroundColor: 'transparent',
    zIndex: 5,
  },
  spanHandle: {
    position: 'absolute',
    width: 12,
    height: 30,
    borderRadius: 6,
    zIndex: 8,
  },
  spanGhost: {
    position: 'absolute',
    height: 0,
    borderTopWidth: 2,
    borderStyle: 'dashed',
    zIndex: 4,
  },
  eventCard: {
    position: 'absolute',
    zIndex: 6,
  },
  eventCardInner: {
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  eventTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  eventPlaceText: {
    fontFamily: SONG,
    fontWeight: '600',
    flexShrink: 1,
  },
  eventBodyText: {
    fontFamily: SONG,
    marginTop: 2,
    lineHeight: 22,
  },
  eventSourceText: {
    fontFamily: SONG,
    marginTop: 3,
  },
  mountedAvatars: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  miniAvatarWrap: {
    marginLeft: -4,
    borderRadius: 12,
    overflow: 'hidden',
  },
  clueCardRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 10,
  },
  clueCardThumbWrap: {
    width: 58,
    height: 76,
    borderRadius: 6,
    overflow: 'hidden',
  },
  clueCardThumb: {
    width: 58,
    height: 76,
  },
  clueCardPlaceholder: {
    width: 58,
    height: 76,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  clueCardStateText: {
    fontFamily: SONG,
    fontSize: 12,
    textAlign: 'center',
  },
  clueCardMeta: {
    flex: 1,
    gap: 4,
  },
  jumpLinkText: {
    fontFamily: SONG,
    fontSize: 13,
  },
  inlineEditor: {
    position: 'absolute',
    zIndex: 14,
    padding: 8,
    borderRadius: 10,
    borderWidth: 1,
    gap: 6,
  },
  editorPlaceInput: {
    fontFamily: SONG,
    fontSize: 18,
    fontWeight: '600',
    paddingVertical: 2,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
  },
  editorTextInput: {
    fontFamily: SONG,
    fontSize: 15,
    paddingVertical: 2,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
  },
  editorActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 14,
    marginTop: 2,
  },
  editorActionText: {
    fontFamily: SONG,
    fontSize: 14,
    fontWeight: '600',
  },
  editMenu: {
    position: 'absolute',
    zIndex: 25,
    flexDirection: 'row',
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  laneMenuWide: {
    zIndex: 60,
    flexWrap: 'nowrap',
    ...(Platform.OS === 'web' ? ({ width: 'max-content' } as object) : null),
  },
  editMenuBtnNoWrap: {
    flexShrink: 0,
  },
  editMenuBtn: {
    paddingHorizontal: 13,
    paddingVertical: 9,
  },
  editMenuBorder: {
    borderLeftWidth: StyleSheet.hairlineWidth,
  },
  editMenuText: {
    fontSize: 14,
    fontFamily: SONG,
  },
  popover: {
    position: 'absolute',
    zIndex: V2_LAYERS.frameChrome + 10,
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    gap: 18,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
  },
  mountPopover: {
    position: 'absolute',
    zIndex: 26,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
  },
  popRoleItem: {
    alignItems: 'center',
    gap: 6,
  },
  popRoleLabel: {
    fontFamily: SONG,
    fontSize: 13,
  },
  mountAvatarRing: {
    borderWidth: 2,
    borderRadius: 25,
    padding: 2,
  },
  mountCloseBtn: {
    alignSelf: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginLeft: 4,
  },
  mountCloseText: {
    fontFamily: SONG,
    fontSize: 14,
    fontWeight: '600',
  },
  customInitialBadge: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  customInitialText: {
    fontFamily: SONG,
    fontSize: 20,
    fontStyle: 'italic',
  },
  customRoleWrap: {
    justifyContent: 'center',
  },
  customRoleInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderBottomWidth: 1,
    paddingBottom: 4,
  },
  customRoleInput: {
    fontFamily: SONG,
    fontSize: 18,
    minWidth: 120,
    paddingVertical: 2,
  },
  customRoleBtn: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  customRoleBtnText: {
    fontFamily: SONG,
    fontSize: 13,
    fontWeight: '600',
  },
  moreMenu: {
    position: 'absolute',
    zIndex: V2_LAYERS.frameChrome + 10,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 6,
    minWidth: 156,
  },
  moreItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 11,
  },
  moreItemText: {
    fontFamily: SONG,
    fontSize: 15,
  },
  cropBox: {
    position: 'absolute',
    zIndex: 18,
    borderWidth: 1.5,
    borderRadius: 4,
  },
  cropHandle: {
    position: 'absolute',
    width: 11,
    height: 11,
    borderRadius: 6,
    borderWidth: 1.5,
  },
  emptyHintWrap: {
    position: 'absolute',
    zIndex: 8,
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  emptyHintText: {
    fontFamily: SONG,
    fontSize: 21,
  },
  modeBanner: {
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    paddingHorizontal: 18,
    paddingVertical: 7,
    borderRadius: 20,
    marginBottom: 6,
    zIndex: 20,
  },
  modeBannerText: {
    fontFamily: SONG,
    fontSize: 14,
  },
  modeBannerCancel: {
    fontFamily: SONG,
    fontSize: 14,
    fontWeight: '600',
  },
  zoomResetPill: {
    position: 'absolute',
    alignSelf: 'center',
    zIndex: V2_LAYERS.frameChrome + 8,
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
  },
  zoomResetText: {
    fontFamily: SONG,
    fontSize: 14,
    fontWeight: '600',
  },
  undoToast: {
    position: 'absolute',
    alignSelf: 'center',
    zIndex: V2_LAYERS.frameChrome + 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
    paddingHorizontal: 22,
    paddingVertical: 11,
    borderRadius: 28,
    borderWidth: StyleSheet.hairlineWidth,
  },
  undoToastText: {
    fontFamily: SONG,
    fontSize: 17,
    fontWeight: '500',
  },
  undoToastAction: {
    fontFamily: SONG,
    fontSize: 17,
    fontWeight: '700',
  },
  headerBandBg: {
    position: 'absolute',
    left: 0,
    top: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
    zIndex: 1,
  },
  headerGridCell: {
    position: 'absolute',
    top: 0,
    borderRightWidth: StyleSheet.hairlineWidth,
    zIndex: 2,
  },
  appendEmptyHeaderCol: {
    position: 'absolute',
    borderRightWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 4,
  },
  appendEmptyColHint: {
    fontFamily: SONG,
    opacity: 0.65,
  },
  colResizeHit: {
    width: 16,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowResizeHit: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 16,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 15,
  },
  colResizeBar: {
    width: 4,
    height: 28,
    borderRadius: 2,
  },
  rowResizeBar: {
    width: 32,
    height: 4,
    borderRadius: 2,
  },
  moreSwitchRow: {
    justifyContent: 'space-between',
    minWidth: 192,
  },
  switchTrack: {
    width: 42,
    height: 24,
    borderRadius: 12,
    padding: 2,
    justifyContent: 'center',
  },
  switchThumb: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#fff',
  },
  penPickerBar: {
    position: 'absolute',
    alignSelf: 'center',
    zIndex: V2_LAYERS.frameChrome + 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
  },
  penToolChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  penToolText: {
    fontFamily: SONG,
    fontSize: 13,
    fontWeight: '600',
  },
  penColorsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 4,
  },
  penColorDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
  },
  penDoneBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  penDoneText: {
    fontFamily: SONG,
    fontSize: 14,
    fontWeight: '700',
  },
});
