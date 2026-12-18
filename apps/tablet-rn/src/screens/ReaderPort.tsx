import React, { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Image, ScrollView, StyleSheet } from 'react-native';
import type { ImageSource } from 'expo-image';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import { pageImageSource, seatImageSource } from '../data/pageImages';
import { isNativePencilKitAvailable, PencilKitBridge } from '../data/nativeBridge';
import { validateSourceJumpBack, type BoardStrokePoint } from '../data/personalBoardStore';
import { captureReaderPageRegion } from '../data/readerCapture';
import type { NotebookCropRect, NotebookEntry } from '../data/readerNotes';
import { readerPaging } from '../data/readerPaging';
import type { ReaderCaptureAction } from '../components/ReaderCaptureOverlay';
import { computeReaderStageLayout, parseNativeInkPageKey, readerInkPage } from '../utils/readerLayout';
import { useNativePencilHistory } from '../utils/useNativePencilHistory';
import { dur } from '../theme/design';
import { playSfx } from '../utils/sfx';
import { useV2 } from '../v2/theme';
import type { FrameProps, V2Section } from '../v2/Frame';
import { ReaderView, type ReaderNoteEntry, type ReaderPageItem } from '../v2-pages/ReaderView';
import type { PdfExportModalProps } from '../v2-pages/PdfExportModal';
import { PEN_COLORS, type InkStroke } from '../v2-pages/PenToolbar';
import { useTabletControls } from './useTabletControls';

export type ReaderBinding = {
  pageKind: 'role' | 'handbook' | 'truth';
  stage: React.ReactNode;
  hideChrome?: boolean;
  displayPage: number;
  pageCount: number;
  cover: ImageSource | null;
  hasCover: boolean;
  pageAspectRatio?: number | null;
  onNavigate: (page: number) => void;
  onUnseal: (page: number) => void;
  jumpOpen: boolean;
  onJump: (open: boolean) => void;
  penOpen: boolean;
  onPen: (open: boolean) => void;
  onSpread: (active: boolean) => void;
  tip: string | null;
  dismiss: () => void;
};
type ReaderActions = {
  pages: ReaderBinding;
  status?: React.ReactNode;
  openPdf: () => void;
  pdf: Omit<PdfExportModalProps, 'roleName' | 'coverSource'>;
  justReconnected: boolean;
  onDevices: () => void;
};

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
  // 头像按内容命名。仅复用本局本座同一凭据的请求描述，避免每次轮询/退场又请求旧座图片。
  const { api, readerAuthorizationPending, networkImageVersion, taskIdentityEpoch, online } = app;
  const face = role?.seatImage && app.catalog.roles.every(r => !!r.seatImage) ? role.seatImage : null;
  const avatar = React.useMemo(() => face && !readerAuthorizationPending
    ? seatImageSource(api, face) ?? null : null,
    [api, face, readerAuthorizationPending, networkImageVersion, taskIdentityEpoch, online]);
  const hasManual = app.handbookPageCount > 0 || (app.truthUnlocked && app.truthPageCount > 0);
  const availableSections: V2Section[] = hasManual
    ? ['book', 'cards', 'manual', 'talk', 'whisper']
    : ['book', 'cards', 'talk', 'whisper'];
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
    network: !app.online ? 'offline' : justReconnected ? 'back'
      : app.connectionHealth === 'suspected' ? 'reconnecting' : 'online',
    onReconnect: () => { playSfx('tap'); void app.refreshNow(); },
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

