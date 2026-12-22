import * as Haptics from 'expo-haptics';
import type { ImageSource } from 'expo-image';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Platform } from 'react-native';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import { DEFAULT_PAGE_ASPECT } from '../data/inkGeometry';
import { getMeteorPage } from '../data/meteorPage';
import { PencilKitBridge } from '../data/nativeBridge';
import { pageImageSource, prefetchAdjacentPages, roleIntroImageSource } from '../data/pageImages';
import { readerPaging } from '../data/readerPaging';
import { resolveInitialCoverState, setCoverPosition } from '../utils/readerLayout';
import { playSfx } from '../utils/sfx';
import type { ReaderBinding } from './ReaderPort';

function toExpoImageSource(raw: ReturnType<typeof resolveImageSource>): ImageSource | null {
  if (!raw) return null;
  if (typeof raw === 'number') {
    return typeof Image?.resolveAssetSource === 'function' ? Image.resolveAssetSource(raw) ?? null : null;
  }
  return raw;
}

function resolveSourceAspectRatio(raw: ReturnType<typeof resolveImageSource>): number | null {
  if (!raw) return null;
  if (typeof raw === 'number') {
    const resolved = typeof Image?.resolveAssetSource === 'function' ? Image.resolveAssetSource(raw) : null;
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
    typeof raw === 'object' &&
    typeof raw.width === 'number' &&
    typeof raw.height === 'number' &&
    raw.width > 0 &&
    raw.height > 0
  ) {
    return raw.width / raw.height;
  }
  return null;
}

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
  const mountedRef = useRef(true);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openingRef = useRef(false);

  const [opening, setOpening] = useState(false);
  const [meteorRaw, setMeteorRaw] = useState<number | null>(null);
  const [penBarOpen, setPenBarOpen] = useState(app.readerPenOpen);
  const [jumpOpen, setJumpOpen] = useState(app.readerJumpOpen);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [measuredRatio, setMeasuredRatio] = useState<number | null>(null);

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
    }, 2400);
  }, []);

  const pendingToast = app.pendingToast;
  useEffect(() => {
    if (pendingToast) {
      showToast(pendingToast);
      app.pendingToast = null;
    }
  }, [app, pendingToast, showToast]);

  useEffect(() => {
    setPenBarOpen(app.readerPenOpen);
  }, [app.readerPenOpen]);

  useEffect(() => {
    setJumpOpen(app.readerJumpOpen);
  }, [app.readerJumpOpen]);

  const setJumpVisible = useCallback((open: boolean) => {
    setJumpOpen(open);
    app.setReaderJumpOpen(open);
  }, [app]);

  const setPenVisible = useCallback((open: boolean) => {
    setPenBarOpen(open);
    app.setReaderPenOpen?.(open);
  }, [app]);

  useEffect(() => {
    let active = true;
    void getMeteorPage(app.pencilSessionKey, app.pencilRoleKey, app.rolePageCount).then((page) => {
      if (active) setMeteorRaw(page);
    });
    return () => {
      active = false;
    };
  }, [app.pencilSessionKey, app.pencilRoleKey, app.rolePageCount]);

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
  const openedPages = isRole ? Math.min(opened, pageCount) : pageCount;
  const maxReadablePage = isRole ? Math.max(1, openedPages) : pageCount;
  const currentPage = pageCount === 0
    ? 0
    : Math.min(
        maxReadablePage,
        Math.max(1, isRole ? current : showTruth ? app.truthPage : app.handbookPage),
      );

  const coverOffset = isRole && app.book?.coverPageOffset === 1 && app.rolePageCount > 1 ? 1 : 0;
  const meteorPage = isRole && meteorRaw !== null && meteorRaw > coverOffset
    ? meteorRaw - coverOffset
    : null;

  const coverRole = isRole
    ? (app.myRole ?? app.catalog?.roles?.find((r) => r.roleId === app.myRoleId) ?? null)
    : null;
  const hasRoleCover = Boolean(isRole && coverRole?.publicImageUrl);
  const coverId = coverRole?.roleId;
  const coverImage = coverRole?.publicImageUrl;
  const { api, online, readerAuthorizationPending, readerCache, networkImageVersion } = app;
  const coverSrc = useMemo(() => {
    if (!coverId || !coverImage || readerAuthorizationPending) return null;
    return toExpoImageSource(
      resolveImageSource(
        roleIntroImageSource(
          { api, online, readerAuthorizationPending, readerCache, networkImageVersion },
          coverId,
          coverImage,
        ),
      ),
    );
  }, [api, online, readerAuthorizationPending, readerCache, networkImageVersion, coverId, coverImage]);

  const coverScopeKey = isRole
    ? `${app.sessionId ?? app.pencilSessionKey ?? ''}|${app.generation ?? app.catalog?.generation ?? 0}|${app.myRoleId ?? app.pencilRoleKey ?? ''}|${app.taskIdentityEpoch ?? 0}`
    : '';
  const [showingCover, setShowingCoverState] = useState<boolean>(() =>
    resolveInitialCoverState(coverScopeKey, hasRoleCover, Math.max(1, currentPage), openedPages),
  );
  const setCoverVisible = useCallback(
    (next: boolean) => {
      const resolved = Boolean(hasRoleCover && next);
      setShowingCoverState(resolved);
      if (coverScopeKey) setCoverPosition(coverScopeKey, resolved);
    },
    [coverScopeKey, hasRoleCover],
  );
  useEffect(() => {
    setShowingCoverState(
      resolveInitialCoverState(coverScopeKey, hasRoleCover, Math.max(1, currentPage), openedPages),
    );
    // Re-evaluate cover state when switching role/session or cover availability.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coverScopeKey, hasRoleCover, openedPages]);
  const prevCurrentPageRef = useRef(currentPage);
  useEffect(() => {
    if (!hasRoleCover) {
      setShowingCoverState(false);
      prevCurrentPageRef.current = currentPage;
      return;
    }
    if (currentPage !== prevCurrentPageRef.current) {
      prevCurrentPageRef.current = currentPage;
      if (currentPage > 1) {
        setShowingCoverState(false);
        if (coverScopeKey) setCoverPosition(coverScopeKey, false);
      }
    }
  }, [coverScopeKey, currentPage, hasRoleCover]);

  const flashTick = app.readerNotes?.flashRimTick ?? 0;
  const prevFlashTickRef = useRef(flashTick);
  useEffect(() => {
    if (flashTick > prevFlashTickRef.current) {
      prevFlashTickRef.current = flashTick;
      setCoverVisible(false);
    }
  }, [flashTick, setCoverVisible]);

  // 停在封页只移动本机视口，绝不把未拆页码报给电脑。
  const [sealVisit, setSealVisit] = useState<{ scope: string; at: number; n: number } | null>(null);
  const nextSeal = isRole &&
    sealVisit?.scope === coverScopeKey &&
    sealVisit.at === currentPage &&
    sealVisit.n === openedPages + 1 &&
    sealVisit.n <= pageCount
    ? sealVisit.n
    : null;
  const effectiveShowingCover = Boolean(isRole && hasRoleCover && showingCover && nextSeal === null);
  const displayPage = effectiveShowingCover ? 0 : (nextSeal ?? currentPage);

  // 第一张正文图的宽高比。
  const isPageAvailable = useCallback(
    (sourceNum: number) => (typeof app.pageAvailable === 'function' ? app.pageAvailable(sourceNum, pageKind) : true),
    [app, pageKind],
  );
  const firstBodyAvailable = pageCount >= 1 && (!isRole || openedPages >= 1) && isPageAvailable(sourcePage(1));
  const firstBodyRaw = useMemo(() => {
    if (!firstBodyAvailable) return null;
    if (pageKind === 'handbook' && app.handbookImagePageCount <= 0) return null;
    return resolveImageSource(pageImageSource(app, pageKind, sourcePage(1)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstBodyAvailable, pageKind, sourcePage, api, online, readerAuthorizationPending, networkImageVersion, app.handbookImagePageCount, app.readerCache.ready]);

  const syncRatio = useMemo(() => resolveSourceAspectRatio(firstBodyRaw), [firstBodyRaw]);
  const firstBodyUri = typeof firstBodyRaw === 'object' && firstBodyRaw && 'uri' in firstBodyRaw && typeof firstBodyRaw.uri === 'string'
    ? firstBodyRaw.uri
    : null;
  const firstBodyHeaders = typeof firstBodyRaw === 'object' && firstBodyRaw && 'headers' in firstBodyRaw
    ? (firstBodyRaw.headers as Record<string, string> | undefined)
    : undefined;

  useEffect(() => {
    if (syncRatio !== null) {
      setMeasuredRatio(syncRatio);
      return;
    }
    if (!firstBodyUri) {
      setMeasuredRatio(null);
      return;
    }
    let active = true;
    const onSize = (w: number, h: number) => {
      if (!active || !(w > 0 && h > 0)) return;
      const r = w / h;
      if (Number.isFinite(r) && r > 0.2 && r < 3) setMeasuredRatio(r);
    };
    const onFail = () => {};
    if (firstBodyHeaders && typeof Image?.getSizeWithHeaders === 'function') {
      Image.getSizeWithHeaders(firstBodyUri, firstBodyHeaders, onSize, onFail);
    } else if (typeof Image?.getSize === 'function') {
      Image.getSize(firstBodyUri, onSize, onFail);
    }
    return () => {
      active = false;
    };
  }, [syncRatio, firstBodyUri, firstBodyHeaders]);

  const pageAspectRatio = syncRatio ?? measuredRatio ?? DEFAULT_PAGE_ASPECT;

  // 翻页落定后才预取前后各四页（只取已拆的图像页），以及原生笔迹。
  useEffect(() => {
    const anchor = Math.max(1, displayPage);
    const maxImagePage = pageKind === 'handbook' ? app.handbookImagePageCount : pageCount;
    const candidates = [-4, -3, -2, -1, 1, 2, 3, 4]
      .map((d) => anchor + d)
      .filter((p) => p >= 1 && p <= maxImagePage && (!isRole || p <= openedPages));
    if (isRole && typeof PencilKitBridge?.preloadDrawings === 'function') {
      const drawingKeys = [-2, -1, 0, 1, 2]
        .map((d) => anchor + d)
        .filter((p) => p >= 1 && p <= pageCount && p <= openedPages)
        .map((p) => `${pageKind}_${sourcePage(p)}`);
      if (drawingKeys.length > 0) {
        void PencilKitBridge.preloadDrawings(app.pencilSessionKey, app.pencilRoleKey, drawingKeys);
      }
    }
    if (typeof prefetchAdjacentPages !== 'function' || candidates.length === 0) return undefined;
    return prefetchAdjacentPages(app, pageKind, candidates.map(sourcePage), { scope: `reader:${pageKind}` });
  }, [app, app.online, app.networkImageVersion, app.pencilSessionKey, app.pencilRoleKey, app.handbookImagePageCount, displayPage, isRole, openedPages, pageCount, pageKind, sourcePage]);

  const setCurrentPage = useCallback((p: number) => {
    setSealVisit(null);
    if (pageCount <= 0) return;
    const clamped = Math.min(pageCount, Math.max(1, p));
    if (isRole) {
      if (clamped <= readerPaging(app).opened) app.setPage(sourcePage(clamped));
    } else if (showTruth) {
      app.setTruthPage(clamped);
    } else {
      app.setHandbookPage(clamped);
    }
  }, [app, isRole, pageCount, showTruth, sourcePage]);

  const minPage = isRole && hasRoleCover ? 0 : 1;
  const handleNavigate = useCallback((target: number) => {
    if (pageCount === 0 && target !== 0) return;
    if (target < minPage || target > pageCount) return;
    if (target === 0) {
      setSealVisit(null);
      setCoverVisible(true);
      return;
    }
    if (isRole && target > openedPages) {
      const sealTarget = Math.min(pageCount, openedPages + 1);
      setCoverVisible(false);
      setSealVisit({ scope: coverScopeKey, at: currentPage, n: sealTarget });
      return;
    }
    setCoverVisible(false);
    setSealVisit(null);
    setCurrentPage(target);
  }, [coverScopeKey, currentPage, isRole, minPage, openedPages, pageCount, setCoverVisible, setCurrentPage]);

  const handleUnseal = useCallback((p: number) => {
    if (!isRole || openingRef.current || p !== openedPages + 1 || p > pageCount) return;
    if (p > openedPages + 1) return;
    openingRef.current = true;
    setOpening(true);
    const accepted = app.openPage(
      p,
      () => {
        openingRef.current = false;
        if (!mountedRef.current) return;
        setOpening(false);
        setCoverVisible(false);
        setSealVisit(null);
        setCurrentPage(p);
        if (Platform.OS !== 'web') {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        }
      },
      () => {
        openingRef.current = false;
        if (!mountedRef.current) return;
        setOpening(false);
        showToast('拆封失败，请重新长按');
      },
    );
    if (!accepted) {
      openingRef.current = false;
      setOpening(false);
      showToast(app.online ? '这页暂时无法拆封，请重新长按' : '离线状态下无法拆封新页，请连上主机后重试');
    }
  }, [app, isRole, openedPages, pageCount, setCoverVisible, setCurrentPage, showToast]);

  const handleUnsealStage = useCallback(async () => {
    const info = isRole ? app.currentStageUnsealInfo : null;
    if (!info || info.completed || openingRef.current) return;
    openingRef.current = true;
    setOpening(true);
    try {
      playSfx('tap');
      const res = await app.openCurrentStage();
      if (!mountedRef.current) return;
      if (!res.ok) {
        showToast(
          res.boundaryExceeded
            ? '已到本阶段停读页，先别往后拆'
            : app.online
              ? '拆封失败，请重试'
              : '离线状态下无法拆封新页，请连上主机后重试',
        );
      }
    } finally {
      openingRef.current = false;
      if (mountedRef.current) setOpening(false);
    }
  }, [app, isRole, showToast]);

  const handleZoom = useCallback((zoomed: boolean) => {
    app.toggleImmersive(zoomed);
  }, [app]);

  return renderFrame({
    pageKind,
    pageCount,
    displayPage,
    hasCover: hasRoleCover,
    cover: coverSrc,
    pageAspectRatio,
    opening,
    meteorPage,
    flashTick,
    onNavigate: handleNavigate,
    onUnseal: handleUnseal,
    onUnsealStage: () => { void handleUnsealStage(); },
    onZoom: handleZoom,
    jumpOpen,
    onJump: setJumpVisible,
    penOpen: penBarOpen,
    onPen: setPenVisible,
    tip: toastMsg,
    dismiss: () => setToastMsg(null),
  });
}
