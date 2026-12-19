import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useAppState } from '../data/AppStateContext';
import { cardImageSource, seatImageSource } from '../data/pageImages';
import { validateSourceJumpBack, type BoardRect, type BoardStroke, type BoardStrokePoint } from '../data/personalBoardStore';
import type { NotebookEntry } from '../data/readerNotes';
import type { SharedBoardElement, SharedBoardLassoSelection } from '../data/sharedBoardStore';
import { PersonalBoardPanel } from '../components/PersonalBoardPanel';
import {
  isSharedBoardNativeActive,
  SharedBoardCanvas,
  type SharedBoardCardDisplay,
  type SharedBoardToolMode,
} from '../components/SharedBoardCanvas';
import { Frame } from '../v2/Frame';
import { Avatar, V2Pressable } from '../v2/kit';
import { SONG, useV2 } from '../v2/theme';
import { ReadingSettingsModal } from '../v2-pages/ReadingSettingsModal';
import { RoleSeatModal } from '../v2-pages/RoleSeatModal';
import { MODAL_ORIENTATIONS } from '../utils/modalOrientations';
import { useSessionFrame } from './ReaderPort';
import { V2Screen } from './V2Screen';

export type BoardSubTab = 'shared' | 'mine';

const PEN_COLORS = ['#f4f1e6', '#edd19a', '#ff8a7a', '#8fd3c8'] as const;

export interface BoardScreenProps {
  justReconnected?: boolean;
  onDevices?: () => void;
  initialSubTab?: BoardSubTab;
}

