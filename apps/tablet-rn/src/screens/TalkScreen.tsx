import * as Haptics from 'expo-haptics';
import * as Crypto from 'expo-crypto';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { MAX_ATTACHED_CARDS } from '../components/ClueAttachmentControl';
import { SecretSubmissionCard } from '../components/SecretSubmissionCard';
import { friction } from '../data/friction';
import { HOLD_ACTION_MS } from '../components/usePhaseHold';
import type { PendingVoiceRecording } from '../data/appState';
import { useAppState } from '../data/AppStateContext';
import { formatQuotedComposerDraft } from '../data/readerNotes';
import { useAppSelector } from '../data/useAppSelector';
import { nextRecordingSequence } from '../data/api';
import type { ClueCard, HintTopicState } from '../data/models';
import { captureTaskIdentity, isTaskIdentityCurrent, type TabletTaskIdentity } from '../data/taskIdentity';
import { mergeVoiceDraftText, isRecordingSaved, useVoiceRecorderController } from '../data/useVoiceRecorderController';
import { mergeReleaseEvents } from '../utils/mergeReleaseEvents';
import { playSfx } from '../utils/sfx';

export interface TalkDraftState {
  text: string;
  attachedCardId: string | null;
  attachedCardIds?: string[];
  voiceInsertion: { before: string; after: string } | null;
  pendingVoice: PendingVoiceRecording | null;
}

const EMPTY_TALK_DRAFT: TalkDraftState = {
  text: '',
  attachedCardId: null,
  attachedCardIds: [],
  voiceInsertion: null,
  pendingVoice: null,
};

const EMPTY_HINT_TOPICS: readonly string[] = [];
const EMPTY_HINT_TOPIC_STATES: readonly HintTopicState[] = [];

