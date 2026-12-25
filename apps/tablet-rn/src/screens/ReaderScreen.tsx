import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Platform } from 'react-native';
import type { ImageSource } from 'expo-image';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import { DEFAULT_PAGE_ASPECT } from '../data/inkGeometry';
import { getMeteorPage } from '../data/meteorPage';
import { PencilKitBridge } from '../data/nativeBridge';
import type { ReaderNotes } from '../data/readerNotes';
import { pageImageSource, prefetchAdjacentPages, roleIntroImageSource } from '../data/pageImages';
import { readerPaging } from '../data/readerPaging';
import { playOpenSfx, preloadUnsealSfx } from '../components/unseal/sfx';
import { resolveInitialCoverState, setCoverPosition } from '../utils/readerLayout';
import { playSfx } from '../utils/sfx';
import type { ReaderBinding } from './ReaderPort';

/** 已经描过荧光的那一次。读本会反复进出，不记住就每次进来都亮 */
const flashed = new WeakMap<ReaderNotes, number>();

function resolveSourceAspectRatio(src: ReturnType<typeof resolveImageSource>): number | null {
  if (!src) return null;
  if (typeof src === 'number') {
    const resolved = typeof Image?.resolveAssetSource === 'function' ? Image.resolveAssetSource(src) : null;
    if (
      resolved &&
      typeof resolved.width === 'number' &&
      typeof resolved.height === 'number' &&
      resolved.width > 0 &&
      resolved.height > 0
    ) {
      return resolved.width / resolved.height;
    }
    return null;
  }
  if (
    typeof src === 'object' &&
    typeof src.width === 'number' &&
    typeof src.height === 'number' &&
    src.width > 0 &&
    src.height > 0
  ) {
    return src.width / src.height;
  }
  return null;
}

function toExpoImageSource(raw: ReturnType<typeof resolveImageSource>): ImageSource | null {
  if (!raw) return null;
  if (typeof raw === 'number') {
    return typeof Image?.resolveAssetSource === 'function' ? Image.resolveAssetSource(raw) ?? null : null;
  }
  return raw;
}

