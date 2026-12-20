import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  KeyboardAvoidingView,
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
import { clampBoardZoom } from '../components/boardConstants';
import { PersonalBoardPanel } from '../components/PersonalBoardPanel';
import { WebDialogContainer } from '../components/WebDialogContainer';
import type { PersonalBoardLassoSelection } from '../components/PersonalBoardCanvas';
import {
  isSharedBoardNativeActive,
  SharedBoardCanvas,
  type SharedBoardCardDisplay,
  type SharedBoardToolMode,
} from '../components/SharedBoardCanvas';
import { Frame } from '../v2/Frame';
import { ExtraIconButton } from '../v2-pages/icons';
import { Avatar, IconButton, LiveStatusRegion, V2Pressable } from '../v2/kit';
import { V2_LAYERS } from '../v2/layers';
import { SONG, fade, mix, useV2 } from '../v2/theme';
import { ReadingSettingsModal } from '../v2-pages/ReadingSettingsModal';
import { RoleSeatModal } from '../v2-pages/RoleSeatModal';
import { MODAL_ORIENTATIONS } from '../utils/modalOrientations';
import { useSessionFrame } from './ReaderPort';
import { V2Screen } from './V2Screen';

export type BoardSubTab = 'shared' | 'mine';

export interface BoardScreenProps {
  justReconnected?: boolean;
  onDevices?: () => void;
  initialSubTab?: BoardSubTab;
}