function shallowEqualTopics(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function shallowEqualTopicStates(a: readonly HintTopicState[], b: readonly HintTopicState[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const sa = a[i]!;
    const sb = b[i]!;
    if (
      sa.topicLabel !== sb.topicLabel ||
      sa.hintLevelGiven !== sb.hintLevelGiven ||
      sa.maxHintLevel !== sb.maxHintLevel ||
      sa.isExhausted !== sb.isExhausted ||
      sa.isSolved !== sb.isSolved
    ) {
      return false;
    }
  }
  return true;
}

/**
 * 公开对话页状态容器：负责消息、推进提案、私密题卡与输入草稿/语音/线索附件逻辑，
 * 语音识别结果仅写回 renderChat 内的 TextInput 草稿而不自动发送，
 * 渲染完全交由 V2 的 renderChat 回调完成。
 */
export function TalkScreen({
  renderChat,
  isActive = true,
  draftState: sharedDraftState,
  onDraftStateChange: onSharedDraftStateChange,
  initialDraftState,
  onDraftPersist,
}: {
  renderChat: (binding: import('./ChatPort').TalkBinding) => React.ReactElement;
  isActive?: boolean;
  draftState?: TalkDraftState;
  onDraftStateChange?: React.Dispatch<React.SetStateAction<TalkDraftState>>;
  initialDraftState?: TalkDraftState;
  onDraftPersist?: (next: TalkDraftState) => void;
}) {
  const app = useAppState();
  const [statusTip, setStatusTip] = useState<string | null>(null);
  const [voiceInterruptionTip, setVoiceInterruptionTip] = useState<string | null>(null);
  const clearVoiceInterruptionRef = useRef<(() => void) | null>(null);
  const tipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => () => {
    mountedRef.current = false;
    if (tipTimer.current) clearTimeout(tipTimer.current);
  }, []);

  const showTip = useCallback((msg: string) => {
    if (!mountedRef.current) return;
    setStatusTip(msg);
    if (tipTimer.current) clearTimeout(tipTimer.current);
    tipTimer.current = setTimeout(() => {
      if (mountedRef.current) setStatusTip(null);
    }, 4200);
  }, []);

  const clearTransientTip = useCallback(() => {
    if (tipTimer.current) {
      clearTimeout(tipTimer.current);
      tipTimer.current = null;
    }
    if (mountedRef.current) setStatusTip(null);
  }, []);

  const handleVoiceInterruptionChange = useCallback((message: string | null, clear: () => void) => {
    clearVoiceInterruptionRef.current = clear;
    if (!mountedRef.current) return;
    setVoiceInterruptionTip(message);
  }, []);

  const dismissTip = useCallback(() => {
    if (tipTimer.current) {
      clearTimeout(tipTimer.current);
      tipTimer.current = null;
    }
    if (mountedRef.current) {
      setStatusTip(null);
      setVoiceInterruptionTip(null);
    }
    clearVoiceInterruptionRef.current?.();
  }, []);

  const activeTip = statusTip ?? voiceInterruptionTip;

  const availableCards = useMemo(
    () => (app.catalog.cards ?? []).filter((c) => c.isAvailable),
    [app.catalog.cards],
  );

  const advanceKey = JSON.stringify([app.ui.sessionId, app.ui.contentGeneration, app.ui.phaseId, app.ui.revision, app.myRoleId]);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const [proposalSubmitting, setProposalSubmitting] = useState(false);

  const hostActions = app.ui.hostActions;
  const hasPendingCorrection = Boolean(
    hostActions?.confirmCorrection ||
    hostActions?.dismissCorrection ||
    hostActions?.correctionId ||
    hostActions?.correctionText,
  );
  const hasActionCard = useMemo(
    () => app.messages.some((m) => m.blocks?.some((b) => b.kind === 'action_card')),
    [app.messages],
  );
  const hasUnhandledActionCard = hasActionCard && (app.api == null || hasPendingCorrection);
  const control = app.ui.controls?.find((c) => c.kind === 'Advance' && c.visible && c.enabled);
  const visibleAdvanceControl = app.ui.controls?.find((c) => c.kind === 'Advance' && c.visible);
  const remainingCheckpoints = app.ui.remainingCheckpoints ?? 0;
  const remainingCheckpointLabels = app.ui.remainingCheckpointLabels ?? [];
  const isGateBlocked = remainingCheckpoints > 0 && (app.isAdmin ? !!visibleAdvanceControl : true);
  const canForceAdvance = isGateBlocked && app.isAdmin && app.ui.canOverrideCheckpointGate === true;
  const hasProposalHint =
    !hasPendingCorrection &&
    !hasUnhandledActionCard &&
    dismissedKey !== advanceKey &&
    (isGateBlocked || (app.online && !app.hostBusy && (app.isAdmin ? !!control : app.ui.canAdvanceNow === true)));
  const phases = app.ui.phases ?? [];
  const nextPhase = phases[phases.findIndex((phase) => phase.status === 'Current') + 1]?.title;

  const shownMessages = useMemo(() => mergeReleaseEvents(app.messages), [app.messages]);

  const handleReplay = useCallback(
    async (messageId: string) => {
      const res = await app.replayMessage(messageId);
      if (!res.ok && res.message) {
        showTip(res.message);
      }
    },
    [app, showTip],
  );

  const dismissAdvance = () => {
    playSfx('tap');
    setDismissedKey(advanceKey);
  };
  const confirmAdvance = () => {
    if (!app.isAdmin || proposalSubmitting) return;
    if (isGateBlocked) {
      if (!canForceAdvance) return;
    } else if (!app.ui.controls?.some((c) => c.kind === 'Advance' && c.enabled && c.visible)) {
      return;
    }
    if (advanceKey !== JSON.stringify([app.ui.sessionId, app.ui.contentGeneration, app.ui.phaseId, app.ui.revision, app.myRoleId])) {
      showTip('局面已更新，请重新确认');
      return;
    }
    if (!app.online) {
      showTip('当前离线，无法推进环节');
      return;
    }
    if (app.hostBusy) {
      showTip('主持人正在回应，请稍后再试');
      return;
    }
    void (async () => {
      const requestKey = advanceKey;
      setProposalSubmitting(true);
      const res = await app.executeFlow('Advance', {
        sessionId: app.ui.sessionId,
        contentGeneration: app.ui.contentGeneration,
        phaseId: app.ui.phaseId,
        expectedRevision: app.ui.revision,
        ...(isGateBlocked ? { overrideCheckpointGate: true } : {}),
      });
      if (!mountedRef.current) return;
      setProposalSubmitting(false);
      if (res.ok) {
        setDismissedKey(requestKey);
      } else {
        showTip(res.message || '推进失败，请稍后再试');
      }
    })();
  };

  const question = (
    <SecretSubmissionCard
      key={JSON.stringify([app.ui.sessionId, app.ui.contentGeneration, app.ui.phaseId, app.myRoleId])}
      api={app.api}
      readSignal={app.talkReadSignal}
      online={app.online}
      sessionId={app.ui.sessionId}
      generation={app.ui.contentGeneration}
      phaseId={app.ui.phaseId}
      revision={app.ui.revision}
      roleId={app.myRoleId}
      claimEpoch={app.catalog.taskIdentity?.claimEpoch}
      instanceId={app.catalog.taskIdentity?.instanceId}
    />
  );

  return (
    <TalkComposer
      app={app}
      isActive={isActive}
      availableCards={availableCards}
      sharedDraftState={sharedDraftState}
      onSharedDraftStateChange={onSharedDraftStateChange}
      initialDraftState={initialDraftState}
      onDraftPersist={onDraftPersist}
      onShowTip={showTip}
      onClearTip={clearTransientTip}
      onVoiceInterruptionChange={handleVoiceInterruptionChange}
      renderInput={(input) =>
        renderChat({
          composer: input,
          available: availableCards,
          messages: shownMessages,
          advance: hasProposalHint
            ? {
                scope: advanceKey,
                phaseName: nextPhase || '下一环节',
                adminName: app.ui.adminRoleNames?.join('、'),
                disabled: proposalSubmitting || !app.online || app.hostBusy || (isGateBlocked && !canForceAdvance),
                holdMs: HOLD_ACTION_MS,
                onConfirm: confirmAdvance,
                onDismiss: dismissAdvance,
                ...(isGateBlocked
                  ? {
                      blocked: {
                        count: remainingCheckpoints,
                        labels: remainingCheckpointLabels,
                        canForce: canForceAdvance,
                      },
                    }
                  : {}),
              }
            : null,
          question,
          onReplay: handleReplay,
          tip: activeTip,
          onDismiss: dismissTip,
        })
      }
    />
  );
}

