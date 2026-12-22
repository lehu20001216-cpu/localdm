import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Platform } from 'react-native';
import * as Haptics from 'expo-haptics';
import { publicHostModelLabel } from '../../../hostModelName';
import type { SecretSubmissionCard } from '../components/SecretSubmissionCard';
import { ChatMessageBlocks } from '../components/ChatMessageBlocks';
import { MessageBodyMenu, type MessageBodyMenuTarget } from '../components/MessageBodyMenu';
import { useAppState } from '../data/AppStateContext';
import { useClueBookmarks } from '../data/clueBookmarks';
import { hasPendingWhisperUserMessage, isPendingWhisperConfirmed } from '../data/appState';
import { resolveImageSource } from '../data/fakeAssets';
import { avatarImageSource, cardImageSource, cardThumbImageSource, isCardFaceVisible, seatImageSource } from '../data/pageImages';
import { buildPublicMessagePresentations, computeWhisperShowHeaders, listBuiltinAvatarOptions, resolveHostAvatar, resolveMyAvatar, resolvePeerAvatar,
  shouldUseSeatPhotos, type AvatarChoice, type AvatarTarget, type ResolvedAvatar } from '../data/chatAvatar';
import { findMbtiAvatar, MBTI_AVATARS } from '../data/mbtiAvatars';
import { splitMentions } from '../data/mentions';
import { cardFaceAspectRatio, type ChatMessageBlock, type ClueCard, type PublicMessage } from '../data/models';
import { resolveClueGroupLabel } from '../utils/clueIndex';
import { playSfx } from '../utils/sfx';
import { useTheme } from '../theme/ThemeContext';
import type { AvatarPickerModalProps, AvatarPickerOption } from '../v2-pages/AvatarPickerModal';
import { inferModelVendor } from '../v2-pages/icons';
import type { ChatAvatarSource } from '../v2-pages/kitExtra';
import { ReadingSettingsModal } from '../v2-pages/ReadingSettingsModal';
import { RoleSeatModal } from '../v2-pages/RoleSeatModal';
import type { Clue, ClueImage } from '../v3/clueLayout';
import { Secret } from '../v3/Secret';
import { Talk, type AdvanceProposal, type TalkMessage, type TalkProps } from '../v3/Talk';
import type { Said } from '../v3/TalkMessage';
import { clueBookmarkScope, comparisonScope, useRoleFaces } from './utils/clueBindings';
import { useV3ClueActions } from './utils/useClueZoomCardActions';
import { useSessionFrame } from './ReaderPort';

type Session = ReturnType<typeof useAppState>;
type Chrome = { justReconnected: boolean; adminNotice?: boolean; onDevices: () => void; onDownload: () => void };
export type ComposerBinding = Pick<TalkProps, 'draft' | 'onDraftChange' | 'attachedCardIds' | 'onAttachCardsChange' |
  'onSend' | 'onOfflineSend' | 'voiceState' | 'voiceSeconds' | 'canUndoVoice' | 'onMicPress' | 'onVoiceCancel' | 'onUndoVoice' | 'inputLocked'>;
export type TalkInput = ComposerBinding & Pick<TalkProps, 'hintTopics' | 'hintTopicStates' | 'hintDisabled' | 'onRequestHint'>;
export type TalkBinding = {
  composer: TalkInput;
  available: readonly ClueCard[];
  messages: readonly PublicMessage[];
  advance: AdvanceProposal | null;
  question: React.ReactElement<React.ComponentProps<typeof SecretSubmissionCard>>;
  onReplay: (id: string) => void;
  tip: string | null;
  onDismiss: () => void;
};

function asset(value: number | { uri?: string; headers?: Record<string, string> } | null | undefined) {
  return (typeof value === 'number' ? Image.resolveAssetSource(value) : value) ?? null;
}

function avatar(app: Session, value: ResolvedAvatar): ChatAvatarSource {
  if (value.kind === 'codex') return { kind: 'model', vendor: inferModelVendor(app.ui.hostModelLabel) };
  if (value.kind === 'nameplate') return { kind: 'initials', name: value.label };
  const entry = value.kind === 'mbti' ? findMbtiAvatar(value.id) : undefined;
  const fallbackName = value.kind === 'mbti' ? entry?.label ?? value.id : value.fallbackLabel;
  const source = asset(value.kind === 'mbti' ? entry?.source : value.kind === 'localPhoto' ? { uri: value.uri } :
    value.kind === 'remotePhoto' ? avatarImageSource(app.api, value.sha256) : seatImageSource(app.api, value.key));
  return source ? { kind: 'image', source, fallbackName } : { kind: 'initials', name: fallbackName };
}