/** 读本状态与命令准备层：只管真实数据、拆封、封面记忆、预取与闪烁跳回，画面全部交给第三版 ReaderPage。 */
export function ReaderScreen({
  mode,
  renderFrame,
  modalBackdrop: _modalBackdrop = false,
}: {
  mode: 'role' | 'manual';
  modalBackdrop?: boolean;
  renderFrame: (binding: ReaderBinding) => React.ReactNode;
}) {
  const app = useAppState();
  const isRole = mode === 'role';
  const hasTruth = app.truthUnlocked && app.truthPageCount > 0;
  const showTruth = !isRole && hasTruth && (app.viewingTruthInHandbook || app.handbookPageCount === 0);
  const pageKind: 'role' | 'handbook' | 'truth' = isRole ? 'role' : showTruth ? 'truth' : 'handbook';

  const { count, opened, current, sourcePage } = readerPaging(app, pageKind);
  const pageCount = isRole
    ? Math.max(0, count)
    : showTruth
      ? Math.max(0, app.truthPageCount)
      : Math.max(0, app.handbookPageCount);
  const currentPage = isRole
    ? current
    : showTruth
      ? app.truthPage
      : app.handbookPage;
  const openedPages = isRole ? Math.min(opened, pageCount) : pageCount;

  const [meteorPage, setMeteorPage] = useState<number | null>(null);
  useEffect(() => {
    if (!isRole) {
      setMeteorPage(null);
      return;
    }
    let active = true;
    void getMeteorPage(app.pencilSessionKey, app.pencilRoleKey, app.rolePageCount).then(page => {
      if (active) setMeteorPage(page);
    });
    return () => { active = false; };
  }, [isRole, app.pencilSessionKey, app.pencilRoleKey, app.rolePageCount]);

  const [penBarOpen, setPenBarOpen] = useState(app.readerPenOpen);
  const [jumpOpen, setJumpOpen] = useState(app.readerJumpOpen);
  const setJumpVisible = useCallback((open: boolean) => {
    setJumpOpen(open);
    app.setReaderJumpOpen?.(open);
  }, [app]);
  const setPenVisible = useCallback((open: boolean) => {
    setPenBarOpen(open);
    app.setReaderPenOpen?.(open);
  }, [app]);
  useEffect(() => { setPenBarOpen(app.readerPenOpen); }, [app.readerPenOpen]);
  useEffect(() => { setJumpOpen(app.readerJumpOpen); }, [app.readerJumpOpen]);

  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    if (!mountedRef.current) return;
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = null;
      if (mountedRef.current) setToastMsg(null);
    }, 2600);
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToastMsg(null);
  }, []);

  const pendingToast = app.pendingToast;
  useEffect(() => {
    if (pendingToast) {
      showToast(pendingToast);
      app.pendingToast = null;
    }
  }, [app, pendingToast, showToast]);

  useEffect(() => {
    if (isRole && Platform.OS !== 'web') preloadUnsealSfx();
  }, [isRole]);

  const coverRole = isRole
    ? (app.myRole ?? app.catalog?.roles?.find((r) => r.roleId === app.myRoleId) ?? null)
    : null;
  const hasRoleCover = Boolean(isRole && coverRole?.publicImageUrl);
  const coverId = coverRole?.roleId;
  const coverImage = coverRole?.publicImageUrl;
  const { api, online, readerAuthorizationPending, readerCache, networkImageVersion } = app;
  const coverSrc = useMemo<ImageSource | null>(() => {
    if (!coverId || !coverImage || readerAuthorizationPending) return null;
    const raw = resolveImageSource(roleIntroImageSource(
      { api, online, readerAuthorizationPending, readerCache, networkImageVersion },
      coverId,
      coverImage,
    ));
    return toExpoImageSource(raw);
  }, [api, online, readerAuthorizationPending, readerCache, networkImageVersion, coverId, coverImage]);

  const scopeKey = `${pageKind}|${app.sessionId ?? app.pencilSessionKey ?? ''}|${app.generation ?? app.catalog?.generation ?? 0}|${app.myRoleId ?? app.pencilRoleKey ?? ''}|${app.taskIdentityEpoch ?? 0}`;
  const coverScopeKey = isRole
    ? `${app.sessionId ?? app.pencilSessionKey ?? ''}|${app.generation ?? app.catalog?.generation ?? 0}|${app.myRoleId ?? app.pencilRoleKey ?? ''}|${app.taskIdentityEpoch ?? 0}`
    : '';

  const [showingCover, setShowingCoverState] = useState<boolean>(() =>
    resolveInitialCoverState(coverScopeKey, hasRoleCover, currentPage, openedPages),
  );
  const setCoverVisible = useCallback((next: boolean) => {
    const resolved = Boolean(hasRoleCover && next);
    setShowingCoverState(resolved);
    if (coverScopeKey) setCoverPosition(coverScopeKey, resolved);
  }, [coverScopeKey, hasRoleCover]);

  useEffect(() => {
    setShowingCoverState(
      resolveInitialCoverState(coverScopeKey, hasRoleCover, currentPage, openedPages),
    );
    // Re-evaluate initial cover state when switching role/session or cover availability.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coverScopeKey, hasRoleCover, openedPages]);

  useEffect(() => {
    if (!hasRoleCover) {
      setShowingCoverState(false);
      return;
    }
    if (currentPage > 1) {
      setShowingCoverState(false);
      if (coverScopeKey) setCoverPosition(coverScopeKey, false);
    }
  }, [coverScopeKey, currentPage, hasRoleCover]);

  // 停在未拆封页只移动视口，绝不把没拆的页码报给电脑。
  const [sealVisit, setSealVisit] = useState<{ scope: string; at: number; n: number } | null>(null);
  const flashTick = app.readerNotes?.flashRimTick ?? 0;
  const [flash, setFlash] = useState<ReaderBinding['flash']>(null);
  useEffect(() => {
    const notes = app.readerNotes;
    if (!notes || flashTick <= (flashed.get(notes) ?? 0)) return;
    flashed.set(notes, flashTick);
    setCoverVisible(false);
    setSealVisit(null);
    setFlash({ num: Math.max(1, currentPage), tick: flashTick });
  }, [app, currentPage, flashTick, setCoverVisible]);

  const effectiveShowingCover = Boolean(isRole && hasRoleCover && showingCover && currentPage <= 1);
  const nextSeal = isRole && sealVisit?.scope === coverScopeKey && sealVisit.at === currentPage
    && sealVisit.n === openedPages + 1 && sealVisit.n <= pageCount ? sealVisit.n : null;
  const displayPage = effectiveShowingCover
    ? 0
    : pageCount === 0
      ? 0
      : (nextSeal ?? Math.min(pageCount, Math.max(1, currentPage)));

  // 翻页落定后才记录阅读进度；封页与未拆页绝不报给电脑。
  const handleNavigate = useCallback((target: number) => {
    if (target === 0 && hasRoleCover) {
      setSealVisit(null);
      // 封面排在第 1 页前面，进度不退回第 1 页就会被当成还在后面，翻不过去
      if (currentPage > 1) app.setPage(sourcePage(1));
      setCoverVisible(true);
      return;
    }
    if (pageCount <= 0) return;
    if (isRole && target > openedPages) {
      setCoverVisible(false);
      const sealNum = Math.min(pageCount, openedPages + 1);
      setSealVisit({ scope: coverScopeKey, at: currentPage, n: sealNum });
      return;
    }
    const clamped = Math.min(pageCount, Math.max(1, target));
    setCoverVisible(false);
    setSealVisit(null);
    if (isRole) {
      if (clamped <= readerPaging(app).opened) app.setPage(sourcePage(clamped));
    } else if (showTruth) {
      app.setTruthPage(clamped);
    } else {
      app.setHandbookPage(clamped);
    }
  }, [app, coverScopeKey, currentPage, hasRoleCover, isRole, openedPages, pageCount, setCoverVisible, showTruth, sourcePage]);

  // 拆封与停读点批量拆封：opening 期间防重入，被拒/断线给 tip 且 opened 不变。
  const [opening, setOpening] = useState(false);
  const openingRef = useRef(false);
  useEffect(() => {
    openingRef.current = false;
    setOpening(false);
  }, [scopeKey]);

  const handleOpenPage = useCallback((p: number) => {
    if (!isRole || openingRef.current) return;
    if (p > openedPages + 1) return;
    openingRef.current = true;
    setOpening(true);
    const accepted = app.openPage(
      p,
      () => {
        openingRef.current = false;
        if (mountedRef.current) setOpening(false);
        setSealVisit(null);
        if (Platform.OS !== 'web') {
          playOpenSfx();
        }
        app.setPage(sourcePage(p));
      },
      () => {
        openingRef.current = false;
        if (mountedRef.current) setOpening(false);
        showToast('拆封失败，请确认当前进度后重试');
      },
    );
    if (!accepted) {
      openingRef.current = false;
      setOpening(false);
      showToast(!app.online ? '离线状态暂无法拆封新页，请联网后再试' : '未能拆开这一页，请重新长按再试');
    }
  }, [app, isRole, openedPages, showToast, sourcePage]);

  const stageInfo = isRole ? app.currentStageUnsealInfo : null;
  const handleOpenStage = useCallback(async () => {
    if (!isRole || openingRef.current) return;
    const info = app.currentStageUnsealInfo;
    if (!info || info.completed) return;
    if (app.api && !app.online) {
      showToast('离线状态暂无法拆封新页，请联网后再试');
      return;
    }
    const first = openedPages + 1;
    openingRef.current = true;
    setOpening(true);
    try {
      playSfx('tap');
      const res = await app.openCurrentStage();
      if (!mountedRef.current) return;
      if (!res.ok) {
        showToast(res.boundaryExceeded ? '已到达本阶段停读页，不能越过' : '拆封失败，请检查网络连接后重试');
      } else {
        setSealVisit(null);
        // 停在刚拆的第一页接着读，不退回拆之前那页
        app.setPage(sourcePage(first));
      }
    } finally {
      openingRef.current = false;
      if (mountedRef.current) setOpening(false);
    }
  }, [app, isRole, openedPages, showToast, sourcePage]);

  const stop = useMemo(() => {
    if (!isRole || !stageInfo || stageInfo.completed) return null;
    const num = Math.min(pageCount, stageInfo.displayEndPage);
    if (num <= openedPages) return null;
    return {
      num,
      onOpenAll: () => { void handleOpenStage(); },
    };
  }, [handleOpenStage, isRole, openedPages, pageCount, stageInfo]);

  // 首张正文图宽高比：优先读静态资源尺寸，否则按 URI 探测一次。
  const [probedAspects, setProbedAspects] = useState<Record<string, number>>({});
  const firstBodyAvailable = pageCount > 0
    && (!isRole || openedPages >= 1)
    && (pageKind !== 'handbook' || app.handbookImagePageCount >= 1)
    && (typeof app.pageAvailable !== 'function' || app.pageAvailable(sourcePage(1), pageKind));
  const firstBodyRaw = useMemo(() => {
    if (!firstBodyAvailable) return null;
    return resolveImageSource(pageImageSource(app, pageKind, sourcePage(1)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 换座换局时 app 不换引用
  }, [app, firstBodyAvailable, pageKind, scopeKey, sourcePage]);

  useEffect(() => {
    if (!firstBodyRaw || typeof firstBodyRaw !== 'object' || !('uri' in firstBodyRaw) || typeof firstBodyRaw.uri !== 'string') {
      return;
    }
    if (resolveSourceAspectRatio(firstBodyRaw) !== null) return;
    const uri = firstBodyRaw.uri;
    if (probedAspects[uri] !== undefined) return;
    let active = true;
    const onSize = (w: number, h: number) => {
      if (!active || !(w > 0 && h > 0)) return;
      const r = w / h;
      if (!Number.isFinite(r) || r <= 0) return;
      setProbedAspects(prev => (prev[uri] !== undefined ? prev : { ...prev, [uri]: r }));
    };
    const headers = 'headers' in firstBodyRaw ? firstBodyRaw.headers : undefined;
    if (headers && typeof Image?.getSizeWithHeaders === 'function') {
      Image.getSizeWithHeaders(uri, headers, onSize, () => {});
    } else if (typeof Image?.getSize === 'function') {
      Image.getSize(uri, onSize, () => {});
    }
    return () => { active = false; };
  }, [firstBodyRaw, probedAspects]);

  const pageAspectRatio = useMemo(() => {
    const direct = resolveSourceAspectRatio(firstBodyRaw);
    if (direct !== null) return direct;
    if (firstBodyRaw && typeof firstBodyRaw === 'object' && 'uri' in firstBodyRaw && typeof firstBodyRaw.uri === 'string') {
      if (probedAspects[firstBodyRaw.uri] !== undefined) return probedAspects[firstBodyRaw.uri]!;
    }
    return DEFAULT_PAGE_ASPECT;
  }, [firstBodyRaw, probedAspects]);

  // 落定后静默预取前后各 4 页，只取已拆开的页。
  useEffect(() => {
    if (pageCount <= 0) return undefined;
    const anchor = displayPage > 0 ? displayPage : 1;
    const maxImagePage = pageKind === 'handbook' ? app.handbookImagePageCount : pageCount;
    const candidates = [-4, -3, -2, -1, 1, 2, 3, 4]
      .map(d => anchor + d)
      .filter(p => p >= 1 && p <= maxImagePage && (!isRole || p <= openedPages));
    if (isRole && typeof PencilKitBridge?.preloadDrawings === 'function') {
      const drawingKeys = [-2, -1, 0, 1, 2]
        .map(d => anchor + d)
        .filter(p => p >= 1 && p <= pageCount && p <= openedPages)
        .map(p => `${pageKind}_${sourcePage(p)}`);
      if (drawingKeys.length > 0) {
        void PencilKitBridge.preloadDrawings(app.pencilSessionKey, app.pencilRoleKey, drawingKeys);
      }
    }
    if (typeof prefetchAdjacentPages !== 'function' || candidates.length === 0) return undefined;
    return prefetchAdjacentPages(app, pageKind, candidates.map(sourcePage), { scope: `reader:${pageKind}` });
  }, [
    app,
    app.handbookImagePageCount,
    app.networkImageVersion,
    app.online,
    app.pencilRoleKey,
    app.pencilSessionKey,
    displayPage,
    isRole,
    openedPages,
    pageCount,
    pageKind,
    sourcePage,
  ]);

  const handleOpenFullscreen = useCallback((p: boolean) => {
    app.toggleImmersive(p);
  }, [app]);
  const handleZoomChange = useCallback((p: boolean) => {
    handleOpenFullscreen(p);
  }, [handleOpenFullscreen]);

  return (
    <>
      {renderFrame({
        pageKind,
        scopeKey,
        displayPage,
        pageCount,
        openedPages,
        cover: coverSrc,
        hasCover: hasRoleCover,
        pageAspectRatio,
        onNavigate: handleNavigate,
        onOpen: handleOpenPage,
        stop,
        opening,
        meteorPage: isRole ? meteorPage : null,
        flash,
        jumpOpen,
        onJump: setJumpVisible,
        penOpen: penBarOpen,
        onPen: setPenVisible,
        onZoom: handleZoomChange,
        tip: toastMsg,
        showTip: showToast,
        dismiss: dismissToast,
      })}
    </>
  );
}