const TalkComposer = React.memo(function TalkComposer({
  renderInput,
  app,
  isActive = true,
  availableCards,
  sharedDraftState,
  onSharedDraftStateChange,
  initialDraftState,
  onDraftPersist,
  onShowTip,
  onClearTip,
  onVoiceInterruptionChange,
}: {
  app: ReturnType<typeof useAppState>;
  isActive?: boolean;
  renderInput: (input: import('./ChatPort').TalkInput) => React.ReactElement;
  availableCards: readonly ClueCard[];
  sharedDraftState?: TalkDraftState;
  onSharedDraftStateChange?: React.Dispatch<React.SetStateAction<TalkDraftState>>;
  initialDraftState?: TalkDraftState;
  onDraftPersist?: (next: TalkDraftState) => void;
  onShowTip: (msg: string) => void;
  onClearTip?: () => void;
  onVoiceInterruptionChange?: (message: string | null, clear: () => void) => void;
}) {
  const hostBusy = useAppSelector((s) => s.hostBusy);
  const hostSpeaking = useAppSelector((s) => s.hostSpeaking);
  const hostMentionOnly = useAppSelector((s) => s.hostMentionOnly);
  const online = useAppSelector((s) => s.online);
  const myRoleId = useAppSelector((s) => s.myRoleId);
  const sessionId = useAppSelector((s) => s.sessionId);
  const generation = useAppSelector((s) => s.generation);
  const pendingComposerPrefill = useAppSelector((s) => s.pendingComposerPrefill);
  useAppSelector((s) => s.taskIdentityEpoch);
  const hintTopics = useAppSelector(
    (s) => s.ui?.hintTopics ?? EMPTY_HINT_TOPICS,
    shallowEqualTopics,
  );
  const hintTopicStates = useAppSelector(
    (s) => s.ui?.hintTopicStates ?? EMPTY_HINT_TOPIC_STATES,
    shallowEqualTopicStates,
  );
  const [localDraftState, setLocalDraftState] = useState<TalkDraftState>(
    () => initialDraftState ?? EMPTY_TALK_DRAFT,
  );
  const isDraftControlled = sharedDraftState !== undefined && onSharedDraftStateChange !== undefined;
  const draftState = sharedDraftState ?? localDraftState;
  const setDraftState: React.Dispatch<React.SetStateAction<TalkDraftState>> = useCallback(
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

  const draft = draftState.text;
  const [sending, setSending] = useState(false);
  const [requestingHint, setRequestingHint] = useState(false);
  const attachedCardIds = useMemo(() => {
    if (draftState.attachedCardIds && draftState.attachedCardIds.length > 0) {
      return draftState.attachedCardIds.slice(0, MAX_ATTACHED_CARDS);
    }
    return draftState.attachedCardId ? [draftState.attachedCardId] : [];
  }, [draftState.attachedCardId, draftState.attachedCardIds]);
  const voiceInsertion = draftState.voiceInsertion;
  const [reveal, setReveal] = useState<{ before: string; added: string; count: number } | null>(null);

  const recordingIdRef = useRef<string | null>(null);
  const recordingSeqRef = useRef<number | null>(null);
  const recordingStartSignalRef = useRef<Promise<unknown> | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const mountedRef = useRef(true);

  const updateDraft = useCallback(
    (value: string) => {
      draftRef.current = value;
      setDraftState((previous) => ({
        ...previous,
        text: value,
        ...(value.trim().length === 0 ? { voiceInsertion: null, pendingVoice: null } : {}),
      }));
    },
    [setDraftState],
  );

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

  const finishServerRecording = async (identity: TabletTaskIdentity | null) => {
    const recordingId = recordingIdRef.current;
    if (!identity || !recordingId) return;
    const recordingSeq = recordingSeqRef.current;
    const started = recordingStartSignalRef.current;
    if (started) await started;
    try {
      await identity.api.notifySpeechEnded(recordingId, recordingSeq ?? undefined);
    } catch {
      /* 录音租期会自动过期。 */
    }
    if (recordingStartSignalRef.current === started) recordingStartSignalRef.current = null;
    if (recordingIdRef.current === recordingId) {
      recordingIdRef.current = null;
      recordingSeqRef.current = null;
    }
  };

  useEffect(() => () => {
    mountedRef.current = false;
  }, []);

  const playReveal = (before: string, added: string, current: () => boolean) =>
    new Promise<void>((resolve) => {
      if (!current()) {
        resolve();
        return;
      }
      let n = 0;
      setReveal({ before, added, count: 0 });
      const id = setInterval(() => {
        n += 1;
        if (!current() || n > added.length + 4) {
          clearInterval(id);
          resolve();
          return;
        }
        setReveal({ before, added, count: n });
      }, 20);
    });

  const {
    voiceActive,
    voiceBusy,
    secs,
    interruptionMessage,
    clearInterruption,
    toggleVoice,
    cancelVoice,
  } = useVoiceRecorderController<number>({
    app,
    // 主持人在想的时候也能录，电脑那边会排队
    hostBusy: false,
    hostSpeaking,
    isActive,
    canStart: () => !sending && !requestingHint,
    getDraft: () => draftRef.current,
    messages: {
      webUnsupported: '浏览器 SIL 模式暂不支持原声录音，请直接输入文字发言（真机麦克风留待 HIL 验收）',
      requireRole: '连上主持电脑并认领角色后可使用语音输入',
      emptyRecording: '未录到声音，请按住后再说话',
      invalidWav: '没有收到有效的 WAV 录音，请重新按住说话',
      forbidden: '请先认领角色，再使用语音',
      emptyRecognition: '未识别到有效语音',
    },
    onError: onShowTip,
    onStartAttempt: () => onClearTip?.(),
    onBeforeRecord: () => nextRecordingSequence(),
    onRecordStarted: (identity, recordingSeq) => {
      const recordingId = Crypto.randomUUID();
      recordingIdRef.current = recordingId;
      recordingSeqRef.current = recordingSeq;
      recordingStartSignalRef.current = identity.api
        .notifySpeechStarted({
          sessionId: identity.sessionId!,
          generation: identity.generation!,
          roleId: identity.roleId!,
          recordingId,
          recordingSeq,
        })
        .catch(() => undefined);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    },
    onSessionEnded: finishServerRecording,
    uploadAudio: async ({ identity, wav, contentType, isCurrent }) => {
      await recordingStartSignalRef.current;
      if (!isCurrent()) return null;
      return identity.api.postAudio(
        wav,
        contentType,
        recordingIdRef.current ?? undefined,
        recordingSeqRef.current ?? undefined,
      );
    },
    extractServerRecordingSaved: isRecordingSaved,
    reveal: ({ before, after, isCurrent }) => playReveal(before, after.slice(before.length), isCurrent),
    onCommit: ({ before, after, serverRecordingSaved, identity }) => {
      setReveal(null);
      draftRef.current = after;
      const recordingId = recordingIdRef.current;
      const recordingSeq = recordingSeqRef.current;
      setDraftState((previous) => ({
        ...previous,
        text: after,
        voiceInsertion: { before, after },
        ...(serverRecordingSaved && recordingId && recordingSeq !== null
          ? { pendingVoice: { identity, recordingId, recordingSeq } }
          : {}),
      }));
      if (Platform.OS !== 'web') {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
    },
    onFinally: () => {
      if (mountedRef.current) setReveal(null);
    },
  });

  useEffect(() => {
    onVoiceInterruptionChange?.(interruptionMessage, clearInterruption);
  }, [interruptionMessage, clearInterruption, onVoiceInterruptionChange]);

  const interruptionMessageRef = useRef(interruptionMessage);
  interruptionMessageRef.current = interruptionMessage;

  const clearActiveVoiceInterruption = useCallback(() => {
    if (!interruptionMessageRef.current) return;
    clearInterruption();
    onClearTip?.();
  }, [clearInterruption, onClearTip]);

  const prevIdentityRef = useRef(`${sessionId}|${generation}|${myRoleId}`);
  useEffect(() => {
    const nextIdentity = `${sessionId}|${generation}|${myRoleId}`;
    if (prevIdentityRef.current !== nextIdentity) {
      prevIdentityRef.current = nextIdentity;
      if (!isDraftControlled) setDraftState(initialDraftState ?? EMPTY_TALK_DRAFT);
    }
  }, [sessionId, generation, myRoleId, initialDraftState, isDraftControlled, setDraftState]);

  const locked = sending || requestingHint;
  const inputLocked = (!hostMentionOnly && sending) || requestingHint || voiceBusy;
  const hintDisabled = !myRoleId || hostBusy || sending || requestingHint || voiceActive || voiceBusy;
  const selectedCards = useMemo(() => {
    const byId = new Map(availableCards.map((c) => [c.cardId, c]));
    return attachedCardIds
      .map((id) => byId.get(id))
      .filter((c): c is NonNullable<typeof c> => Boolean(c));
  }, [attachedCardIds, availableCards]);
  const selectedCard = selectedCards[0] ?? null;

  useEffect(() => {
    if (attachedCardIds.length > 0 && selectedCards.length !== attachedCardIds.length) {
      updateAttachedCardIds(selectedCards.map((c) => c.cardId));
    }
  }, [attachedCardIds.length, selectedCards, updateAttachedCardIds]);

  const attachedCardIdsRef = useRef(attachedCardIds);
  attachedCardIdsRef.current = attachedCardIds;

  useEffect(() => {
    if (!pendingComposerPrefill || pendingComposerPrefill.target !== 'talk') return;
    const consumed = app.consumeComposerPrefill?.('talk');
    if (!consumed) return;
    if (consumed.cardId) {
      const current = attachedCardIdsRef.current;
      if (current.includes(consumed.cardId)) {
        onShowTip('这张线索卡已在附件里');
      } else if (current.length >= MAX_ATTACHED_CARDS) {
        onShowTip(`一次最多附带 ${MAX_ATTACHED_CARDS} 张线索卡，已满`);
      } else {
        updateAttachedCardIds([...current, consumed.cardId]);
      }
    }
    const said = consumed.text?.trim();
    if (said) {
      updateDraft(mergeVoiceDraftText(draftRef.current, said).after);
      if (consumed.voice) setDraftState((previous) => ({ ...previous, pendingVoice: consumed.voice ?? null }));
    }
    if (consumed.mentionHost || consumed.quote) {
      const nextText = formatQuotedComposerDraft(draftRef.current, {
        mentionHost: consumed.mentionHost,
        quote: consumed.quote,
      });
      updateDraft(nextText);
    }
  }, [app, onShowTip, pendingComposerPrefill, setDraftState, updateAttachedCardIds, updateDraft]);

  const handleSend = async () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      friction.tap('send', false);
      return;
    }
    if (!online) {
      friction.tap('send', false);
      onShowTip('离线，草稿已保留，联网后请手动发送');
      return;
    }
    if (voiceActive || voiceBusy) {
      friction.tap('send', false);
      onShowTip('语音处理中，请稍候再发');
      return;
    }
    if (locked) {
      friction.tap('send', false);
      onShowTip(sending ? '正在发送，请稍候' : '正在请求提示，请稍候');
      return;
    }
    friction.tap('send', true);
    clearActiveVoiceInterruption();
    const identity = captureTaskIdentity(app);
    setSending(true);
    const voiceRecording = draftState.pendingVoice;
    const recordingId =
      voiceRecording && isTaskIdentityCurrent(app, voiceRecording.identity)
        ? voiceRecording.recordingId
        : undefined;
    const recordingSeq =
      voiceRecording && isTaskIdentityCurrent(app, voiceRecording.identity)
        ? voiceRecording.recordingSeq
        : undefined;
    const attachOpts =
      selectedCards.length > 1
        ? { attachedCardIds: selectedCards.map((c) => c.cardId) }
        : selectedCard
          ? { attachedCardId: selectedCard.cardId }
          : {};
    const savedDraftState = draftState;
    if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    draftRef.current = '';
    setDraftState(EMPTY_TALK_DRAFT);
    const res = await app.say(trimmed, {
      ...attachOpts,
      recordingId,
      recordingSeq,
    });
    setSending(false);
    if (!mountedRef.current || (identity && !isTaskIdentityCurrent(app, identity))) return;
    if (!res.ok) {
      if (draftRef.current === '') {
        draftRef.current = savedDraftState.text;
        setDraftState(savedDraftState);
      }
      onShowTip(res.message);
    } else if (hostBusy && res.message !== '已发送') {
      onShowTip(res.message);
    }
  };

  const handleRequestHint = async (topic?: string) => {
    if (hintDisabled) return;
    const identity = captureTaskIdentity(app);
    setRequestingHint(true);
    const res = await app.requestHint(topic);
    setRequestingHint(false);
    if (!mountedRef.current || (identity && !isTaskIdentityCurrent(app, identity))) return;
    if (res.ok && Platform.OS !== 'web') {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    onShowTip(res.message || (res.ok ? '已请求提示' : '暂时无法要提示'));
  };

  const retractVoice = () => {
    const text =
      voiceInsertion && draftRef.current === voiceInsertion.after
        ? voiceInsertion.before
        : draftRef.current;
    draftRef.current = text;
    setDraftState((previous) => ({
      ...previous,
      text,
      voiceInsertion: null,
      pendingVoice: null,
    }));
  };

  const handleConfirmCards = (cardIds: string[]) => {
    updateAttachedCardIds(cardIds);
    playSfx('done');
  };

  return renderInput({
    draft: reveal ? reveal.before + reveal.added.slice(0, reveal.count) : draft,
    inputLocked,
    onDraftChange: (text) => {
      clearActiveVoiceInterruption();
      updateDraft(text);
    },
    attachedCardIds: selectedCards.map((card) => card.cardId),
    onAttachCardsChange: handleConfirmCards,
    hintTopics,
    hintTopicStates,
    hintDisabled: hintDisabled || !online,
    onRequestHint: (topic) => {
      if (
        app.online &&
        (!topic ||
          app.ui.hintTopics?.includes(topic) ||
          app.ui.hintTopicStates?.some((t) => t.topicLabel === topic && !t.isExhausted && !t.isSolved))
      ) {
        void handleRequestHint(topic);
      }
    },
    onSend: () => void handleSend(),
    onOfflineSend: () => onShowTip('离线，草稿已保留，联网后请手动发送'),
    voiceState: voiceBusy ? 'transcribing' : voiceActive ? 'recording' : 'idle',
    voiceSeconds: secs,
    canUndoVoice: Boolean(voiceInsertion && !voiceActive && !voiceBusy),
    onUndoVoice: retractVoice,
    onVoiceCancel: () => void cancelVoice(),
    onMicPress: () => {
      if (!voiceActive && !voiceBusy && hostSpeaking) {
        app.stopSpeaking();
      }
      toggleVoice();
    },
  });
});