function picker(app: Session, target: AvatarTarget, close: () => void): AvatarPickerModalProps {
  const builtins = listBuiltinAvatarOptions({ target, roles: app.catalog.roles, generation: app.catalog.generation,
    myRoleId: app.catalog.mine ?? app.myRoleId, sessionId: app.catalog.sessionId });
  const selected = target === 'me' ? app.effectiveMeAvatar : app.effectiveHostAvatar;
  const selectedId = selected.kind === 'role' ? 'role:' + selected.roleId :
    selected.kind === 'mbti' ? selected.id : selected.kind === 'codex' ? 'codex' : '';
  const pick = (choice?: AvatarChoice) => {
    if (choice && !app.avatarBusy) void app.selectAvatarChoice(target, choice).then(ok => { if (ok) close(); });
  };
  return {
    visible: true, target, selectedId, busy: app.avatarBusy, error: app.avatarError,
    modelLabel: publicHostModelLabel(app.ui.hostModelLabel) ?? undefined,
    featured: builtins.map(({ id, label, avatar: option }): AvatarPickerOption => ({ id, label, ...avatar(app, option) })),
    mbti: MBTI_AVATARS.map(row => ({ id: row.id, label: row.label, kind: 'image', source: asset(row.source) })),
    onSelect: id => pick(findMbtiAvatar(id) ? { kind: 'mbti', id } : builtins.find(x => x.id === id)?.choice),
    onPickPhoto: () => { void app.pickAvatarFromLibrary(target).then(ok => { if (ok) close(); }); },
    onReset: () => { void app.resetAvatar(target).then(ok => { if (ok) close(); }); },
    onClose: close,
  };
}

// 同一组可见性与背面判断用于线索页、附卡和大图。缩图、原图均走原会话和本座缓存。
function useChatCards(app: Session, available: readonly ClueCard[], source: 'chat' | 'whisper') {
  const scope = comparisonScope(app);
  const bookmarkScope = clueBookmarkScope(app);
  const { bookmarkedIds, toggleBookmark } = useClueBookmarks(bookmarkScope);
  const flags = available.map(card => {
    const view = app.cardView(card.cardId);
    return Number(view.showBack) + 2 * Number(view.seen);
  }).join('');
  const cardInspectionRevision = app.cardInspectionRevision;
  const readerAuthorizationPending = app.readerAuthorizationPending;
  const { roleById } = useRoleFaces(app);
  const availableCards = useMemo<Clue[]>(() => {
    void cardInspectionRevision;
    void scope;
    const places = new Map<string, number>();
    const place = (group: string) => { const n = (places.get(group) ?? 0) + 1; places.set(group, n); return n; };
    return readerAuthorizationPending ? [] : available.map((card, i) => ({
      id: card.cardId, group: card.groupName, order: place(card.groupName),
      ratio: cardFaceAspectRatio(card, false), backRatio: cardFaceAspectRatio(card, true),
      hasBack: card.hasBack, showBack: (Number(flags[i]) & 1) !== 0,
      opened: app.hasInspectedCard(card.cardId), seen: (Number(flags[i]) & 2) !== 0, fresh: false,
      bookmarked: bookmarkedIds.has(card.cardId),
      owner: card.recipientRoleId ? roleById.get(card.recipientRoleId) ?? null : null,
    }));
  }, [available, flags, app, cardInspectionRevision, readerAuthorizationPending, scope, bookmarkedIds, roleById]);
  const byId = useMemo(() => new Map(availableCards.map(c => [c.id, c])), [availableCards]);
  const current = useCallback((id: string) => {
    if (scope !== comparisonScope(app) || app.readerAuthorizationPending) return;
    return app.catalog.cards.find(c => c.cardId === id && c.isAvailable);
  }, [scope, app]);
  const clueImage = useCallback<ClueImage>((id, side, size) => {
    const card = current(id);
    if (!card || (!card.hasBack && (side === 'back' || !app.cardView(id).showBack))) return null;
    return asset(resolveImageSource(size === 'thumb' ? cardThumbImageSource(app, id, side) : cardImageSource(app, id, side)));
  }, [app, current]);
  const onClueShown = useCallback((id: string) => {
    const card = current(id);
    if (card && isCardFaceVisible(card, app.cardView(id).showBack)) void app.inspectCard(id, source);
  }, [app, current, source]);
  const onFlipClue = (id: string) => {
    if (!current(id)) return;
    if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)?.catch(() => {});
    void app.recordCardView(id, { showBack: !app.cardView(id).showBack });
  };
  const resolveGroupName = useMemo(() => {
    const metaByKey = new Map((app.catalog.clueGroups ?? []).map(g => [g.rawKey, g]));
    const cardGroupDisplay = new Map<string, string>();
    for (const card of available) {
      if (card.groupDisplayName && !cardGroupDisplay.has(card.groupName)) {
        cardGroupDisplay.set(card.groupName, card.groupDisplayName);
      }
    }
    return (rawKey: string) => resolveClueGroupLabel(rawKey, metaByKey, cardGroupDisplay.get(rawKey));
  }, [app.catalog.clueGroups, available]);
  return { byId, props: {
    availableCards, clueImage, groupName: resolveGroupName, onViewerChange: app.setCardViewerOpen, onClueShown, onFlipClue,
    clueIndexCards: app.readerAuthorizationPending ? [] : available,
    onToggleClueSeen: (id: string) => { if (current(id)) { playSfx('tap'); void app.toggleCardSeen(id); } },
    onToggleClueBookmark: (id: string) => { if (current(id)) { playSfx('tap'); toggleBookmark(id); } },
  } };
}

