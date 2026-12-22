import type { ImageSource } from 'expo-image';
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Image, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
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
import type { RolePdfExportErrorCode } from '../data/rolePdfExport';
import { parseNativeInkPageKey, readerInkPage } from '../utils/readerLayout';
import { playSfx } from '../utils/sfx';
import { useNativePencilHistory } from '../utils/useNativePencilHistory';
import type { FrameProps, V2Section } from '../v2/Frame';
import { useV2 } from '../v2/theme';
import { ReadingSettingsModal } from '../v2-pages/ReadingSettingsModal';
import { RoleSeatModal } from '../v2-pages/RoleSeatModal';
import { firstPageOf, spreadOf, type ContentBox } from '../v3/pageFlip';
import type { Tone } from '../v3/Reader';
import type { ReaderLeaf, ReaderPageProps } from '../v3/ReaderPage';
import type { Chapter, Note, PenColor } from '../v3/ReaderTools';
import { useTabletControls } from './useTabletControls';

function getReaderPageComponent(): React.ComponentType<ReaderPageProps> {
  // 延迟加载 ReaderPage，避免仅复用 useSessionFrame 的其他屏提前触发 Skia 模块加载。
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return (require('../v3/ReaderPage') as typeof import('../v3/ReaderPage')).ReaderPage;
}

export type ReaderBinding = {
  pageKind: 'role' | 'handbook' | 'truth';
  stage?: React.ReactNode;
  hideChrome?: boolean;
  displayPage: number;
  pageCount: number;
  cover: ImageSource | null;
  hasCover: boolean;
  pageAspectRatio?: number | null;
  opening?: boolean;
  meteorPage?: number | null;
  flashTick?: number;
  onNavigate: (page: number) => void;
  onUnseal: (page: number) => void;
  onUnsealStage?: () => void;
  onZoom?: (zoomed: boolean) => void;
  jumpOpen: boolean;
  onJump: (open: boolean) => void;
  penOpen: boolean;
  onPen: (open: boolean) => void;
  onSpread?: (active: boolean) => void;
  tip: string | null;
  dismiss: () => void;
};

export type PdfExportBinding = {
  visible: boolean;
  busy?: boolean;
  error?: string | null;
  errorCode?: RolePdfExportErrorCode | null;
  stage: 'pick' | 'generating' | 'done' | 'failed';
  totalPages: number;
  openedPages: number;
  progress: number;
  onClose: () => void;
  onShare: () => void;
  onExportAll: () => void;
  onExportOpenedWithNotes?: () => void;
  onRetry: () => void;
};

