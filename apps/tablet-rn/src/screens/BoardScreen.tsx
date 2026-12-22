import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, Image, Platform, Text } from 'react-native';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import { cardFaceAspectRatio } from '../data/models';
import { cardImageSource, cardThumbImageSource, seatImageSource } from '../data/pageImages';
import { resolveBoardEntriesWithLayout, validateSourceJumpBack } from '../data/personalBoardStore';
import type { SharedBoardStroke } from '../data/sharedBoardStore';
import { shareBoardImage } from '../data/boardImage';
import { resolveClueGroupLabel } from '../utils/clueIndex';
import { LiveStatusRegion } from '../v2/liveRegion';
import { ReadingSettingsModal } from '../v2-pages/ReadingSettingsModal';
import { RoleSeatModal } from '../v2-pages/RoleSeatModal';
import { Board, type BoardProps, type BoardTab } from '../v3/Board';
import type { BoardCardDisplay, BoardItem } from '../v3/BoardItems';
import type { Clue, ClueImage } from '../v3/clueLayout';
import { useSessionFrame } from './ReaderPort';
import { orderCards } from './utils/clueBindings';
import { V2Screen } from './V2Screen';

export type BoardSubTab = BoardTab;

export interface BoardScreenProps {
  justReconnected?: boolean;
  onDevices?: () => void;
  initialSubTab?: BoardSubTab;
}

const NO_STROKES: readonly SharedBoardStroke[] = [];
const noDevices = () => {};