function useConversation(chrome: Chrome, available: readonly ClueCard[], source: 'chat' | 'whisper') {
  const app = useAppState();
  const palette = useTheme();
  const { frame, controls, seatModal } = useSessionFrame(chrome.justReconnected, chrome.onDevices);
  const [target, setTarget] = useState<AvatarTarget | null>(null);
  const [messageMenuTarget, setMessageMenuTarget] = useState<MessageBodyMenuTarget | null>(null);
  const [noteTip, setNoteTip] = useState<string | null>(null);
  const noteTipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (noteTipTimerRef.current) clearTimeout(noteTipTimerRef.current);
  }, []);
  const showNoteTip = useCallback((msg: string) => {
    setNoteTip(msg);
    if (noteTipTimerRef.current) clearTimeout(noteTipTimerRef.current);
    noteTipTimerRef.current = setTimeout(() => {
      setNoteTip(null);
      noteTipTimerRef.current = null;
    }, 3200);
  }, []);
  const dismissNoteTip = useCallback(() => {
    if (noteTipTimerRef.current) {
      clearTimeout(noteTipTimerRef.current);
      noteTipTimerRef.current = null;
    }
    setNoteTip(null);
  }, []);
  const channel: 'talk' | 'whisper' = source === 'whisper' ? 'whisper' : 'talk';
  const { byId, props: cards } = useChatCards(app, available, source);
  const clueActions = useV3ClueActions(app, { resolveGroupName: cards.groupName, onTip: showNoteTip });
  const { roles, avatars } = app.catalog;
  const mine = app.myRoleId;
  const useSeatPhotos = shouldUseSeatPhotos(roles);
  const hostModelLabel = publicHostModelLabel(app.ui.hostModelLabel) ?? undefined;
  const { api, meAvatar: meAvatarKey, hostAvatar: hostAvatarKey } = app;
  const meAvatar = useMemo(() => {
    void api;
    void meAvatarKey;
    void mine;
    return avatar(app, resolveMyAvatar(app.effectiveMeAvatar, app.myRole ?? undefined, roles, useSeatPhotos));
  }, [app, meAvatarKey, roles, api, mine, useSeatPhotos]);
  const hostAvatar = useMemo(() => {
    void api;
    void hostAvatarKey;
    return avatar(app, resolveHostAvatar(app.effectiveHostAvatar, roles, useSeatPhotos));
  }, [app, hostAvatarKey, roles, api, useSeatPhotos]);
  const peer = useCallback((roleId?: string | null, speakerName?: string | null, isAll?: boolean) => {
    void api;
    return avatar(app, resolvePeerAvatar({ roleId, speakerName, isAll, roles, catalogAvatars: avatars, useSeatPhotos }));
  }, [app, roles, avatars, api, useSeatPhotos]);
  const peers = useMemo(() => roles.filter(r => r.roleId !== mine).map(r => ({
    id: r.roleId, name: r.displayName, avatar: peer(r.roleId, r.displayName),
  })), [roles, mine, peer]);
  // 不重写原有的设备回执、纠错权限、跨角色跳页保护；富内容交给已有的真实组件。
  const rich = useCallback((blocks: readonly ChatMessageBlock[] | undefined, plain: string, host: boolean, seq: number) => {
    const rows = blocks ?? [];
    const refs = rows.flatMap(b => b.kind === 'clue_card' ? b.cards : []);
    const clues = [...new Set(refs.map(r => r.cardId))].flatMap(id => {
      const match = byId.get(id);
      return match ? [match] : [];
    });
    const retained = rows.filter(b => b.kind !== 'text' && b.kind !== 'clue_card');
    const blockText = rows.filter(b => b.kind === 'text').map(b => b.text).join('\n').trim();
    const text = blockText || plain;
    return { text, clues, extra: retained.length ? <ChatMessageBlocks blocks={retained} isHost={host} textColor={palette.ink}
        source={source} deliveryId={source === 'whisper' && seq > 0 ? seq : undefined} /> : null };
  }, [byId, palette.ink, source]);
  const open = useCallback((next: AvatarTarget | null) => {
    app.clearAvatarError();
    setTarget(next);
  }, [app]);
  const onPressMeAvatar = useCallback(() => open('me'), [open]);
  const onPressHostAvatar = useCallback(() => open('host'), [open]);
  const handleLongPressMessageText = useCallback(
    (
      msg: Said,
      anchorRect?: { x: number; y: number; width: number; height: number } | null,
    ) => {
      const text = msg.text.trim();
      if (!text) return;
      const speakerName =
        msg.kind === 'host'
          ? '主持人'
          : msg.kind === 'me'
            ? (app.myRole?.displayName ?? '我')
            : msg.kind === 'peer'
              ? (msg.speakerName ?? '玩家')
              : '玩家';
      const roleId = msg.kind === 'peer' ? (msg.speakerId ?? null) : null;
      const cardId = msg.clues?.[0]?.id ?? null;
      setMessageMenuTarget({
        id: channel === 'whisper' ? `whisper:${msg.id}` : msg.id,
        channel,
        speakerName,
        text,
        roleId,
        cardId,
        anchorRect: anchorRect ?? null,
      });
    },
    [app.myRole?.displayName, channel],
  );
  const handleFollowUpMessage = useCallback(
    (menuTarget: MessageBodyMenuTarget) => {
      setMessageMenuTarget(null);
      app.prefillComposer?.({
        target: channel,
        mentionHost: channel === 'talk',
        quote: { speakerName: menuTarget.speakerName, text: menuTarget.text },
      });
    },
    [app, channel],
  );
  const handleReplyMessage = useCallback(
    (menuTarget: MessageBodyMenuTarget) => {
      setMessageMenuTarget(null);
      app.prefillComposer?.({
        target: channel,
        mentionHost: false,
        quote: { speakerName: menuTarget.speakerName, text: menuTarget.text },
      });
    },
    [app, channel],
  );
  const handleSaveMessageNote = useCallback(
    (menuTarget: MessageBodyMenuTarget) => {
      setMessageMenuTarget(null);
      const entry = app.readerNotes?.addMessageNote?.({
        quote: menuTarget.text,
        speakerName: menuTarget.speakerName,
        phaseTitle: app.ui?.phaseTitle ?? null,
        sourceMessageId: menuTarget.id,
        sourceChannel: channel,
        roleId: menuTarget.roleId ?? null,
        cardId: menuTarget.cardId ?? null,
      });
      showNoteTip(entry ? '已记入笔记' : '认领角色后可记入笔记');
    },
    [app, channel, showNoteTip],
  );
  const playback: TalkProps['playback'] = !mine ? 'idle' : app.hostPaused ? 'paused' : app.hostSpeaking ? 'speaking' : 'idle';
  const base = {
    ...cards, clueActions, onLongPressMessageText: handleLongPressMessageText,
    frame, waiting: app.hostAsking?.slice(1), adminNotice: Boolean(chrome.adminNotice), roles: peers, meAvatar, hostAvatar, hostModelLabel,
    isAdmin: app.isAdmin, online: app.online,
    hostBusy: app.hostBusy && playback === 'idle', playback,
    onTogglePlayback: () => { if (app.myRoleId) void (app.hostPaused ? app.resumeSpeaking() : app.pauseSpeaking()); },
    onStopPlayback: () => { if (app.myRoleId) void app.stopSpeaking(); },
    onPressMeAvatar, onPressHostAvatar,
    avatarPicker: target ? picker(app, target, () => open(null)) : null,
    downloadBanner: app.downloadBannerVisible
      ? { state: app.downloadInterrupted ? 'failed' as const : 'downloading' as const, progress: app.downloadPercent } : null,
    onDownloadBannerPress: chrome.onDownload,
  };
  const modals = (
    <>
      <ReadingSettingsModal {...controls.settings} />
      <RoleSeatModal {...seatModal} />
      <MessageBodyMenu
        target={messageMenuTarget}
        onFollowUp={handleFollowUpMessage}
        onReply={handleReplyMessage}
        onSaveNote={handleSaveMessageNote}
        onClose={() => setMessageMenuTarget(null)}
      />
    </>
  );
  return { app, base, byId, peer, rich, modals, noteTip, dismissNoteTip };
}