function BoardScreenContent({
  justReconnected = false,
  onDevices = () => {},
  initialSubTab = 'mine',
}: BoardScreenProps) {
  const app = useAppState();
  const { frame, seatModal, controls } = useSessionFrame(justReconnected, onDevices);
  const { c, dark, dt, db } = useV2();

  const penColors = useMemo(
    () => [c.ink, c.acc, c.modelClaude, dark ? c.glow : '#2c6b4f'] as const,
    [c.ink, c.acc, c.modelClaude, c.glow, dark],
  );
  const themed = useMemo(
    () => ({
      viewersPill: { backgroundColor: mix(c.pop, 0.88), borderColor: c.hair },
      viewerWritingRing: { borderColor: c.acc },
      viewersLabel: { color: c.ink2 },
      syncBadge: { backgroundColor: mix(c.acc, 0.16), borderColor: mix(c.acc, 0.35) },
      syncBadgeText: { color: c.acc },
      syncErrorBanner: { backgroundColor: mix(c.modelClaude, 0.14), borderColor: mix(c.modelClaude, 0.4) },
      syncErrorText: { color: c.modelClaude },
      syncRetryBtn: { backgroundColor: mix(c.modelClaude, 0.18) },
      syncRetryText: { color: c.modelClaude },
      toolbar: { backgroundColor: mix(c.pop, 0.9), borderColor: c.hair },
      toolBtnActive: { backgroundColor: mix(c.acc, 0.22) },
      toolText: { color: mix(c.ink, 0.86) },
      toolTextActive: { color: c.acc },
      colorStrip: { backgroundColor: mix(c.pop, 0.92), borderColor: c.hair },
      colorDotActive: { borderColor: c.ink },
      moreMenu: { backgroundColor: mix(c.pop, 0.96), borderColor: c.hair },
      moreDangerText: { color: c.modelClaude },
      toast: { backgroundColor: mix(c.pop, 0.95), borderColor: mix(c.acc, 0.34) },
      toastText: { color: c.ink },
      toastUndoBtn: { backgroundColor: mix(c.acc, 0.22) },
      toastUndoText: { color: c.acc },
      modalBackdrop: { backgroundColor: fade(0.56) },
      modalCard: { backgroundColor: c.pop, borderColor: mix(c.acc, 0.24) },
      modalTitle: { color: c.ink },
      modalInput: { backgroundColor: c.soft, color: c.ink },
      modalBtn: { backgroundColor: c.soft },
      modalBtnText: { color: c.ink },
      modalBtnPrimary: { backgroundColor: c.acc },
      modalBtnPrimaryDisabled: { backgroundColor: c.soft },
      modalBtnPrimaryText: { color: c.on },
      modalBtnPrimaryTextDisabled: { color: c.ink3 },
      emptyCardsText: { color: c.ink3 },
      cardPickRow: { backgroundColor: c.soft },
      cardPickTitle: { color: c.ink },
      cardPickMeta: { color: c.ink3 },
    }),
    [c],
  );

  const [subTab, setSubTab] = useState<BoardSubTab>(initialSubTab);
  const nativeBoardActive = useMemo(() => isSharedBoardNativeActive(), []);
  const [toolMode, setToolMode] = useState<SharedBoardToolMode>('scroll');
  const [penColorIndex, setPenColorIndex] = useState<number>(0);
  const penColor = penColors[penColorIndex] ?? penColors[0];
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

  // Web keyboard undo/redo shortcut + system clipboard text paste -> text box
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const isEditable = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      return Boolean(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable));
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (isEditable(ev.target)) return;
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'z') {
        ev.preventDefault();
        if (subTab === 'shared') {
          if (ev.shiftKey) app.sharedBoard.redo();
          else app.sharedBoard.undo();
        } else {
          if (ev.shiftKey) app.personalBoard.redo();
          else app.personalBoard.undo();
        }
      }
    };
    const onPaste = (ev: ClipboardEvent) => {
      if (isEditable(ev.target)) return;
      const text = ev.clipboardData?.getData('text/plain')?.trim() ?? '';
      if (!text) return;
      ev.preventDefault();
      if (subTab === 'shared') {
        app.sharedBoard.addTextBox({ text, autoWidth: true });
      } else {
        app.personalBoard.addTextBox({
          text,
          page: 0,
          phaseTitle: app.ui?.phaseTitle ?? null,
          autoWidth: true,
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('paste', onPaste);
    };
  }, [app.personalBoard, app.sharedBoard, app.ui?.phaseTitle, subTab]);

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

  const availableCards = useMemo(
    () => app.catalog.cards.filter((card) => card.isAvailable !== false),
    [app.catalog.cards],
  );

  const cardsById = useMemo(
    () => new Map(availableCards.map((card) => [card.cardId, card])),
    [availableCards],
  );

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

  const changeToolMode = useCallback((next: SharedBoardToolMode) => {
    setToolMode(next);
    if (next !== 'lasso') {
      setLassoSelection(null);
    }
  }, []);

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
          sourcePage: el.sourcePage ?? 0,
          sourceRoleId: el.sourceRoleId ?? el.authorRoleId,
          sourceLabel: el.sourceLabel ?? el.cardId,
          width: el.width,
          height: el.height,
        });
      } else {
        app.appClipboard.write(scope, {
          kind: 'text',
          text: el.text ?? '',
          sourcePage: el.sourcePage ?? 0,
          sourceRoleId: el.sourceRoleId ?? el.authorRoleId,
          sourceLabel: el.sourceLabel ?? '共享黑板便签',
          width: el.width,
          height: el.height,
          autoWidth: el.autoWidth ?? false,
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
    const bundle = app.sharedBoard.buildClipboardBundle(lassoSelection);
    if (!bundle) return;
    app.appClipboard.write(scope, bundle);
    showToast('已复制选中内容', 2000);
  }, [app.boardIsolationScope, app.appClipboard, app.sharedBoard, lassoSelection, showToast]);

  const handleCopyPersonalEntry = useCallback(
    (entry: NotebookEntry) => {
      const scope = app.boardIsolationScope;
      if (!scope) {
        showToast('当前对局尚未就绪，暂无法复制', 2200);
        return;
      }
      const bundle = app.personalBoard.buildClipboardBundle({ entryIds: [entry.id], strokeIds: [] });
      if (!bundle) return;
      app.appClipboard.write(scope, bundle);
      showToast('已复制，可贴到共享黑板', 2000);
    },
    [app.boardIsolationScope, app.appClipboard, app.personalBoard, showToast],
  );

  const handleCopyPersonalLasso = useCallback(
    (selection: PersonalBoardLassoSelection) => {
      const scope = app.boardIsolationScope;
      if (!scope) {
        showToast('当前对局尚未就绪，暂无法复制', 2200);
        return;
      }
      const bundle = app.personalBoard.buildClipboardBundle(selection);
      if (!bundle) return;
      app.appClipboard.write(scope, bundle);
      showToast('已复制选中内容，可贴到共享黑板', 2000);
    },
    [app.boardIsolationScope, app.appClipboard, app.personalBoard, showToast],
  );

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

  const handleRetrySync = useCallback(() => {
    void app.sharedBoard.syncFromServer().then(() => app.sharedBoard.flushPendingOps());
  }, [app.sharedBoard]);

  const handleDeleteElement = useCallback(
    (id: string) => {
      const res = app.sharedBoard.deleteElement(id);
      if (!res.ok) {
        showToast(res.error ?? '删除失败', 2600);
      }
    },
    [app.sharedBoard, showToast],
  );

  const viewers = app.sharedBoard.viewers;
  const pendingCount = app.sharedBoard.pendingCount;
  const syncError = app.sharedBoard.lastError;
  const hasClipItem = app.appClipboard.hasItem(app.boardIsolationScope);

  const sharedTools =
    subTab === 'shared' ? (
      <>
        <ExtraIconButton
          testID="shared-tool-pen"
          icon="pen"
          label="笔"
          on={toolMode === 'pen'}
          onPress={() => {
            setMoreOpen(false);
            changeToolMode(toolMode === 'pen' ? 'scroll' : 'pen');
          }}
        />
        <ExtraIconButton
          testID="shared-tool-text"
          icon="textBox"
          label="文字"
          on={toolMode === 'text'}
          onPress={() => {
            setMoreOpen(false);
            changeToolMode(toolMode === 'text' ? 'scroll' : 'text');
          }}
        />
        <IconButton
          testID="shared-tool-lasso"
          icon="lasso"
          label="整理"
          on={toolMode === 'lasso'}
          onPress={() => {
            setMoreOpen(false);
            if (toolMode === 'lasso') {
              changeToolMode('scroll');
            } else {
              changeToolMode('lasso');
            }
          }}
        />
        <IconButton
          testID="shared-tool-more"
          icon="more"
          label="更多"
          on={moreOpen}
          onPress={() => {
            setLassoSelection(null);
            setMoreOpen((v) => !v);
          }}
        />
      </>
    ) : undefined;

  const boardOverlay = (
    <>
      {/* Top-centered「我的 / 共享」toggle aligned with frame banner (默认我的) */}
      <View
        style={[styles.subTabBar, { top: 14 + dt }]}
        testID="board-subtab-bar"
        pointerEvents="box-none"
        accessibilityRole="tablist"
        accessibilityLabel="黑板视图切换"
      >
        <V2Pressable
          testID="board-subtab-mine"
          accessibilityRole="tab"
          accessibilityState={{ selected: subTab === 'mine' }}
          onPress={() => {
            setMoreOpen(false);
            setLassoSelection(null);
            setSubTab('mine');
          }}
          style={styles.subTabBtn}
        >
          <Text
            style={[
              styles.subTabText,
              subTab === 'mine' ? { color: c.ink, fontWeight: '600' } : { color: c.ink3 },
            ]}
          >
            我的
          </Text>
          {subTab === 'mine' ? <View style={[styles.subTabLine, { backgroundColor: c.ink }]} /> : null}
        </V2Pressable>

        <V2Pressable
          testID="board-subtab-shared"
          accessibilityRole="tab"
          accessibilityState={{ selected: subTab === 'shared' }}
          onPress={() => {
            setMoreOpen(false);
            setLassoSelection(null);
            setSubTab('shared');
          }}
          style={styles.subTabBtn}
        >
          <Text
            style={[
              styles.subTabText,
              subTab === 'shared' ? { color: c.ink, fontWeight: '600' } : { color: c.ink3 },
            ]}
          >
            共享
          </Text>
          {subTab === 'shared' ? <View style={[styles.subTabLine, { backgroundColor: c.ink }]} /> : null}
        </V2Pressable>
      </View>

      {/* Shared board more menu dropdown (houses secondary & fallback controls) */}
      {subTab === 'shared' && moreOpen ? (
        <WebDialogContainer
          visible
          accessibilityLabel="共享黑板更多工具"
          onClose={() => setMoreOpen(false)}
          testID="shared-more-menu"
          style={[
            styles.moreMenu,
            themed.moreMenu,
            { top: 72 + dt, right: 64 },
          ]}
        >
          <V2Pressable
            testID="shared-tool-scroll"
            accessibilityRole="button"
            accessibilityLabel="移动画布"
            onPress={() => {
              changeToolMode('scroll');
              setMoreOpen(false);
            }}
            style={[styles.moreItem, toolMode === 'scroll' && themed.toolBtnActive]}
          >
            <Text style={[styles.toolText, themed.toolText, toolMode === 'scroll' && themed.toolTextActive]}>
              移动画布
            </Text>
          </V2Pressable>
          <V2Pressable
            testID="shared-tool-eraser"
            accessibilityRole="button"
            accessibilityLabel="橡皮"
            onPress={() => {
              changeToolMode(toolMode === 'eraser' ? 'scroll' : 'eraser');
              setMoreOpen(false);
            }}
            style={[styles.moreItem, toolMode === 'eraser' && themed.toolBtnActive]}
          >
            <Text style={[styles.toolText, themed.toolText, toolMode === 'eraser' && themed.toolTextActive]}>
              橡皮
            </Text>
          </V2Pressable>
          <V2Pressable
            testID="shared-tool-card"
            accessibilityRole="button"
            accessibilityLabel="贴线索卡"
            onPress={() => {
              setMoreOpen(false);
              setCardPickerOpen(true);
            }}
            style={styles.moreItem}
          >
            <Text style={[styles.toolText, themed.toolText]}>贴线索卡</Text>
          </V2Pressable>
          {hasClipItem ? (
            <V2Pressable
              testID="shared-tool-paste"
              accessibilityRole="button"
              accessibilityLabel="粘贴到共享黑板"
              onPress={() => {
                setMoreOpen(false);
                handlePasteAt();
              }}
              style={styles.moreItem}
            >
              <Text style={[styles.toolText, { color: c.acc }]}>粘贴</Text>
            </V2Pressable>
          ) : null}
          <V2Pressable
            testID="shared-tool-undo"
            accessibilityRole="button"
            accessibilityLabel="撤销"
            accessibilityState={{ disabled: !app.sharedBoard.canUndo }}
            disabled={!app.sharedBoard.canUndo}
            onPress={() => {
              app.sharedBoard.undo();
              setMoreOpen(false);
            }}
            style={[styles.moreItem, !app.sharedBoard.canUndo && styles.toolBtnDisabled]}
          >
            <Text style={[styles.toolText, themed.toolText]}>撤销</Text>
          </V2Pressable>
          <V2Pressable
            testID="shared-tool-redo"
            accessibilityRole="button"
            accessibilityLabel="重做"
            accessibilityState={{ disabled: !app.sharedBoard.canRedo }}
            disabled={!app.sharedBoard.canRedo}
            onPress={() => {
              app.sharedBoard.redo();
              setMoreOpen(false);
            }}
            style={[styles.moreItem, !app.sharedBoard.canRedo && styles.toolBtnDisabled]}
          >
            <Text style={[styles.toolText, themed.toolText]}>重做</Text>
          </V2Pressable>
          {!nativeBoardActive ? (
            <>
              <V2Pressable
                testID="shared-tool-zoom-out"
                accessibilityRole="button"
                accessibilityLabel="缩小画布"
                onPress={() => setZoomScale((z) => clampBoardZoom(z - 0.15))}
                style={styles.moreItem}
              >
                <Text style={[styles.toolText, themed.toolText]}>缩小画布</Text>
              </V2Pressable>
              <V2Pressable
                testID="shared-tool-zoom-in"
                accessibilityRole="button"
                accessibilityLabel="放大画布"
                onPress={() => setZoomScale((z) => clampBoardZoom(z + 0.15))}
                style={styles.moreItem}
              >
                <Text style={[styles.toolText, themed.toolText]}>放大画布</Text>
              </V2Pressable>
            </>
          ) : null}
          <View style={[styles.moreDivider, { backgroundColor: c.hair }]} />
          <V2Pressable
            testID="shared-clear-mine-btn"
            accessibilityRole="button"
            accessibilityLabel="清空我的内容"
            onPress={handleClearMine}
            style={styles.moreItem}
          >
            <Text style={[styles.moreDangerText, themed.moreDangerText]}>清空我的内容</Text>
          </V2Pressable>
        </WebDialogContainer>
      ) : null}
    </>
  );

  return (
    <Frame {...frame} section="board" tools={sharedTools} overlay={boardOverlay}>
      <View style={styles.container}>
        {subTab === 'mine' ? (
          <View testID="board-mine-container" style={styles.mineWrap}>
            <PersonalBoardPanel
              entries={app.readerNotes.entries}
              strokes={app.personalBoard.strokes}
              currentPageNum={app.page}
              canUndo={app.personalBoard.canUndo}
              canRedo={app.personalBoard.canRedo}
              hasClipboardItem={app.appClipboard.hasItem(app.boardIsolationScope)}
              allowFingerDrawing={false}
              showToolPicker={subTab === 'mine'}
              onAddTextBox={(text, pageNum) =>
                app.personalBoard.addTextBox({ text, page: pageNum, phaseTitle: app.ui?.phaseTitle ?? null })
              }
              onCreateTextBox={(rect, autoWidth) => {
                const entry = app.personalBoard.addTextBox({
                  text: '',
                  allowEmpty: true,
                  page: 0,
                  phaseTitle: app.ui?.phaseTitle ?? null,
                  x: rect.x,
                  y: rect.y,
                  width: rect.width,
                  height: rect.height,
                  autoWidth,
                });
                return entry?.id ?? null;
              }}
              onResizeEntry={(id, frame, autoWidth) =>
                app.personalBoard.resizeEntry(id, frame, autoWidth)
              }
              onCopyEntry={handleCopyPersonalEntry}
              onCopyLasso={handleCopyPersonalLasso}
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
                app.personalBoard.pasteFromClipboard(item, x, y, app.ui?.phaseTitle ?? null);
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
              onZoomScaleChange={setZoomScale}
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
              onResizeElement={(id, frame, autoWidth) =>
                app.sharedBoard.resizeElement(id, frame, autoWidth)
              }
              onCreateTextBox={(rect, autoWidth) => {
                const el = app.sharedBoard.addTextBox({
                  text: '',
                  x: rect.x,
                  y: rect.y,
                  width: rect.width,
                  height: rect.height,
                  autoWidth,
                });
                return el?.id ?? null;
              }}
              onUpdateElementText={(id, text) => app.sharedBoard.updateElementText(id, text)}
              onDeleteElement={handleDeleteElement}
              onDeleteStroke={(id) => app.sharedBoard.deleteOwnStroke(id)}
              onCopyElement={handleCopyElement}
              onOpenCard={(cardId) => app.jumpToCard(cardId)}
              onJumpToSource={handleSharedJumpToSource}
              onSelectLasso={(rect: BoardRect) => setLassoSelection(app.sharedBoard.selectInRect(rect))}
              onSelectLassoExact={setLassoSelection}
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

            {/* Top-left bare online viewer avatars + offline sync badge */}
            <View pointerEvents="box-none" style={[styles.topLeftOverlay, { top: 76 + dt }]}>
              {viewers.length > 0 ? (
                <View testID="shared-board-viewers" style={styles.viewersRow}>
                  {viewers.map((v) => {
                    const roleInfo = roleMap.get(v.roleId);
                    const name = roleInfo?.displayName ?? v.roleId;
                    const face = roleInfo?.seatImage ? seatImageSource(app.api, roleInfo.seatImage) ?? null : null;
                    return (
                      <View
                        key={v.roleId}
                        testID={`shared-board-viewer-${v.roleId}`}
                        accessibilityLabel={v.writing ? `${name}正在写` : `${name}在看`}
                        style={[
                          styles.viewerAvatarWrap,
                          v.writing
                            ? {
                                borderColor: c.acc,
                                borderWidth: 1.5,
                                padding: 1.5,
                              }
                            : null,
                        ]}
                      >
                        <Avatar source={face} name={name} size={34} decorative />
                      </View>
                    );
                  })}
                </View>
              ) : null}

              {!app.online || pendingCount > 0 ? (
                <View testID="shared-board-sync-badge" style={[styles.syncBadge, themed.syncBadge]}>
                  <Text style={[styles.syncBadgeText, themed.syncBadgeText]}>
                    {!app.online
                      ? pendingCount > 0
                        ? `离线暂存 · ${pendingCount} 项待同步`
                        : '离线编辑中'
                      : `正在同步 · ${pendingCount} 项`}
                  </Text>
                </View>
              ) : null}

              {syncError ? (
                <LiveStatusRegion
                  mode="alert"
                  testID="shared-board-error-banner"
                  style={[styles.syncErrorBanner, themed.syncErrorBanner]}
                >
                  <Text style={[styles.syncErrorText, themed.syncErrorText]}>{syncError}</Text>
                  <V2Pressable
                    testID="shared-board-retry-btn"
                    accessibilityRole="button"
                    accessibilityLabel="重试同步"
                    onPress={handleRetrySync}
                    style={[styles.syncRetryBtn, themed.syncRetryBtn]}
                  >
                    <Text style={[styles.syncRetryText, themed.syncRetryText]}>重试</Text>
                  </V2Pressable>
                </LiveStatusRegion>
              ) : null}
            </View>

            {/* Pen color strip when pen active */}
            {toolMode === 'pen' ? (
              <View
                testID="shared-pen-colors"
                accessibilityRole="radiogroup"
                accessibilityLabel="共享黑板笔色"
                style={[styles.colorStrip, themed.colorStrip, { top: 74 + dt, right: 26 }]}
              >
                {penColors.map((hex, index) => (
                  <Pressable
                    key={`${index}-${hex}`}
                    accessibilityRole="radio"
                    accessibilityLabel={`选择笔色 ${index + 1}`}
                    accessibilityState={{ checked: penColorIndex === index }}
                    hitSlop={{ top: 5, bottom: 5, left: 4, right: 4 }}
                    onPress={() => setPenColorIndex(index)}
                    style={styles.colorDotHit}
                  >
                    <View
                      style={[
                        styles.colorDot,
                        { backgroundColor: hex },
                        penColorIndex === index ? [styles.colorDotActive, themed.colorDotActive] : null,
                      ]}
                    />
                  </Pressable>
                ))}
              </View>
            ) : null}

            {/* 3-second bottom undo toast */}
            {undoToast ? (
              <LiveStatusRegion
                mode="status"
                testID="shared-board-toast"
                style={[styles.toast, themed.toast, { bottom: 82 + db }]}
              >
                <Text style={[styles.toastText, themed.toastText]}>{undoToast}</Text>
                {undoToast === '已清空我的内容' && app.sharedBoard.canUndo ? (
                  <V2Pressable
                    testID="shared-board-toast-undo"
                    accessibilityRole="button"
                    accessibilityLabel="撤销清空"
                    onPress={() => {
                      app.sharedBoard.undo();
                      setUndoToast(null);
                    }}
                    style={[styles.toastUndoBtn, themed.toastUndoBtn]}
                  >
                    <Text style={[styles.toastUndoText, themed.toastUndoText]}>撤销</Text>
                  </V2Pressable>
                ) : null}
              </LiveStatusRegion>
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
        <WebDialogContainer
          visible={textModalOpen}
          accessibilityLabel="贴一条文字便签"
          onClose={() => setTextModalOpen(false)}
          accessibilityViewIsModal
          style={[styles.modalBackdrop, themed.modalBackdrop]}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={styles.modalKeyboardAvoid}
          >
            <View style={[styles.modalCard, themed.modalCard]}>
              <Text style={[styles.modalTitle, themed.modalTitle]}>贴一条文字便签</Text>
              <TextInput
                testID="shared-text-input"
                accessibilityLabel="便签内容"
                value={draftText}
                onChangeText={setDraftText}
                placeholder="写下时间点、推理或疑问…"
                placeholderTextColor={c.ink3}
                multiline
                autoFocus
                style={[styles.modalInput, themed.modalInput]}
              />
              <View style={styles.modalActions}>
                <V2Pressable
                  accessibilityRole="button"
                  accessibilityLabel="取消贴便签"
                  onPress={() => setTextModalOpen(false)}
                  style={[styles.modalBtn, themed.modalBtn]}
                >
                  <Text style={[styles.modalBtnText, themed.modalBtnText]}>取消</Text>
                </V2Pressable>
                <V2Pressable
                  testID="shared-text-confirm"
                  accessibilityRole="button"
                  accessibilityLabel="贴到黑板"
                  accessibilityState={{ disabled: !draftText.trim() }}
                  disabled={!draftText.trim()}
                  onPress={handleAddText}
                  style={[
                    styles.modalBtn,
                    draftText.trim() ? themed.modalBtnPrimary : themed.modalBtnPrimaryDisabled,
                  ]}
                >
                  <Text
                    style={[
                      styles.modalBtnPrimaryText,
                      draftText.trim() ? themed.modalBtnPrimaryText : themed.modalBtnPrimaryTextDisabled,
                    ]}
                  >
                    贴到黑板
                  </Text>
                </V2Pressable>
              </View>
            </View>
          </KeyboardAvoidingView>
        </WebDialogContainer>
      </Modal>

      {/* Clue card picker modal */}
      <Modal supportedOrientations={MODAL_ORIENTATIONS}
        visible={cardPickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setCardPickerOpen(false)}
      >
        <WebDialogContainer
          visible={cardPickerOpen}
          accessibilityLabel="选一张线索卡贴到黑板"
          onClose={() => setCardPickerOpen(false)}
          accessibilityViewIsModal
          style={[styles.modalBackdrop, themed.modalBackdrop]}
        >
          <View style={[styles.modalCard, themed.modalCard]}>
            <Text style={[styles.modalTitle, themed.modalTitle]}>选一张线索卡贴到黑板</Text>
            <ScrollView style={styles.cardList}>
              {availableCards.length === 0 ? (
                <Text style={[styles.emptyCardsText, themed.emptyCardsText]}>当前还没有已公开的线索卡。</Text>
              ) : (
                availableCards.map((card) => {
                  const id = card.cardId;
                  return (
                    <V2Pressable
                      key={id}
                      testID={`shared-pick-card-${id}`}
                      accessibilityRole="button"
                      accessibilityLabel={`贴线索卡 ${card.displayName}`}
                      onPress={() => {
                        app.sharedBoard.addCardReference({
                          cardId: id,
                          sourceLabel: card.displayName,
                        });
                        setCardPickerOpen(false);
                      }}
                      style={[styles.cardPickRow, themed.cardPickRow]}
                    >
                      <Text style={[styles.cardPickTitle, themed.cardPickTitle]}>{card.displayName}</Text>
                      <Text style={[styles.cardPickMeta, themed.cardPickMeta]}>
                        {card.groupDisplayName || card.groupName || '线索卡'}
                      </Text>
                    </V2Pressable>
                  );
                })
              )}
            </ScrollView>
            <View style={styles.modalActions}>
              <V2Pressable
                accessibilityRole="button"
                accessibilityLabel="关闭线索卡选择"
                onPress={() => setCardPickerOpen(false)}
                style={[styles.modalBtn, themed.modalBtn]}
              >
                <Text style={[styles.modalBtnText, themed.modalBtnText]}>关闭</Text>
              </V2Pressable>
            </View>
          </View>
        </WebDialogContainer>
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
    position: 'absolute',
    left: 0,
    right: 0,
    height: 50,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 30,
    zIndex: V2_LAYERS.frameChrome + 1,
  },
  subTabBtn: {
    alignItems: 'center',
    paddingHorizontal: 4,
    paddingVertical: 4,
    gap: 4,
  },
  subTabText: {
    fontSize: 20,
    fontFamily: SONG,
    letterSpacing: 1,
  },
  subTabLine: {
    width: '100%',
    height: 1.5,
    borderRadius: 1,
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
    top: 76,
    left: 30,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    zIndex: V2_LAYERS.floatingPill,
  },
  viewersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  viewerAvatarWrap: {
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  moreDivider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 4,
    marginHorizontal: 8,
  },
  viewersLabel: {
    fontSize: 12,
    marginLeft: 2,
  },
  syncBadge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  syncBadgeText: {
    fontSize: 12,
  },
  syncErrorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  syncErrorText: {
    fontSize: 12,
  },
  syncRetryBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    minHeight: 32,
    justifyContent: 'center',
    borderRadius: 999,
  },
  syncRetryText: {
    fontSize: 12,
    fontWeight: '600',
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
    borderWidth: 1,
    zIndex: V2_LAYERS.floatingPill,
  },
  toolBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    minHeight: 36,
    justifyContent: 'center',
    borderRadius: 999,
  },
  toolBtnDisabled: {
    opacity: 0.36,
  },
  toolText: {
    fontSize: 12,
  },
  toolTextActive: {
    fontWeight: '600',
  },
  colorStrip: {
    position: 'absolute',
    top: 56,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    zIndex: V2_LAYERS.floatingPill,
  },
  colorDotHit: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 17,
  },
  colorDot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  colorDotActive: {
    transform: [{ scale: 1.15 }],
  },
  moreMenu: {
    position: 'absolute',
    top: 56,
    right: 16,
    padding: 6,
    borderRadius: 12,
    borderWidth: 1,
    zIndex: V2_LAYERS.bottomDock,
  },
  moreItem: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    minHeight: 38,
    justifyContent: 'center',
    borderRadius: 8,
  },
  moreDangerText: {
    fontSize: 13,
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
    borderWidth: 1,
    zIndex: V2_LAYERS.toast,
  },
  toastText: {
    fontSize: 13,
  },
  toastUndoBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    minHeight: 32,
    justifyContent: 'center',
    borderRadius: 999,
  },
  toastUndoText: {
    fontSize: 12,
    fontWeight: '600',
  },
  modalBackdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  modalKeyboardAvoid: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    gap: 12,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '600',
    fontFamily: SONG,
  },
  modalInput: {
    minHeight: 96,
    borderRadius: 12,
    padding: 12,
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
  },
  modalBtnText: {
    fontSize: 13,
  },
  modalBtnPrimaryText: {
    fontSize: 13,
    fontWeight: '600',
  },
  cardList: {
    maxHeight: 260,
  },
  emptyCardsText: {
    fontSize: 13,
    paddingVertical: 16,
    textAlign: 'center',
  },
  cardPickRow: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    marginBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cardPickTitle: {
    fontSize: 14,
    fontFamily: SONG,
  },
  cardPickMeta: {
    fontSize: 11,
  },
});
