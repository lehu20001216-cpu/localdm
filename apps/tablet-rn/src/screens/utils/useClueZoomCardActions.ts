import type { ImageSource } from 'expo-image';
import { useEffect, useMemo, useState } from 'react';
import type { useAppState } from '../../data/AppStateContext';
import type { ClueCard, Role } from '../../data/models';
import { seatImageSource } from '../../data/pageImages';
import type { ClueZoomCardActions } from '../../v2/ClueZoom';
import type { Clue } from '../../v3/clueLayout';
import type { ClueActions, ClueRecord } from '../../v3/ClueViewer';
import type { IconName } from '../../v3/kit';

type Session = ReturnType<typeof useAppState>;

function isCatalogLoaded(app: Session): boolean {
  const catalog = app.catalog;
  if (!catalog || !Array.isArray(catalog.cards)) return false;
  if (catalog.cards.length > 0) return true;
  return Boolean(
    app.online ||
      catalog.storyState === 'Ready' ||
      catalog.storyTitle ||
      catalog.sessionId ||
      (typeof catalog.generation === 'number' && catalog.generation > 0) ||
      (catalog.roles?.length ?? 0) > 0,
  );
}

/**
 * 为 V2 卡片大图（ClueZoom，含 CluesView 与 ChatCore 两个入口）统一绑定
 * 「问主持人 · 给某某看 · 相关记录 · 已收回态」真实状态与回调。
 */
export function useClueZoomCardActions(app: Session): ClueZoomCardActions {
  const [notesRevision, setNotesRevision] = useState(0);

  useEffect(() => {
    const notes = app.readerNotes;
    if (!notes || typeof notes.subscribe !== 'function') return;
    return notes.subscribe(() => setNotesRevision((rev) => rev + 1));
  }, [app.readerNotes]);

  const mine = app.catalog?.mine ?? app.myRoleId;
  const catalog = app.catalog;
  const catalogCards = catalog?.cards;
  const catalogRoles = catalog?.roles;
  const online = app.online;
  const messages = app.messages;
  const whisperMessages = app.whisperMessages;
  const catalogLoaded = isCatalogLoaded(app);

  return useMemo<ClueZoomCardActions>(() => {
    // 显式引用以保证消息列表或在线态变化时重新生成 cardActions，驱动大图「相关记录」实时刷新。
    void messages;
    void whisperMessages;
    void online;
    const otherRoles: Role[] = (catalogRoles ?? []).filter((r) => r.roleId !== mine);
    return {
      notesRevision,
      otherRoles,
      resolveCard: (cardId: string) =>
        catalogCards?.find((c) => c.cardId === cardId),
      isRecalled: (cardId: string) => {
        if (!catalogLoaded || !catalogCards) return false;
        const found = catalogCards.find((c) => c.cardId === cardId);
        return !found || !found.isAvailable;
      },
      relatedMessagesForCard: (cardId: string) =>
        app.relatedMessagesForCard?.(cardId) ?? [],
      relatedNotesForCard: (cardId: string) =>
        app.readerNotes?.entriesForCard?.(cardId) ?? [],
      onAskHost: (cardId: string) => {
        app.askHostWithCard?.(cardId);
      },
      onShareToRole: (card: ClueCard, role: Role) =>
        app.shareCardViaWhisper?.(card, role) ??
        Promise.resolve({ ok: false, message: '暂不可发送' }),
      onJumpToChannel: (channel: 'talk' | 'whisper', sequence?: number) => {
        app.jumpToMessage?.(channel, sequence);
      },
      onAddCardNote: (cardId: string, text: string) =>
        Boolean(
          app.readerNotes?.addCardNote?.(cardId, text, {
            phaseTitle: app.ui?.phaseTitle ?? null,
          }),
        ),
    };
  }, [
    app,
    catalogCards,
    catalogLoaded,
    catalogRoles,
    messages,
    mine,
    notesRevision,
    online,
    whisperMessages,
  ]);
}

export interface V3ClueActionOptions {
  resolveGroupName?: (group: string) => string;
  onTip?: (message: string) => void;
}

/**
 * 为 V3 线索大图（src/v3/ClueViewer）绑定真实动作：
 * 「问主持人 · 给大家看 · 贴到黑板 · 放进时间线 · 私下给一个人 · 谁提过它 · 记一条批注」。
 * 仅展示当前真实可执行的动作，绝不放空壳按钮。
 */