export type WhisperInput = ComposerBinding & Pick<TalkProps, 'tip' | 'onDismissTip'> & { pendingReply: boolean };
export type WhisperBinding = {
  composer: WhisperInput;
  available: readonly ClueCard[];
  failed: import('./WhisperScreen').FailedWhisperItem | null;
  retry: () => void;
};

export function PrivateChatPort({ chrome, binding: b }: { chrome: Chrome; binding: WhisperBinding }) {
  const { app, base, byId, rich, modals, noteTip, dismissNoteTip } = useConversation(chrome, b.available, 'whisper');
  const pending = app.pendingWhisper;
  const stream = app.streamingWhisper;
  const mine = app.myRoleId;
  const whisperMessages = app.whisperMessages;
  const readerAuthorizationPending = app.readerAuthorizationPending;
  const { failed: failedWhisper, retry: retryWhisper } = b;
  const { pendingReply, ...composer } = b.composer;
  const messages = useMemo<TalkMessage[]>(() => {
    if (!mine || readerAuthorizationPending) return [];
    const source = whisperMessages;
    const pendingUserConfirmed = pending != null && hasPendingWhisperUserMessage(source, pending);
    const pendingReplyConfirmed = pending != null && isPendingWhisperConfirmed(source, pending);
    const headers = computeWhisperShowHeaders(source);
    const rows = source.map((m, n): TalkMessage => {
      const host = m.role === 'assistant';
      const body = rich(m.blocks, m.text, host, m.sequence);
      const meta = { ...body, id: String(m.sequence), showHeader: headers[n] ?? true };
      // 私聊语音只交给本座播放器和原回执链；绝不调用公屏重播。
      return host
        ? { ...meta, kind: 'host', isLatest: n === source.length - 1 && (!pending || pendingReplyConfirmed), canReplay: false }
        : { ...meta, kind: 'me', sendState: m.pending ? 'pending' : 'sent' };
    });
    const tail = pending ? (pendingUserConfirmed ? null : pending) : failedWhisper;
    if (tail) {
      rows.push({
        id: pending?.requestId ?? failedWhisper!.id, kind: 'me', text: tail.text, showHeader: rows.at(-1)?.kind !== 'me',
        clues: tail.attachedCardIds.flatMap(key => { const card = byId.get(key); return card ? [card] : []; }),
        sendState: pending ? 'pending' : 'failed', error: pending ? undefined : failedWhisper?.error, onResend: pending ? undefined : retryWhisper,
      });
    }
    if (pending && !pendingReplyConfirmed && stream?.requestId === pending.requestId && stream.text.trim()) {
      rows.push({ id: 'reply-' + pending.requestId, kind: 'host', text: stream.text, showHeader: true,
        revealedCount: [...stream.text].length, isLatest: true, canReplay: false });
    }
    return rows;
  }, [whisperMessages, readerAuthorizationPending, mine, pending, stream, failedWhisper, retryWhisper, byId, rich]);
  const focusMessageId = useMemo(() => {
    const pendingFocus = app.pendingFocusMessage;
    if (!pendingFocus || pendingFocus.channel !== 'whisper') return null;
    const hit = app.whisperMessages.find(m => m.sequence === pendingFocus.sequence);
    return hit ? String(hit.sequence) : null;
  }, [app.pendingFocusMessage, app.whisperMessages]);
  const handleFocusMessageHandled = useCallback(() => {
    app.consumePendingFocusMessage?.('whisper');
  }, [app]);
  return <>
    <Talk
      section="whisper"
      {...base} frame={{ ...base.frame, mic: null }}
      {...composer}
      sendLocked={pendingReply}
      focusMessageId={focusMessageId}
      onFocusMessageHandled={handleFocusMessageHandled}
      tip={noteTip ?? composer.tip}
      onDismissTip={() => {
        dismissNoteTip();
        composer.onDismissTip?.();
      }}
      messages={messages}
    />
    {modals}
  </>;
}

