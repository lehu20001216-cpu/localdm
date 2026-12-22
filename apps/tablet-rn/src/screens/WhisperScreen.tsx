import * as Crypto from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { MAX_ATTACHED_CARDS } from '../components/ClueAttachmentControl';
import { useAppState } from '../data/AppStateContext';
import { formatQuotedComposerDraft } from '../data/readerNotes';
import { useAppSelector } from '../data/useAppSelector';
import { useVoiceRecorderController } from '../data/useVoiceRecorderController';
import type { ClueCard } from '../data/models';
import { captureTaskIdentity, isTaskIdentityCurrent } from '../data/taskIdentity';

export interface WhisperDraftState {
  text: string;
  voiceInsertion?: { before: string; after: string };
  attachedCardId: string | null;
  attachedCardIds?: string[];
}

const EMPTY_WHISPER_DRAFT: WhisperDraftState = {
  text: '',
  attachedCardId: null,
  attachedCardIds: [],
};

function normalizeWhisperCardIds(draft: WhisperDraftState): string[] {
  if (draft.attachedCardIds && draft.attachedCardIds.length > 0) {
    return draft.attachedCardIds.slice(0, MAX_ATTACHED_CARDS);
  }
  return draft.attachedCardId ? [draft.attachedCardId] : [];
}

export interface FailedWhisperItem {
  id: string;
  text: string;
  attachedCardIds: string[];
  error: string;
}