export function useV3ClueActions(
  app: Session,
  options: V3ClueActionOptions = {},
): ClueActions {
  const { resolveGroupName, onTip } = options;
  const [storeRevision, setStoreRevision] = useState(0);

  useEffect(() => {
    const unsubs: Array<() => void> = [];
    const bump = () => setStoreRevision((rev) => rev + 1);
    if (app.readerNotes && typeof app.readerNotes.subscribe === 'function') {
      unsubs.push(app.readerNotes.subscribe(bump));
    }
    if (app.personalBoard && typeof app.personalBoard.subscribe === 'function') {
      unsubs.push(app.personalBoard.subscribe(bump));
    }
    if (app.personalTimeline && typeof app.personalTimeline.subscribe === 'function') {
      unsubs.push(app.personalTimeline.subscribe(bump));
    }
    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [app.personalBoard, app.personalTimeline, app.readerNotes]);

  const mine = app.catalog?.mine || app.myRoleId || null;
  const catalogCards = app.catalog?.cards;
  const catalogRoles = app.catalog?.roles;
  const messages = app.messages;
  const whisperMessages = app.whisperMessages;
  const online = app.online;
  const api = app.api;
  const phaseTitle = app.ui?.phaseTitle ?? null;

  return useMemo<ClueActions>(() => {
    void messages;
    void whisperMessages;
    void online;
    void storeRevision;

    const faceOf = (seatImage?: string | null): ImageSource | null =>
      seatImage ? seatImageSource(api, seatImage) ?? null : null;

    const myRole = mine ? catalogRoles?.find((r) => r.roleId === mine) : undefined;
    const meWho = {
      name: myRole?.displayName || '我',
      face: faceOf(myRole?.seatImage),
    };

    const sharePeople = (catalogRoles ?? [])
      .filter((r) => r.roleId !== mine)
      .map((r) => ({
        key: r.roleId,
        name: r.displayName,
        face: faceOf(r.seatImage),
      }));

    const board = app.personalBoard;
    const canPasteBoard = Boolean(board?.isBound && typeof board.pasteCard === 'function');

    const timeline = app.personalTimeline;
    const timelineSnapshot =
      timeline?.isBound && typeof timeline.getSnapshot === 'function'
        ? timeline.getSnapshot()
        : null;
    const firstLane =
      timelineSnapshot?.lanes.find((l) => !l.hidden) ?? timelineSnapshot?.lanes[0] ?? null;
    const firstTick = timelineSnapshot?.ticks[0] ?? null;
    const canAddTimeline = Boolean(
      firstLane && firstTick && typeof timeline?.addEvent === 'function',
    );

    const groupLabel = (group: string) => (resolveGroupName ? resolveGroupName(group) : group);

    return {
      rows: (clue: Clue) => {
        const list: Array<{ key: string; label: string; icon: IconName; onPress: () => void }> = [];
        if (typeof app.askHostWithCard === 'function') {
          list.push({
            key: 'ask-host',
            label: '问主持人',
            icon: 'talk',
            onPress: () => {
              app.askHostWithCard(clue.id, 'talk');
            },
          });
        }
        if (typeof app.prefillComposer === 'function' && typeof app.select === 'function') {
          list.push({
            key: 'show-all',
            label: '给大家看',
            icon: 'talk',
            onPress: () => {
              app.prefillComposer({ target: 'talk', cardId: clue.id, mentionHost: false });
              app.select('talk');
            },
          });
        }
        if (canPasteBoard && board) {
          list.push({
            key: 'board',
            label: '贴到黑板',
            icon: 'note',
            onPress: () => {
              const entry = board.pasteCard({
                cardId: clue.id,
                sourceLabel: groupLabel(clue.group),
                sourceRoleId: mine,
                phaseTitle,
              });
              if (entry) onTip?.('已贴到我的黑板');
            },
          });
        }
        if (canAddTimeline && timeline && firstLane && firstTick) {
          list.push({
            key: 'line',
            label: '放进时间线',
            icon: 'line',
            onPress: () => {
              const ev = timeline.addEvent({
                kind: 'card',
                cardId: clue.id,
                laneIds: [firstLane.id],
                startTickId: firstTick.id,
                sourceLabel: groupLabel(clue.group),
                sourceRoleId: mine,
              });
              if (ev) onTip?.('已放进我的时间线');
            },
          });
        }
        return list;
      },
      share: {
        people: sharePeople,
        send: (id: string, person: string) => {
          const card = catalogCards?.find((c) => c.cardId === id && c.isAvailable);
          if (!card) {
            return Promise.resolve({ ok: false, message: '这张线索卡已收回，无法出示' });
          }
          const role = catalogRoles?.find((r) => r.roleId === person);
          if (!role) {
            return Promise.resolve({ ok: false, message: '未找到目标角色' });
          }
          return (
            app.shareCardViaWhisper?.(card, role) ??
            Promise.resolve({ ok: false, message: '暂不可发送' })
          );
        },
      },
      records: (id: string) => {
        const out: ClueRecord[] = [];
        for (const item of app.relatedMessagesForCard?.(id, true) ?? []) {
          const { speaker } = item;
          out.push({
            key: item.id,
            who: speaker
              ? { name: speaker.name, face: faceOf(catalogRoles?.find((r) => r.roleId === speaker.roleId)?.seatImage) }
              : meWho,
            text: item.text.trim() || '发了这张卡',
            from: item.channel === 'whisper' ? '私聊' : '对话',
            onPress:
              typeof app.jumpToMessage === 'function'
                ? () => app.jumpToMessage(item.channel, item.sequence)
                : undefined,
          });
        }
        for (const entry of app.readerNotes?.entriesForCard?.(id) ?? []) {
          if (entry.kind === 'card' || entry.text.trim().length === 0) continue;
          out.push({
            key: `note:${entry.id}`,
            who: meWho,
            text: entry.text,
            from: '我的笔记',
          });
        }
        return out;
      },
      onNote: (id: string, text: string) =>
        Boolean(
          app.readerNotes?.addCardNote?.(id, text, {
            phaseTitle,
            roleId: mine,
          }),
        ),
    };
  }, [
    api,
    app,
    catalogCards,
    catalogRoles,
    messages,
    mine,
    onTip,
    online,
    phaseTitle,
    resolveGroupName,
    storeRevision,
    whisperMessages,
  ]);
}