type ReaderActions = {
  pages: ReaderBinding;
  status?: React.ReactNode;
  openPdf: () => void;
  pdf: PdfExportBinding;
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

function toExpoImageSource(raw: ReturnType<typeof resolveImageSource>): ImageSource | null {
  if (!raw) return null;
  if (typeof raw === 'number') {
    return typeof Image?.resolveAssetSource === 'function' ? Image.resolveAssetSource(raw) ?? null : null;
  }
  return raw;
}

function toV3Tone(tone: string | undefined): Tone {
  if (tone === 'dark' || tone === 'night' || tone === 'nr') return 'night';
  if (tone === 'eye' || tone === 'soft') return tone;
  return 'orig';
}

function formatStrokePath(stroke: InkStroke): string | null {
  if (!stroke.points || stroke.points.length === 0) return null;
  const pts = stroke.points.filter((pt) => Number.isFinite(pt.x) && Number.isFinite(pt.y));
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

const ReaderInkSvg = React.memo(function ReaderInkSvg({
  notes,
  inkPage,
  showDraft = false,
}: {
  notes: ReaderNotes;
  inkPage: number;
  showDraft?: boolean;
}) {
  const subscribe = useCallback((listener: () => void) => {
    const u1 = notes.subscribe(listener);
    const u2 = showDraft && notes.subscribeDraft ? notes.subscribeDraft(listener) : undefined;
    return () => {
      u1?.();
      u2?.();
    };
  }, [notes, showDraft]);

  const snapshot = useCallback(() => {
    const committed = notes.committedStrokesFor?.(inkPage) ?? notes.strokesFor(inkPage);
    const draft = showDraft ? notes.draftFor?.(inkPage) ?? null : null;
    const erase = showDraft ? notes.erasePreviewFor?.(inkPage) ?? null : null;
    return `${committed.length}:${draft?.points.length ?? 0}:${erase?.length ?? -1}:${notes.revision ?? 0}`;
  }, [notes, inkPage, showDraft]);

  useSyncExternalStore(subscribe, snapshot, snapshot);

  const erasePreview = showDraft ? notes.erasePreviewFor?.(inkPage) ?? null : null;
  const committed = erasePreview ?? (notes.committedStrokesFor?.(inkPage) ?? notes.strokesFor(inkPage));
  const draft = showDraft && !erasePreview ? notes.draftFor?.(inkPage) ?? null : null;

  if (committed.length === 0 && !draft) return null;

  const renderStroke = (stroke: InkStroke, key: string) => {
    const d = formatStrokePath(stroke);
    if (!d) return null;
    const width = Number.isFinite(stroke.width) && stroke.width > 0 ? Math.max(0.4, stroke.width * 100) : 0.7;
    const isHl = stroke.tool === 'highlighter';
    return (
      <Path
        key={key}
        d={d}
        stroke={stroke.color}
        strokeWidth={isHl ? Math.max(width, 2.2) : width}
        strokeOpacity={isHl ? 0.34 : 1}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    );
  };

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width="100%" height="100%" viewBox="0 0 100 141.4" preserveAspectRatio="none">
        {committed.map((s, idx) => renderStroke(s, `c-${idx}`))}
        {draft ? renderStroke(draft, 'draft') : null}
      </Svg>
    </View>
  );
});

const ReaderInkCanvas = React.memo(function ReaderInkCanvas({
  notes,
  inkPage,
  allowWebMouse,
  allowFingerDrawing,
  onActive,
}: {
  notes: ReaderNotes;
  inkPage: number;
  allowWebMouse: boolean;
  allowFingerDrawing: boolean;
  onActive: () => void;
}) {
  const sizeRef = useRef({ w: 1, h: 1 });
  const handleLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 1 && height > 1) sizeRef.current = { w: width, h: height };
  }, []);

  const handleStart = useCallback((x: number, y: number) => {
    onActive();
    const { w, h } = sizeRef.current;
    if (notes.tool === 'eraser') {
      notes.eraseNear(inkPage, { x: x / w, y: y / h });
      return;
    }
    if (notes.tool === 'off') notes.selectTool('pen');
    notes.beginStroke(inkPage, x, y, w, h);
  }, [notes, inkPage, onActive]);

  const handleMove = useCallback((x: number, y: number) => {
    const { w, h } = sizeRef.current;
    if (notes.tool === 'eraser') {
      notes.eraseNear(inkPage, { x: x / w, y: y / h });
      return;
    }
    notes.extendStroke(x, y, w, h);
  }, [notes, inkPage]);

  const handleHold = useCallback(() => {
    if (notes.tool !== 'eraser') notes.straightenDraft();
  }, [notes]);

  const handleEnd = useCallback((straighten?: boolean) => {
    if (notes.tool === 'eraser') return;
    notes.endStroke(Boolean(straighten));
  }, [notes]);

  const handleCancel = useCallback(() => {
    if (notes.tool !== 'eraser') notes.cancelStroke();
  }, [notes]);

  return (
    <View style={StyleSheet.absoluteFill} onLayout={handleLayout}>
      <StylusInkOverlay
        allowWebMouse={allowWebMouse}
        allowFingerDrawing={allowFingerDrawing}
        onStrokeStart={handleStart}
        onStrokeMove={handleMove}
        onStrokeHold={handleHold}
        onStrokeEnd={handleEnd}
        onStrokeCancel={handleCancel}
      >
        <ReaderInkSvg notes={notes} inkPage={inkPage} showDraft />
      </StylusInkOverlay>
    </View>
  );
});