function BoardScreenContent({ justReconnected = false, onDevices = noDevices, initialSubTab = 'mine' }: BoardScreenProps) {
  const app = useAppState();
  const { sharedBoard, personalBoard, readerNotes, appClipboard } = app;
  const { frame, seatModal, controls } = useSessionFrame(justReconnected, onDevices);
  const [tab, setTab] = useState<BoardTab>(initialSubTab);
  const shared = tab === 'shared';

  const watch = useCallback((listener: () => void) => {
    const off = [sharedBoard, personalBoard, readerNotes, appClipboard].map(store => store.subscribe(listener));
    return () => off.forEach(stop => stop());
  }, [sharedBoard, personalBoard, readerNotes, appClipboard]);
  const revision = useCallback(() => [sharedBoard, personalBoard, readerNotes, appClipboard].map(store => store.revision).join(':'), [sharedBoard, personalBoard, readerNotes, appClipboard]);
  useSyncExternalStore(watch, revision, revision);

  // ---------- 提示 ----------
  const [tip, setTip] = useState<BoardProps['tip']>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const say = useCallback((text: string, ms = 2400, onUndo?: () => void) => {
    setTip({ text, onUndo });
    if (Platform.OS !== 'web') AccessibilityInfo?.announceForAccessibility?.(text);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setTip(null), ms);
  }, []);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  // ---------- 上线、下线、谁在看 ----------
  useEffect(() => {
    if (!sharedBoard.currentRoleId && (app.myRoleId || app.catalog.mine)) void app.bindReaderNotes();
    if (app.online) void sharedBoard.syncFromServer().then(() => sharedBoard.flushPendingOps());
    return () => { sharedBoard.setViewing(false); void sharedBoard.sendPresence(false, false); };
  }, [app, sharedBoard, app.online]);
  const onWriting = useCallback((writing: boolean) => {
    sharedBoard.setViewing(shared);
    void sharedBoard.sendPresence(shared, shared && writing);
  }, [sharedBoard, shared]);

  const phase = app.ui?.phaseTitle ?? null;
  const me = app.myRoleId ?? app.catalog.mine ?? sharedBoard.currentRoleId;
  const roles = app.catalog.roles;
  const resolveRoleName = useCallback((id: string) => roles.find(r => r.roleId === id)?.displayName ?? id, [roles]);

  // ---------- 线索卡 ----------
  // cardViews 是原地改的，用签名认出翻面，板上的卡跟着换
  const cardsSignature = app.catalog.cards.map(card => {
    const view = app.cardViews.get(card.cardId);
    return `${card.cardId}:${card.isAvailable === false ? 0 : 1}:${view?.showBack ? 1 : 0}:${view?.seen ? 1 : 0}:${view?.version ?? 0}`;
  }).join('|');
  const resolveCardDisplay = useCallback((cardId: string): BoardCardDisplay => {
    void cardsSignature;
    const card = app.catalog.cards.find(x => x.cardId === cardId && x.isAvailable !== false) ?? null, now = app.cardViews.get(cardId);
    const view = now ? { ...now } : null;
    if (!card) return { card: null, view, frontUri: null, backUri: null };
    const front = cardImageSource(app, cardId, 'front'), back = card.hasBack ? cardImageSource(app, cardId, 'back') : null;
    return {
      card, view,
      frontUri: front.kind === 'uri' ? front.uri ?? null : null, frontHeaders: front.kind === 'uri' ? front.headers : undefined,
      backUri: back?.kind === 'uri' ? back.uri ?? null : null, backHeaders: back?.kind === 'uri' ? back.headers : undefined,
    };
  }, [app, cardsSignature]);
  const { clues, groupName } = useMemo(() => {
    void cardsSignature;
    const cards = orderCards(app.catalog.cards, app.catalog.clueGroups);
    const meta = new Map((app.catalog.clueGroups ?? []).map(g => [g.rawKey, g]));
    const list: Clue[] = cards.filter(card => card.isAvailable !== false).map(card => {
      const view = app.cardViews.get(card.cardId);
      return {
        id: card.cardId, group: card.groupName, order: card.sourceOrder, ratio: cardFaceAspectRatio(card, false), backRatio: cardFaceAspectRatio(card, true),
        hasBack: card.hasBack, showBack: !!view?.showBack, opened: false, seen: !!view?.seen, fresh: false,
      };
    });
    return { clues: list, groupName: (key: string) => resolveClueGroupLabel(key, meta, cards.find(card => card.groupName === key && card.groupDisplayName)?.groupDisplayName) };
  }, [app, cardsSignature]);
  const image = useCallback<ClueImage>((id, side, size) => {
    const card = app.catalog.cards.find(x => x.cardId === id && x.isAvailable !== false);
    if (app.readerAuthorizationPending || !card || (!card.hasBack && (side === 'back' || !app.cardViews.get(id)?.showBack))) return null;
    const source = resolveImageSource(size === 'thumb' ? cardThumbImageSource(app, id, side) : cardImageSource(app, id, side));
    return typeof source === 'number' ? Image.resolveAssetSource?.(source) ?? null : source ?? null;
  }, [app]);

  // ---------- 两块板的东西换成同一种 ----------
  const entries = readerNotes.entries;
  const mineItems = useMemo<BoardItem[]>(() => resolveBoardEntriesWithLayout(entries).map(({ entry, frame: at }) => ({
    id: entry.id, ...at, authorRoleId: me ?? '', autoWidth: !!entry.boardAutoWidth,
    kind: entry.kind === 'card' && entry.cardId ? 'card' : entry.kind === 'capture' || entry.imageDataUri ? 'sticker' : 'text',
    text: entry.text || null, quote: entry.quote ?? null, imageDataUri: entry.imageDataUri ?? null, cardId: entry.cardId ?? null,
    sourceLabel: entry.sourceLabel ?? entry.speakerName ?? null, sourcePage: entry.page, sourceRoleId: entry.sourceRoleId ?? null, createdAt: 0, updatedAt: 0,
  })), [entries, me]);

  // ---------- 复制和粘贴 ----------
  const scope = app.boardIsolationScope;
  const copy = (bundle: Parameters<typeof appClipboard.write>[1] | null) => {
    if (!scope) return say('这一局还没准备好，先不能复制');
    if (!bundle) return;
    appClipboard.write(scope, bundle);
    say('已复制，两块黑板都能贴');
  };
  // 单件按本来的种类复制，时间线也认得
  const copyOne = (item: BoardItem) => copy({
    kind: item.kind === 'sticker' ? 'reader-capture' : item.kind, text: item.kind === 'card' ? item.cardId ?? '' : item.text || item.quote || '',
    imageDataUri: item.imageDataUri ?? undefined, cardId: item.cardId ?? undefined, sourcePage: item.sourcePage ?? 0, sourceRoleId: item.sourceRoleId ?? item.authorRoleId,
    sourceLabel: item.sourceLabel ?? (shared ? '大家的黑板' : '我的黑板'), width: item.width, height: item.height, autoWidth: item.autoWidth ?? false,
  });
  const pasteAt = (x: number, y: number) => {
    const item = scope && appClipboard.read(scope);
    if (!item) return;
    if (shared) sharedBoard.pasteFromClipboard(item, x, y);
    else personalBoard.pasteFromClipboard(item, x, y, phase);
  };

  // ---------- 看出处 ----------
  const jump = (item: BoardItem) => {
    const entry = shared ? null : entries.find(x => x.id === item.id), page = item.sourcePage ?? 0;
    if (page > 0) {
      const check = validateSourceJumpBack({
        entry: entry ?? { page, sourceRoleId: item.sourceRoleId ?? item.authorRoleId },
        currentRoleId: me ?? null, openedPages: app.openedPages, totalPages: app.rolePageCount,
      });
      if (!check.allowed) return say(check.message ?? '翻不到那一页');
      app.setPage(page);
      app.select('book');
    } else if (item.cardId) app.jumpToCard(item.cardId);
    else if (entry?.sourceChannel === 'talk' || entry?.sourceChannel === 'whisper') app.jumpToMessage(entry.sourceChannel);
  };

  const pending = sharedBoard.pendingCount, failed = sharedBoard.lastError;
  const sync: BoardProps['sync'] = failed || (!app.online && pending > 0) ? {
    text: pending > 0 ? `${pending} 处没传上去${app.online ? '' : '，连上后自动补'}` : failed!,
    onRetry: app.online ? () => {
      void sharedBoard.syncFromServer().then(() => sharedBoard.flushPendingOps()).then(() => { if (sharedBoard.lastError) say('重试了，还是没传上去'); });
    } : undefined,
  } : null;

  return (
    <Board
      frame={frame}
      tab={tab}
      onTab={setTab}
      people={sharedBoard.viewers.filter(v => v.roleId !== me).map(v => {
        const role = roles.find(r => r.roleId === v.roleId);
        return { id: v.roleId, name: role?.displayName ?? v.roleId, face: role?.seatImage ? seatImageSource(app.api, role.seatImage) ?? null : null, writing: !!v.writing };
      })}
      sync={sync}
      tip={tip}
      currentRoleId={me ?? (shared ? null : '')}
      items={shared ? sharedBoard.elements : mineItems}
      ownStrokes={shared ? sharedBoard.ownStrokes : (personalBoard.strokes as readonly SharedBoardStroke[])}
      otherStrokes={shared ? sharedBoard.otherStrokes : NO_STROKES}
      canUndo={shared ? sharedBoard.canUndo : personalBoard.canUndo}
      canRedo={shared ? sharedBoard.canRedo : personalBoard.canRedo}
      onUndo={() => { if (shared) sharedBoard.undo(); else personalBoard.undo(); }}
      onRedo={() => { if (shared) sharedBoard.redo(); else personalBoard.redo(); }}
      resolveRoleName={resolveRoleName}
      resolveCardDisplay={resolveCardDisplay}
      onWriting={onWriting}
      onCommitStroke={(points, color) => { if (shared) sharedBoard.commitStroke({ points, color }); else personalBoard.commitStroke({ points, color, width: 3 }); }}
      onSyncNativeOwnStrokes={strokes => { if (shared) sharedBoard.syncOwnNativeStrokes(strokes); else personalBoard.syncFromNativeStrokes(strokes); }}
      onEraseAt={(x, y) => { if (shared) sharedBoard.eraseOwnStrokesAt(x, y); else personalBoard.eraseStrokesAt(x, y); }}
      onDeleteStroke={id => {
        if (shared) return void sharedBoard.deleteOwnStroke(id);
        const at = personalBoard.strokes.find(s => s.id === id)?.points[0];
        if (at) personalBoard.eraseStrokesAt(at.x, at.y, 1);
      }}
      onMoveElement={(id, x, y) => { if (shared) sharedBoard.moveElement(id, x, y); else personalBoard.moveEntry(id, x, y); }}
      onResizeElement={(id, at, auto) => { if (shared) sharedBoard.resizeElement(id, at, auto); else personalBoard.resizeEntry(id, at, auto); }}
      onCreateTextBox={(rect, autoWidth) => (shared
        ? sharedBoard.addTextBox({ text: '', ...rect, autoWidth })?.id
        : personalBoard.addTextBox({ text: '', allowEmpty: true, page: 0, phaseTitle: phase, ...rect, autoWidth })?.id) ?? null}
      onUpdateElementText={(id, text) => { if (shared) sharedBoard.updateElementText(id, text); else personalBoard.updateEntryText(id, text); }}
      onDeleteElement={id => {
        if (!shared) return void personalBoard.deleteEntry(id);
        const res = sharedBoard.deleteElement(id);
        if (!res.ok) say(res.error ?? '没拿掉');
      }}
      onMoveLasso={(selection, dx, dy) => {
        if (shared) sharedBoard.moveLassoSelection(selection, dx, dy);
        else personalBoard.moveSelection({ entryIds: selection.elementIds, strokeIds: selection.strokeIds }, dx, dy);
      }}
      hasClipboardItem={appClipboard.hasItem(scope)}
      onPasteAt={pasteAt}
      onPasteText={(text, at) => {
        if (shared) sharedBoard.addTextBox({ text, ...at, autoWidth: true });
        else personalBoard.addTextBox({ text, page: 0, phaseTitle: phase, ...at, autoWidth: true });
      }}
      onCopyElement={copyOne}
      onCopyLasso={selection => copy(shared
        ? sharedBoard.buildClipboardBundle(selection)
        : personalBoard.buildClipboardBundle({ entryIds: selection.elementIds, strokeIds: selection.strokeIds }))}
      onOpenCard={id => app.jumpToCard(id)}
      onJumpToSource={jump}
      onClear={() => {
        if (shared) sharedBoard.clearMine(); else personalBoard.clearBoard();
        say('清掉了', 5000, () => { if (shared) sharedBoard.undo(); else personalBoard.undo(); setTip(null); });
      }}
      onSaveImage={png => { void shareBoardImage(png).then(ok => { if (!ok) say('图片没存成'); }); }}
      clues={clues}
      image={image}
      groupName={groupName}
      onClue={(clue, at) => {
        const ratio = clue.hasBack && clue.showBack ? clue.backRatio : clue.ratio, width = ratio > 1 ? 300 : 200, height = Math.round(width / ratio);
        const spot = { cardId: clue.id, sourceLabel: groupName(clue.group), x: at.x - width / 2, y: at.y - Math.round(height / 2), width, height };
        if (shared) sharedBoard.addCardReference(spot); else personalBoard.pasteCard({ ...spot, phaseTitle: phase });
      }}
      page={app.page}
      overlay={<>
        <LiveStatusRegion visuallyHidden disableNativeLiveRegion><Text>{tip?.text}</Text></LiveStatusRegion>
        <RoleSeatModal {...seatModal} />
        <ReadingSettingsModal {...controls.settings} />
      </>}
    />
  );
}

export function BoardScreen(props: BoardScreenProps) {
  return (
    <V2Screen>
      <BoardScreenContent {...props} />
    </V2Screen>
  );
}
