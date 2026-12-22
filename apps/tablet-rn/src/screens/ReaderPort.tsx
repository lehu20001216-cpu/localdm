import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Image, StyleSheet, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import type { ImageSource } from 'expo-image';
import Svg, { Path } from 'react-native-svg';
import { NativePencilCanvas } from '../components/NativePencilCanvas';
import { RoundCountdown } from '../components/RoundCountdown';
import { StylusInkOverlay } from '../components/StylusInkOverlay';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import { DEFAULT_PAGE_ASPECT } from '../data/inkGeometry';
import { isNativePencilKitAvailable, PencilKitBridge } from '../data/nativeBridge';
import { pageImageSource, seatImageSource } from '../data/pageImages';
import { executeReaderCaptureAction, type ReaderCaptureAction } from '../data/readerCapture';
import type { InkStroke, ReaderNotes } from '../data/readerNotes';
import { readerPaging } from '../data/readerPaging';
import { parseNativeInkPageKey, readerInkPage } from '../utils/readerLayout';
import { playSfx } from '../utils/sfx';
import { useNativePencilHistory } from '../utils/useNativePencilHistory';
import type { FrameProps, V2Section } from '../v2/Frame';
import { RoleSeatModal } from '../v2-pages/RoleSeatModal';
import { ReadingSettingsModal } from '../v2-pages/ReadingSettingsModal';
import { firstPageOf, spreadOf, type ContentBox } from '../v3/pageFlip';
import { ReaderPage, type ReaderLeaf } from '../v3/ReaderPage';
import type { Chapter, Note } from '../v3/ReaderTools';
import { useHoldMic } from '../v3/mic';
import { useTabletControls } from './useTabletControls';

export type ReaderBinding = {
  pageKind: 'role' | 'handbook' | 'truth';
  scopeKey: string;
  displayPage: number;
  pageCount: number;
  openedPages: number;
  cover: ImageSource | null;
  hasCover: boolean;
  pageAspectRatio: number;
  onNavigate: (page: number) => void;
  onOpen: (page: number) => void;
  stop: { num: number; onOpenAll: () => void } | null;
  opening: boolean;
  meteorPage: number | null;
  flash: { num: number; tick: number } | null;
  jumpOpen: boolean;
  onJump: (open: boolean) => void;
  penOpen: boolean;
  onPen: (open: boolean) => void;
  onZoom?: (zoomed: boolean) => void;
  tip: string | null;
  showTip: (msg: string) => void;
  dismiss: () => void;
};

export interface ReaderPdfProps {
  visible: boolean;
  stage: 'pick' | 'generating' | 'done' | 'failed';
  totalPages: number;
  openedPages: number;
  progress: number;
  error?: string | null;
  errorCode?: string | null;
  busy?: boolean;
  onExportAll: () => void;
  onExportOpenedWithNotes?: () => void;
  onShare: () => void;
  onRetry: () => void;
  onClose: () => void;
}

type ReaderActions = {
  pages: ReaderBinding;
  status?: React.ReactNode;
  openPdf: () => void;
  pdf: ReaderPdfProps;
  justReconnected: boolean;
  onDevices: () => void;
};

const CAPTURE_ACTIONS: readonly { key: ReaderCaptureAction; label: string }[] = [
  { key: 'note', label: '记成便签' },
  { key: 'paste-shared', label: '贴到大家的黑板' },
  { key: 'paste-mine', label: '贴到我的黑板' },
  { key: 'ask-host', label: '问主持人' },
  { key: 'ask-host-whisper', label: '私下问' },
  { key: 'copy', label: '复制' },
];

const noop = () => {};