function BoardScreenContent({
  justReconnected = false,
  onDevices = () => {},
  initialSubTab = 'shared',
}: BoardScreenProps) {
  const app = useAppState();
  const { frame, seatModal, controls } = useSessionFrame(justReconnected, onDevices);
  const { c, dt, db } = useV2();

  const [subTab, setSubTab] = useState<BoardSubTab>(initialSubTab);
  const nativeBoardActive = useMemo(() => isSharedBoardNativeActive(), []);
  const [toolMode, setToolMode] = useState<SharedBoardToolMode>('scroll');
  const [penColor, setPenColor] = useState<string>(PEN_COLORS[0]);
  const [zoomScale, setZoomScale] = useState(1);
  const [textModalOpen, setTextModalOpen] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [cardPickerOpen, setCardPickerOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [lassoSelection, setLassoSelection] = useState<SharedBoardLassoSelection | null>(null);
  const [undoToast, setUndoToast] = useState<string | null>(null);
  const undoToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Subscribe reactively to personalBoard, readerNotes, appClipboard, and sharedBoard
  const watchStores = useCallback(
    (listener: () => void) => {
      const u1 = app.sharedBoard.subscribe(listener);
      const u2 = app.personalBoard.subscribe(listener);
      const u3 = app.readerNotes.subscribe(listener);
      const u4 = app.appClipboard.subscribe(listener);
      return () => {
        u1();
        u2();
        u3();
        u4();
      };
    },
    [app.sharedBoard, app.personalBoard, app.readerNotes, app.appClipboard],
  );
  const readRevision = useCallback(
    () =>
      [
        app.sharedBoard.revision,
        app.personalBoard.revision,
        app.readerNotes.revision,
        app.appClipboard.revision,
      ].join(':'),
    [app.sharedBoard, app.personalBoard, app.readerNotes, app.appClipboard],
  );
  useSyncExternalStore(watchStores, readRevision, readRevision);

  // Presence & viewing state
  useEffect(() => {
    const viewingShared = subTab === 'shared';
    app.sharedBoard.setViewing(viewingShared);
    void app.sharedBoard.sendPresence(viewingShared, viewingShared && toolMode === 'pen');
  }, [app.sharedBoard, subTab, toolMode]);

  useEffect(() => {
    if (!app.sharedBoard.currentRoleId && (app.myRoleId || app.catalog.mine)) {
      void app.bindReaderNotes();
    }
    if (app.online) {
      void app.sharedBoard.syncFromServer().then(() => app.sharedBoard.flushPendingOps());
    }
    return () => {
      app.sharedBoard.setViewing(false);
      void app.sharedBoard.sendPresence(false, false);
      if (undoToastTimerRef.current) clearTimeout(undoToastTimerRef.current);
    };
  }, [app, app.sharedBoard, app.online]);

  const showToast = useCallback((msg: string, ms = 3000) => {
    setUndoToast(msg);
    if (undoToastTimerRef.current) clearTimeout(undoToastTimerRef.current);
    undoToastTimerRef.current = setTimeout(() => setUndoToast(null), ms);
  }, []);

  const currentRoleId = app.myRoleId ?? app.catalog.mine ?? app.sharedBoard.currentRoleId;

  const roleMap = useMemo(() => {
    const m = new Map<string, { displayName: string; seatImage?: string | null }>();
    for (const r of app.catalog.roles) {
      m.set(r.roleId, { displayName: r.displayName, seatImage: r.seatImage });
    }
    return m;
  }, [app.catalog.roles]);

  const resolveRoleName = useCallback(
    (roleId: string) => roleMap.get(roleId)?.displayName ?? roleId,
    [roleMap],
  );

  const cardsById = useMemo(() => {
    const m = new Map(
      app.catalog.cards
        .filter((card) => card.isAvailable !== false)
        .map((card) => [card.cardId, card]),
    );
    return m;
  }, [app.catalog.cards]);

  // app.cardViews is mutated in place; build a reactive signature so flipping any card
  // invalidates resolveCardDisplay and refreshes native iOS elementsJson immediately.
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

  const resolveCardDisplay = useCallback(
    (cardId: string): SharedBoardCardDisplay => {
      const card = cardsById.get(cardId) ?? null;
      const view = cardViewsSnapshot.get(cardId) ?? app.cardViews.get(cardId) ?? null;
      if (!card) {
        return { card: null, view, frontUri: null, backUri: null };
      }
      const frontDesc = cardImageSource(app, card.cardId, 'front');
      const backDesc = card.hasBack ? cardImageSource(app, card.cardId, 'back') : null;
      return {
        card,
        view,
        frontUri: frontDesc.kind === 'uri' ? (frontDesc.uri ?? null) : null,
        frontHeaders: frontDesc.kind === 'uri' ? frontDesc.headers : undefined,
        backUri: backDesc && backDesc.kind === 'uri' ? (backDesc.uri ?? null) : null,
        backHeaders: backDesc && backDesc.kind === 'uri' ? backDesc.headers : undefined,
      };
    },
    [app, cardsById, cardViewsSnapshot],
  );

  const handleCommitStroke = useCallback(
    (points: BoardStrokePoint[]) => {
      app.sharedBoard.commitStroke({ points, color: penColor });
    },
    [app.sharedBoard, penColor],
  );

  const handleSyncNativeOwnStrokes = useCallback(
    (strokes: BoardStroke[]) => {
      app.sharedBoard.syncOwnNativeStrokes(strokes);
    },
    [app.sharedBoard],
  );

  const handleAddText = useCallback(() => {
    const trimmed = draftText.trim();
    if (!trimmed) return;
    app.sharedBoard.addTextBox({ text: trimmed });
    setDraftText('');
    setTextModalOpen(false);
  }, [app.sharedBoard, draftText]);

  const handleCopyElement = useCallback(
    (el: SharedBoardElement) => {
      const scope = app.boardIsolationScope;
      if (!scope) {
        showToast('当前对局尚未就绪，暂无法复制', 2200);
        return;
      }
      if (el.kind === 'sticker' && el.imageDataUri) {
        app.appClipboard.write(scope, {
          kind: 'reader-capture',
          imageDataUri: el.imageDataUri,
          text: el.text ?? null,
          sourcePage: el.sourcePage ?? 0,
          sourceRoleId: el.sourceRoleId ?? el.authorRoleId,
          sourceLabel: el.sourceLabel ?? '共享黑板贴图',
          width: el.width,
          height: el.height,
        });
      } else if (el.kind === 'card' && el.cardId) {
        app.appClipboard.write(scope, {
          kind: 'card',
          cardId: el.cardId,
          text: el.cardId,
          sourcePage: 0,
          sourceRoleId: el.authorRoleId,
          sourceLabel: el.sourceLabel ?? el.cardId,
        });
      } else {
        app.appClipboard.write(scope, {
          kind: 'text',
          text: el.text ?? '',
          sourcePage: el.sourcePage ?? 0,
          sourceRoleId: el.authorRoleId,
          sourceLabel: el.sourceLabel ?? '共享黑板便签',
        });
      }
      showToast('已复制，可贴到黑板或我的板', 2000);
    },
    [app.boardIsolationScope, app.appClipboard, showToast],
  );

  const handleCopyLasso = useCallback(() => {
    const scope = app.boardIsolationScope;
    if (!lassoSelection) return;
    if (!scope) {
      showToast('当前对局尚未就绪，暂无法复制', 2200);
      return;
    }
    const texts = lassoSelection.elementIds
      .map((id: string) => app.sharedBoard.elements.find((e) => e.id === id))
      .filter((e): e is SharedBoardElement => Boolean(e))
      .map((e) => e.text || e.sourceLabel || (e.kind === 'card' ? '线索卡' : '贴图'));
    const selectedStrokeCount = (lassoSelection.strokeIds ?? lassoSelection.ownStrokeIds).length;
    app.appClipboard.write(scope, {
      kind: 'text',
      text: texts.length > 0 ? texts.join('\n') : `套索内容（${selectedStrokeCount} 笔）`,
      sourcePage: 0,
      sourceRoleId: currentRoleId,
      sourceLabel: '共享黑板整理',
    });
    showToast('已复制选中内容', 2000);
  }, [app.boardIsolationScope, app.appClipboard, app.sharedBoard, lassoSelection, currentRoleId, showToast]);

  const handlePasteAt = useCallback(
    (x = 180, y = 160) => {
      const scope = app.boardIsolationScope;
      if (!scope) return;
      const item = app.appClipboard.read(scope);
      if (!item) return;
      app.sharedBoard.pasteFromClipboard(item, x, y);
    },
    [app.boardIsolationScope, app.appClipboard, app.sharedBoard],
  );

  const handleClearMine = useCallback(() => {
    setMoreOpen(false);
    const res = app.sharedBoard.clearMine();
    if (res.removedElementCount > 0 || res.removedStrokeCount > 0) {
      showToast('已清空我的内容', 3000);
    } else {
      showToast('当前没有我贴的内容', 1800);
    }
  }, [app.sharedBoard, showToast]);

  const handlePersonalJumpToSource = useCallback(
    (entry: NotebookEntry) => {
      if (entry.page > 0) {
        const check = validateSourceJumpBack({
          entry,
          currentRoleId: app.myRoleId ?? app.catalog.mine ?? null,
          openedPages: app.openedPages,
          totalPages: app.rolePageCount,
        });
        if (!check.allowed) {
          showToast(check.message ?? '无法跳转出处', 2200);
          return;
        }
        app.setPage(entry.page);
        app.select('book');
      } else if (entry.cardId) {
        app.jumpToCard(entry.cardId);
      } else if (entry.sourceChannel === 'talk' || entry.sourceChannel === 'whisper') {
        app.jumpToMessage(entry.sourceChannel);
      }
    },
    [app, showToast],
  );

  const handleSharedJumpToSource = useCallback(
    (el: SharedBoardElement) => {
      if (el.kind === 'card' && el.cardId) {
        app.jumpToCard(el.cardId);
        return;
      }
      const sourcePage = el.sourcePage ?? 0;
      if (sourcePage > 0) {
        const check = validateSourceJumpBack({
          entry: {
            page: sourcePage,
            sourceRoleId: el.sourceRoleId ?? el.authorRoleId,
          },
          currentRoleId: currentRoleId ?? null,
          openedPages: app.openedPages,
          totalPages: app.rolePageCount,
        });
        if (!check.allowed) {
          showToast(check.message ?? '无法跳转出处', 2200);
          return;
        }
        app.setPage(sourcePage);
        app.select('book');
      }
    },
    [app, currentRoleId, showToast],
  );

  const viewers = app.sharedBoard.viewers;
  const pendingCount = app.sharedBoard.pendingCount;

  return (
    <Frame {...frame} section="board">
      <View style={[styles.container, { paddingTop: dt + 56, paddingBottom: db + 76 }]}>
        {/* Top centered「共享 / 我的」toggle */}
        <View
          style={styles.subTabBar}
          testID="board-subtab-bar"
          accessibilityRole="tablist"
          accessibilityLabel="黑板视图切换"
        >
          <V2Pressable
            testID="board-subtab-shared"
            accessibilityRole="tab"
            accessibilityState={{ selected: subTab === 'shared' }}
            onPress={() => setSubTab('shared')}
            style={styles.subTabBtn}
          >
            <Text
              style={[
                styles.subTabText,
                subTab === 'shared' ? { color: c.ink, fontWeight: '600' } : { color: c.ink2 },
              ]}
            >
              共享
            </Text>
            {subTab === 'shared' ? <View style={[styles.subTabLine, { backgroundColor: c.acc }]} /> : null}
          </V2Pressable>

          <V2Pressable
            testID="board-subtab-mine"
            accessibilityRole="tab"
            accessibilityState={{ selected: subTab === 'mine' }}
            onPress={() => setSubTab('mine')}
            style={styles.subTabBtn}
          >
            <Text
              style={[
                styles.subTabText,
                subTab === 'mine' ? { color: c.ink, fontWeight: '600' } : { color: c.ink2 },
              ]}
            >
              我的
            </Text>
            {subTab === 'mine' ? <View style={[styles.subTabLine, { backgroundColor: c.acc }]} /> : null}
          </V2Pressable>
        </View>

        {subTab === 'mine' ? (
          <View testID="board-mine-container" style={styles.mineWrap}>
            <PersonalBoardPanel
              entries={app.readerNotes.entries}
              strokes={app.personalBoard.strokes}
              currentPageNum={app.page}
              canUndo={app.personalBoard.canUndo}
              canRedo={app.personalBoard.canRedo}
              hasClipboardItem={app.appClipboard.hasItem(app.boardIsolationScope)}
              onAddTextBox={(text, pageNum) =>
                app.personalBoard.addTextBox({ text, page: pageNum, phaseTitle: app.ui?.phaseTitle ?? null })
              }
              onCommitStroke={(pts, color) => app.personalBoard.commitStroke({ points: pts, color, width: 3 })}
              onSyncNativeStrokes={(strokes) => app.personalBoard.syncFromNativeStrokes(strokes)}
              onEraseAt={(x, y) => app.personalBoard.eraseStrokesAt(x, y)}
              onMoveEntry={(id, x, y) => app.personalBoard.moveEntry(id, x, y)}
              onUpdateEntryText={(id, text) => app.personalBoard.updateEntryText(id, text)}
              onDeleteEntry={(id) => app.personalBoard.deleteEntry(id)}
              onUndo={() => app.personalBoard.undo()}
              onRedo={() => app.personalBoard.redo()}
              onClearBoard={() => app.personalBoard.clearBoard()}
              onPasteFromClipboard={(x, y) => {
                const scope = app.boardIsolationScope;
                if (!scope) return;
                const item = app.appClipboard.read(scope);
                if (!item) return;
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
                  });
                } else if (item.text) {
                  app.personalBoard.addTextBox({
                    text: item.text,
                    page: item.sourcePage,
                    sourceLabel: item.sourceLabel,
                    sourceRoleId: item.sourceRoleId,
                    phaseTitle: app.ui?.phaseTitle ?? null,
                    x,
                    y,
                    width: item.width ? Math.min(380, Math.max(220, item.width)) : undefined,
                    height: item.height ? Math.min(340, Math.max(108, item.height)) : undefined,
                  });
                }
              }}
              onJumpToSource={handlePersonalJumpToSource}
              onClose={() => setSubTab('shared')}
            />
          </View>
        ) : (
          <View testID="board-shared-container" style={styles.sharedWrap}>
            {/* Shared board canvas */}
            <SharedBoardCanvas
              currentRoleId={currentRoleId}
              elements={app.sharedBoard.elements}
              ownStrokes={app.sharedBoard.ownStrokes}
              otherStrokes={app.sharedBoard.otherStrokes}
              toolMode={toolMode}
              penColor={penColor}
              zoomScale={zoomScale}
              allowFingerDrawing={toolMode === 'pen'}
              showToolPicker={subTab === 'shared' && toolMode !== 'lasso'}
              canUndo={app.sharedBoard.canUndo}
              canRedo={app.sharedBoard.canRedo}
              hasClipboardItem={app.appClipboard.hasItem(app.boardIsolationScope)}
              lassoSelection={lassoSelection}
              resolveRoleName={resolveRoleName}
              resolveCardDisplay={resolveCardDisplay}
              onCommitStroke={handleCommitStroke}
              onSyncNativeOwnStrokes={handleSyncNativeOwnStrokes}
              onEraseAt={(x, y) => app.sharedBoard.eraseOwnStrokesAt(x, y)}
              onMoveElement={(id, x, y) => app.sharedBoard.moveElement(id, x, y)}
              onUpdateElementText={(id, text) => app.sharedBoard.updateElementText(id, text)}
              onDeleteElement={(id) => app.sharedBoard.deleteElement(id)}
              onDeleteStroke={(id) => app.sharedBoard.deleteOwnStroke(id)}
              onCopyElement={handleCopyElement}
              onOpenCard={(cardId) => app.jumpToCard(cardId)}
              onJumpToSource={handleSharedJumpToSource}
              onSelectLasso={(rect: BoardRect) => setLassoSelection(app.sharedBoard.selectInRect(rect))}
              onMoveLasso={(dx, dy) => {
                if (!lassoSelection) return;
                app.sharedBoard.moveLassoSelection(lassoSelection, dx, dy);
                setLassoSelection((prev) =>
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
              }}
              onCopyLasso={handleCopyLasso}
              onClearLasso={() => setLassoSelection(null)}
              onPasteAt={(x, y) => handlePasteAt(x, y)}
              onSystemUndoRedo={(action) => {
                if (action === 'undo') app.sharedBoard.undo();
                else app.sharedBoard.redo();
              }}
            />

            {/* Top-left online viewer avatars + offline sync badge */}
            <View pointerEvents="box-none" style={styles.topLeftOverlay}>
              {viewers.length > 0 ? (
                <View testID="shared-board-viewers" style={styles.viewersPill}>
                  {viewers.map((v) => {
                    const roleInfo = roleMap.get(v.roleId);
                    const name = roleInfo?.displayName ?? v.roleId;
                    const face = roleInfo?.seatImage ? seatImageSource(app.api, roleInfo.seatImage) ?? null : null;
                    return (
                      <View
                        key={v.roleId}
                        testID={`shared-board-viewer-${v.roleId}`}
                        style={[
                          styles.viewerAvatarWrap,
                          v.writing ? styles.viewerWritingRing : null,
                        ]}
                      >
                        <Avatar source={face} name={name} size={26} decorative />
                      </View>
                    );
                  })}
                  <Text style={styles.viewersLabel}>
                    {viewers.length} 人在看
                  </Text>
                </View>
              ) : null}

              {!app.online || pendingCount > 0 ? (
                <View testID="shared-board-sync-badge" style={styles.syncBadge}>
                  <Text style={styles.syncBadgeText}>
                    {!app.online
                      ? pendingCount > 0
                        ? `离线暂存 · ${pendingCount} 项待同步`
                        : '离线编辑中'
                      : `正在同步 · ${pendingCount} 项`}
                  </Text>
                </View>
              ) : null}
            </View>

            {/* Top-right glass capsule tools */}
            <View
              testID="shared-board-toolbar"
              style={[
                styles.toolbar,
                Platform.OS === 'web'
                  ? ({ backdropFilter: 'blur(18px)', WebkitBackdropFilter: 'blur(18px)' } as object)
                  : null,
              ]}
            >
              <V2Pressable
                testID="shared-tool-scroll"
                onPress={() => setToolMode('scroll')}
                style={[styles.toolBtn, toolMode === 'scroll' && styles.toolBtnActive]}
              >
                <Text style={[styles.toolText, toolMode === 'scroll' && styles.toolTextActive]}>移动</Text>
              </V2Pressable>
              <V2Pressable
                testID="shared-tool-pen"
                onPress={() => setToolMode(toolMode === 'pen' ? 'scroll' : 'pen')}
                style={[styles.toolBtn, toolMode === 'pen' && styles.toolBtnActive]}
              >
                <Text style={[styles.toolText, toolMode === 'pen' && styles.toolTextActive]}>笔</Text>
              </V2Pressable>
              <V2Pressable
                testID="shared-tool-eraser"
                onPress={() => setToolMode(toolMode === 'eraser' ? 'scroll' : 'eraser')}
                style={[styles.toolBtn, toolMode === 'eraser' && styles.toolBtnActive]}
              >
                <Text style={[styles.toolText, toolMode === 'eraser' && styles.toolTextActive]}>擦</Text>
              </V2Pressable>
              <V2Pressable
                testID="shared-tool-text"
                onPress={() => setTextModalOpen(true)}
                style={styles.toolBtn}
              >
                <Text style={styles.toolText}>文字</Text>
              </V2Pressable>
              <V2Pressable
                testID="shared-tool-lasso"
                onPress={() => {
                  if (toolMode === 'lasso') {
                    setLassoSelection(null);
                    setToolMode('scroll');
                  } else {
                    setToolMode('lasso');
                  }
                }}
                style={[styles.toolBtn, toolMode === 'lasso' && styles.toolBtnActive]}
              >
                <Text style={[styles.toolText, toolMode === 'lasso' && styles.toolTextActive]}>整理</Text>
              </V2Pressable>
              <V2Pressable
                testID="shared-tool-card"
                onPress={() => setCardPickerOpen(true)}
                style={styles.toolBtn}
              >
                <Text style={styles.toolText}>贴卡</Text>
              </V2Pressable>
              {app.appClipboard.hasItem(app.boardIsolationScope) ? (
                <V2Pressable
                  testID="shared-tool-paste"
                  onPress={() => handlePasteAt()}
                  style={styles.toolBtn}
                >
                  <Text style={[styles.toolText, { color: c.acc }]}>粘贴</Text>
                </V2Pressable>
              ) : null}
              <V2Pressable
                testID="shared-tool-undo"
                disabled={!app.sharedBoard.canUndo}
                onPress={() => app.sharedBoard.undo()}
                style={[styles.toolBtn, !app.sharedBoard.canUndo && styles.toolBtnDisabled]}
              >
                <Text style={styles.toolText}>撤销</Text>
              </V2Pressable>
              <V2Pressable
                testID="shared-tool-redo"
                disabled={!app.sharedBoard.canRedo}
                onPress={() => app.sharedBoard.redo()}
                style={[styles.toolBtn, !app.sharedBoard.canRedo && styles.toolBtnDisabled]}
              >
                <Text style={styles.toolText}>重做</Text>
              </V2Pressable>
              {!nativeBoardActive ? (
                <>
                  <V2Pressable
                    testID="shared-tool-zoom-out"
                    onPress={() => setZoomScale((z) => Math.max(0.6, Number((z - 0.15).toFixed(2))))}
                    style={styles.toolBtn}
                  >
                    <Text style={styles.toolText}>缩小</Text>
                  </V2Pressable>
                  <V2Pressable
                    testID="shared-tool-zoom-in"
                    onPress={() => setZoomScale((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))}
                    style={styles.toolBtn}
                  >
                    <Text style={styles.toolText}>放大</Text>
                  </V2Pressable>
                </>
              ) : null}
              <V2Pressable
                testID="shared-tool-more"
                onPress={() => setMoreOpen((v) => !v)}
                style={styles.toolBtn}
              >
                <Text style={styles.toolText}>更多</Text>
              </V2Pressable>
            </View>

            {/* Pen color strip when pen active */}
            {toolMode === 'pen' ? (
              <View testID="shared-pen-colors" style={styles.colorStrip}>
                {PEN_COLORS.map((hex) => (
                  <Pressable
                    key={hex}
                    onPress={() => setPenColor(hex)}
                    style={[
                      styles.colorDot,
                      { backgroundColor: hex },
                      penColor === hex ? styles.colorDotActive : null,
                    ]}
                  />
                ))}
              </View>
            ) : null}

            {/* More menu dropdown */}
            {moreOpen ? (
              <View testID="shared-more-menu" style={styles.moreMenu}>
                <V2Pressable
                  testID="shared-clear-mine-btn"
                  onPress={handleClearMine}
                  style={styles.moreItem}
                >
                  <Text style={styles.moreDangerText}>清空我的内容</Text>
                </V2Pressable>
              </View>
            ) : null}

            {/* 3-second bottom undo toast */}
            {undoToast ? (
              <View testID="shared-board-toast" style={styles.toast}>
                <Text style={styles.toastText}>{undoToast}</Text>
                {undoToast === '已清空我的内容' && app.sharedBoard.canUndo ? (
                  <V2Pressable
                    testID="shared-board-toast-undo"
                    onPress={() => {
                      app.sharedBoard.undo();
                      setUndoToast(null);
                    }}
                    style={styles.toastUndoBtn}
                  >
                    <Text style={styles.toastUndoText}>撤销</Text>
                  </V2Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
        )}
      </View>

      {/* Text note composer modal */}
      <Modal supportedOrientations={MODAL_ORIENTATIONS}
        visible={textModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setTextModalOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>贴一条文字便签</Text>
            <TextInput
              testID="shared-text-input"
              value={draftText}
              onChangeText={setDraftText}
              placeholder="写下时间点、推理或疑问…"
              placeholderTextColor="rgba(244,241,230,0.42)"
              multiline
              autoFocus
              style={styles.modalInput}
            />
            <View style={styles.modalActions}>
              <V2Pressable onPress={() => setTextModalOpen(false)} style={styles.modalBtn}>
                <Text style={styles.modalBtnText}>取消</Text>
              </V2Pressable>
              <V2Pressable
                testID="shared-text-confirm"
                disabled={!draftText.trim()}
                onPress={handleAddText}
                style={[styles.modalBtn, styles.modalBtnPrimary]}
              >
                <Text style={styles.modalBtnPrimaryText}>贴到黑板</Text>
              </V2Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Clue card picker modal */}
      <Modal supportedOrientations={MODAL_ORIENTATIONS}
        visible={cardPickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setCardPickerOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>选一张线索卡贴到黑板</Text>
            <ScrollView style={styles.cardList}>
              {app.catalog.cards.length === 0 ? (
                <Text style={styles.emptyCardsText}>当前还没有已公开的线索卡。</Text>
              ) : (
                app.catalog.cards.map((card) => (
                  <V2Pressable
                    key={card.cardId}
                    testID={`shared-pick-card-${card.cardId}`}
                    onPress={() => {
                      app.sharedBoard.addCardReference({
                        cardId: card.cardId,
                        sourceLabel: card.displayName,
                      });
                      setCardPickerOpen(false);
                    }}
                    style={styles.cardPickRow}
                  >
                    <Text style={styles.cardPickTitle}>{card.displayName}</Text>
                    <Text style={styles.cardPickMeta}>{card.cardId}</Text>
                  </V2Pressable>
                ))
              )}
            </ScrollView>
            <View style={styles.modalActions}>
              <V2Pressable onPress={() => setCardPickerOpen(false)} style={styles.modalBtn}>
                <Text style={styles.modalBtnText}>关闭</Text>
              </V2Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <RoleSeatModal {...seatModal} />
      <ReadingSettingsModal {...controls.settings} />
    </Frame>
  );
}

export function BoardScreen(props: BoardScreenProps) {
  return (
    <V2Screen>
      <BoardScreenContent {...props} />
    </V2Screen>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    position: 'relative',
  },
  subTabBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 28,
    paddingVertical: 6,
    zIndex: 30,
  },
  subTabBtn: {
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    gap: 4,
  },
  subTabText: {
    fontSize: 15,
    fontFamily: SONG,
    letterSpacing: 1,
  },
  subTabLine: {
    width: 24,
    height: 2,
    borderRadius: 999,
  },
  sharedWrap: {
    flex: 1,
    position: 'relative',
  },
  mineWrap: {
    flex: 1,
  },
  topLeftOverlay: {
    position: 'absolute',
    top: 12,
    left: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    zIndex: 25,
  },
  viewersPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(18, 25, 22, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(244, 241, 230, 0.14)',
  },
  viewerAvatarWrap: {
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  viewerWritingRing: {
    borderColor: '#edd19a',
  },
  viewersLabel: {
    fontSize: 12,
    color: 'rgba(244, 241, 230, 0.78)',
    marginLeft: 2,
  },
  syncBadge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(237, 209, 154, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(237, 209, 154, 0.35)',
  },
  syncBadgeText: {
    fontSize: 12,
    color: '#edd19a',
  },
  toolbar: {
    position: 'absolute',
    top: 12,
    right: 68,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(18, 25, 22, 0.9)',
    borderWidth: 1,
    borderColor: 'rgba(244, 241, 230, 0.14)',
    zIndex: 25,
  },
  toolBtn: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
  },
  toolBtnActive: {
    backgroundColor: 'rgba(237, 209, 154, 0.22)',
  },
  toolBtnDisabled: {
    opacity: 0.36,
  },
  toolText: {
    fontSize: 12,
    color: 'rgba(244, 241, 230, 0.86)',
  },
  toolTextActive: {
    color: '#edd19a',
    fontWeight: '600',
  },
  colorStrip: {
    position: 'absolute',
    top: 56,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(18, 25, 22, 0.92)',
    borderWidth: 1,
    borderColor: 'rgba(244, 241, 230, 0.14)',
    zIndex: 25,
  },
  colorDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  colorDotActive: {
    borderColor: '#121816',
    transform: [{ scale: 1.15 }],
  },
  moreMenu: {
    position: 'absolute',
    top: 56,
    right: 16,
    padding: 6,
    borderRadius: 12,
    backgroundColor: 'rgba(18, 25, 22, 0.96)',
    borderWidth: 1,
    borderColor: 'rgba(244, 241, 230, 0.16)',
    zIndex: 30,
  },
  moreItem: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  moreDangerText: {
    fontSize: 13,
    color: '#ff8a7a',
  },
  toast: {
    position: 'absolute',
    bottom: 18,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: 'rgba(18, 25, 22, 0.95)',
    borderWidth: 1,
    borderColor: 'rgba(237, 209, 154, 0.34)',
    zIndex: 35,
  },
  toastText: {
    fontSize: 13,
    color: '#f4f1e6',
  },
  toastUndoBtn: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(237, 209, 154, 0.22)',
  },
  toastUndoText: {
    fontSize: 12,
    color: '#edd19a',
    fontWeight: '600',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.56)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 18,
    padding: 18,
    backgroundColor: '#19221f',
    borderWidth: 1,
    borderColor: 'rgba(237, 209, 154, 0.24)',
    gap: 12,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#f4f1e6',
    fontFamily: SONG,
  },
  modalInput: {
    minHeight: 96,
    borderRadius: 12,
    padding: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    color: '#f4f1e6',
    fontSize: 14,
    lineHeight: 20,
    textAlignVertical: 'top',
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  modalBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  modalBtnText: {
    fontSize: 13,
    color: '#f4f1e6',
  },
  modalBtnPrimary: {
    backgroundColor: '#edd19a',
  },
  modalBtnPrimaryText: {
    fontSize: 13,
    color: '#181e1c',
    fontWeight: '600',
  },
  cardList: {
    maxHeight: 260,
  },
  emptyCardsText: {
    fontSize: 13,
    color: 'rgba(244, 241, 230, 0.58)',
    paddingVertical: 16,
    textAlign: 'center',
  },
  cardPickRow: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    marginBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cardPickTitle: {
    fontSize: 14,
    color: '#f4f1e6',
    fontFamily: SONG,
  },
  cardPickMeta: {
    fontSize: 11,
    color: 'rgba(244, 241, 230, 0.5)',
  },
});
