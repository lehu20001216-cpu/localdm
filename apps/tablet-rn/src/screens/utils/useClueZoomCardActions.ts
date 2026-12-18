import { useEffect, useMemo, useState } from 'react';
import type { useAppState } from '../../data/AppStateContext';
import type { ClueCard, Role } from '../../data/models';
import type { ClueZoomCardActions } from '../../v2/ClueZoom';

type Session = ReturnType<typeof useAppState>;

function fallbackRecalledCard(cardId: string): ClueCard {
  return {
    cardId,
    displayName: '',
    groupName: '',
    sourceOrder: 0,
    hasBack: false,
    isAvailable: false,
  };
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
  const catalogCards = app.catalog?.cards;
  const catalogRoles = app.catalog?.roles;

  return useMemo<ClueZoomCardActions>(() => {
    const otherRoles: Role[] = (catalogRoles ?? []).filter((r) => r.roleId !== mine);
    return {
      notesRevision,
      otherRoles,
      resolveCard: (cardId: string) =>
        catalogCards?.find((c) => c.cardId === cardId) ?? fallbackRecalledCard(cardId),
      isRecalled: (cardId: string) => {
        if (!catalogCards || catalogCards.length === 0) return false;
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
  }, [app, catalogCards, catalogRoles, mine, notesRevision]);
}