function formatStrokeD(stroke: InkStroke): string | null {
  if (!stroke.points || stroke.points.length === 0) return null;
  const pts = stroke.points.filter(pt => Number.isFinite(pt.x) && Number.isFinite(pt.y));
  if (pts.length === 0) return null;
  if (pts.length === 1) {
    const x = (pts[0]!.x * 100).toFixed(2);
    const y = (pts[0]!.y * 141.4).toFixed(2);
    return `M ${x} ${y} L ${(pts[0]!.x * 100 + 0.05).toFixed(2)} ${y}`;
  }
  return pts
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${(pt.x * 100).toFixed(2)} ${(pt.y * 141.4).toFixed(2)}`)
    .join(' ');
}

function renderStrokePaths(strokes: readonly InkStroke[], keyPrefix: string) {
  return strokes.map((stroke, idx) => {
    const d = formatStrokeD(stroke);
    if (!d) return null;
    const isHl = stroke.tool === 'highlighter';
    const baseW = Number.isFinite(stroke.width) && stroke.width > 0 ? stroke.width * 100 : 0.65;
    return (
      <Path
        key={`${keyPrefix}-${idx}`}
        d={d}
        fill="none"
        stroke={stroke.color}
        strokeWidth={Math.max(0.35, isHl ? baseW * 2.2 : baseW)}
        strokeOpacity={isHl ? 0.34 : 0.94}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    );
  });
}

/** 非 iPad 静态矢量笔迹层：占满整张原页坐标，裁不裁白边都对齐。 */
const InkStillSvg = React.memo(function InkStillSvg({
  notes,
  inkPage,
}: {
  notes: ReaderNotes;
  inkPage: number;
}) {
  const watch = useCallback((listener: () => void) => notes.subscribe(listener), [notes]);
  const snap = useCallback(() => {
    const list = notes.strokesFor(inkPage);
    return `${notes.revision ?? 0}:${list.length}`;
  }, [notes, inkPage]);
  useSyncExternalStore(watch, snap, snap);
  const strokes = notes.strokesFor(inkPage);
  if (strokes.length === 0) return null;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width="100%" height="100%" viewBox="0 0 100 141.4" preserveAspectRatio="none">
        {renderStrokePaths(strokes, `s-${inkPage}`)}
      </Svg>
    </View>
  );
});

/** 非 iPad 可写笔迹层：透明底、支持压感笔随时书写与可选手指书写，两页可独立书写。 */
const InkCanvasLayer = React.memo(function InkCanvasLayer({
  notes,
  inkPage,
  pageNum,
  allowFingerDrawing,
  allowWebMouse,
  showCommitted,
  onWriteStart,
}: {
  notes: ReaderNotes;
  inkPage: number;
  pageNum: number;
  allowFingerDrawing: boolean;
  allowWebMouse: boolean;
  showCommitted: boolean;
  onWriteStart: (pageNum: number) => void;
}) {
  const sizeRef = useRef({ width: 400, height: 560 });
  const handleLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 1 && height > 1) {
      sizeRef.current = { width, height };
    }
  }, []);

  const watchCommitted = useCallback((listener: () => void) => notes.subscribe(listener), [notes]);
  const snapCommitted = useCallback(() => {
    const list = notes.strokesFor(inkPage);
    return `${notes.revision ?? 0}:${list.length}`;
  }, [notes, inkPage]);
  useSyncExternalStore(watchCommitted, snapCommitted, snapCommitted);

  const watchDraft = useCallback(
    (listener: () => void) => notes.subscribeDraft?.(listener) ?? noop,
    [notes],
  );
  const snapDraft = useCallback(() => {
    const draft = notes.draftFor?.(inkPage);
    const erasePreview = notes.erasePreviewFor?.(inkPage);
    return `${draft ? draft.points.length : 0}:${erasePreview ? erasePreview.length : -1}`;
  }, [notes, inkPage]);
  useSyncExternalStore(watchDraft, snapDraft, snapDraft);

  const committed = notes.strokesFor(inkPage);
  const draft = notes.draftFor?.(inkPage) ?? null;
  const erasePreview = notes.erasePreviewFor?.(inkPage) ?? null;
  const visibleCommitted = showCommitted ? (erasePreview ?? committed) : [];

  const onStrokeStart = useCallback((x: number, y: number) => {
    const { width, height } = sizeRef.current;
    onWriteStart(pageNum);
    if (notes.tool === 'eraser') {
      notes.eraseNear(inkPage, { x: x / width, y: y / height });
      return;
    }
    if (notes.tool === 'off') {
      notes.selectTool('pen');
    }
    notes.beginStroke(inkPage, x, y, width, height);
  }, [inkPage, notes, onWriteStart, pageNum]);

  const onStrokeMove = useCallback((x: number, y: number) => {
    const { width, height } = sizeRef.current;
    if (notes.tool === 'eraser') {
      notes.eraseNear(inkPage, { x: x / width, y: y / height });
      return;
    }
    notes.extendStroke(x, y, width, height);
  }, [inkPage, notes]);

  const onStrokeEnd = useCallback((straighten?: boolean) => {
    if (notes.tool === 'eraser') return;
    if (straighten) notes.straightenDraft?.();
    notes.endStroke();
  }, [notes]);

  const onStrokeHold = useCallback(() => {
    if (notes.tool === 'eraser') return;
    notes.straightenDraft?.();
  }, [notes]);

  const onStrokeCancel = useCallback(() => {
    notes.cancelStroke?.();
  }, [notes]);

  return (
    <View style={StyleSheet.absoluteFill} onLayout={handleLayout}>
      <StylusInkOverlay
        testID={`reader-ink-canvas-${pageNum}`}
        allowFingerDrawing={allowFingerDrawing}
        allowWebMouse={allowWebMouse}
        onStrokeStart={onStrokeStart}
        onStrokeMove={onStrokeMove}
        onStrokeEnd={onStrokeEnd}
        onStrokeHold={onStrokeHold}
        onStrokeCancel={onStrokeCancel}
      >
        {(visibleCommitted.length > 0 || draft) && (
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <Svg width="100%" height="100%" viewBox="0 0 100 141.4" preserveAspectRatio="none">
              {renderStrokePaths(visibleCommitted, `c-${inkPage}`)}
              {draft ? renderStrokePaths([draft], `d-${inkPage}`) : null}
            </Svg>
          </View>
        )}
      </StylusInkOverlay>
    </View>
  );
});

/** 只从本机现有身份生成局内框架。设备名单仍须电脑明确授予管理员。 */
export function useSessionFrame(justReconnected: boolean, onDevices: () => void) {
  const app = useAppState();
  const controls = useTabletControls();
  const mic = useHoldMic();
  const [seatOpen, showSeat] = useState(false);
  const role = app.myRole;
  const fresh: V2Section[] = [];
  if (app.hasNewCards) fresh.push('cards');
  if (app.unreadTalk) fresh.push('talk');
  if (app.unreadWhisper && app.myRoleId) fresh.push('whisper');
  if (app.sharedBoard?.hasUnread) fresh.push('board');
  // 头像按内容命名。仅复用本局本座同一凭据的请求描述，避免每次轮询/退场又请求旧座图片。
  const { api, readerAuthorizationPending, networkImageVersion, taskIdentityEpoch, online } = app;
  const face = role?.seatImage && app.catalog.roles.every(r => !!r.seatImage) ? role.seatImage : null;
  const avatar = React.useMemo(() => {
    void networkImageVersion;
    void taskIdentityEpoch;
    void online;
    return face && !readerAuthorizationPending ? seatImageSource(api, face) ?? null : null;
  }, [api, face, readerAuthorizationPending, networkImageVersion, taskIdentityEpoch, online]);
  const hasManual = app.handbookPageCount > 0 || (app.truthUnlocked && app.truthPageCount > 0);
  const availableSections: V2Section[] = hasManual
    ? ['book', 'cards', 'manual', 'talk', 'whisper', 'board', 'timeline']
    : ['book', 'cards', 'talk', 'whisper', 'board', 'timeline'];
  const frame: Omit<FrameProps, 'section'> = {
    fresh,
    availableSections,
    onSection: s => {
      if (s === 'manual' && !hasManual) return;
      playSfx('tap');
      app.select(s);
    },
    seat: { name: role?.displayName ?? '未选角色', avatar, admin: app.isAdmin },
    onSeat: () => { playSfx('tap'); showSeat(true); },
    onDevices: () => { if (app.isAdmin) { playSfx('tap'); onDevices(); } },
    phase: app.ui?.phaseIndex > 0
      ? { number: app.ui.phaseIndex, name: app.ui.phaseTitle }
      : { number: 0, name: app.ui?.phaseTitle || '等待开局' },
    onPhase: () => {
      playSfx('tap');
      if (!app.online) void app.refreshNow();
      app.phaseSheetOpen = true;
      app.notify();
    },
    truth: app.truthUnlocked && app.truthPageCount > 0
      ? { viewing: app.viewingTruthInHandbook, only: app.handbookPageCount === 0, onView: v => app.setViewingTruthInHandbook(v) } : undefined,
    time: <RoundCountdown />,
    network: !app.online ? 'offline' : justReconnected ? 'back'
      : app.connectionHealth === 'suspected' ? 'reconnecting' : 'online',
    onReconnect: () => { playSfx('tap'); void app.refreshNow(); },
    onChangePc: controls.changePc,
    onSettings: controls.openSettings,
    mic,
  };
  const seatNumber = Math.max(1, app.catalog.roles.findIndex(r => r.roleId === app.myRoleId) + 1);
  const seatModal = {
    visible: seatOpen, storyTitle: app.catalog.storyTitle, roleName: frame.seat.name, seatNumber,
    hostAddress: app.serverAddress ?? '', holdReleaseMs: 1100,
    avatar: avatar ? { kind: 'image' as const, source: avatar, fallbackName: frame.seat.name }
      : { kind: 'initials' as const, name: frame.seat.name },
    onClose: () => showSeat(false),
    onChangeHost: () => { showSeat(false); controls.changePc(); },
    onReleaseRole: () => {
      app.setReleasedNotice('已退回选角界面 · ' + seatNumber + ' 号座现可重新认领', app.myRoleId);
      showSeat(false);
      void app.release();
    },
  };
  return { frame, seatModal, controls };
}

/** 第三版读本接线层：把真实数据与命令接到 src/v3/ReaderPage.tsx。 */
export function ReaderPort({ status, pages: b, justReconnected, onDevices, openPdf, pdf }: ReaderActions) {
  const app = useAppState();
  const { frame, seatModal, controls } = useSessionFrame(justReconnected, onDevices);
  const { width: winW, height: winH } = useWindowDimensions();
  const tall = winW < winH;
  const notes = app.readerNotes;
  const native = isNativePencilKitAvailable();
  const isRole = b.pageKind === 'role';
  const kind: 'role' | 'manual' | 'truth' = isRole ? 'role' : b.pageKind === 'truth' ? 'truth' : 'manual';

  const [captureBusy, setCaptureBusy] = useState(false);
  const [lastWrittenPage, setLastWrittenPage] = useState<number | null>(null);
  const lastExportWithInkRef = useRef(false);

  // 换座/换局/换本时清理最近书写页记录。
  useEffect(() => {
    setLastWrittenPage(null);
  }, [b.scopeKey]);

  useEffect(() => {
    if (!app.sessionId || !app.myRoleId) return;
    if (!notes.isBound && typeof app.bindReaderNotes === 'function') {
      void app.bindReaderNotes();
    }
  }, [app, notes, app.sessionId, app.myRoleId]);

  useEffect(() => {
    if (!native) return;
    if (!app.sessionId || !app.myRoleId) {
      notes.setNativeAnnotatedPages?.([]);
      return;
    }
    let active = true;
    void PencilKitBridge.listAnnotatedPages(app.pencilSessionKey, app.pencilRoleKey).then((pageKeys) => {
      if (!active) return;
      const mapped: number[] = [];
      for (const pageKey of pageKeys) {
        const parsed = parseNativeInkPageKey(pageKey);
        if (parsed !== null) mapped.push(parsed);
      }
      notes.setNativeAnnotatedPages?.(mapped);
    });
    return () => { active = false; };
  }, [native, app.sessionId, app.myRoleId, app.pencilSessionKey, app.pencilRoleKey, b.jumpOpen, notes]);

  // app 是同一个对象，正文晚到、换座都不会换引用，页码偏移要跟着这两样重算
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const paging = useMemo(() => readerPaging(app, b.pageKind), [app, app.book, app.rolePageCount, b.pageKind]);
  const opened = b.openedPages;
  const coverOffset = b.hasCover ? 1 : 0;
  const currentIndex = b.pageCount === 0 && !b.hasCover
    ? 0
    : Math.max(0, b.displayPage === 0 ? 0 : b.displayPage - 1 + coverOffset);
  const two = !tall && (controls.settings.two ?? true);
  const tone = controls.settings.v3Tone ?? 'soft';
  const trim = controls.settings.trim ?? true;
  const swap = controls.settings.turn === 'swap';
  const tapToFlip = controls.settings.tapToFlip ?? false;
  const fingerWriting = isRole && Boolean(app.fingerWriting);

  // 当前摊开的一两页（与 ReaderPage 规则一致），用于确定撤回/清空目标页。
  const visibleBodyPages = useMemo(() => {
    const totalLeaves = b.pageCount + coverOffset;
    if (totalLeaves <= 0) return [] as number[];
    const clampedIndex = Math.min(currentIndex, totalLeaves - 1);
    const first = firstPageOf(spreadOf(clampedIndex, two), two);
    const rawSlots = two ? (first === 0 ? [null, 0] : [first, first + 1]) : [clampedIndex];
    const nums: number[] = [];
    for (const idx of rawSlots) {
      if (idx === null || idx < 0 || idx >= totalLeaves) continue;
      const num = idx + 1 - coverOffset;
      if (num > 0 && num <= opened) nums.push(num);
    }
    return nums;
  }, [b.pageCount, coverOffset, currentIndex, opened, two]);

  const targetInkNum = useMemo(() => {
    if (lastWrittenPage !== null && visibleBodyPages.includes(lastWrittenPage)) {
      return lastWrittenPage;
    }
    return visibleBodyPages[0] ?? null;
  }, [lastWrittenPage, visibleBodyPages]);

  const targetSourceNum = targetInkNum !== null ? paging.sourcePage(targetInkNum) : null;
  const targetInkPage = targetSourceNum !== null ? readerInkPage(b.pageKind, targetSourceNum) : null;
  const targetNativeKey = targetSourceNum !== null ? `${b.pageKind}_${targetSourceNum}` : '';
  const targetWritable = targetInkNum !== null
    && targetSourceNum !== null
    && (b.pageKind !== 'handbook' || targetInkNum <= app.handbookImagePageCount)
    && app.pageAvailable(targetSourceNum, b.pageKind);

  const { history: nativeHistory, refresh: refreshNativeHistory } = useNativePencilHistory(
    native && targetWritable && targetNativeKey.length > 0,
    app.pencilSessionKey,
    app.pencilRoleKey,
    targetNativeKey,
  );

  const watchNotes = useCallback((listener: () => void) => notes.subscribe(listener), [notes]);
  const readNotesSnapshot = useCallback(() => {
    const bookmarksKey = notes.bookmarkedPages ? [...notes.bookmarkedPages].sort((x, y) => x - y).join(',') : '';
    const annotatedKey = notes.annotatedPages ? [...notes.annotatedPages()].sort((x, y) => x - y).join(',') : '';
    const entriesKey = Array.isArray(notes.entries) ? notes.entries.map(e => `${e.id}@${e.page}:${e.text}`).join('|') : '';
    const draft = typeof notes.draftText === 'string' ? notes.draftText : '';
    const undoFlag = targetInkPage !== null ? notes.canUndo(targetInkPage) : false;
    const redoFlag = targetInkPage !== null ? notes.canRedo(targetInkPage) : false;
    const strokeCount = targetInkPage !== null ? notes.strokesFor(targetInkPage).length : 0;
    return [
      notes.tool,
      notes.penColorKey,
      notes.penWidthRatio ?? 0.45,
      undoFlag,
      redoFlag,
      strokeCount,
      bookmarksKey,
      annotatedKey,
      entriesKey,
      draft,
    ].join('::');
  }, [notes, targetInkPage]);
  useSyncExternalStore(watchNotes, readNotesSnapshot, readNotesSnapshot);

  const bookmarksKey = notes.bookmarkedPages ? [...notes.bookmarkedPages].sort((x, y) => x - y).join(',') : '';
  const annotatedKey = notes.annotatedPages ? [...notes.annotatedPages()].sort((x, y) => x - y).join(',') : '';

  // 从阅读清单构建 path -> contentBox 映射（手册/真相若无则不传）。
  const contentBoxByPath = useMemo(() => {
    const map = new Map<string, ContentBox>();
    const items = app.readerManifest?.items;
    if (!items) return map;
    for (const item of items) {
      if (item.contentBox) map.set(item.path, item.contentBox);
    }
    return map;
  }, [app.readerManifest]);

  // 角色本各页搜索文字，来自 app.book 各段的 sourcePageNumber。
  const textBySourcePage = useMemo(() => {
    const map = new Map<number, string>();
    if (!isRole || !app.book?.chapters) return map;
    const buckets = new Map<number, string[]>();
    for (const ch of app.book.chapters) {
      for (const blk of ch.blocks) {
        const sp = blk.sourcePageNumber;
        if (typeof sp !== 'number' || !Number.isFinite(sp) || sp < 1) continue;
        const text = typeof blk.text === 'string' ? blk.text.trim() : '';
        if (!text) continue;
        let arr = buckets.get(sp);
        if (!arr) {
          arr = [];
          buckets.set(sp, arr);
        }
        arr.push(text);
      }
    }
    for (const [sp, arr] of buckets) {
      map.set(sp, arr.join(' '));
    }
    return map;
  }, [isRole, app.book]);

  // 用 useMemo 稳住 leaves：绝不依赖当前页 index，翻页时只换 index 不重建页数组。
  const { leaves, inkKeyToDisplayPage } = useMemo(() => {
    const annotatedSet = notes.annotatedPages?.() ?? new Set<number>();
    const keyMap = new Map<number, number>();
    const list: ReaderLeaf[] = [];
    if (b.hasCover) {
      list.push({ num: 0, source: b.cover, box: null });
    }
    for (let n = 1; n <= b.pageCount; n++) {
      if (b.pageKind === 'handbook' && n > app.handbookImagePageCount) {
        const errataItem = app.handbookErrata[n - app.handbookImagePageCount - 1];
        if (errataItem) {
          list.push({
            num: n,
            source: null,
            errata: { title: errataItem.title, text: errataItem.text },
          });
          continue;
        }
      }
      const isOpened = !isRole || n <= opened;
      if (!isOpened) {
        // 没拆的页：source 传 null，不发取图请求，不传 text。
        list.push({ num: n, source: null });
        continue;
      }
      const sourceNum = paging.sourcePage(n);
      const pageInkKey = readerInkPage(b.pageKind, sourceNum);
      keyMap.set(pageInkKey, n);
      const available = app.pageAvailable(sourceNum, b.pageKind);
      let resolved: ImageSource | null = null;
      if (available) {
        const raw = resolveImageSource(pageImageSource(app, b.pageKind, sourceNum));
        resolved = typeof raw === 'number'
          ? (typeof Image?.resolveAssetSource === 'function' ? Image.resolveAssetSource(raw) ?? null : null)
          : raw;
      }
      const box = contentBoxByPath.get(`/tablet/${b.pageKind}/source/${sourceNum}`) ?? null;
      const text = isRole ? textBySourcePage.get(sourceNum) : undefined;
      list.push({
        num: n,
        source: resolved,
        box,
        ...(text ? { text } : {}),
        missing: !available,
        bookmarked: Boolean(notes.isBookmarked?.(pageInkKey)),
        annotated: annotatedSet.has(pageInkKey),
      });
    }
    return { leaves: list, inkKeyToDisplayPage: keyMap };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- bookmarksKey/annotatedKey 显式表达 readerNotes 变化
  }, [
    annotatedKey,
    app,
    app.handbookErrata,
    app.handbookImagePageCount,
    app.networkImageVersion,
    app.online,
    app.readerAuthorizationPending,
    app.readerCache,
    b.cover,
    b.hasCover,
    b.pageCount,
    b.pageKind,
    b.scopeKey,
    bookmarksKey,
    contentBoxByPath,
    isRole,
    notes,
    opened,
    paging,
    textBySourcePage,
  ]);

  const handleIndex = useCallback((nextIndex: number) => {
    const leaf = leaves[nextIndex];
    if (!leaf) return;
    b.onNavigate(leaf.num);
  }, [b, leaves]);

  const handlePageWritten = useCallback((pageNum: number) => {
    setLastWrittenPage(prev => (prev === pageNum ? prev : pageNum));
  }, []);

  const handleTogglePen = useCallback(() => {
    if (native) {
      app.setPencilToolPickerVisible(!app.pencilToolPickerVisible);
    } else {
      const next = !b.penOpen;
      b.onPen(next);
      if (next && notes.tool === 'off') notes.selectTool('pen');
      if (!next) notes.selectTool('off');
    }
  }, [app, b, native, notes]);

  const handleUndo = useCallback(() => {
    if (targetInkPage === null || !targetWritable) return;
    if (native && targetNativeKey) {
      void PencilKitBridge.undo?.(targetNativeKey)?.then(() => refreshNativeHistory());
    }
    if (notes.canUndo(targetInkPage)) {
      notes.undoStroke(targetInkPage);
    }
  }, [native, notes, refreshNativeHistory, targetInkPage, targetNativeKey, targetWritable]);

  const handleRedo = useCallback(() => {
    if (targetInkPage === null || !targetWritable) return;
    if (native && targetNativeKey) {
      void PencilKitBridge.redo?.(targetNativeKey)?.then(() => refreshNativeHistory());
    }
    if (notes.canRedo(targetInkPage)) {
      notes.redoStroke(targetInkPage);
    }
  }, [native, notes, refreshNativeHistory, targetInkPage, targetNativeKey, targetWritable]);

  const handleClear = useCallback(() => {
    if (targetInkPage === null || !targetWritable) return;
    notes.clearPageStrokes(targetInkPage);
    if (native && targetNativeKey) {
      void PencilKitBridge.clearPage(app.pencilSessionKey, app.pencilRoleKey, targetNativeKey)
        ?.then(() => refreshNativeHistory());
    }
  }, [app.pencilRoleKey, app.pencilSessionKey, native, notes, refreshNativeHistory, targetInkPage, targetNativeKey, targetWritable]);

  const canUndo = targetInkPage !== null && targetWritable
    && (native ? nativeHistory.canUndo || notes.canUndo(targetInkPage) : notes.canUndo(targetInkPage));
  const canRedo = targetInkPage !== null && targetWritable
    && (native ? nativeHistory.canRedo || notes.canRedo(targetInkPage) : notes.canRedo(targetInkPage));
  const annotatedSet = notes.annotatedPages?.() ?? new Set<number>();
  const hasInkOnTarget = targetInkPage !== null && targetWritable
    && (notes.strokesFor(targetInkPage).length > 0 || (native && annotatedSet.has(targetInkPage)));

  const handleToggleFinger = useCallback((on: boolean) => {
    if (!isRole) return;
    app.setFingerWriting?.(on);
    if (on && notes.tool === 'off') notes.selectTool('pen');
  }, [app, isRole, notes]);

  const ink = useMemo(() => ({
    still: (num: number) => {
      if (num <= 0 || num > opened) return null;
      const sourceNum = paging.sourcePage(num);
      const pageInkKey = readerInkPage(b.pageKind, sourceNum);
      if (native) {
        const nativeKey = `${b.pageKind}_${sourceNum}`;
        return (
          <NativePencilCanvas
            key={`still-${nativeKey}`}
            inkOnly
            interactive={false}
            sessionKey={app.pencilSessionKey}
            roleId={app.pencilRoleKey}
            pageKey={nativeKey}
            pageNum={num}
            nightMode="off"
            zoomEnabled={false}
            tapEnabled={false}
            longPressEnabled={false}
            dismissEnabled={false}
            showToolPicker={false}
            inkNotes={notes}
            inkPage={pageInkKey}
          />
        );
      }
      return <InkStillSvg notes={notes} inkPage={pageInkKey} />;
    },
    canvas: (num: number, zoomed: boolean) => {
      if (num <= 0 || num > opened) return null;
      const sourceNum = paging.sourcePage(num);
      const pageInkKey = readerInkPage(b.pageKind, sourceNum);
      if (native) {
        const nativeKey = `${b.pageKind}_${sourceNum}`;
        return (
          <NativePencilCanvas
            key={`live-${nativeKey}`}
            inkOnly
            interactive
            sessionKey={app.pencilSessionKey}
            roleId={app.pencilRoleKey}
            pageKey={nativeKey}
            pageNum={num}
            nightMode="off"
            zoomEnabled={false}
            tapEnabled={false}
            longPressEnabled={false}
            dismissEnabled={false}
            showToolPicker={app.pencilToolPickerVisible && (zoomed || num === targetInkNum)}
            allowFingerDrawing={isRole && fingerWriting}
            inkNotes={notes}
            inkPage={pageInkKey}
            onPencilTouch={() => handlePageWritten(num)}
            onDrawingPresenceChanged={() => {
              handlePageWritten(num);
              refreshNativeHistory();
            }}
          />
        );
      }
      return (
        <InkCanvasLayer
          key={`canvas-${b.pageKind}-${sourceNum}`}
          notes={notes}
          inkPage={pageInkKey}
          pageNum={num}
          allowFingerDrawing={isRole && fingerWriting}
          allowWebMouse={b.penOpen}
          showCommitted={zoomed || tone === 'night'}
          onWriteStart={handlePageWritten}
        />
      );
    },
  }), [
    app.pencilRoleKey,
    app.pencilSessionKey,
    app.pencilToolPickerVisible,
    b.pageKind,
    b.penOpen,
    fingerWriting,
    handlePageWritten,
    isRole,
    native,
    notes,
    opened,
    paging,
    refreshNativeHistory,
    targetInkNum,
    tone,
  ]);

  const chapters = useMemo<Chapter[]>(() => {
    if (!isRole) return [];
    const out: Chapter[] = [];
    const bookChapters = app.book?.chapters ?? [];
    const coverPageOffset = app.book?.coverPageOffset === 1 && app.rolePageCount > 1 ? 1 : 0;
    for (let i = 0; i < bookChapters.length; i++) {
      const ch = bookChapters[i]!;
      const pageNums = ch.blocks
        .map(blk => blk.sourcePageNumber)
        .filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 1)
        .map(sp => Math.max(1, sp - coverPageOffset));
      const startPage = pageNums.length > 0 ? Math.min(...pageNums) : Math.min(Math.max(1, b.pageCount), i + 1);
      out.push({
        title: ch.title.trim() || `第 ${i + 1} 章`,
        startPage: Math.min(Math.max(1, b.pageCount), Math.max(1, startPage)),
      });
    }
    // 按页导入的本子每页算一章，标题就是「第 n 页」，等于没分章
    if (out.every(ch => /^第\s*\d+\s*页$/.test(ch.title))) out.length = 0;
    if (out.length === 0 && app.readingStages?.stages?.length) {
      for (const st of app.readingStages.stages) {
        out.push({
          title: st.label.trim() || `阶段 ${st.stageIndex + 1}`,
          startPage: Math.min(Math.max(1, b.pageCount), Math.max(1, st.startPage - coverPageOffset)),
        });
      }
    }
    return out;
  }, [app.book, app.readingStages, app.rolePageCount, b.pageCount, isRole]);

  const noteList: Note[] = Array.isArray(notes.entries)
    ? notes.entries.flatMap(entry => {
        // 截下来的图记的是显示页码，手写的便签记的是笔迹页码
        const displayNum = entry.kind === 'capture'
          ? (isRole && entry.page > 0 && entry.page <= opened ? entry.page : undefined)
          : inkKeyToDisplayPage.get(entry.page);
        if (displayNum === undefined) return [];
        return [{
          id: entry.id,
          num: displayNum,
          text: entry.text,
          image: entry.imageDataUri,
          phase: entry.phaseTitle,
        }];
      })
    : [];

  const handleBookmark = useCallback((num: number) => {
    if (num <= 0 || num > opened) return;
    notes.toggleBookmark?.(readerInkPage(b.pageKind, paging.sourcePage(num)));
  }, [b.pageKind, notes, opened, paging]);

  const handleAddNote = useCallback((text: string, num: number) => {
    const trimmed = text.trim();
    if (!trimmed || num <= 0 || num > opened) return;
    notes.addText?.(trimmed, readerInkPage(b.pageKind, paging.sourcePage(num)), app.ui?.phaseTitle ?? null);
    notes.setDraftText?.('');
  }, [app.ui?.phaseTitle, b.pageKind, notes, opened, paging]);

  const handleCaptureAction = useCallback(async (
    key: string,
    num: number,
    rect: ContentBox,
  ): Promise<boolean> => {
    if (captureBusy || !isRole || num <= 0 || num > opened) return false;
    setCaptureBusy(true);
    try {
      return await executeReaderCaptureAction(app, {
        action: key as ReaderCaptureAction,
        cropRect: rect,
        displayPage: num,
        sourcePage: paging.sourcePage(num),
        onTip: b.showTip,
      });
    } finally {
      setCaptureBusy(false);
    }
  }, [app, b, captureBusy, isRole, opened, paging]);

  const shareFailed = pdf.stage === 'done' && Boolean(pdf.error);
  const exporting = isRole
    ? {
        visible: pdf.visible,
        onOpen: openPdf,
        onClose: pdf.onClose,
        stage: shareFailed ? ('failed' as const) : pdf.stage,
        cover: b.cover,
        roleName: frame.seat.name,
        total: Math.max(0, app.rolePageCount || b.pageCount),
        opened: pdf.openedPages,
        progress: pdf.progress,
        error: pdf.error,
        nativeOnly: pdf.errorCode === 'NATIVE_ONLY',
        busy: pdf.busy,
        onExport: (withInk: boolean) => {
          lastExportWithInkRef.current = withInk;
          if (withInk && pdf.onExportOpenedWithNotes) {
            pdf.onExportOpenedWithNotes();
          } else {
            pdf.onExportAll();
          }
        },
        onShare: pdf.onShare,
        onRetry: () => {
          if (shareFailed) {
            pdf.onShare();
            return;
          }
          if (lastExportWithInkRef.current && pdf.onExportOpenedWithNotes) {
            pdf.onExportOpenedWithNotes();
          } else {
            pdf.onRetry();
          }
        },
      }
    : null;

  const penColor = notes.penColorKey === 'warn' ? 'red' : notes.penColorKey === 'brass' ? 'brass' : 'ink';
  const penKind = notes.tool === 'eraser' ? 'rub' : notes.tool === 'highlighter' ? 'hl' : 'pen';

  return (
    <ReaderPage
      kind={kind}
      frame={frame}
      leaves={leaves}
      boxes={isRole ? app.readerManifest?.roleBoxes : undefined}
      ratio={b.pageAspectRatio > 0 ? b.pageAspectRatio : DEFAULT_PAGE_ASPECT}
      index={currentIndex}
      onIndex={handleIndex}
      opened={isRole ? opened : undefined}
      onOpen={isRole ? b.onOpen : undefined}
      stop={isRole ? b.stop : null}
      opening={b.opening}
      meteorPage={isRole ? b.meteorPage : null}
      two={two}
      trim={trim}
      tone={tone}
      swap={swap}
      tapToFlip={tapToFlip}
      ink={ink}
      pen={{
        on: native ? app.pencilToolPickerVisible : b.penOpen,
        onToggle: handleTogglePen,
        system: native,
        kind: penKind,
        onKind: k => notes.selectTool(k === 'rub' ? 'eraser' : k === 'hl' ? 'highlighter' : 'pen'),
        color: penColor,
        onColor: col => notes.setPenColorKey(col === 'red' ? 'warn' : col),
        width: notes.penWidthRatio ?? 0.45,
        onWidth: w => notes.setPenWidthRatio?.(w),
        undo: canUndo ? handleUndo : undefined,
        redo: canRedo ? handleRedo : undefined,
        clear: hasInkOnTarget && targetInkNum !== null ? { num: targetInkNum, onClear: handleClear } : null,
        finger: fingerWriting,
        onFinger: handleToggleFinger,
      }}
      jump={{ open: b.jumpOpen, onOpen: b.onJump }}
      chapters={chapters}
      onBookmark={handleBookmark}
      notes={{
        notes: noteList,
        num: targetInkNum,
        draft: typeof notes.draftText === 'string' ? notes.draftText : '',
        onDraft: text => notes.setDraftText?.(text),
        onAdd: handleAddNote,
        onRemove: id => notes.removeEntry?.(id),
      }}
      flash={b.flash}
      capture={isRole ? { busy: captureBusy, actions: CAPTURE_ACTIONS, onAction: handleCaptureAction } : null}
      exporting={exporting}
      onZoom={zoomed => (b.onZoom ? b.onZoom(zoomed) : app.toggleImmersive(zoomed))}
      tip={b.tip}
      status={status}
      overlay={
        <>
          <ReadingSettingsModal {...controls.settings} />
          <RoleSeatModal {...seatModal} />
        </>
      }
    />
  );
}