/** 只从本机现有身份生成局内框架。设备名单仍须电脑明确授予管理员。 */
export function useSessionFrame(justReconnected: boolean, onDevices: () => void) {
  const app = useAppState();
  const controls = useTabletControls();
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

/** 第三版读本接线层：把真实数据和命令接到 src/v3/ReaderPage.tsx 和 src/v3/Settings.tsx。 */
export function ReaderPort({ status, pages: b, justReconnected, onDevices, openPdf, pdf }: ReaderActions) {
  const app = useAppState();
  const { frame, seatModal, controls } = useSessionFrame(justReconnected, onDevices);
  const { w, h } = useV2();
  const notes = app.readerNotes;
  const personalBoard = app.personalBoard;
  const native = isNativePencilKitAvailable();

  const [localFingerWriting, setLocalFingerWriting] = useState(false);
  const fingerWriting = typeof app.fingerWriting === 'boolean' ? app.fingerWriting : localFingerWriting;
  const [captureBusy, setCaptureBusy] = useState(false);
  const [boardTip, setBoardTip] = useState<string | null>(null);
  const [lastInkNum, setLastInkNum] = useState<number | null>(null);

  useEffect(() => {
    if (!boardTip) return;
    const timer = setTimeout(() => setBoardTip(null), 2400);
    return () => clearTimeout(timer);
  }, [boardTip]);

  useEffect(() => {
    if (!app.sessionId || !app.myRoleId) return;
    if (typeof app.bindReaderNotes !== 'function') return;
    if (!notes?.isBound || (personalBoard && !personalBoard.isBound)) {
      void app.bindReaderNotes();
    }
  }, [app, notes, personalBoard, app.sessionId, app.myRoleId]);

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
    return () => {
      active = false;
    };
  }, [native, app.sessionId, app.myRoleId, app.pencilSessionKey, app.pencilRoleKey, b.jumpOpen, notes]);

  const isRole = b.pageKind === 'role';
  const paging = readerPaging(app, b.pageKind);
  const pageCount = Number.isFinite(b.pageCount) ? Math.max(0, Math.floor(b.pageCount)) : 0;
  const rawOpened = Number.isFinite(paging.opened) ? Math.max(0, Math.floor(paging.opened)) : 0;
  const opened = isRole ? Math.min(rawOpened, pageCount) : pageCount;

  const isPortrait = w < h;
  const prefTwo = app.readingLayout !== 'one' && app.readingLayout !== 'fit';
  const two = !isPortrait && prefTwo;
  const trim = app.trimMargins !== false;
  const tone = toV3Tone(app.paperTone);
  const swap = app.pageTurnMode === 'swap';
  const tapToFlip = Boolean(app.tapToFlip ?? app.flipMode === 'tap');

  const watchNotes = useCallback((listener: () => void) => notes.subscribe(listener), [notes]);
  const readNotes = useCallback(() => {
    const bookmarksKey = notes.bookmarkedPages ? [...notes.bookmarkedPages].sort((x, y) => x - y).join(',') : '';
    const annotatedKey = notes.annotatedPages ? [...notes.annotatedPages()].sort((x, y) => x - y).join(',') : '';
    const entriesKey = Array.isArray(notes.entries) ? notes.entries.map((e) => `${e.id}@${e.page}`).join(',') : '';
    const draft = typeof notes.draftText === 'string' ? notes.draftText : '';
    return [
      notes.revision ?? 0,
      notes.tool,
      notes.penColorKey,
      notes.penWidthRatio ?? 0.45,
      bookmarksKey,
      annotatedKey,
      entriesKey,
      draft,
    ].join(':');
  }, [notes]);
  useSyncExternalStore(watchNotes, readNotes, readNotes);

  const bookmarksKey = notes.bookmarkedPages ? [...notes.bookmarkedPages].sort((x, y) => x - y).join(',') : '';
  const annotatedSet = notes.annotatedPages?.() ?? new Set<number>();
  const annotatedKey = [...annotatedSet].sort((x, y) => x - y).join(',');

  // 正文框来自阅读清单，按 path 对应到页（仅角色本有）。
  const boxByPath = useMemo(() => {
    const map = new Map<string, ContentBox>();
    const items = app.readerManifest?.items ?? [];
    for (const item of items) {
      if (item.contentBox) map.set(item.path, item.contentBox);
    }
    return map;
  }, [app.readerManifest]);

  // 角色本每页文字来自 app.book 各段的 sourcePageNumber，只给拆开的页。
  const textBySourcePage = useMemo(() => {
    const map = new Map<number, string>();
    const chapters = app.book?.chapters ?? [];
    for (const ch of chapters) {
      for (const blk of ch.blocks) {
        const sp = blk.sourcePageNumber;
        if (typeof sp !== 'number' || !Number.isFinite(sp) || sp < 1) continue;
        const txt = blk.text?.trim();
        if (!txt) continue;
        const prev = map.get(sp);
        map.set(sp, prev ? `${prev}\n${txt}` : txt);
      }
    }
    return map;
  }, [app.book]);

  // leaves 用 useMemo 稳住：翻页时只换 index，不重建 leaves，不让每一页都重新渲染。
  const { api, online, readerAuthorizationPending, networkImageVersion, handbookImagePageCount, handbookErrata } = app;
  const cacheReady = app.readerCache?.ready ?? 0;
  const leaves = useMemo<readonly ReaderLeaf[]>(() => {
    void cacheReady;
    const out: ReaderLeaf[] = [];
    if (b.hasCover) {
      out.push({ num: 0, source: b.cover });
    }
    for (let n = 1; n <= pageCount; n++) {
      if (b.pageKind === 'handbook' && n > handbookImagePageCount) {
        const err = handbookErrata[n - handbookImagePageCount - 1];
        if (err) {
          out.push({ num: n, source: null, errata: { title: err.title, text: err.text } });
          continue;
        }
      }
      const isOpened = !isRole || n <= opened;
      if (!isOpened) {
        // 没拆的页 source 传 null，不发取图请求，不传 text。
        out.push({ num: n, source: null });
        continue;
      }
      const sourceNum = paging.sourcePage(n);
      const available = typeof app.pageAvailable === 'function' ? app.pageAvailable(sourceNum, b.pageKind) : true;
      const source = available
        ? toExpoImageSource(resolveImageSource(pageImageSource(app, b.pageKind, sourceNum)))
        : null;
      const pageInkKey = readerInkPage(b.pageKind, sourceNum);
      const box = isRole ? (boxByPath.get(`/tablet/role/source/${sourceNum}`) ?? null) : null;
      const text = isRole ? textBySourcePage.get(sourceNum) : undefined;
      out.push({
        num: n,
        source,
        box,
        text,
        missing: !available,
        bookmarked: Boolean(notes.isBookmarked?.(pageInkKey)),
        annotated: annotatedSet.has(pageInkKey),
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    b.hasCover,
    b.cover,
    b.pageCount,
    b.pageKind,
    isRole,
    opened,
    api,
    online,
    readerAuthorizationPending,
    networkImageVersion,
    cacheReady,
    handbookImagePageCount,
    handbookErrata,
    boxByPath,
    textBySourcePage,
    bookmarksKey,
    annotatedKey,
  ]);

  const coverShift = b.hasCover ? 1 : 0;
  const currentIndex = leaves.length === 0
    ? 0
    : b.hasCover && b.displayPage === 0
      ? 0
      : Math.max(0, Math.min(leaves.length - 1, b.displayPage - 1 + coverShift));

  const onIndex = useCallback((nextIndex: number) => {
    const leaf = leaves[nextIndex];
    if (leaf) b.onNavigate(leaf.num);
  }, [leaves, b]);

  // 当前摊开的一两页里，确定撤销/重做/清空针对哪一页。
  const spreadFirst = firstPageOf(spreadOf(currentIndex, two), two);
  const visibleNums = useMemo(() => {
    const idxs = two ? (spreadFirst === 0 ? [0] : [spreadFirst, spreadFirst + 1]) : [currentIndex];
    return idxs
      .map((i) => leaves[i]?.num)
      .filter((n): n is number => typeof n === 'number' && n > 0 && (!isRole || n <= opened));
  }, [two, spreadFirst, currentIndex, leaves, isRole, opened]);

  const activeInkNum = useMemo(() => {
    if (lastInkNum !== null && visibleNums.includes(lastInkNum)) return lastInkNum;
    const withInk = visibleNums.find((n) => {
      const k = readerInkPage(b.pageKind, paging.sourcePage(n));
      return notes.strokesFor(k).length > 0 || annotatedSet.has(k);
    });
    return withInk ?? visibleNums[0] ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastInkNum, visibleNums, b.pageKind, paging, notes, annotatedKey]);

  const activeSourcePage = activeInkNum !== null ? paging.sourcePage(activeInkNum) : 1;
  const activeInkKey = activeInkNum !== null ? readerInkPage(b.pageKind, activeSourcePage) : -1;
  const activeNativeKey = `${b.pageKind}_${activeSourcePage}`;
  const activeWritable =
    activeInkNum !== null &&
    activeInkNum > 0 &&
    activeInkNum <= opened &&
    (typeof app.pageAvailable === 'function' ? app.pageAvailable(activeSourcePage, b.pageKind) : true);

  const { history: nativeHistory, refresh: refreshNativeHistory } = useNativePencilHistory(
    native && activeWritable,
    app.pencilSessionKey,
    app.pencilRoleKey,
    activeNativeKey,
  );

  const canUndo = activeWritable && (native ? nativeHistory.canUndo || notes.canUndo(activeInkKey) : notes.canUndo(activeInkKey));
  const canRedo = activeWritable && (native ? nativeHistory.canRedo || notes.canRedo(activeInkKey) : notes.canRedo(activeInkKey));
  const activeHasInk = activeWritable && (notes.strokesFor(activeInkKey).length > 0 || (native && annotatedSet.has(activeInkKey)));

  const handleUndo = useCallback(() => {
    if (!activeWritable || activeInkKey < 0) return;
    if (native) void PencilKitBridge.undo?.(activeNativeKey)?.then(() => refreshNativeHistory());
    if (notes.canUndo(activeInkKey)) notes.undoStroke(activeInkKey);
  }, [activeWritable, activeInkKey, activeNativeKey, native, notes, refreshNativeHistory]);

  const handleRedo = useCallback(() => {
    if (!activeWritable || activeInkKey < 0) return;
    if (native) void PencilKitBridge.redo?.(activeNativeKey)?.then(() => refreshNativeHistory());
    if (notes.canRedo(activeInkKey)) notes.redoStroke(activeInkKey);
  }, [activeWritable, activeInkKey, activeNativeKey, native, notes, refreshNativeHistory]);

  const handleClear = useCallback(() => {
    if (!activeWritable || activeInkKey < 0) return;
    notes.clearPageStrokes(activeInkKey);
    if (native) {
      void PencilKitBridge.clearPage(app.pencilSessionKey, app.pencilRoleKey, activeNativeKey)?.then(() => refreshNativeHistory());
    }
  }, [activeWritable, activeInkKey, activeNativeKey, app.pencilSessionKey, app.pencilRoleKey, native, notes, refreshNativeHistory]);

  const penOn = native ? app.pencilToolPickerVisible : b.penOpen;
  const handleTogglePen = useCallback(() => {
    const next = !penOn;
    if (native) {
      app.setPencilToolPickerVisible(next);
    } else {
      b.onPen(next);
      if (next && notes.tool === 'off') notes.selectTool('pen');
      if (!next) notes.selectTool('off');
    }
  }, [app, b, native, notes, penOn]);

  const handleFinger = useCallback((next: boolean) => {
    setLocalFingerWriting(next);
    app.setFingerWriting?.(next);
    if (next && notes.tool === 'off') notes.selectTool('pen');
  }, [app, notes]);

  // 笔迹层：still 画已写矢量/只读原生层；canvas 挂透明可写层，两页同时在、各记各的页。
  const renderStillInk = useCallback((num: number) => {
    const srcNum = paging.sourcePage(num);
    const pageInkKey = readerInkPage(b.pageKind, srcNum);
    if (native) {
      return (
        <NativePencilCanvas
          transparent
          interactive={false}
          zoomEnabled={false}
          sessionKey={app.pencilSessionKey}
          roleId={app.pencilRoleKey}
          pageKey={`${b.pageKind}_${srcNum}`}
          nightMode={app.night}
        />
      );
    }
    return <ReaderInkSvg notes={notes} inkPage={pageInkKey} />;
  }, [app.night, app.pencilRoleKey, app.pencilSessionKey, b.pageKind, native, notes, paging]);

  const renderCanvasInk = useCallback((num: number, zoomed: boolean) => {
    const srcNum = paging.sourcePage(num);
    const pageInkKey = readerInkPage(b.pageKind, srcNum);
    const nativeKey = `${b.pageKind}_${srcNum}`;
    const allowFinger = fingerWriting && (zoomed || penOn);
    if (native) {
      return (
        <NativePencilCanvas
          transparent
          interactive
          zoomEnabled={false}
          showToolPicker={app.pencilToolPickerVisible}
          allowFingerDrawing={allowFinger}
          sessionKey={app.pencilSessionKey}
          roleId={app.pencilRoleKey}
          pageKey={nativeKey}
          inkNotes={notes}
          inkPage={pageInkKey}
          nightMode={app.night}
          onPencilTouch={() => setLastInkNum(num)}
          onDrawingPresenceChanged={() => {
            setLastInkNum(num);
            refreshNativeHistory();
          }}
        />
      );
    }
    return (
      <ReaderInkCanvas
        notes={notes}
        inkPage={pageInkKey}
        allowWebMouse={penOn}
        allowFingerDrawing={allowFinger}
        onActive={() => setLastInkNum(num)}
      />
    );
  }, [app.night, app.pencilRoleKey, app.pencilSessionKey, app.pencilToolPickerVisible, b.pageKind, fingerWriting, native, notes, paging, penOn, refreshNativeHistory]);

  const ink = useMemo(() => ({ still: renderStillInk, canvas: renderCanvasInk }), [renderStillInk, renderCanvasInk]);

  // 便签和收藏：把 inkKey 映射回当前读本的展示页码。
  const inkKeyToDisplayPage = useMemo(() => {
    const map = new Map<number, number>();
    for (let n = 1; n <= opened; n++) {
      map.set(readerInkPage(b.pageKind, paging.sourcePage(n)), n);
    }
    return map;
  }, [b.pageKind, opened, paging]);

  const noteItems: readonly Note[] = Array.isArray(notes.entries)
    ? notes.entries.flatMap((entry) => {
        const num = inkKeyToDisplayPage.get(entry.page);
        if (num === undefined) return [];
        return [{ id: entry.id, num, text: entry.text, phase: entry.phaseTitle }];
      })
    : [];
  const noteDraft = typeof notes.draftText === 'string' ? notes.draftText : '';

  const handleToggleBookmark = useCallback((num: number) => {
    if (num <= 0 || num > opened) return;
    notes.toggleBookmark?.(readerInkPage(b.pageKind, paging.sourcePage(num)));
  }, [b.pageKind, notes, opened, paging]);

  const handleAddNote = useCallback((text: string, num: number) => {
    const trimmed = text.trim();
    if (!trimmed || num <= 0 || num > opened) return;
    notes.addText?.(trimmed, readerInkPage(b.pageKind, paging.sourcePage(num)), app.ui?.phaseTitle ?? null);
    notes.setDraftText?.('');
  }, [app.ui?.phaseTitle, b.pageKind, notes, opened, paging]);

  const handleRemoveNote = useCallback((id: string) => {
    notes.removeEntry?.(id);
  }, [notes]);

  const handleCaptureAction = useCallback(async (key: string, num: number, rect: ContentBox): Promise<boolean> => {
    if (captureBusy || !isRole || num <= 0 || num > opened) return false;
    setCaptureBusy(true);
    try {
      await executeReaderCaptureAction(app, {
        action: key as ReaderCaptureAction,
        cropRect: rect,
        displayPage: num,
        sourcePage: paging.sourcePage(num),
        onTip: setBoardTip,
      });
      return true;
    } finally {
      setCaptureBusy(false);
    }
  }, [app, captureBusy, isRole, opened, paging]);

  // 目录：角色本按章节（缺省按阶段）；手册/真相目前无独立目录。
  const chapters = useMemo<readonly Chapter[]>(() => {
    if (!isRole) return [];
    const list: Chapter[] = [];
    const bookChapters = app.book?.chapters ?? [];
    for (let i = 0; i < bookChapters.length; i++) {
      const ch = bookChapters[i]!;
      const pageNums = ch.blocks
        .map((blk) => blk.sourcePageNumber)
        .filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 1);
      const startPage = pageNums.length > 0 ? Math.min(...pageNums) : Math.min(Math.max(1, b.pageCount), i + 1);
      list.push({
        title: ch.title.trim() || `第 ${i + 1} 章`,
        startPage: Math.min(Math.max(1, b.pageCount), Math.max(1, startPage)),
      });
    }
    if (list.length === 0 && app.readingStages?.stages?.length) {
      for (const st of app.readingStages.stages) {
        list.push({
          title: st.label.trim() || `阶段 ${st.stageIndex + 1}`,
          startPage: Math.min(Math.max(1, b.pageCount), Math.max(1, st.startPage)),
        });
      }
    }
    return list;
  }, [app.book, app.readingStages, b.pageCount, isRole]);

  // 停读点：已完成或没有停读时传 null，绝不越过。
  const stageInfo = isRole ? app.currentStageUnsealInfo : null;
  const stop = stageInfo && !stageInfo.completed && stageInfo.displayEndPage > opened && b.onUnsealStage
    ? { num: Math.min(b.pageCount, stageInfo.displayEndPage), onOpenAll: b.onUnsealStage }
    : null;

  const penColor: PenColor = notes.penColorKey === 'warn' ? 'red' : notes.penColorKey;
  const penKind = notes.tool === 'eraser' ? 'rub' : notes.tool === 'highlighter' ? 'hl' : 'pen';
  const exportTotal = Math.max(app.rolePageCount, b.pageCount, pdf.totalPages);

  const ReaderPageComp = getReaderPageComponent();
  return (
    <ReaderPageComp
      kind={isRole ? 'role' : b.pageKind === 'truth' ? 'truth' : 'manual'}
      frame={frame}
      leaves={leaves}
      ratio={b.pageAspectRatio ?? DEFAULT_PAGE_ASPECT}
      index={currentIndex}
      onIndex={onIndex}
      opened={isRole ? opened : undefined}
      onOpen={isRole ? b.onUnseal : undefined}
      stop={stop}
      opening={b.opening}
      meteorPage={isRole ? (b.meteorPage ?? null) : null}
      two={two}
      trim={trim}
      tone={tone}
      swap={swap}
      tapToFlip={tapToFlip}
      ink={ink}
      pen={{
        on: penOn,
        onToggle: handleTogglePen,
        system: native,
        kind: penKind,
        onKind: (k) => notes.selectTool(k === 'rub' ? 'eraser' : k === 'hl' ? 'highlighter' : 'pen'),
        color: penColor,
        onColor: (c) => notes.setPenColorKey(c === 'red' ? 'warn' : c),
        width: notes.penWidthRatio ?? 0.45,
        onWidth: (ratio) => notes.setPenWidthRatio?.(ratio),
        undo: canUndo ? handleUndo : undefined,
        redo: canRedo ? handleRedo : undefined,
        clear: activeHasInk && activeInkNum !== null ? { num: activeInkNum, onClear: handleClear } : null,
        finger: fingerWriting,
        onFinger: handleFinger,
      }}
      jump={{ open: b.jumpOpen, onOpen: b.onJump }}
      chapters={chapters}
      onBookmark={handleToggleBookmark}
      notes={{
        notes: noteItems,
        num: activeInkNum,
        draft: noteDraft,
        onDraft: (text) => notes.setDraftText?.(text),
        onAdd: handleAddNote,
        onRemove: handleRemoveNote,
      }}
      flash={b.flashTick && b.flashTick > 0 && b.displayPage > 0 ? { num: b.displayPage, tick: b.flashTick } : null}
      capture={isRole ? { busy: captureBusy, actions: CAPTURE_ACTIONS, onAction: handleCaptureAction } : null}
      exporting={isRole ? {
        visible: pdf.visible,
        onOpen: openPdf,
        onClose: pdf.onClose,
        stage: pdf.error ? 'failed' : pdf.stage,
        cover: b.cover,
        roleName: frame.seat.name,
        total: exportTotal,
        opened: pdf.openedPages,
        progress: pdf.progress,
        error: pdf.error,
        nativeOnly: pdf.errorCode === 'NATIVE_ONLY',
        busy: pdf.busy,
        onExport: (withInk) => {
          if (withInk && pdf.onExportOpenedWithNotes) pdf.onExportOpenedWithNotes();
          else pdf.onExportAll();
        },
        onShare: pdf.onShare,
        onRetry: pdf.stage === 'done' ? pdf.onShare : pdf.onRetry,
      } : null}
      onZoom={b.onZoom}
      tip={boardTip ?? b.tip}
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