export function PublicChatPort({ chrome, binding: b }: { chrome: Chrome; binding: TalkBinding }) {
  const { app, base, peer, rich, modals, noteTip, dismissNoteTip } = useConversation(chrome, b.available, 'chat');
  const stream = app.streamingPublicMessage;
  const { messages: publicMessages, onReplay: handleReplay } = b;
  const { myRoleId, online, hostBusy, hostSpeaking, myRole } = app;
  const catalogRoles = app.catalog.roles;
  const messages = useMemo<TalkMessage[]>(() => {
    const list = buildPublicMessagePresentations(publicMessages, { roles: catalogRoles, mine: myRoleId, online });
    const lastFlow = list.filter(p => p.speaker.side === 'system').at(-1);
    const latest = list.filter(p => p.speaker.side === 'host').at(-1);
    const rows = list.map((item): TalkMessage => {
      const { message: m, speaker: s, showHeader } = item;
      const id = m.messageId || String(m.sequence);
      if (s.side === 'system') return { id, kind: 'flow', text: s.displayText, latest: item === lastFlow };
      const body = rich(s.displayBlocks, s.displayText, s.side === 'host', m.sequence);
      if (s.side === 'host') return {
        ...body, id, kind: 'host', isLatest: item === latest && !stream, showHeader,
        modelLabel: publicHostModelLabel(m.hostModelLabel) ?? undefined,
        canReplay: !!m.messageId && online && !!myRoleId && !hostBusy && !hostSpeaking,
        onReplay: m.messageId ? () => handleReplay(m.messageId!) : undefined,
      };
      return { ...body, id, kind: s.side, showHeader, speakerId: s.roleId ?? undefined,
        speakerName: s.speakerName ?? undefined, avatar: s.side === 'peer' ? peer(s.roleId, s.speakerName, s.isAll) : undefined,
        mentionsMe: s.side !== 'me' && !!myRole && splitMentions(body.text, [myRole.displayName]).some(part => part.isMention),
        sendState: m.pending ? 'pending' : 'sent' };
    });
    // 服务端只发送实际已到的增量，不预置下一句或伪造延迟。
    if (stream?.text && !rows.some(r => r.id === stream.messageId)) rows.push({
      id: stream.messageId, kind: 'host', text: stream.text, showHeader: rows.at(-1)?.kind !== 'host',
      isLatest: true, revealedCount: [...stream.text].length, canReplay: false,
    });
    return rows;
  }, [catalogRoles, myRoleId, myRole, online, hostBusy, hostSpeaking, stream, publicMessages, handleReplay, peer, rich]);
  const focusMessageId = useMemo(() => {
    const pendingFocus = app.pendingFocusMessage;
    if (!pendingFocus || pendingFocus.channel !== 'talk') return null;
    const hit = b.messages.find(m => m.sequence === pendingFocus.sequence);
    return hit ? (hit.messageId || String(hit.sequence)) : null;
  }, [app.pendingFocusMessage, b.messages]);
  const handleFocusMessageHandled = useCallback(() => {
    app.consumePendingFocusMessage?.('talk');
  }, [app]);
  return <>
    <Talk section="talk" {...base} {...b.composer} frame={b.composer.voiceState === 'idle' ? base.frame : { ...base.frame, mic: null }} hostMentionOnly={app.hostMentionOnly} messages={messages}
      focusMessageId={focusMessageId}
      onFocusMessageHandled={handleFocusMessageHandled}
      question={React.cloneElement(b.question, {
        renderQuestion: props => <Secret {...props} belowDownload={!!base.downloadBanner} />,
      })}
      advanceProposal={b.advance}
      tip={noteTip ?? b.tip}
      onDismissTip={() => {
        dismissNoteTip();
        b.onDismiss();
      }} />
    {modals}
  </>;
}