function makeRequestId(): string {
  if (typeof Crypto?.randomUUID === 'function') {
    return Crypto.randomUUID();
  }
  return `w-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * 独立私聊页状态容器：负责私聊发送、失败重试、草稿与语音/线索附件逻辑，
 * 仅当前角色与主持人可见，渲染完全交由 V2 的 renderChat 回调完成。
 */
export function WhisperScreen({
  renderChat,
  isActive = true,
  draftState: sharedDraftState,
  onDraftStateChange: onSharedDraftStateChange,
  initialDraftState,
  onDraftPersist,
}: {
  renderChat: (binding: import('./ChatPort').WhisperBinding) => React.ReactElement;
  isActive?: boolean;
  draftState?: WhisperDraftState;
  onDraftStateChange?: React.Dispatch<React.SetStateAction<WhisperDraftState>>;
  initialDraftState?: WhisperDraftState;
  onDraftPersist?: (next: WhisperDraftState) => void;
}) {
  const app = useAppState();
  const [failedWhisper, setFailedWhisper] = useState<FailedWhisperItem | null>(null);

  const availableCards = useMemo(
    () => (app.catalog.cards ?? []).filter((c) => c.isAvailable),
    [app.catalog.cards],
  );

  useEffect(() => {
    setFailedWhisper(null);
  }, [app.sessionId, app.generation, app.myRoleId]);

  useEffect(() => {
    if (!app.online) {
      setFailedWhisper(null);
    }
  }, [app.online]);

  // 重试可能晚于换人、重新认领或离页；不要把旧私聊重新挂回新身份。
  const retryOwner = useRef<typeof app | null>(app);
  useEffect(() => {
    retryOwner.current = app;
    return () => {
      retryOwner.current = null;
    };
  }, [app]);

  const handleRetryFailed = useCallback(async () => {
    if (!failedWhisper || !app.online) return;
    const identity = captureTaskIdentity(app);
    const item = failedWhisper;
    setFailedWhisper(null);
    const requestId = makeRequestId();
    const attachOpts =
      item.attachedCardIds.length > 1
        ? { attachedCardIds: item.attachedCardIds }
        : item.attachedCardIds[0]
          ? { attachedCardId: item.attachedCardIds[0] }
          : undefined;
    const res = await app.whisper(item.text, { ...attachOpts, requestId });
    const owner = retryOwner.current;
    if (!owner || !identity || !isTaskIdentityCurrent(owner, identity)) return;
    if (!res.ok) {
      setFailedWhisper({ ...item, error: res.message });
    }
  }, [app, failedWhisper]);

  return (
    <WhisperComposer
      renderInput={(input) =>
        renderChat({
          composer: input,
          available: availableCards,
          failed: failedWhisper,
          retry: () => {
            void handleRetryFailed();
          },
        })
      }
      app={app}
      isActive={isActive}
      availableCards={availableCards}
      sharedDraftState={sharedDraftState}
      onSharedDraftStateChange={onSharedDraftStateChange}
      initialDraftState={initialDraftState}
      onDraftPersist={onDraftPersist}
      onWhisperStarted={() => setFailedWhisper(null)}
      onWhisperFailed={setFailedWhisper}
    />
  );
}

const WhisperComposer = React.memo(function WhisperComposer({
  renderInput,
  app,
  isActive = true,
  availableCards,
  sharedDraftState,
  onSharedDraftStateChange,
  initialDraftState,
  onDraftPersist,
  onWhisperStarted,
  onWhisperFailed,
}: {
  app: ReturnType<typeof useAppState>;
  isActive?: boolean;
  availableCards: readonly ClueCard[];
  sharedDraftState?: WhisperDraftState;
  onSharedDraftStateChange?: React.Dispatch<React.SetStateAction<WhisperDraftState>>;
  initialDraftState?: WhisperDraftState;
  onDraftPersist?: (next: WhisperDraftState) => void;
  onWhisperStarted?: () => void;
  onWhisperFailed?: (item: FailedWhisperItem) => void;
  renderInput: (input: import('./ChatPort').WhisperInput) => React.ReactElement;
}) {
  const online = useAppSelector((s) => s.online);
  const myRoleId = useAppSelector((s) => s.myRoleId);
  const sessionId = useAppSelector((s) => s.sessionId);
  const generation = useAppSelector((s) => s.generation);
  const pendingComposerPrefill = useAppSelector((s) => s.pendingComposerPrefill);
  useAppSelector((s) => s.taskIdentityEpoch);
  useAppSelector((s) => s.api);
  const hostSpeaking = useAppSelector((s) => s.hostSpeaking);
  const hostBusy = useAppSelector((s) => s.hostBusy);
  const pendingWhisper = useAppSelector((s) => s.pendingWhisper);
  const [localDraftState, setLocalDraftState] = useState<WhisperDraftState>(
    () => initialDraftState ?? EMPTY_WHISPER_DRAFT,
  );
  const isDraftControlled = sharedDraftState !== undefined && onSharedDraftStateChange !== undefined;
  const draftState = sharedDraftState ?? localDraftState;
  const setDraftState: React.Dispatch<React.SetStateAction<WhisperDraftState>> = useCallback(
    (action) => {
      if (onSharedDraftStateChange) {
        onSharedDraftStateChange(action);
        return;
      }
      setLocalDraftState((previous) => {
        const next = typeof action === 'function' ? action(previous) : action;
        onDraftPersist?.(next);
        return next;
      });
    },
    [onDraftPersist, onSharedDraftStateChange],
  );

  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => () => {
    mountedRef.current = false;
  }, []);

  const activeRequestIdRef = useRef<string | null>(null);
  const sawPendingForRequestRef = useRef(false);

  const prevIdentityRef = useRef(`${sessionId}|${generation}|${myRoleId}`);
  useEffect(() => {
    const nextIdentity = `${sessionId}|${generation}|${myRoleId}`;
    if (prevIdentityRef.current !== nextIdentity) {
      prevIdentityRef.current = nextIdentity;
      activeRequestIdRef.current = null;
      sawPendingForRequestRef.current = false;
      if (!isDraftControlled) setDraftState(initialDraftState ?? EMPTY_WHISPER_DRAFT);
      setError(null);
      setSending(false);
    }
  }, [sessionId, generation, myRoleId, initialDraftState, isDraftControlled, setDraftState]);

  useEffect(() => {
    const activeId = activeRequestIdRef.current;
    if (!activeId) return;
    if (pendingWhisper?.requestId === activeId) {
      sawPendingForRequestRef.current = true;
    } else if (sawPendingForRequestRef.current && pendingWhisper === null) {
      activeRequestIdRef.current = null;
      sawPendingForRequestRef.current = false;
      setSending(false);
    }
  }, [pendingWhisper]);

  const draft = draftState.text;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const attachedCardIds = useMemo(() => normalizeWhisperCardIds(draftState), [draftState]);
  const selectedCards = useMemo(() => {
    const byId = new Map(availableCards.map((c) => [c.cardId, c]));
    return attachedCardIds
      .map((id) => byId.get(id))
      .filter((c): c is ClueCard => Boolean(c));
  }, [attachedCardIds, availableCards]);

  const updateDraft = useCallback(
    (text: string) => {
      setDraftState(({ voiceInsertion: _old, ...previous }) => ({ ...previous, text }));
    },
    [setDraftState],
  );

  const { voiceMode, voiceBusy, secs, toggleVoice, cancelVoice, clearInterruption } = useVoiceRecorderController({
    app,
    hostBusy,
    hostSpeaking,
    isActive,
    getDraft: () => draftRef.current,
    messages: {
      webUnsupported: '浏览器暂不支持私聊录音，请直接输入文字',
      requireRole: '连上主持电脑并认领角色后可使用私聊语音输入',
      emptyRecording: '未录到声音，请重新录音',
      invalidWav: '没有收到有效的 WAV 录音，请重新录音',
      forbidden: '请先认领角色，再使用私聊语音',
      emptyRecognition: '未识别到有效语音，请重试',
      emptyFallback: '未识别到有效语音，请重试',
    },
    onError: setError,
    onStartAttempt: () => setError(null),
    uploadAudio: ({ identity, wav, contentType }) =>
      identity.api.transcribeWhisperAudio(wav, contentType),
    onCommit: ({ before, after }) => {
      draftRef.current = after;
      setDraftState((previous) => ({ ...previous, text: after, voiceInsertion: { before, after } }));
    },
  });

  const updateAttachedCardIds = useCallback(
    (cardIds: string[]) => {
      const clamped = cardIds.slice(0, MAX_ATTACHED_CARDS);
      setDraftState((previous) => ({
        ...previous,
        attachedCardIds: clamped,
        attachedCardId: clamped[0] ?? null,
      }));
    },
    [setDraftState],
  );

  useEffect(() => {
    if (attachedCardIds.length > 0 && selectedCards.length !== attachedCardIds.length) {
      updateAttachedCardIds(selectedCards.map((c) => c.cardId));
    }
  }, [attachedCardIds.length, selectedCards, updateAttachedCardIds]);

  const attachedCardIdsRef = useRef(attachedCardIds);
  attachedCardIdsRef.current = attachedCardIds;
  useEffect(() => {
    if (!pendingComposerPrefill || pendingComposerPrefill.target !== 'whisper') return;
    const consumed = app.consumeComposerPrefill?.('whisper');
    if (!consumed) return;
    if (consumed.cardId) {
      const current = attachedCardIdsRef.current;
      if (current.includes(consumed.cardId)) {
        setError('这张线索卡已在附件里');
      } else if (current.length >= MAX_ATTACHED_CARDS) {
        setError(`一次最多附带 ${MAX_ATTACHED_CARDS} 张线索卡，已满`);
      } else {
        updateAttachedCardIds([...current, consumed.cardId]);
      }
    }
    if (consumed.mentionHost || consumed.quote) {
      const nextText = formatQuotedComposerDraft(draftRef.current, {
        mentionHost: consumed.mentionHost,
        quote: consumed.quote,
      });
      draftRef.current = nextText;
      updateDraft(nextText);
    }
  }, [app, pendingComposerPrefill, updateAttachedCardIds, updateDraft]);

  const handleConfirmCards = useCallback(
    (cardIds: string[]) => {
      updateAttachedCardIds(cardIds);
    },
    [updateAttachedCardIds],
  );

  const isPendingReply = Boolean(pendingWhisper) || (sending && !sawPendingForRequestRef.current);

  const handleSend = async () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    if (!online) {
      setError('离线，草稿已保留，联网后请手动发送');
      return;
    }
    if (app.readerAuthorizationPending) {
      setError('正在同步本局权限，请稍候再发');
      return;
    }
    if (sending) {
      setError('正在发送，请稍候');
      return;
    }
    if (voiceMode !== 'idle' || voiceBusy) {
      setError('语音处理中，请稍候再发');
      return;
    }
    const identity = captureTaskIdentity(app);
    const requestId = makeRequestId();
    const savedDraftState = draftState;
    const savedCardIds = selectedCards.map((c) => c.cardId);
    const attachOpts =
      savedCardIds.length > 1
        ? { attachedCardIds: savedCardIds }
        : savedCardIds[0]
          ? { attachedCardId: savedCardIds[0] }
          : undefined;
    if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    activeRequestIdRef.current = requestId;
    sawPendingForRequestRef.current = false;
    setSending(true);
    setError(null);
    onWhisperStarted?.();
    draftRef.current = '';
    setDraftState(EMPTY_WHISPER_DRAFT);
    const result = await app.whisper(trimmed, { ...attachOpts, requestId });
    if (activeRequestIdRef.current !== requestId) {
      return;
    }
    activeRequestIdRef.current = null;
    sawPendingForRequestRef.current = false;
    if (!mountedRef.current || (identity && !isTaskIdentityCurrent(app, identity))) {
      setSending(false);
      return;
    }
    setSending(false);
    if (!result.ok) {
      if (draftRef.current.trim().length === 0) {
        draftRef.current = savedDraftState.text;
        setDraftState(savedDraftState);
      } else {
        onWhisperFailed?.({
          id: requestId,
          text: trimmed,
          attachedCardIds: savedCardIds,
          error: result.message,
        });
      }
      setError(result.message);
    }
  };

  const insertion = draftState.voiceInsertion;
  const canUndoVoice = voiceMode === 'idle' && !voiceBusy && !!insertion && draft === insertion.after;
  return renderInput({
    draft,
    attachedCardIds: selectedCards.map((card) => card.cardId),
    onDraftChange: (text) => {
      updateDraft(text);
      if (error) {
        setError(null);
        clearInterruption();
      }
    },
    onAttachCardsChange: handleConfirmCards,
    pendingReply: isPendingReply,
    inputLocked: !myRoleId || voiceMode !== 'idle' || voiceBusy || app.readerAuthorizationPending,
    onSend: () => {
      if (app.readerAuthorizationPending) {
        setError('正在同步本局权限，请稍候再发');
        return;
      }
      void handleSend();
    },
    onOfflineSend: () => setError('离线，草稿已保留，联网后请手动发送'),
    tip: error,
    onDismissTip: () => {
      setError(null);
      clearInterruption();
    },
    voiceState: voiceBusy ? 'transcribing' : voiceMode === 'preparing' ? 'recording' : voiceMode,
    voiceSeconds: secs,
    onMicPress: toggleVoice,
    onVoiceCancel: () => void cancelVoice(),
    canUndoVoice,
    onUndoVoice: () => {
      if (!insertion || !canUndoVoice || draftRef.current !== insertion.after) return;
      draftRef.current = insertion.before;
      updateDraft(insertion.before);
    },
  });
});