/** 保留原生手势、离线条和墨迹画布。第二版只接管外框、页码、跳页、工具和弹窗。 */
export function ReaderPort({ status, pages: b, justReconnected, onDevices, openPdf, pdf }: ReaderActions) {
  const app = useAppState();
  const { frame, seatModal, controls } = useSessionFrame(justReconnected, onDevices);
  const { h, w, s, dt, db, dl, dr } = useV2();
  const notes = app.readerNotes;
  const personalBoard = app.personalBoard;
  const appClipboard = app.appClipboard;
  const native = isNativePencilKitAvailable();
  const [fingerWriting, setFingerWriting] = useState(false);
  const [stageUnsealBusy, setStageUnsealBusy] = useState(false);
  const [captureBusy, setCaptureBusy] = useState(false);
  const [boardTip, setBoardTip] = useState<string | null>(null);
  const watchBoard = useCallback((listener: () => void) => {
    const u1 = personalBoard?.subscribe?.(listener);
    const u2 = appClipboard?.subscribe?.(listener);
    const u3 = notes?.subscribe?.(listener);
    return () => {
      u1?.();
      u2?.();
      u3?.();
    };
  }, [personalBoard, appClipboard, notes]);
  const readBoard = useCallback(() => {
    if (!personalBoard || !appClipboard) return 'none';
    return [
      notes.entries.length,
      notes.entries[0]?.id ?? '',
      notes.entries[0]?.text ?? '',
      personalBoard.strokes.length,
      personalBoard.canUndo ? 1 : 0,
      personalBoard.canRedo ? 1 : 0,
      appClipboard.hasItem(app.boardIsolationScope) ? 1 : 0,
    ].join(':');
  }, [notes, personalBoard, appClipboard, app.boardIsolationScope]);
  useSyncExternalStore(watchBoard, readBoard, readBoard);
  useEffect(() => {
    if (!personalBoard || !app.sessionId || !app.myRoleId) return;
    if (!notes.isBound) {
      void notes.bind?.(app.sessionId, app.myRoleId);
    }
    if (!personalBoard.isBound) {
      void personalBoard.bind?.(app.sessionId, app.myRoleId, app.boardIsolationScope?.generation ?? null);
    }
  }, [notes, personalBoard, app.sessionId, app.myRoleId, app.boardIsolationScope]);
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
  const onToggleFingerWriting = useCallback(() => {
    const next = !fingerWriting;
    setFingerWriting(next);
    if (next && notes.tool === 'off') notes.selectTool('pen');
  }, [fingerWriting, notes]);
  const isRole = b.pageKind === 'role';
  const page = b.displayPage;
  const paging = readerPaging(app, b.pageKind);
  const opened = isRole ? Math.min(paging.opened, b.pageCount) : b.pageCount;
  const writable = page > 0 && page <= opened && app.pageAvailable(paging.sourcePage(page), b.pageKind);
  const key = b.pageKind + '_' + paging.sourcePage(page);
  const inkPage = readerInkPage(b.pageKind, paging.sourcePage(page));
  const { history: nativeHistory, refresh: refreshNativeHistory } = useNativePencilHistory(
    native && writable,
    app.pencilSessionKey,
    app.pencilRoleKey,
    key,
  );
  const watchNotes = useCallback((listener: () => void) => notes.subscribe(listener), [notes]);
  const readNotes = useCallback(() => {
    const bookmarksKey = notes.bookmarkedPages ? [...notes.bookmarkedPages].sort((a, b) => a - b).join(',') : '';
    const annotatedKey = notes.annotatedPages ? [...notes.annotatedPages()].sort((a, b) => a - b).join(',') : '';
    const entriesKey = Array.isArray(notes.entries) ? notes.entries.map(e => `${e.id}@${e.page}`).join(',') : '';
    const draft = typeof notes.draftText === 'string' ? notes.draftText : '';
    return [
      notes.tool,
      notes.penColorKey,
      notes.penWidthRatio ?? 0.45,
      notes.canUndo(inkPage),
      notes.canRedo(inkPage),
      notes.strokesFor(inkPage).length,
      bookmarksKey,
      annotatedKey,
      entriesKey,
      draft,
    ].join(':');
  }, [notes, inkPage]);
  useSyncExternalStore(watchNotes, readNotes, readNotes);
  const annotatedSet = notes.annotatedPages?.() ?? new Set<number>();
  const inkKeyToDisplayPage = new Map<number, number>();
  const pages: ReaderPageItem[] = [];
  if (b.hasCover) pages.push({ index: 0, pageNum: 0, isCover: true, source: b.cover });
  for (let n = 1; n <= b.pageCount; n++) {
    // 绝不给未拆正文生成图片请求；离线必须走已授权且已缓存的本座页。
    // 当前页与相邻页、以及跳页网格都应保留可渲染图源（含本地打包资源），避免退化为空白页。
    const sourceNum = paging.sourcePage(n);
    const available = app.pageAvailable(sourceNum, b.pageKind);
    const isOpened = n <= opened;
    const pageInkKey = readerInkPage(b.pageKind, sourceNum);
    if (isOpened) inkKeyToDisplayPage.set(pageInkKey, n);
    const shouldResolve = available && isOpened && (b.jumpOpen || Math.abs(n - page) <= 2);
    const raw = shouldResolve ? resolveImageSource(pageImageSource(app, b.pageKind, sourceNum)) : null;
    const resolved: ImageSource | null =
      typeof raw === 'number'
        ? (typeof Image?.resolveAssetSource === 'function' ? Image.resolveAssetSource(raw) ?? null : null)
        : raw;
    pages.push({
      index: pages.length,
      pageNum: n,
      source: resolved,
      offlineMissing: !available,
      bookmarked: isOpened ? Boolean(notes.isBookmarked?.(pageInkKey)) : false,
      annotated: isOpened ? annotatedSet.has(pageInkKey) : false,
    });
  }
  const noteEntries: ReaderNoteEntry[] = Array.isArray(notes.entries)
    ? notes.entries.flatMap((entry) => {
        const displayNum = inkKeyToDisplayPage.get(entry.page);
        if (displayNum === undefined) return [];
        return [{
          id: entry.id,
          pageNum: displayNum,
          text: entry.text,
          createdAt: entry.createdAt,
          phaseTitle: entry.phaseTitle,
        }];
      })
    : [];
  const noteDraft = typeof notes.draftText === 'string' ? notes.draftText : '';
  const handleToggleBookmark = useCallback((pageNum: number) => {
    if (pageNum <= 0 || pageNum > opened) return;
    const targetInkPage = readerInkPage(b.pageKind, paging.sourcePage(pageNum));
    notes.toggleBookmark?.(targetInkPage);
  }, [b.pageKind, notes, opened, paging]);
  const handleAddNote = useCallback((text: string, pageNum: number) => {
    const trimmed = text.trim();
    if (!trimmed || pageNum <= 0 || pageNum > opened) return;
    const targetInkPage = readerInkPage(b.pageKind, paging.sourcePage(pageNum));
    notes.addText?.(trimmed, targetInkPage, app.ui?.phaseTitle ?? null);
    notes.setDraftText?.('');
  }, [app.ui?.phaseTitle, b.pageKind, notes, opened, paging]);
  const handleChangeNoteDraft = useCallback((text: string) => {
    notes.setDraftText?.(text);
  }, [notes]);
  const handleRemoveNote = useCallback((id: string) => {
    notes.removeEntry?.(id);
  }, [notes]);
  const handleJumpToSource = useCallback((entry: NotebookEntry) => {
    const validation = validateSourceJumpBack({
      entry,
      currentRoleId: app.myRoleId ?? app.catalog.mine ?? null,
      openedPages: opened,
      totalPages: b.pageCount,
    });
    if (!validation.allowed) {
      setBoardTip(validation.message ?? '当前无法跳转到该出处');
      return;
    }
    b.onNavigate(entry.page);
  }, [app.myRoleId, app.catalog.mine, opened, b]);

  const handleCaptureAction = useCallback(async (
    action: ReaderCaptureAction,
    cropRect: NotebookCropRect,
    pageNum: number,
  ) => {
    if (captureBusy || !isRole || pageNum <= 0 || pageNum > opened) return;
    setCaptureBusy(true);
    try {
      const sourceNum = paging.sourcePage(pageNum);
      const rawSrc = resolveImageSource(pageImageSource(app, 'role', sourceNum));
      const imageUri =
        typeof rawSrc === 'object' && rawSrc !== null && 'uri' in rawSrc && typeof rawSrc.uri === 'string'
          ? rawSrc.uri
          : null;
      const targetInkPage = readerInkPage('role', sourceNum);
      const captured = await captureReaderPageRegion({
        sessionKey: app.pencilSessionKey,
        roleKey: app.pencilRoleKey,
        sourcePage: sourceNum,
        displayPage: pageNum,
        imageUri,
        strokes: notes.committedStrokesFor(targetInkPage),
        cropRect,
        maxDimension: 480,
      });
      const scope = app.boardIsolationScope;
      const roleId = app.myRoleId ?? app.catalog.mine ?? null;

      if (action === 'copy') {
        app.appClipboard.write(scope, {
          kind: 'reader-capture',
          imageDataUri: captured.imageDataUri,
          sourcePage: pageNum,
          sourceRoleId: roleId,
          sourceLabel: captured.sourceLabel,
          cropRect: captured.cropRect,
          width: captured.width,
          height: captured.height,
        });
        setBoardTip('已复制到应用内剪贴板');
      } else if (action === 'paste-mine') {
        app.personalBoard.pasteSticker({
          page: pageNum,
          imageDataUri: captured.imageDataUri,
          cropRect: captured.cropRect,
          sourceRoleId: roleId,
          sourceLabel: captured.sourceLabel,
          phaseTitle: app.ui?.phaseTitle ?? null,
          width: Math.min(320, Math.max(160, captured.width)),
          height: Math.min(200, Math.max(96, captured.height)),
        });
        if (!app.personalBoardOpen) {
          app.setPersonalBoardOpen(true);
        } else {
          setBoardTip('已贴到个人黑板');
        }
      } else if (action === 'paste-shared') {
        app.sharedBoardQueue.enqueue(scope, {
          kind: 'reader-capture',
          imageDataUri: captured.imageDataUri,
          sourcePage: pageNum,
          sourceRoleId: roleId,
          sourceLabel: captured.sourceLabel,
          cropRect: captured.cropRect,
          width: captured.width,
          height: captured.height,
        });
        setBoardTip('已贴到共享黑板');
      } else if (action === 'ask-host') {
        app.prefillComposer({
          target: 'talk',
          mentionHost: true,
          quote: {
            speakerName: '',
            text: `${captured.sourceLabel} 截取片段`,
          },
        });
        app.select('talk');
      } else if (action === 'note') {
        notes.addCaptureNote({
          page: pageNum,
          imageDataUri: captured.imageDataUri,
          cropRect: captured.cropRect,
          sourceRoleId: roleId,
          sourceLabel: captured.sourceLabel,
          phaseTitle: app.ui?.phaseTitle ?? null,
        });
        setBoardTip('已记入笔记');
      }
    } finally {
      setCaptureBusy(false);
    }
  }, [app, captureBusy, isRole, notes, opened, paging]);

  const handlePasteFromClipboard = useCallback((x?: number, y?: number) => {
    const item = app.appClipboard.read(app.boardIsolationScope);
    if (!item) {
      setBoardTip('剪贴板暂无可粘贴内容');
      return;
    }
    if (item.imageDataUri) {
      app.personalBoard.pasteSticker({
        page: item.sourcePage,
        imageDataUri: item.imageDataUri,
        cropRect: item.cropRect ?? null,
        sourceRoleId: item.sourceRoleId,
        sourceLabel: item.sourceLabel,
        phaseTitle: app.ui?.phaseTitle ?? null,
        x,
        y,
        width: item.width ? Math.min(320, Math.max(160, item.width)) : 300,
        height: item.height ? Math.min(200, Math.max(96, item.height)) : 148,
      });
    } else if (item.text) {
      app.personalBoard.addTextBox({
        text: item.text,
        page: item.sourcePage,
        phaseTitle: app.ui?.phaseTitle ?? null,
        x,
        y,
      });
    }
  }, [app]);
  const layout = controls.settings.layout;
  const onLayout = (next: typeof layout) => {
    controls.settings.onChangeLayout(next);
    b.onSpread(next === 'two');
  };
  const tool = notes.tool;
  const shade = PEN_COLORS.find(n => n.id === (notes.penColorKey === 'warn' ? 'red' : notes.penColorKey));
  const pen = (open: boolean) => {
    if (native) app.setPencilToolPickerVisible(open);
    else {
      b.onPen(open);
      if (open && tool === 'off') notes.selectTool('pen');
      if (!open) notes.selectTool('off');
    }
  };
  const inkKey = (isRole ? 'role' : b.pageKind === 'truth' ? 'truth' : 'manual') + '-' + page;
  const ink: InkStroke[] = writable ? notes.strokesFor(inkPage).map((stroke, n) => ({
    id: key + ':' + n, color: stroke.color, highlighter: stroke.tool === 'highlighter',
    width: Number.isFinite(stroke.width) && stroke.width > 0 ? stroke.width * 100 : undefined,
    points: stroke.points.map(p => [p.x * 100, p.y * 141.4]),
  })) : [];
  const canUndo = writable && (native ? nativeHistory.canUndo || notes.canUndo(inkPage) : notes.canUndo(inkPage));
  const canRedo = writable && (native ? nativeHistory.canRedo || notes.canRedo(inkPage) : notes.canRedo(inkPage));
  const hideChrome = Boolean(b.hideChrome);
  const stageInfo = isRole ? app.currentStageUnsealInfo : null;
  const stageLayout = computeReaderStageLayout({
    width: w,
    height: h,
    dt,
    db,
    dl,
    dr,
    layout,
    penBarOpen: !hideChrome && !native && b.penOpen,
    hasStageUnsealBar: !hideChrome && Boolean(stageInfo),
    scale: s,
    pageAspectRatio: b.pageAspectRatio,
  });
  const stage = layout === 'fit'
    ? <ScrollView key={key} testID="reader-fit" scrollEnabled={!hideChrome}
        style={[StyleSheet.absoluteFill, hideChrome ? null : { top: stageLayout.stageTop, bottom: stageLayout.stageBottomReserve }]}
        contentContainerStyle={hideChrome ? { flex: 1 } : { height: Math.max(stageLayout.fitHeight, stageLayout.fitViewHeight) }} showsVerticalScrollIndicator={false}>
        {b.stage}
      </ScrollView>
    : b.stage;
  const handleUnsealStage = useCallback(async () => {
    if (stageUnsealBusy || !stageInfo || stageInfo.completed) return;
    setStageUnsealBusy(true);
    try {
      playSfx('tap');
      await app.openCurrentStage();
    } finally {
      setStageUnsealBusy(false);
    }
  }, [app, stageInfo, stageUnsealBusy]);
  const stageUnseal = stageInfo
    ? {
        stageLabel: stageInfo.label,
        displayEndPage: stageInfo.displayEndPage,
        completed: stageInfo.completed,
        hasNextStage: stageInfo.hasNextStage,
        busy: stageUnsealBusy,
        onUnsealStage: () => { void handleUnsealStage(); },
      }
    : null;
  return (
    <ReaderView section={isRole ? 'book' : 'manual'} frame={frame} stageSlot={stage} statusSlot={status} hideChrome={hideChrome}
      pages={pages} displayTotalPages={b.pageCount} currentIndex={Math.max(0, page - (b.hasCover ? 0 : 1))}
      onChangeIndex={i => { if (pages[i]) b.onNavigate(pages[i].pageNum); }}
      openedPages={opened} unsealHoldMs={dur('sK.holdUnseal')} onUnsealPage={b.onUnseal}
      stageUnseal={stageUnseal}
      hasTruth={app.truthUnlocked && app.truthPageCount > 0} manualTab={b.pageKind === 'truth' ? 'truth' : 'manual'}
      onChangeManualTab={tab => { playSfx('tap'); app.setViewingTruthInHandbook(tab === 'truth'); }}
      layout={layout} onChangeLayout={onLayout} paperTone={controls.settings.paperTone} flipMode={controls.settings.flipMode}
      strokesByKey={{ [inkKey]: ink }} penTool={tool === 'eraser' ? 'rub' : tool === 'highlighter' ? 'hl' : 'pen'}
      penColor={shade?.color ?? PEN_COLORS[0]!.color}
      penWidthRatio={notes.penWidthRatio ?? 0.45}
      penBarOpen={!native && b.penOpen}
      penActive={native ? app.pencilToolPickerVisible : b.penOpen}
      fingerWriting={fingerWriting}
      canUndo={canUndo} canRedo={canRedo}
      onTogglePenBar={() => pen(native ? !app.pencilToolPickerVisible : !b.penOpen)}
      onToggleFingerWriting={onToggleFingerWriting}
      onChangePenTool={t => notes.selectTool(t === 'rub' ? 'eraser' : t === 'hl' ? 'highlighter' : 'pen')}
      onChangePenColor={color => {
        const id = PEN_COLORS.find(n => color === n.color)?.id;
        if (id) notes.setPenColorKey(id === 'red' ? 'warn' : id);
      }}
      onChangePenWidthRatio={ratio => notes.setPenWidthRatio?.(ratio)}
      onCommitStroke={(id, stroke) => {
        if (!writable || id !== inkKey || !stroke.points.length) return;
        if (notes.tool === 'off') notes.selectTool('pen');
        const [start, ...rest] = stroke.points;
        notes.beginStroke(inkPage, start![0], start![1], 100, 141.4);
        for (const [x, y] of rest) notes.extendStroke(x, y, 100, 141.4);
        if (stroke.straightened) notes.straightenDraft();
        notes.endStroke();
      }}
      onEraseAt={(id, [x, y]) => { if (id === inkKey && writable) notes.eraseNear(inkPage, { x: x / 100, y: y / 141.4 }); }}
      onUndo={id => {
        if (id !== inkKey || !writable) return;
        if (native) {
          void PencilKitBridge.undo?.(key)?.then(() => refreshNativeHistory());
        }
        if (notes.canUndo(inkPage)) {
          notes.undoStroke(inkPage);
        }
      }}
      onRedo={id => {
        if (id !== inkKey || !writable) return;
        if (native) {
          void PencilKitBridge.redo?.(key)?.then(() => refreshNativeHistory());
        }
        if (notes.canRedo(inkPage)) {
          notes.redoStroke(inkPage);
        }
      }}
      onClearPage={id => {
        if (!writable || id !== inkKey) return;
        notes.clearPageStrokes(inkPage);
        void PencilKitBridge.clearPage(app.pencilSessionKey, app.pencilRoleKey, key)?.then(() => refreshNativeHistory());
      }}
      jumpOpen={b.jumpOpen} onChangeJumpOpen={b.onJump}
      noteEntries={noteEntries}
      noteDraft={noteDraft}
      onAddNote={handleAddNote}
      onChangeNoteDraft={handleChangeNoteDraft}
      onRemoveNote={handleRemoveNote}
      onToggleBookmark={handleToggleBookmark}
      personalBoard={personalBoard && appClipboard ? {
        open: Boolean(app.personalBoardOpen),
        onChangeOpen: (open) => app.setPersonalBoardOpen?.(open),
        entries: notes.entries,
        strokes: personalBoard.strokes,
        canUndo: personalBoard.canUndo,
        canRedo: personalBoard.canRedo,
        hasClipboardItem: appClipboard.hasItem(app.boardIsolationScope),
        allowFingerDrawing: fingerWriting,
        showToolPicker: native && app.pencilToolPickerVisible,
        onAddTextBox: (text, pageNum) => {
          personalBoard.addTextBox({ text, page: pageNum, phaseTitle: app.ui?.phaseTitle ?? null });
        },
        onCommitStroke: (points: BoardStrokePoint[], color: string) => {
          personalBoard.commitStroke({ color, width: 2.6, points });
        },
        onEraseAt: (x, y) => {
          personalBoard.eraseStrokesAt(x, y);
        },
        onMoveEntry: (entryId, toX, toY) => {
          personalBoard.moveEntry(entryId, toX, toY);
        },
        onUpdateEntryText: (entryId, text) => {
          personalBoard.updateEntryText(entryId, text);
        },
        onDeleteEntry: (entryId) => {
          personalBoard.deleteEntry(entryId);
        },
        onUndo: () => {
          personalBoard.undo();
        },
        onRedo: () => {
          personalBoard.redo();
        },
        onClearBoard: () => {
          personalBoard.clearBoard();
        },
        onPasteFromClipboard: handlePasteFromClipboard,
        onJumpToSource: handleJumpToSource,
      } : null}
      readerCapture={isRole ? {
        busy: captureBusy,
        onAction: handleCaptureAction,
      } : null}
      pdfModal={isRole ? { ...pdf, roleName: frame.seat.name, coverSource: b.cover } : null}
      onOpenPdf={isRole ? openPdf : undefined}
      settingsModal={{ ...controls.settings, onChangeLayout: onLayout }} seatModal={seatModal}
      tip={boardTip ?? b.tip} onDismissTip={() => { setBoardTip(null); b.dismiss(); }}
    />
  );
}
