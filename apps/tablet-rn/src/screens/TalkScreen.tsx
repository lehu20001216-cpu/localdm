import { ActionPressable } from '../components/ActionPressable';
import { toggleButtonA11y } from '../components/webAria';
import { hitArea } from '../theme/touch';
import {
  IOSOutputFormat,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import { File } from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import * as Crypto from 'expo-crypto';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  FlatList,
  Platform,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { AppIcon } from '../components/AppIcon';
import { HostModelMark } from '../components/HostModelMark';
import { ChatFanGalleryOverlay } from '../components/ChatFanGalleryOverlay';
import { ChatMessageBlocks, HostClueText, type ChatClueAlbum } from '../components/ChatMessageBlocks';
import { PendingWaitTag } from '../components/ChatPendingTag';
import { withAlpha } from '../components/chatPalette';
import {
  ClueAttachButton,
  ClueAttachmentTray,
  ClueComposerChips,
  ClueFlyGhostsOverlay,
  MAX_ATTACHED_CARDS,
  type ClueFlyGhost,
} from '../components/ClueAttachmentControl';
import { AvatarPicker } from '../components/AvatarPicker';
import { ChatAvatar } from '../components/ChatAvatar';
import { FullscreenCardViewer } from '../components/FullscreenCardViewer';
import { GlassSurface } from '../components/GlassSurface';
import { GlassModal } from '../components/GlassModal';
import { SecretSubmissionCard } from '../components/SecretSubmissionCard';
import { renderMarkdownBold } from '../components/markdownText';
import { useAndroidBack } from '../components/androidSystemUi';
import { friction } from '../data/friction';
import { BackToLatest, useChatFollow, type ChatListProps } from '../components/ChatFollow';
import { useKeyboardInset } from '../components/useKeyboardInset';
import { talkInputBottom } from '../components/androidLayout';
import { HOLD_ACTION_MS, PhaseHoldFill, usePhaseHold } from '../components/usePhaseHold';
import { useAppState } from '../data/AppStateContext';
import { useAppSelector } from '../data/useAppSelector';
import { nextRecordingSequence, type TabletApi } from '../data/api';
import {
  type AvatarChoice,
  type AvatarTarget,
  type PublicMessagePresentation,
  type ResolvedAvatar,
  buildPublicMessagePresentations,
  resolveHostAvatar,
  resolveMyAvatar,
  resolvePeerAvatar,
  resolvePublicSpeaker,
  shouldUseSeatPhotos,
} from '../data/chatAvatar';
import {
  HOST_MENTION,
  appendMentionAt,
  deleteMentionWhole,
  findMentionQuery,
  insertMention,
  mentionsHost,
  splitMentions,
} from '../data/mentions';
import type { ClueCard, HintTopicState, PublicMessage, Role } from '../data/models';
import { captureTaskIdentity, isTaskIdentityCurrent, type TabletTaskIdentity } from '../data/taskIdentity';
import { defaultAppleSpeechController } from '../data/appleSpeechStrategy';
import { isNativeAppleSpeechAvailable } from '../data/nativeBridge';
import { finishVoiceInputTask } from '../data/voiceInputTask';
import { useAndroidPcmRecorder } from '../data/useAndroidPcmRecorder';
import { mergeReleaseEvents } from '../utils/mergeReleaseEvents';
import { useTheme } from '../theme/ThemeContext';
import { useAppReducedMotion } from '../theme/motion';
import { FONT, MOTION, SHAPE } from '../theme/tokens';
import { playSfx } from '../utils/sfx';
import { LEADING, SPACE, TYPE_SCALE, COLORS, alpha as designAlpha, dur } from '../theme/design';
import { EASE, easingSpec, timing } from '../theme/designEasing';
import { designAnimation, designTransition } from '../theme/designAnimation';
import { MotionText, MotionView } from '../theme/cssMotion';
import { APP_MOTION } from '../theme/appMotion';
import { APP_COLORS } from '../theme/appColors';

export interface PendingVoiceRecording {
  identity: TabletTaskIdentity;
  recordingId: string;
  recordingSeq: number;
}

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

const PCM_16K_PRESET = {
  ...RecordingPresets.HIGH_QUALITY,
  extension: Platform.OS === 'ios' ? '.wav' : RecordingPresets.HIGH_QUALITY.extension,
  sampleRate: 16000,
  numberOfChannels: 1,
  ios: {
    ...RecordingPresets.HIGH_QUALITY.ios,
    outputFormat: IOSOutputFormat.LINEARPCM,
    sampleRate: 16000,
    numberOfChannels: 1,
    linearPCMBitDepth: 16,
    linearPCMIsBigEndian: false,
    linearPCMIsFloat: false,
  },
};

const EMPTY_HINT_TOPICS: readonly string[] = [];
const EMPTY_HINT_TOPIC_STATES: readonly HintTopicState[] = [];
const EMPTY_ROLES: readonly Role[] = [];
const EMPTY_AVATARS: Readonly<Record<string, string>> = {};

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

const VOICE_STOP_TIMEOUT_MS = 5000;

async function stopRecorderWithTimeout(stopPromise: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    await Promise.race([
      stopPromise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('录音停止超时')), VOICE_STOP_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const talkKeyExtractor = (p: PublicMessagePresentation) =>
  `${p.message.sequence}-${p.message.text.slice(0, 8)}`;

/**
 * 公开对话页（对照 a-glass/12.png、13.png）：
 * 剧场大字幕式主持人回应、输入框旁同尺寸麦克风按钮。
 *
 * 性能隔离：底部输入栏/语音/选卡状态完全隔离在 TalkComposer 内，
 * 消息流拆为 React.memo(TalkMessageList) + React.memo(MessageRow)，确保打字期间消息气泡 0 次重渲染。
 */
export function TalkScreen({
  renderChat,
  draftState: sharedDraftState,
  onDraftStateChange: onSharedDraftStateChange,
  initialDraftState,
  onDraftPersist,
}: {
  renderChat?: (binding: import('./ChatPort').TalkBinding) => React.ReactElement;
  draftState?: TalkDraftState;
  onDraftStateChange?: React.Dispatch<React.SetStateAction<TalkDraftState>>;
  initialDraftState?: TalkDraftState;
  onDraftPersist?: (next: TalkDraftState) => void;
} = {}) {
  const app = useAppState();
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const { width, height } = useWindowDimensions();
  const isPortrait = height > width;
  const stackAsk = width < 560;
  const horizontalPad = stackAsk ? SPACE[4] : Math.max(SPACE[8], (width - (isPortrait ? 744 : 880)) / 2);
  const keyboardInset = useKeyboardInset();
  const { listProps, readingHistory, toLatest } = useChatFollow(
    `${app.sessionId}|${app.generation}|${app.myRoleId}`,
    app.streamingPublicMessage != null, 'talk',
  );
  const [hasPrivateSubmissions, setHasPrivateSubmissions] = useState(false);
  const [viewerState, setViewerState] = useState<ChatClueAlbum | null>(null);
  const [gallerySide, setGallerySide] = useState<'front' | 'back'>('front');
  const [statusTip, setStatusTip] = useState<string | null>(null);
  const tipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  const onSubmissionAvailabilityChange = useCallback((available: boolean) => {
    setHasPrivateSubmissions(available);
  }, []);

  const setCardViewerOpenRef = useRef(app.setCardViewerOpen);
  setCardViewerOpenRef.current = app.setCardViewerOpen;
  const isViewerOpen = Boolean(viewerState && !viewerState.useFanGallery);
  useEffect(() => {
    setCardViewerOpenRef.current?.(isViewerOpen);
  }, [isViewerOpen]);
  useEffect(() => () => {
    setCardViewerOpenRef.current?.(false);
  }, []);

  useEffect(() => () => {
    mountedRef.current = false;
    if (tipTimer.current) clearTimeout(tipTimer.current);
  }, []);

  const prevIdentityRef = useRef(`${app.sessionId}|${app.generation}|${app.myRoleId}`);
  useEffect(() => {
    const nextIdentity = `${app.sessionId}|${app.generation}|${app.myRoleId}`;
    if (prevIdentityRef.current !== nextIdentity) {
      prevIdentityRef.current = nextIdentity;
      setHasPrivateSubmissions(false);
    }
  }, [app.sessionId, app.generation, app.myRoleId]);

  const showTip = useCallback((msg: string) => {
    if (!mountedRef.current) return;
    setStatusTip(msg);
    if (tipTimer.current) clearTimeout(tipTimer.current);
    tipTimer.current = setTimeout(() => {
      if (mountedRef.current) setStatusTip(null);
    }, 4200);
  }, []);

  const availableCards = useMemo(
    () => (app.catalog.cards ?? []).filter((c) => c.isAvailable),
    [app.catalog.cards],
  );

  const handleInspectComposerCard = useCallback((card: ClueCard) => {
    setViewerState({
      cards: [card],
      initialSides: new Map([[card.cardId, 'front']]),
    });
  }, []);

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
  const control = app.ui.controls?.find(c => c.kind === 'Advance' && c.visible && c.enabled);
  const hasProposalHint =
    app.online && !app.hostBusy && (app.isAdmin ? !!control : app.ui.canAdvanceNow === true) &&
    dismissedKey !== advanceKey &&
    !hasPendingCorrection &&
    !hasUnhandledActionCard;
  const activeProposal = hasProposalHint
    ? {
        kicker: '下一环节',
        label: app.isAdmin ? control!.label : '等【' + (app.ui.adminRoleNames?.join('、') || '管理员') + '】进入下一环节',
        ctaLabel: '按住推进',
      }
    : null;

  const shownMessages = useMemo(() => mergeReleaseEvents(app.messages), [app.messages]);
  const latestFlowSequence = useMemo(() => {
    let count = 0;
    let lastSeq: number | null = null;
    for (const m of shownMessages) {
      if (m.kind === 'FlowEvent') {
        count += 1;
        lastSeq = m.sequence;
      }
    }
    return count > 1 ? lastSeq : null;
  }, [shownMessages]);

  const handleReplay = useCallback(
    async (messageId: string) => {
      const res = await app.replayMessage(messageId);
      if (!res.ok && res.message) {
        showTip(res.message);
      }
    },
    [app, showTip],
  );

  const [avatarTarget, setAvatarTarget] = useState<AvatarTarget | null>(null);
  const openMeAvatar = useCallback(() => {
    app.clearAvatarError?.();
    setAvatarTarget('me');
  }, [app]);
  const openHostAvatar = useCallback(() => {
    app.clearAvatarError?.();
    setAvatarTarget('host');
  }, [app]);
  const mentionInsertRef = useRef<((name: string) => void) | null>(null);
  const mentionDismissRef = useRef<(() => void) | null>(null);
  const handleLongPressAvatar = useCallback((name: string) => {
    mentionInsertRef.current?.(name);
  }, []);
  const handleMessageAreaTouch = useCallback(() => {
    mentionDismissRef.current?.();
  }, []);
  const closeAvatarPicker = useCallback(() => {
    app.clearAvatarError?.();
    setAvatarTarget(null);
  }, [app]);

  const playbackBarVisible = Boolean((app.hostSpeaking || app.hostPaused) && app.myRoleId);
  const replayDisabled = !app.online || !app.myRoleId || app.hostBusy || app.hostSpeaking;
  // 保持底部留白恒定（避免播放小条显隐时列表跳动，且不盖住最后一条消息）
  const [attachmentHeight, setAttachmentHeight] = useState(0);
  const extraRow = (stackAsk ? 56 : 0) + attachmentHeight;
  const proposalBottom = (playbackBarVisible ? 240 : 180) + extraRow;
  const scrollMarginBottom = activeProposal ? proposalBottom + 80 : 236 + extraRow;
  const listLiftStyle = useAnimatedStyle(() => ({
    marginBottom: scrollMarginBottom + Math.max(0, keyboardInset.value + 12 - 104),
  }));

  const dismissAdvance = () => {
    playSfx('tap');
    setDismissedKey(advanceKey);
  };
  const confirmAdvance = () => {
    if (!app.isAdmin || proposalSubmitting || !app.ui.controls?.some(c=>c.kind === 'Advance' && c.enabled && c.visible) ||
      advanceKey !== JSON.stringify([app.ui.sessionId,app.ui.contentGeneration,app.ui.phaseId,app.ui.revision,app.myRoleId])) return;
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
      onAvailabilityChange={onSubmissionAvailabilityChange}
    />
  );
  const composer = (
    <TalkComposer
      app={app}
      stackAsk={stackAsk}
      setAttachmentHeight={setAttachmentHeight}
      keyboardInset={keyboardInset}
      availableCards={availableCards}
      horizontalPad={horizontalPad}
      isPortrait={isPortrait}
      reducedMotion={reducedMotion}
      sharedDraftState={sharedDraftState}
      onSharedDraftStateChange={onSharedDraftStateChange}
      initialDraftState={initialDraftState}
      onDraftPersist={onDraftPersist}
      onShowTip={showTip}
      onScrolledAfterSend={toLatest}
      onInspectCard={handleInspectComposerCard}
      mentionInsertRef={mentionInsertRef}
      mentionDismissRef={mentionDismissRef}
      renderInput={renderChat ? input => renderChat({
        composer: input, available: availableCards, messages: shownMessages,
        advance: activeProposal ? {
          scope: advanceKey, phaseName: '下一环节', actionLabel: activeProposal.ctaLabel,
          adminName: app.ui.adminRoleNames?.join('、'), disabled: proposalSubmitting || !app.online || app.hostBusy,
          holdMs: HOLD_ACTION_MS, onConfirm: confirmAdvance, onDismiss: dismissAdvance,
        } : null,
        question, onReplay: handleReplay, tip: statusTip, onDismiss: () => setStatusTip(null),
      }) : undefined}
    />
  );
  if (renderChat) return composer;

  return (
    <View style={styles.root}>
      {/* Reserve space above messages without blocking the composer or controls. */}
      <View style={styles.mainWrap}>
        {app.ui.hostModelLabel ? (
          <View pointerEvents="none" style={[styles.modelLine, hasPrivateSubmissions && { top: 144 }]}>
            <Text style={{ color: palette.ink2, fontFamily: FONT.sans, fontSize: TYPE_SCALE.meta }}>默认模型</Text>
            <HostModelMark label={app.ui.hostModelLabel} />
          </View>
        ) : null}
        <Animated.View style={[styles.listTouchWrap, listLiftStyle, hasPrivateSubmissions && { marginTop: 52 },
          app.ui.hostModelLabel && { paddingTop: SPACE[6] }]}>
          <TalkMessageList
            streamingMessage={app.streamingPublicMessage}
            messages={shownMessages}
            latestFlowSequence={latestFlowSequence}
            isPortrait={isPortrait}
            reducedMotion={reducedMotion}
            horizontalPad={horizontalPad}
            listProps={listProps}
            onOpenCards={setViewerState}
            replayDisabled={replayDisabled}
            onReplay={handleReplay}
            roles={app.catalog.roles}
            mine={app.catalog.mine ?? app.myRoleId}
            online={app.online}
            catalogAvatars={app.catalog.avatars}
            meChoice={app.effectiveMeAvatar ?? { kind: 'default' }}
            hostChoice={app.effectiveHostAvatar ?? { kind: 'default' }}
            api={app.api}
            onPressMeAvatar={openMeAvatar}
            onPressHostAvatar={openHostAvatar}
            onLongPressAvatar={handleLongPressAvatar}
            onMessageAreaTouch={handleMessageAreaTouch}
          />

          {readingHistory ? (
            <View style={styles.latestWrap}>
              <BackToLatest onPress={toLatest} />
            </View>
          ) : null}
        </Animated.View>

        {statusTip ? (
          <ActionPressable
            testID="talk-tip-pill"
            accessibilityRole="button"
            accessibilityLabel={`关闭提示：${statusTip}`}
            hitSlop={{ top: 6, bottom: 6, left: 8, right: 8 }}
            onPress={() => setStatusTip(null)}
            style={[styles.tipPill, { backgroundColor: palette.ink }]}
          >
            <Text style={{ color: palette.bg, fontSize: 13, fontFamily: FONT.sans }}>{statusTip}</Text>
          </ActionPressable>
        ) : null}

        {/* 普通推进只按本环节实时控件显示。 */}
        {activeProposal ? (
          <FloatingProposalBar
            key={advanceKey}
            kicker={activeProposal.kicker}
            label={activeProposal.label}
            ctaLabel={activeProposal.ctaLabel}
            horizontalPad={horizontalPad}
            bottomOffset={proposalBottom}
            isAdmin={app.isAdmin}
            confirmDisabled={proposalSubmitting || !app.online || app.hostBusy}
            flyingOut={false}
            flyDx={undefined}
            flyDy={undefined}
            reducedMotion={reducedMotion}
            onDismiss={dismissAdvance}
            onConfirm={confirmAdvance}
          />
        ) : null}

        {/* 输入栏（独立子组件，打字/录音态不重渲染消息列表） */}
        {composer}
      </View>

      {/* Private submissions share a single collapsed row until explicitly opened. */}
      {question}

      {viewerState && viewerState.useFanGallery ? (
        <ChatFanGalleryOverlay
          visible
          cards={viewerState.cards}
          initialSides={viewerState.initialSides}
          side={gallerySide}
          onChangeSide={(s) => setGallerySide(s)}
          onClose={() => {
            setViewerState(null);
            setGallerySide('front');
          }}
        />
      ) : viewerState ? (
        <FullscreenCardViewer
          cards={viewerState.cards}
          initialSides={viewerState.initialSides}
          onClose={() => setViewerState(null)}
          onJumpToCard={(cardId) => {
            setViewerState(null);
            app.jumpToCard(cardId);
          }}
          onCardViewed={(cardId) => {
            void app.inspectCard(cardId, 'chat');
          }}
        />
      ) : null}

      {avatarTarget !== null ? (
        <AvatarPicker
          visible
          target={avatarTarget}
          currentChoice={
            avatarTarget === 'host'
              ? (app.effectiveHostAvatar ?? { kind: 'default' })
              : (app.effectiveMeAvatar ?? { kind: 'default' })
          }
          roles={app.catalog.roles}
          sessionId={app.catalog.sessionId}
          generation={app.catalog.generation}
          myRoleId={app.catalog.mine ?? app.myRoleId}
          api={app.api}
          busy={Boolean(app.avatarBusy)}
          error={app.avatarError ?? null}
          onSelectBuiltin={(choice) =>
            app.selectAvatarChoice(avatarTarget, choice)
          }
          onPickPhoto={() =>
            app.pickAvatarFromLibrary(avatarTarget)
          }
          onResetDefault={() =>
            app.resetAvatar(avatarTarget)
          }
          onClose={closeAvatarPicker}
        />
      ) : null}
    </View>
  );
}

const TalkMessageList = React.memo(function TalkMessageList({
  messages,
  streamingMessage,
  latestFlowSequence,
  isPortrait,
  reducedMotion,
  horizontalPad,
  listProps,
  onOpenCards,
  replayDisabled = false,
  onReplay,
  roles,
  mine,
  online,
  catalogAvatars,
  meChoice,
  hostChoice,
  api,
  onPressMeAvatar,
  onPressHostAvatar,
  onLongPressAvatar,
  onMessageAreaTouch,
}: {
  messages: readonly PublicMessage[];
  streamingMessage: { messageId: string; text: string } | null;
  latestFlowSequence: number | null;
  isPortrait: boolean;
  reducedMotion: boolean;
  horizontalPad: number;
  listProps: ChatListProps;
  onOpenCards: (album: ChatClueAlbum) => void;
  replayDisabled?: boolean;
  onReplay?: (messageId: string) => void;
  roles: readonly Role[];
  mine: string | null;
  online: boolean;
  catalogAvatars?: Readonly<Record<string, string>>;
  meChoice: AvatarChoice;
  hostChoice: AvatarChoice;
  api?: TabletApi | null;
  onPressMeAvatar?: () => void;
  onPressHostAvatar?: () => void;
  onLongPressAvatar?: (name: string) => void;
  onMessageAreaTouch?: () => void;
}) {
  const contentStyle = useMemo(
    () => [
      styles.talkContent,
      {
        paddingHorizontal: horizontalPad,
        gap: isPortrait ? SPACE[6] : SPACE[5],
      },
    ],
    [horizontalPad, isPortrait],
  );

  const useSeatPhotos = useMemo(() => shouldUseSeatPhotos(roles), [roles]);
  const myRole = useMemo(
    () => (mine ? roles.find((r) => r.roleId === mine) : undefined),
    [mine, roles],
  );
  const myRoleName = myRole?.displayName ?? null;
  const mentionNames = useMemo(
    () => [HOST_MENTION, ...roles.map((r) => r.displayName)],
    [roles],
  );
  const meAvatar = useMemo(
    () => resolveMyAvatar(meChoice, myRole, roles, useSeatPhotos),
    [meChoice, myRole, roles, useSeatPhotos],
  );
  const hostAvatar = useMemo(
    () => resolveHostAvatar(hostChoice, roles, useSeatPhotos),
    [hostChoice, roles, useSeatPhotos],
  );
  const presentations = useMemo(
    // 头像对象在这里一次算好，流式回复刷新列表时气泡不跟着重渲染。
    () =>
      buildPublicMessagePresentations(messages, { roles, mine, online }).map((p) => ({
        ...p,
        peerAvatar:
          p.speaker.side === 'peer'
            ? resolvePeerAvatar({
                roleId: p.speaker.roleId,
                speakerName: p.speaker.speakerName,
                isAll: p.speaker.isAll,
                roles,
                catalogAvatars,
                useSeatPhotos,
              })
            : undefined,
      })),
    [catalogAvatars, messages, mine, online, roles, useSeatPhotos],
  );

  // 只强调此刻在说的最后一句；不改变消息分组、身份或跟随策略。
  const lastRow = streamingMessage ? undefined : presentations[presentations.length - 1];
  const renderItem = useCallback(
    ({ item }: { item: (typeof presentations)[number] }) => {
      return (
        <MessageRow
          message={item.message}
          speaker={item.speaker}
          showHeader={item.showHeader}
          featured={item === lastRow && item.speaker.side === 'host'}
          meAvatar={meAvatar}
          hostAvatar={hostAvatar}
          peerAvatar={item.peerAvatar}
          api={api}
          onPressMeAvatar={onPressMeAvatar}
          onPressHostAvatar={onPressHostAvatar}
          onLongPressAvatar={onLongPressAvatar}
          mentionNames={mentionNames}
          myRoleName={myRoleName}
          isLatestFlow={latestFlowSequence !== null && item.message.sequence === latestFlowSequence}
          isPortrait={isPortrait}
          reducedMotion={reducedMotion}
          onOpenCards={onOpenCards}
          replayDisabled={replayDisabled}
          onReplay={onReplay}
        />
      );
    },
    [
      api,
      hostAvatar,
      isPortrait,
      latestFlowSequence,
      lastRow,
      meAvatar,
      mentionNames,
      myRoleName,
      onLongPressAvatar,
      onOpenCards,
      onPressHostAvatar,
      onPressMeAvatar,
      onReplay,
      reducedMotion,
      replayDisabled,
    ],
  );

  const hasFlatList =
    typeof FlatList === 'function' || (typeof FlatList === 'object' && FlatList !== null);

  const streamingRow = useMemo(() => {
    if (!streamingMessage) return null;
    const msg: PublicMessage = {
      sequence: 0,
      author: 'Host',
      kind: 'HostReply',
      text: streamingMessage.text,
      createdAt: new Date(0),
    };
    const speaker = resolvePublicSpeaker(msg, { roles, mine, online });
    const lastPresentation = presentations[presentations.length - 1];
    const showHeader = lastPresentation?.speaker.side !== 'host';
    return (
      <MessageRow
        message={msg}
        speaker={speaker}
        showHeader={showHeader}
        featured
        meAvatar={meAvatar}
        hostAvatar={hostAvatar}
        api={api}
        onPressHostAvatar={onPressHostAvatar}
        onLongPressAvatar={onLongPressAvatar}
        mentionNames={mentionNames}
        myRoleName={myRoleName}
        isLatestFlow={false}
        isPortrait={isPortrait}
        reducedMotion={reducedMotion}
        onOpenCards={onOpenCards}
      />
    );
  }, [
    api,
    hostAvatar,
    isPortrait,
    meAvatar,
    mentionNames,
    mine,
    myRoleName,
    onLongPressAvatar,
    onOpenCards,
    onPressHostAvatar,
    online,
    presentations,
    reducedMotion,
    roles,
    streamingMessage,
  ]);

  if (hasFlatList) {
    return (
      <View style={styles.listTouchWrap} onTouchStart={onMessageAreaTouch}>
        <FlatList
          {...listProps}
          data={presentations}
          keyExtractor={talkKeyExtractor}
          renderItem={renderItem}
          showsVerticalScrollIndicator={false}
          style={styles.talkScroll}
          contentContainerStyle={contentStyle}
          initialNumToRender={40}
          maxToRenderPerBatch={16}
          windowSize={11}
          removeClippedSubviews={Platform.OS !== 'web'}
          scrollEventThrottle={16}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={<View style={{ flex: 1 }} />}
          ListFooterComponent={streamingRow ?? undefined}
        />
      </View>
    );
  }

  return (
    <View style={styles.listTouchWrap} onTouchStart={onMessageAreaTouch}>
      <ScrollView
        {...listProps}
        showsVerticalScrollIndicator={false}
        style={styles.talkScroll}
        contentContainerStyle={contentStyle}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ flex: 1 }} />
        {presentations.map((p) => {
          return (
            <MessageRow
              key={talkKeyExtractor(p)}
              message={p.message}
              speaker={p.speaker}
              showHeader={p.showHeader}
              featured={p === lastRow && p.speaker.side === 'host'}
              meAvatar={meAvatar}
              hostAvatar={hostAvatar}
              peerAvatar={p.peerAvatar}
              api={api}
              onPressMeAvatar={onPressMeAvatar}
              onPressHostAvatar={onPressHostAvatar}
              onLongPressAvatar={onLongPressAvatar}
              mentionNames={mentionNames}
              myRoleName={myRoleName}
            isLatestFlow={latestFlowSequence !== null && p.message.sequence === latestFlowSequence}
            isPortrait={isPortrait}
            reducedMotion={reducedMotion}
            onOpenCards={onOpenCards}
            replayDisabled={replayDisabled}
            onReplay={onReplay}
          />
        );
      })}
      {streamingRow}
    </ScrollView>
    </View>
  );
});

const TalkComposer = React.memo(function TalkComposer({
  renderInput,
  app,
  stackAsk,
  setAttachmentHeight,
  keyboardInset,
  availableCards,
  horizontalPad,
  isPortrait,
  reducedMotion,
  sharedDraftState,
  onSharedDraftStateChange,
  initialDraftState,
  onDraftPersist,
  onShowTip,
  onScrolledAfterSend,
  onInspectCard,
  mentionInsertRef,
  mentionDismissRef,
}: {
  app: ReturnType<typeof useAppState>;
  renderInput?: (input: import('./ChatPort').TalkInput) => React.ReactElement;
  stackAsk: boolean;
  setAttachmentHeight: (height: number) => void;
  keyboardInset: ReturnType<typeof useKeyboardInset>;
  availableCards: readonly ClueCard[];
  horizontalPad: number;
  isPortrait: boolean;
  reducedMotion: boolean;
  sharedDraftState?: TalkDraftState;
  onSharedDraftStateChange?: React.Dispatch<React.SetStateAction<TalkDraftState>>;
  initialDraftState?: TalkDraftState;
  onDraftPersist?: (next: TalkDraftState) => void;
  onShowTip: (msg: string) => void;
  onScrolledAfterSend: () => void;
  onInspectCard: (card: ClueCard) => void;
  mentionInsertRef?: React.MutableRefObject<((name: string) => void) | null>;
  mentionDismissRef?: React.MutableRefObject<(() => void) | null>;
}) {
  const palette = useTheme();
  const hostBusy = useAppSelector((s) => s.hostBusy);
  const hostSpeaking = useAppSelector((s) => s.hostSpeaking);
  const hostPaused = useAppSelector((s) => s.hostPaused);
  const hostMentionOnly = useAppSelector((s) => s.hostMentionOnly);
  const online = useAppSelector((s) => s.online);
  const myRoleId = useAppSelector((s) => s.myRoleId);
  const roles = useAppSelector((s) => s.catalog?.roles ?? EMPTY_ROLES);
  const catalogAvatars = useAppSelector((s) => s.catalog?.avatars ?? EMPTY_AVATARS);
  const hostChoice = useAppSelector((s) => s.effectiveHostAvatar);
  const sessionId = useAppSelector((s) => s.sessionId);
  const generation = useAppSelector((s) => s.generation);
  const taskIdentityEpoch = useAppSelector((s) => s.taskIdentityEpoch);
  const api = useAppSelector((s) => s.api);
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

  const [androidKeyboardVisible, setAndroidKeyboardVisible] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', () => setAndroidKeyboardVisible(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setAndroidKeyboardVisible(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  // 输入栏默认在底部胶囊上方 104；键盘起来时抬到键盘上方 12
  const inputLiftStyle = useAnimatedStyle(() => ({
    bottom: Math.max(androidKeyboardVisible ? 12 : 104, talkInputBottom(androidKeyboardVisible, keyboardInset.value)),
  }));

  const draft = draftState.text;
  const [sending, setSending] = useState(false);
  const [requestingHint, setRequestingHint] = useState(false);
  const [hintTopicsOpen, setHintTopicsOpen] = useState(false);
  const attachedCardIds = useMemo(() => {
    if (draftState.attachedCardIds && draftState.attachedCardIds.length > 0) {
      return draftState.attachedCardIds.slice(0, MAX_ATTACHED_CARDS);
    }
    return draftState.attachedCardId ? [draftState.attachedCardId] : [];
  }, [draftState.attachedCardId, draftState.attachedCardIds]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerDraftIds, setPickerDraftIds] = useState<string[]>([]);
  const [flyGhosts, setFlyGhosts] = useState<ClueFlyGhost[]>([]);
  const flyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const doneSfxTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chipsTargetRef = useRef<{ x: number; y: number } | null>(null);
  const [voiceActive, setVoiceActive] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const voiceInsertion = draftState.voiceInsertion;
  const [secs, setSecs] = useState(0);
  const [fieldW, setFieldW] = useState(0);
  const [reveal, setReveal] = useState<{ before: string; added: string; count: number } | null>(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const stopRef = useRef<() => Promise<void>>(async () => {});

  const expoRecorder = useAudioRecorder(PCM_16K_PRESET);
  const androidRecorder = useAndroidPcmRecorder();
  const recorder = androidRecorder ?? expoRecorder;
  const recorderRef = useRef(recorder);
  recorderRef.current = recorder;
  const recordingRef = useRef<'idle' | 'preparing' | 'cancelled' | 'recording' | 'stopping'>('idle');
  const recordingIdentityRef = useRef<TabletTaskIdentity | null>(null);
  const recordingIdRef = useRef<string | null>(null);
  const recordingSeqRef = useRef<number | null>(null);
  const recordingStartSignalRef = useRef<Promise<unknown> | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const mountedRef = useRef(true);
  const isPreparing = () => recordingRef.current === 'preparing';
  const wasCancelled = () => recordingRef.current === 'cancelled';

  useEffect(() => {
    if (Platform.OS === 'ios' && isNativeAppleSpeechAvailable()) {
      void defaultAppleSpeechController.warmUp();
    }
  }, []);

  const updateDraft = useCallback((value: string) => {
    draftRef.current = value;
    setDraftState((previous) => ({
      ...previous,
      text: value,
      ...(value.trim().length === 0 ? { voiceInsertion: null, pendingVoice: null } : {}),
    }));
  }, [setDraftState]);

  const updateAttachedCardIds = useCallback((cardIds: string[]) => {
    const clamped = cardIds.slice(0, MAX_ATTACHED_CARDS);
    setDraftState((previous) => ({
      ...previous,
      attachedCardIds: clamped,
      attachedCardId: clamped[0] ?? null,
    }));
  }, [setDraftState]);

  const finishServerRecording = async (identity: TabletTaskIdentity | null) => {
    const recordingId = recordingIdRef.current;
    if (!identity || !recordingId) return;
    const recordingSeq = recordingSeqRef.current;
    const started = recordingStartSignalRef.current;
    if (started) await started;
    try { await identity.api.notifySpeechEnded(recordingId, recordingSeq ?? undefined); } catch { /* 录音租期会自动过期。 */ }
    if (recordingStartSignalRef.current === started) recordingStartSignalRef.current = null;
    if (recordingIdRef.current === recordingId) {
      recordingIdRef.current = null;
      recordingSeqRef.current = null;
    }
  };

  useEffect(() => () => {
    mountedRef.current = false;
    if (flyTimerRef.current) clearTimeout(flyTimerRef.current);
    if (doneSfxTimerRef.current) clearTimeout(doneSfxTimerRef.current);
    if (recordingRef.current === 'preparing') recordingRef.current = 'cancelled';
    if (recordingRef.current === 'recording') {
      recordingRef.current = 'stopping';
      void finishServerRecording(recordingIdentityRef.current);
      const activeRecorder = recorderRef.current;
      void activeRecorder.stop().then(() => {
        if (activeRecorder.uri) {
          try {
            new File(activeRecorder.uri).delete();
          } catch {
            // The temporary recording is best-effort cleanup during navigation.
          }
        }
      }).catch(() => {}).finally(() => { void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false }).catch(() => {}); });
    }
  }, []);

  const prevIdentityRef = useRef(`${sessionId}|${generation}|${myRoleId}`);
  useEffect(() => {
    const nextIdentity = `${sessionId}|${generation}|${myRoleId}`;
    if (prevIdentityRef.current !== nextIdentity) {
      prevIdentityRef.current = nextIdentity;
      if (!isDraftControlled) setDraftState(initialDraftState ?? EMPTY_TALK_DRAFT);
      setPickerOpen(false);
      setPickerDraftIds([]);
    }
  }, [sessionId, generation, myRoleId, initialDraftState, isDraftControlled, setDraftState]);

  const locked = (hostMentionOnly ? false : hostBusy) || sending || requestingHint;
  // 群聊时发送中也保持可编辑：一锁 iOS 就会收起键盘，没法连着聊。
  const inputLocked = (!hostMentionOnly && sending) || requestingHint || voiceBusy;
  const hintDisabled = !myRoleId || hostBusy || sending || requestingHint || voiceActive || voiceBusy;
  const micDisabled = voiceBusy || (!hostMentionOnly && hostBusy && !hostSpeaking);
  const canAttachCard = Boolean(myRoleId) && availableCards.length > 0;
  const selectedCards = useMemo(() => {
    const byId = new Map(availableCards.map((c) => [c.cardId, c]));
    return attachedCardIds
      .map((id) => byId.get(id))
      .filter((c): c is NonNullable<typeof c> => Boolean(c));
  }, [attachedCardIds, availableCards]);
  const selectedCard = selectedCards[0] ?? null;

  useAndroidBack(50, pickerOpen, () => {
    setPickerOpen(false);
    return true;
  });

  useEffect(() => {
    if (attachedCardIds.length > 0 && selectedCards.length !== attachedCardIds.length) {
      updateAttachedCardIds(selectedCards.map((c) => c.cardId));
    }
  }, [attachedCardIds.length, selectedCards, updateAttachedCardIds]);

  const textInputRef = useRef<{ focus: () => void } | null>(null);
  const selectionRef = useRef<{ start: number; end: number }>({ start: draft.length, end: draft.length });
  const [cursorPos, setCursorPos] = useState(draft.length);
  const [controlledSelection, setControlledSelection] = useState<{ start: number; end: number } | undefined>(undefined);
  const composingRef = useRef(false);
  const [dismissedAtStart, setDismissedAtStart] = useState<number | null>(null);

  useEffect(() => {
    if (!controlledSelection) return;
    const id = requestAnimationFrame(() => setControlledSelection(undefined));
    return () => cancelAnimationFrame(id);
  }, [controlledSelection]);

  const mentionNames = useMemo(
    () => [HOST_MENTION, ...roles.map((r) => r.displayName)],
    [roles],
  );
  const useSeatPhotos = useMemo(() => shouldUseSeatPhotos(roles), [roles]);
  const hostAvatar = useMemo(
    () => resolveHostAvatar(hostChoice, roles, useSeatPhotos),
    [hostChoice, roles, useSeatPhotos],
  );
  const mentionQuery = useMemo(
    () => findMentionQuery(draft, cursorPos),
    [draft, cursorPos],
  );

  useEffect(() => {
    if (dismissedAtStart !== null && (!mentionQuery || mentionQuery.start !== dismissedAtStart)) {
      setDismissedAtStart(null);
    }
  }, [dismissedAtStart, mentionQuery]);

  const mentionCandidates = useMemo(() => {
    if (!mentionQuery) return { host: null as { name: string; avatar: ResolvedAvatar } | null, peers: [] as { roleId: string; name: string; avatar: ResolvedAvatar }[] };
    const q = mentionQuery.query.trim().toLowerCase();
    const hostMatches = !q || HOST_MENTION.toLowerCase().includes(q);
    const host = hostMatches ? { name: HOST_MENTION, avatar: hostAvatar } : null;
    const peers: { roleId: string; name: string; avatar: ResolvedAvatar }[] = [];
    for (const r of roles) {
      if (r.roleId === myRoleId) continue;
      if (q && !r.displayName.toLowerCase().includes(q)) continue;
      peers.push({
        roleId: r.roleId,
        name: r.displayName,
        avatar: resolvePeerAvatar({
          roleId: r.roleId,
          speakerName: r.displayName,
          roles,
          catalogAvatars,
          useSeatPhotos,
        }),
      });
    }
    return { host, peers };
  }, [catalogAvatars, hostAvatar, mentionQuery, myRoleId, roles, useSeatPhotos]);

  const mentionBarOpen = Boolean(
    mentionQuery &&
      dismissedAtStart !== mentionQuery.start &&
      (mentionCandidates.host !== null || mentionCandidates.peers.length > 0) &&
      !voiceActive &&
      !voiceBusy,
  );

  useEffect(() => {
    if (mentionBarOpen) {
      setMoreMenuOpen(false);
      setPickerOpen(false);
    }
  }, [mentionBarOpen]);

  useAndroidBack(55, mentionBarOpen, () => {
    if (mentionQuery) {
      setDismissedAtStart(mentionQuery.start);
    }
    return true;
  });

  const [mentionBarMounted, setMentionBarMounted] = useState(false);
  const mentionAnim = useSharedValue(0);
  useEffect(() => {
    if (mentionBarOpen) {
      setMentionBarMounted(true);
      if (reducedMotion) {
        mentionAnim.value = 1;
      } else {
        mentionAnim.value = withTiming(1, timing('common.settle200'));
      }
      return;
    }
    if (!mentionBarMounted) return;
    if (reducedMotion) {
      mentionAnim.value = 0;
      setMentionBarMounted(false);
      return;
    }
    mentionAnim.value = withTiming(0, timing('common.settle200'));
    const timer = setTimeout(() => {
      if (mountedRef.current) setMentionBarMounted(false);
    }, dur('common.settle200'));
    return () => clearTimeout(timer);
  }, [mentionAnim, mentionBarMounted, mentionBarOpen, reducedMotion]);

  const mentionBarStyle = useAnimatedStyle(() => ({
    opacity: mentionAnim.value,
    transform: [{ translateY: (1 - mentionAnim.value) * 8 }],
  }));

  const applyProgrammaticText = useCallback(
    (nextText: string, nextCursor: number) => {
      updateDraft(nextText);
      selectionRef.current = { start: nextCursor, end: nextCursor };
      setCursorPos(nextCursor);
      setControlledSelection({ start: nextCursor, end: nextCursor });
    },
    [updateDraft],
  );

  const handleSelectMention = useCallback(
    (name: string) => {
      if (!mentionQuery) return;
      const result = insertMention(draftRef.current, mentionQuery, name);
      if (!result) {
        onShowTip('内容已达 300 字上限');
        return;
      }
      if (Platform.OS !== 'web') {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      }
      setDismissedAtStart(null);
      applyProgrammaticText(result.text, result.cursor);
    },
    [applyProgrammaticText, mentionQuery, onShowTip],
  );

  const handleTextChange = useCallback(
    (next: string) => {
      const prev = draftRef.current;
      if (!composingRef.current) {
        const deleted = deleteMentionWhole(prev, next, mentionNames);
        if (deleted) {
          applyProgrammaticText(deleted.text, deleted.cursor);
          return;
        }
      }
      // 光标 = 改动处的末尾，按新旧文字的公共后缀算，不依赖选区事件先到还是后到。
      let suffix = 0;
      while (
        suffix < Math.min(prev.length, next.length) &&
        prev[prev.length - 1 - suffix] === next[next.length - 1 - suffix]
      ) {
        suffix += 1;
      }
      const estimatedCursor = next.length - suffix;
      selectionRef.current = { start: estimatedCursor, end: estimatedCursor };
      setCursorPos(estimatedCursor);
      updateDraft(next);
    },
    [applyProgrammaticText, mentionNames, updateDraft],
  );

  const addMention = useCallback((name: string) => {
    const text = draftRef.current;
    const cursor = selectionRef.current.start;
    const query = findMentionQuery(text, cursor);
    const result = query && name.startsWith(query.query)
      ? insertMention(text, query, name)
      : appendMentionAt(text, cursor, name);
    if (!result) {
      onShowTip('内容已达 300 字上限');
      return;
    }
    applyProgrammaticText(result.text, result.cursor);
    textInputRef.current?.focus();
  }, [applyProgrammaticText, onShowTip]);

  useEffect(() => {
    if (mentionInsertRef) mentionInsertRef.current = addMention;
    if (mentionDismissRef) {
      mentionDismissRef.current = () => {
        if (mentionQuery) {
          setDismissedAtStart(mentionQuery.start);
        }
      };
    }
  }, [addMention, mentionDismissRef, mentionInsertRef, mentionQuery]);

  const handleSend = async () => {
    const trimmed = draft.trim();
    if (!trimmed || !online || locked || voiceActive || voiceBusy) {
      friction.tap('send', false);
      return;
    }
    if (hostMentionOnly && hostBusy && mentionsHost(trimmed)) {
      friction.tap('send', false);
      onShowTip('主持人还在回应，等一下再 @');
      return;
    }
    friction.tap('send', true);
    const identity = captureTaskIdentity(app);
    setSending(true);
    const voiceRecording = draftState.pendingVoice;
    const recordingId = voiceRecording && isTaskIdentityCurrent(app, voiceRecording.identity)
      ? voiceRecording.recordingId
      : undefined;
    const recordingSeq = voiceRecording && isTaskIdentityCurrent(app, voiceRecording.identity)
      ? voiceRecording.recordingSeq
      : undefined;
    const attachOpts =
      selectedCards.length > 1
        ? { attachedCardIds: selectedCards.map((c) => c.cardId) }
        : selectedCard
          ? { attachedCardId: selectedCard.cardId }
          : {};
    const savedDraftState = draftState;
    const savedPickerDraftIds = pickerDraftIds;
    if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    draftRef.current = '';
    setDraftState(EMPTY_TALK_DRAFT);
    setPickerOpen(false);
    setPickerDraftIds([]);
    onScrolledAfterSend();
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
      if (savedPickerDraftIds.length > 0) {
        setPickerDraftIds(savedPickerDraftIds);
      }
      onShowTip(res.message);
    }
  };

  useEffect(() => {
    if (hintTopicsOpen && hintTopics.length < 2) {
      setHintTopicsOpen(false);
    }
  }, [hintTopicsOpen, hintTopics.length]);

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

  const cancelActiveVoice = useCallback(() => {
    const mode = recordingRef.current;
    if (mode === 'preparing') {
      recordingRef.current = 'cancelled';
      recordingIdentityRef.current = null;
      if (mountedRef.current) setVoiceActive(false);
      void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false }).catch(() => {});
      return;
    }
    if (mode === 'recording') {
      recordingRef.current = 'stopping';
      const oldIdentity = recordingIdentityRef.current;
      recordingIdentityRef.current = null;
      if (mountedRef.current) setVoiceActive(false);
      void finishServerRecording(oldIdentity);
      const activeRecorder = recorderRef.current;
      void stopRecorderWithTimeout(activeRecorder.stop())
        .then(() => {
          if (activeRecorder.uri) {
            try {
              new File(activeRecorder.uri).delete();
            } catch {
              // ignore
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          recordingRef.current = 'idle';
          void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false }).catch(() => {});
        });
    }
  }, []);

  useEffect(() => {
    if (typeof AppState?.addEventListener !== 'function') return;
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'background') {
        cancelActiveVoice();
      }
    });
    return () => {
      sub?.remove?.();
    };
  }, [cancelActiveVoice]);

  const startHoldToTalk = async () => {
    if (Platform.OS === 'web') {
      onShowTip('浏览器 SIL 模式暂不支持原声录音，请直接输入文字发言（真机麦克风留待 HIL 验收）');
      return;
    }
    if (recordingRef.current !== 'idle' || voiceBusy || sending || requestingHint) return;
    if (hostBusy && !hostSpeaking) {
      onShowTip('主持人正在回应，请稍后再试');
      return;
    }
    if (hostSpeaking) {
      app.stopSpeaking();
    }
    const identity = captureTaskIdentity(app);
    if (!identity || !identity.sessionId || identity.generation === null || !identity.roleId) {
      onShowTip('连上主持电脑并认领角色后可使用语音输入');
      return;
    }
    // 录音权限申请之前固定身份，绝不能在结束时重新取当前局。
    recordingIdentityRef.current = identity;
    const current = () => mountedRef.current && recordingIdentityRef.current === identity &&
      isTaskIdentityCurrent(app, identity);
    const finishPreparation = () => {
      void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false }).catch(() => {});
      recordingRef.current = 'idle';
      recordingIdentityRef.current = null;
      if (mountedRef.current) setVoiceActive(false);
    };
    recordingRef.current = 'preparing';
    setVoiceActive(true);
    try {
      const { granted } = await requestRecordingPermissionsAsync();
      if (!granted || !isPreparing() || !current()) {
        if (!granted && current()) onShowTip('请允许使用麦克风');
        finishPreparation();
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      if (!isPreparing() || !current()) {
        finishPreparation();
        return;
      }
      if (Platform.OS === 'android' && !androidRecorder) {
        throw new Error('安卓 PCM 录音模块不可用');
      }
      await recorder.prepareToRecordAsync();
      if (!isPreparing() || !current()) {
        try {
          await stopRecorderWithTimeout(recorder.stop());
        } catch {
          // ignore
        }
        if (recorder.uri) {
          try { new File(recorder.uri).delete(); } catch { /* 临时文件尽力清理。 */ }
        }
        finishPreparation();
        return;
      }
      const recordingSeq = await nextRecordingSequence();
      if (!isPreparing() || !current()) {
        finishPreparation();
        return;
      }
      recorder.record();
      recordingRef.current = 'recording';
      const recordingId = Crypto.randomUUID();
      recordingIdRef.current = recordingId;
      recordingSeqRef.current = recordingSeq;
      recordingStartSignalRef.current = identity.api.notifySpeechStarted({
        sessionId: identity.sessionId,
        generation: identity.generation,
        roleId: identity.roleId,
        recordingId,
        recordingSeq,
      }).catch(() => undefined);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch (e) {
      const cancelled = wasCancelled() || !current();
      finishPreparation();
      if (!cancelled) onShowTip(`录音失败：${String(e)}`);
    }
  };

  const stopHoldToTalk = async () => {
    if (recordingRef.current === 'preparing') {
      cancelActiveVoice();
      return;
    }
    if (recordingRef.current !== 'recording') return;
    recordingRef.current = 'stopping';
    const identity = recordingIdentityRef.current;
    const current = () => mountedRef.current && identity !== null &&
      recordingIdentityRef.current === identity && isTaskIdentityCurrent(app, identity);
    setVoiceActive(false);
    setVoiceBusy(true);
    const clipCleanup: { current: (() => void) | null } = { current: null };
    try {
      await finishVoiceInputTask<
        { wav: Uint8Array; fileUri: string; cleanup: () => void },
        { before: string; after: string; serverRecordingSaved: boolean }
      >({
        isCurrent: current,
        stopAndRead: async () => {
          // 过期也必须停录音、删临时文件；过期录音不再读入内存或上传。
          let stopped = false;
          try {
            await stopRecorderWithTimeout(recorder.stop());
            stopped = true;
          } finally {
            await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false }).catch(() => {});
            if (!stopped && recorder.uri) {
              try { new File(recorder.uri).delete(); } catch { /* 临时文件尽力清理。 */ }
            }
          }
          const uri = recorder.uri;
          if (!uri) {
            if (current()) onShowTip('未录到声音，请按住后再说话');
            return null;
          }
          const file = new File(uri);
          let cleaned = false;
          const cleanup = () => {
            if (cleaned) return;
            cleaned = true;
            try { file.delete(); } catch { /* 临时文件尽力清理。 */ }
          };
          if (!current()) {
            cleanup();
            return null;
          }
          try {
            const wav = await file.bytes();
            if (!current()) {
              cleanup();
              return null;
            }
            clipCleanup.current = cleanup;
            return { wav, fileUri: uri, cleanup };
          } catch (error) {
            cleanup();
            throw error;
          }
        },
        transcribe: async (recording) => {
          try {
            const { wav, fileUri } = recording;
            if (!identity || !current()) return null;
            const isWav = wav.length > 44 && String.fromCharCode(...wav.subarray(0, 4)) === 'RIFF' &&
              String.fromCharCode(...wav.subarray(8, 12)) === 'WAVE';
            if (Platform.OS === 'ios' && !isWav) {
              onShowTip('没有收到有效的 WAV 录音，请重新按住说话');
              return null;
            }
            const result = await defaultAppleSpeechController.transcribeWithFallback({
              fileUri,
              wavBytes: wav,
              isCurrent: current,
              fallbackToServer: async () => {
                await recordingStartSignalRef.current;
                if (!current()) return null;
                const resp = await identity.api.postAudio(
                  wav,
                  isWav ? 'audio/wav' : undefined,
                  recordingIdRef.current ?? undefined,
                  recordingSeqRef.current ?? undefined,
                );
                if (!current()) return null;
                if (resp.status !== 200) {
                  const message = resp.status === 429
                    ? '语音识别队列繁忙，请稍后重新录音'
                    : resp.status === 408
                      ? '语音识别等待超时，请重试'
                      : resp.status === 503
                        ? '电脑语音模型未就绪，请检查主持端语音设置'
                        : resp.status === 403
                          ? '请先认领角色，再使用语音'
                          : resp.status === 400
                            ? '录音格式无效，请重新按住说话'
                            : resp.status === 413
                              ? '录音过长，请缩短后重试'
                              : `识别失败（${resp.status}），请重试`;
                  onShowTip(message);
                  return null;
                }
                const payload: unknown = JSON.parse(await resp.text());
                if (!current()) return null;
                const recognized = typeof payload === 'object' && payload !== null &&
                  'text' in payload && typeof payload.text === 'string' ? payload.text.trim() : '';
                if (!recognized) {
                  onShowTip('未识别到有效语音');
                  return null;
                }
                const hasRecordingIdField =
                  typeof payload === 'object' && payload !== null && 'recordingId' in payload;
                const serverRecordingId =
                  hasRecordingIdField && typeof (payload as { recordingId?: unknown }).recordingId === 'string'
                    ? (payload as { recordingId: string }).recordingId.trim()
                    : '';
                const serverRecordingSaved = hasRecordingIdField ? serverRecordingId.length > 0 : true;
                return { text: recognized, serverRecordingSaved };
              },
            });
            if (!current() || !result) return null;
            const before = draftRef.current;
            const separator = /[A-Za-z0-9]$/.test(before) && /^[A-Za-z0-9]/.test(result.text) ? ' ' : '';
            const after = (before + separator + result.text).slice(0, 300);
            if (after === before) {
              onShowTip('输入框已满，先编辑或发送当前内容');
              return null;
            }
            return { before, after, serverRecordingSaved: result.serverRecordingSaved };
          } finally {
            recording.cleanup();
          }
        },
        reveal: ({ before, after }) => playReveal(before, after.slice(before.length), current),
        commit: ({ before, after, serverRecordingSaved }) => {
          setReveal(null);
          draftRef.current = after;
          const recordingId = recordingIdRef.current;
          const recordingSeq = recordingSeqRef.current;
          setDraftState((previous) => ({
            ...previous,
            text: after,
            voiceInsertion: { before, after },
            ...(serverRecordingSaved && identity && recordingId && recordingSeq !== null
              ? { pendingVoice: { identity, recordingId, recordingSeq } }
              : {}),
          }));
          if (Platform.OS !== 'web') {
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          }
        },
      });
    } catch (e) {
      if (current()) onShowTip(`语音识别失败：${String(e)}`);
    } finally {
      clipCleanup.current?.();
      await finishServerRecording(identity);
      recordingRef.current = 'idle';
      recordingIdentityRef.current = null;
      if (mountedRef.current) {
        setReveal(null);
        setVoiceBusy(false);
      }
    }
  };

  stopRef.current = stopHoldToTalk;

  // 换局或解除认领时主动结束旧录音；正在识别的任务由统一身份校验丢弃结果。
  useEffect(() => {
    const identity = recordingIdentityRef.current;
    if (!identity || isTaskIdentityCurrent(app, identity)) return;
    cancelActiveVoice();
  }, [app, api, sessionId, generation, myRoleId, taskIdentityEpoch, cancelActiveVoice]);

  // 所有录音模式：满 60 秒自动结束（不超过服务端 70s 租期与 60s 字节上限）；点按模式同时展示读秒
  useEffect(() => {
    if (!voiceActive) {
      setSecs(0);
      return;
    }
    const t0 = Date.now();
    const id = setInterval(() => {
      const s = Math.floor((Date.now() - t0) / 1000);
      setSecs(s);
      if (s >= 60) {
        clearInterval(id);
        void stopRef.current();
      }
    }, 250);
    return () => clearInterval(id);
  }, [voiceActive]);

  // 识别结果逐字淡入（约 20ms/字），播完再落进草稿
  const playReveal = (before: string, added: string, current: () => boolean) =>
    new Promise<void>((resolve) => {
      if (!current()) { resolve(); return; }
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

  // 流光：识别中从左往右循环扫过输入框
  const sweep = useSharedValue(0);
  useEffect(() => {
    if (voiceBusy) {
      sweep.value = 0;
      sweep.value = withRepeat(withTiming(1, timing('common.linear1100')), -1, false);
    } else {
      cancelAnimation(sweep);
    }
  }, [voiceBusy, sweep]);
  const sweepStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -120 + sweep.value * (fieldW + 120) }],
  }));

  const retractVoice = () => {
    const text = voiceInsertion && draftRef.current === voiceInsertion.after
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

  const togglePicker = () => {
    setPickerOpen((prev) => {
      const next = !prev;
      if (next) {
        if (mentionQuery) setDismissedAtStart(mentionQuery.start);
        setPickerDraftIds(attachedCardIds);
        playSfx('tap');
      }
      return next;
    });
  };

  const handleConfirmCards = (cardIds: string[], ghosts: ClueFlyGhost[]) => {
    setPickerOpen(false);
    setPickerDraftIds([]);
    if (doneSfxTimerRef.current) clearTimeout(doneSfxTimerRef.current);
    if (ghosts.length > 0 && !reducedMotion) {
      setFlyGhosts(ghosts);
      if (flyTimerRef.current) clearTimeout(flyTimerRef.current);
      flyTimerRef.current = setTimeout(() => setFlyGhosts([]), 540);
      doneSfxTimerRef.current = setTimeout(() => {
        updateAttachedCardIds(cardIds);
        playSfx('done');
      }, 420);
      return;
    }
    updateAttachedCardIds(cardIds);
    playSfx('done');
  };

  // 给草稿留出编辑空间，三张引用和撤回语音同时出现时也不能挤掉输入框。
  if (renderInput) return renderInput({
    draft: reveal ? reveal.before + reveal.added.slice(0, reveal.count) : draft,
    inputLocked, onDraftChange: updateDraft,
    attachedCardIds: selectedCards.map(card => card.cardId),
    onAttachCardsChange: ids => handleConfirmCards(ids, []),
    hintTopics, hintTopicStates, hintDisabled: hintDisabled || !online,
    onRequestHint: topic => {
      if (app.online && (!topic || app.ui.hintTopics?.includes(topic) || app.ui.hintTopicStates?.some(t => t.topicLabel === topic && !t.isExhausted && !t.isSolved))) {
        void handleRequestHint(topic);
      }
    },
    onSend: () => void handleSend(),
    onOfflineSend: () => onShowTip('离线，草稿已保留，联网后请手动发送'),
    voiceState: voiceBusy ? 'transcribing' : voiceActive ? 'recording' : 'idle', voiceSeconds: secs,
    canUndoVoice: Boolean(voiceInsertion && !voiceActive && !voiceBusy), onUndoVoice: retractVoice,
    onMicPress: () => {
      if (recordingRef.current === 'idle') void startHoldToTalk();
      else if (isPreparing() || recordingRef.current === 'recording') void stopHoldToTalk();
    },
  });

  const dockCards = selectedCards.length > 1 || fieldW < 560;
  const chips = selectedCards.length > 0 ? (
    <View
      collapsable={false}
      style={styles.chipStrip}
      onLayout={(e) => {
        chipsTargetRef.current = {
          x: horizontalPad + 18 + e.nativeEvent.layout.x + 48,
          y: 820 - 132,
        };
      }}
    >
      <ClueComposerChips
        cards={selectedCards}
        onRemoveCard={(cardId) =>
          updateAttachedCardIds(attachedCardIds.filter((id) => id !== cardId))
        }
        onInspectCard={onInspectCard}
      />
    </View>
  ) : null;
  const askDisabled = inputLocked || voiceActive;
  const askHost = (
    <ActionPressable
      testID="talk-ask-host"
      accessibilityRole="button"
      accessibilityLabel="问主持人"
      accessibilityState={{ disabled: askDisabled }}
      disabled={askDisabled}
      onPress={() => {
        setMoreMenuOpen(false);
        if (mentionsHost(draftRef.current)) {
          textInputRef.current?.focus();
        } else {
          addMention(HOST_MENTION);
        }
      }}
      style={({ pressed }) => [
        styles.askHost,
        { backgroundColor: withAlpha(palette.brass, pressed ? 0.18 : 0.08), opacity: askDisabled ? 0.45 : 1 },
        stackAsk && { alignSelf: 'flex-start', marginBottom: SPACE[2] },
      ]}
    >
      <Text style={[styles.askText, { color: palette.brass, fontFamily: FONT.serif }]}>问主持人</Text>
    </ActionPressable>
  );

  return (
    <>
      <Animated.View style={[styles.inputWrap, inputLiftStyle, { paddingHorizontal: horizontalPad, zIndex: moreMenuOpen ? 40 : 20 }]}>
        {moreMenuOpen ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="关闭更多操作"
            onPress={() => setMoreMenuOpen(false)}
            style={styles.moreMenuBackdrop}
          />
        ) : null}
        {canAttachCard ? (
          <View style={[styles.pickerOverlayAnchor, { left: horizontalPad, right: horizontalPad }]}>
            <ClueAttachmentTray
              cards={availableCards}
              selectedCardIds={selectedCards.map((c) => c.cardId)}
              draftCardIds={pickerDraftIds}
              pickerOpen={pickerOpen}
              maxSelection={MAX_ATTACHED_CARDS}
              onToggleDraftCard={(cardId) =>
                setPickerDraftIds((prev) => {
                  if (prev.includes(cardId)) return prev.filter((id) => id !== cardId);
                  if (prev.length >= MAX_ATTACHED_CARDS) {
                    onShowTip(`一次最多附带 ${MAX_ATTACHED_CARDS} 张线索卡`);
                    return prev;
                  }
                  return [...prev, cardId];
                })
              }
              onSelectionLimitReached={(max) => onShowTip(`一次最多附带 ${max} 张线索卡`)}
              onConfirmCards={handleConfirmCards}
              onSelectCard={(cardId) => updateAttachedCardIds([cardId])}
              onClosePicker={() => setPickerOpen(false)}
              getComposerTargetRect={() => chipsTargetRef.current}
            />
          </View>
        ) : null}

        {moreMenuOpen ? (
          <View style={[styles.moreMenuAnchor, { right: horizontalPad }]}>
            <GlassSurface borderRadius={20} surfaceRole="modal" style={styles.moreMenuGlass}>
              <View style={styles.moreMenuActions}>
                {canAttachCard ? (
                  <ActionPressable
                    accessibilityRole="button"
                    accessibilityLabel="引用线索"
                    accessibilityState={{ disabled: locked || voiceActive || voiceBusy }}
                    hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                    disabled={locked || voiceActive || voiceBusy}
                    onPress={() => {
                      setMoreMenuOpen(false);
                      togglePicker();
                    }}
                    style={[
                      styles.moreMenuItem,
                      { backgroundColor: withAlpha(palette.ink, 0.08) },
                      (locked || voiceActive || voiceBusy) && { opacity: 0.45 },
                    ]}
                  >
                    <AppIcon name="cards" size={15} color={palette.ink2} />
                    <Text style={[styles.hintBtnText, { color: palette.ink2, fontFamily: FONT.sans }]}>附卡</Text>
                  </ActionPressable>
                ) : null}
                <ActionPressable
                  accessibilityRole="button"
                  accessibilityLabel="要提示"
                  accessibilityState={{ disabled: hintDisabled }}
                  hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                  disabled={hintDisabled}
                  onPress={() => {
                    setMoreMenuOpen(false);
                    if (hintTopics.length >= 2) {
                      setHintTopicsOpen(true);
                    } else {
                      void handleRequestHint(hintTopics[0]);
                    }
                  }}
                  style={[
                    styles.moreMenuItem,
                    { backgroundColor: withAlpha(palette.ink, 0.08) },
                    hintDisabled && { opacity: 0.45 },
                  ]}
                >
                  <Text style={[styles.hintBtnText, { color: palette.ink2, fontFamily: FONT.sans }]}>要提示</Text>
                </ActionPressable>
              </View>
            </GlassSurface>
          </View>
        ) : null}

        {(hostSpeaking || hostPaused) && Boolean(myRoleId) ? (
          <View style={styles.playbackBarWrap}>
            <GlassSurface borderRadius={SHAPE.cap} style={styles.playbackBarGlass}>
              <Text style={[styles.playbackBarText, { color: palette.ink, fontFamily: FONT.serif }]} numberOfLines={1}>
                {hostPaused ? '已暂停' : '主持人正在说'}
              </Text>
              <View style={styles.playbackBarBtns}>
                <ActionPressable
                  hitSlop={hitArea(44)}
                  testID="talk-playback-toggle"
                  accessibilityRole="button"
                  accessibilityLabel={hostPaused ? '继续播报' : '暂停播报'}
                  onPress={() => {
                    playSfx('tap');
                    void (hostPaused ? app.resumeSpeaking() : app.pauseSpeaking()).then((res) => {
                      if (!res.ok && res.message) onShowTip(res.message);
                    });
                  }}
                  style={styles.playbackIconBtn}
                >
                  <AppIcon name={hostPaused ? 'play' : 'pause'} size={16} color={palette.ink} />
                </ActionPressable>
                <ActionPressable
                  hitSlop={hitArea(44)}
                  testID="talk-playback-stop"
                  accessibilityRole="button"
                  accessibilityLabel="停止播报"
                  onPress={() => {
                    playSfx('tap');
                    app.stopSpeaking();
                  }}
                  style={styles.playbackIconBtn}
                >
                  <AppIcon name="stop" size={16} color={palette.ink} />
                </ActionPressable>
              </View>
            </GlassSurface>
          </View>
        ) : null}

        {mentionBarMounted ? (
          <Animated.View
            testID="talk-mention-bar"
            pointerEvents={mentionBarOpen ? 'auto' : 'none'}
            style={[
              styles.mentionBarWrap,
              mentionBarStyle,
            ]}
          >
            <GlassSurface borderRadius={24} surfaceRole="modal" style={styles.mentionBarGlass}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="always"
                contentContainerStyle={styles.mentionBarContent}
              >
                {mentionCandidates.host ? (
                  <ActionPressable
                    testID="mention-item-host"
                    accessibilityRole="button"
                    accessibilityLabel={`提及${mentionCandidates.host.name}`}
                    onPress={() => handleSelectMention(mentionCandidates.host!.name)}
                    style={({ pressed }) => [
                      styles.mentionItem,
                      mentionCandidates.peers.length > 0 ? styles.mentionItemWithGap : null,
                      pressed ? styles.mentionItemPressed : null,
                    ]}
                  >
                    <ChatAvatar avatar={mentionCandidates.host.avatar} size={48} api={api} />
                    <Text
                      numberOfLines={1}
                      style={[styles.mentionName, { color: palette.brass, fontFamily: FONT.sans }]}
                    >
                      {mentionCandidates.host.name}
                    </Text>
                  </ActionPressable>
                ) : null}
                {mentionCandidates.host && mentionCandidates.peers.length > 0 ? (
                  <View style={[styles.mentionDivider, { backgroundColor: palette.line }]} />
                ) : null}
                {mentionCandidates.peers.map((peer, idx) => (
                  <ActionPressable
                    key={peer.roleId}
                    testID={`mention-item-${peer.roleId}`}
                    accessibilityRole="button"
                    accessibilityLabel={`提及${peer.name}`}
                    onPress={() => handleSelectMention(peer.name)}
                    style={({ pressed }) => [
                      styles.mentionItem,
                      idx < mentionCandidates.peers.length - 1 ? styles.mentionItemWithGap : null,
                      pressed ? styles.mentionItemPressed : null,
                    ]}
                  >
                    <ChatAvatar avatar={peer.avatar} size={48} api={api} />
                    <Text
                      numberOfLines={1}
                      style={[styles.mentionName, { color: palette.ink2, fontFamily: FONT.sans }]}
                    >
                      {peer.name}
                    </Text>
                  </ActionPressable>
                ))}
              </ScrollView>
            </GlassSurface>
          </Animated.View>
        ) : null}

        <View onLayout={(e) => setAttachmentHeight(e.nativeEvent.layout.height)}>
          {dockCards && chips ? <View style={styles.attachmentRow}>{chips}</View> : null}
        </View>
        {stackAsk ? askHost : null}
        <View style={styles.inputRow}>
          <GlassSurface
            borderRadius={SHAPE.cap}
            style={[styles.fieldGlass, !online && { opacity: 0.42 }]}
          >
            <View
              style={styles.fieldInner}
              onLayout={(e) => {
                const w = e.nativeEvent.layout.width;
                setFieldW((prev) => (Math.abs(prev - w) < 0.5 ? prev : w));
              }}
            >
              {!stackAsk ? askHost : null}
              {dockCards ? null : chips}

              <View style={[styles.draftColumn, !dockCards && chips ? styles.draftReserve : null]}>
                <TextInput
                  ref={textInputRef as never}
                  accessibilityLabel="输入对话内容"
                  value={draft}
                  selection={controlledSelection}
                  onChangeText={handleTextChange}
                  onSelectionChange={(e) => {
                    const sel = e.nativeEvent.selection;
                    selectionRef.current = sel;
                    setCursorPos(sel.start);
                  }}
                  {...(Platform.OS === 'web'
                    ? ({
                        onCompositionStart: () => {
                          composingRef.current = true;
                        },
                        onCompositionEnd: () => {
                          composingRef.current = false;
                        },
                      } as Record<string, unknown>)
                    : null)}
                  editable={!inputLocked}
                  maxLength={300}
                  placeholder={
                    voiceActive
                      ? '正在听… 再点一下结束'
                      : voiceBusy
                        ? '正在识别语音…'
                        : !online
                          ? '当前离线，草稿已保留，联网后请手动发送'
                          : selectedCards.length > 0
                            ? '补充说明…'
                            : hostMentionOnly
                              ? '聊点什么，@主持人 才会回应'
                              : hostBusy
                                ? '主持正在回应，可先起草…'
                                : '对大家说…'
                  }
                  placeholderTextColor={palette.ink3}
                  returnKeyType="send"
                  submitBehavior={hostMentionOnly ? 'submit' : 'blurAndSubmit'}
                  onSubmitEditing={() => void handleSend()}
                  style={[styles.textInput, { color: palette.ink, fontFamily: FONT.sans }, reveal && { opacity: 0 }]}
                />
                {reveal ? (
                  <View style={styles.revealLayer} pointerEvents="none">
                    <Text style={[styles.revealText, { color: palette.ink, fontFamily: FONT.sans }]} numberOfLines={1}>
                      {reveal.before}
                      {Array.from(reveal.added).map((ch, i) => (
                        <Text key={i} style={{ opacity: Math.min(1, Math.max(0, (reveal.count - i) / 4)) }}>
                          {ch}
                        </Text>
                      ))}
                    </Text>
                  </View>
                ) : null}
              </View>

              {voiceInsertion ? (
                <ActionPressable
                  accessibilityRole="button"
                  accessibilityLabel="撤回语音识别"
                  hitSlop={{ top: 11, bottom: 11, left: 8, right: 8 }}
                  onPress={retractVoice}
                  style={styles.retractBtn}
                >
                  <Text style={{ color: palette.brass, fontSize: 13 }}>撤回</Text>
                </ActionPressable>
              ) : null}

              <ActionPressable
                accessibilityRole="button"
                accessibilityLabel="更多操作"
                accessibilityState={{ expanded: moreMenuOpen }}
                hitSlop={4}
                testID="talk-more-btn"
                onPress={() => {
                  playSfx('tap');
                  setMoreMenuOpen((prev) => {
                    const next = !prev;
                    if (next && mentionQuery) {
                      setDismissedAtStart(mentionQuery.start);
                    }
                    return next;
                  });
                }}
                style={[
                  styles.cmpIconBtn,
                  {
                    backgroundColor: moreMenuOpen
                      ? withAlpha(palette.brass, 0.16)
                      : withAlpha(palette.ink, 0),
                  },
                ]}
              >
                <AppIcon
                  name="plus"
                  size={22}
                  color={moreMenuOpen ? palette.brass : palette.ink2}
                />
              </ActionPressable>

              {voiceActive ? (
                <Text style={{ color: palette.warn, fontSize: 14, fontVariant: ['tabular-nums'] }}>{secs}s</Text>
              ) : null}

              <ActionPressable
                {...toggleButtonA11y(voiceActive, {
                  disabled: micDisabled && !voiceActive,
                  busy: voiceBusy,
                })}
                accessibilityLabel={voiceActive ? '结束录音' : '语音输入'}
                hitSlop={4}
                testID="talk-mic-btn"
                disabled={voiceBusy}
                onPress={() => {
                  if (recordingRef.current === 'idle') {
                    void startHoldToTalk();
                  } else if (
                    recordingRef.current === 'preparing' ||
                    recordingRef.current === 'recording'
                  ) {
                    void stopHoldToTalk();
                  }
                }}
                style={[
                  styles.cmpIconBtn,
                  {
                    backgroundColor: voiceActive
                      ? palette.warn
                      : draft.trim() ? withAlpha(palette.ink, 0.07) : palette.brass,
                    opacity: micDisabled ? 0.45 : 1,
                  },
                ]}
              >
                {voiceActive ? (
                  <WaveBars color={palette.on} />
                ) : (
                  <AppIcon name="mic" size={20} strokeWidth={1.6} color={draft.trim() ? palette.ink : palette.on} />
                )}
              </ActionPressable>

              {draft.trim().length > 0 ? (
                <ActionPressable
                  accessibilityRole="button"
                  accessibilityLabel="发送"
                  accessibilityState={{ disabled: !online || locked || voiceActive || voiceBusy }}
                  hitSlop={4}
                  testID="talk-send-btn"
                  disabled={!online || locked || voiceActive || voiceBusy}
                  onPress={() => void handleSend()}
                  style={[
                    styles.cmpIconBtn,
                    {
                      backgroundColor: palette.brass,
                      opacity: !online || locked ? 0.55 : 1,
                    },
                  ]}
                >
                  <AppIcon name="send" size={16} strokeWidth={1.7} color={palette.on} />
                </ActionPressable>
              ) : null}
            </View>
            {voiceBusy ? (
              <View style={styles.sweepClip} pointerEvents="none">
                <Animated.View style={[styles.sweepBar, sweepStyle]}>
                  <LinearGradient
                    colors={[designAlpha(APP_COLORS.white, 0), designAlpha(APP_COLORS.white, 0.35), designAlpha(APP_COLORS.white, 0)]}
                    start={{ x: 0, y: 0.5 }}
                    end={{ x: 1, y: 0.5 }}
                    style={StyleSheet.absoluteFill}
                  />
                </Animated.View>
              </View>
            ) : null}
          </GlassSurface>
        </View>
      </Animated.View>
      <ClueFlyGhostsOverlay ghosts={flyGhosts} />
      <GlassModal
        visible={hintTopicsOpen && hintTopics.length >= 2}
        onClose={() => setHintTopicsOpen(false)}
        variant="dialog"
        dialogMaxWidth={420}
      >
        <View style={styles.hintTopicDialog}>
          <Text accessibilityRole="header" style={[styles.hintTopicTitle, { color: palette.ink, fontFamily: FONT.sans }]}>
            哪一项卡住了？
          </Text>
          <ScrollView style={styles.hintTopicList}>
            {hintTopics.map((topic, index) => (
              <ActionPressable
                key={topic}
                accessibilityRole="button"
                accessibilityLabel={topic}
                onPress={() => {
                  setHintTopicsOpen(false);
                  void handleRequestHint(topic);
                }}
                style={({ pressed }) => [
                  styles.hintTopicRow,
                  index > 0 && { borderTopWidth: 1, borderTopColor: palette.glassBorder },
                  pressed && { backgroundColor: withAlpha(palette.ink, 0.08) },
                ]}
              >
                <Text style={[styles.hintTopicText, { color: palette.ink, fontFamily: FONT.sans }]}>
                  {topic}
                </Text>
              </ActionPressable>
            ))}
          </ScrollView>
        </View>
      </GlassModal>
    </>
  );
});

const WAVE_PEAKS = [0.55, 1, 0.7, 0.9];

function WaveBars({ color }: { color: string }) {
  return (
    <View style={styles.waveRow}>
      {WAVE_PEAKS.map((peak, i) => (
        <WaveBar key={i} peak={peak} color={color} />
      ))}
    </View>
  );
}

/**
 * 设计稿 `#t6s3 .vcaps.playing .vwave b.cur { animation: t6bar .48s ease-in-out infinite }`：
 *  0%,100%{transform:scaleY(.72)} 50%{transform:scaleY(1.18)}
 * 关键帧原文搬过来；原先「每条自己一段 withTiming 序列 + 90ms 错拍」是应用自造的近似，
 * 设计稿里所有柱共用同一条 480ms 曲线，所以这里不再错拍、也不再用音量峰值改高度
 * （峰值只决定柱子的基础高度，仍来自真实数据的展示值）。
 */
function WaveBar({ peak, color }: { peak: number; delay?: number; color: string }) {
  const reducedMotion = useAppReducedMotion();
  const barMotion = useMemo(
    () => designAnimation('t6bar', '#t6s3 .vcaps.playing .vwave b.cur', { reducedMotion }),
    [reducedMotion],
  );
  return (
    <MotionView
      style={[
        styles.waveBar,
        { backgroundColor: color, height: 20 * peak },
        barMotion ?? null,
      ]}
    />
  );
}

function FloatingProposalBar({
  kicker = '下一环节',
  label,
  ctaLabel = '按住推进',
  horizontalPad,
  bottomOffset = 176,
  isAdmin,
  confirmDisabled = false,
  flyingOut,
  flyDx = -320,
  flyDy = -510,
  reducedMotion,
  onDismiss,
  onConfirm,
}: {
  kicker?: string;
  label: string;
  ctaLabel?: string;
  horizontalPad: number;
  bottomOffset?: number;
  isAdmin: boolean;
  confirmDisabled?: boolean;
  flyingOut: boolean;
  flyDx?: number;
  flyDy?: number;
  reducedMotion: boolean;
  onDismiss: () => void;
  onConfirm: () => void;
}) {
  const palette = useTheme();
  const hold = usePhaseHold(reducedMotion);
  hold.isHoldValidRef.current = () => isAdmin && !confirmDisabled && !flyingOut;
  if (hold.activeHoldKeyRef.current === 'advance') hold.holdCallbackRef.current = onConfirm;
  const enter = useSharedValue(reducedMotion ? 1 : 0);
  const fly = useSharedValue(0);

  useEffect(() => {
    if (!reducedMotion) {
      enter.value = withTiming(1, timing('common.actRise'));
      playSfx('land');
    } else {
      enter.value = 1;
    }
  }, [enter, reducedMotion]);

  useEffect(() => {
    if (flyingOut) {
      fly.value = reducedMotion ? 1 : withTiming(1, APP_MOTION.messageFly);
    } else {
      fly.value = 0;
    }
  }, [fly, flyingOut, reducedMotion]);

  const animStyle = useAnimatedStyle(() => {
    if (fly.value > 0) {
      return {
        opacity: 1 - fly.value,
        transform: [
          { translateX: fly.value * flyDx },
          { translateY: fly.value * flyDy },
          { scale: 1 - 0.88 * fly.value },
        ],
      };
    }
    return {
      opacity: enter.value,
      transform: [{ translateY: (1 - enter.value) * (isAdmin ? 28 : 24) }],
    };
  });

  return (
    <Animated.View
      style={[
        styles.propWrap,
        { left: horizontalPad, right: horizontalPad, bottom: bottomOffset },
        animStyle,
      ]}
    >
      <GlassSurface
        borderRadius={isAdmin ? 22 : 20}
        style={[
          styles.propGlass,
          !isAdmin && styles.propGlassReadonly,
        ]}
      >
        <View
          style={[
            styles.propAccent,
            !isAdmin && styles.propAccentReadonly,
            { backgroundColor: isAdmin ? palette.brass : withAlpha(palette.brass, 0.7) },
          ]}
        />
        <View style={styles.propText}>
          {isAdmin && <Text
            style={[
              styles.propKicker,
              !isAdmin && { letterSpacing: 1.98 },
              { color: palette.brass, fontFamily: FONT.sans },
            ]}
          >
            {kicker}
          </Text>}
          <Text
            style={[
              styles.propTitle,
              !isAdmin && { fontSize: 15 },
              { color: palette.ink, fontFamily: FONT.sans },
            ]}
            numberOfLines={1}
          >
            {label}
          </Text>
        </View>
        {isAdmin ? (
          <View style={styles.propBtns}>
            <ActionPressable
              testID="proposal-dismiss-btn"
              accessibilityRole="button"
              accessibilityLabel="稍后"
              hitSlop={{ top: 2, bottom: 2 }}
              onPress={onDismiss}
              style={[
                styles.propGhostBtn,
                { borderColor: palette.isDark ? designAlpha(COLORS.night.ink, 0.16) : designAlpha(COLORS.night.text, 0.16) },
              ]}
            >
              <Text style={[styles.propGhostText, { color: palette.ink2, fontFamily: FONT.sans }]}>
                稍后
              </Text>
            </ActionPressable>
            <Pressable
              testID="proposal-confirm-btn"
              accessibilityRole="button"
              accessibilityLabel={ctaLabel}
              hitSlop={{ top: 2, bottom: 2 }}
              disabled={confirmDisabled}
              onPressIn={() => hold.beginHold('advance', 'advance', HOLD_ACTION_MS, onConfirm)}
              onPressOut={() => hold.clearHold(true)}
              style={[
                styles.propCtaBtn,
                {
                  backgroundColor: palette.brass,
                  opacity: confirmDisabled ? 0.55 : 1,
                },
              ]}
            >
              <PhaseHoldFill progress={hold.holdProg} color={withAlpha(palette.ink, 0.22)} testID="proposal-fill" />
              <Text style={[styles.propCtaText, { color: palette.on, fontFamily: FONT.sans }]}>
                {ctaLabel}
              </Text>
            </Pressable>
          </View>
        ) : null}
      </GlassSurface>
    </Animated.View>
  );
}

const MessageRow = React.memo(function MessageRow({
  message,
  speaker,
  showHeader = true,
  featured = false,
  meAvatar,
  hostAvatar,
  peerAvatar,
  api,
  onPressMeAvatar,
  onPressHostAvatar,
  onLongPressAvatar,
  mentionNames = EMPTY_HINT_TOPICS,
  myRoleName = null,
  isLatestFlow = false,
  isPortrait = false,
  reducedMotion = false,
  motionArmed = true,
  fanSpreadOpen = false,
  audioOverrides,
  onOpenCards,
  replayDisabled = false,
  onReplay,
}: {
  message: PublicMessage;
  speaker: ReturnType<typeof resolvePublicSpeaker>;
  showHeader?: boolean;
  featured?: boolean;
  meAvatar: ResolvedAvatar;
  hostAvatar: ResolvedAvatar;
  peerAvatar?: ResolvedAvatar;
  api?: TabletApi | null;
  onPressMeAvatar?: () => void;
  onPressHostAvatar?: () => void;
  onLongPressAvatar?: (name: string) => void;
  mentionNames?: readonly string[];
  myRoleName?: string | null;
  isLatestFlow?: boolean;
  isPortrait?: boolean;
  reducedMotion?: boolean;
  motionArmed?: boolean;
  fanSpreadOpen?: boolean;
  audioOverrides?: Readonly<Record<string, { playing?: boolean; fraction?: number }>>;
  onOpenCards: (album: ChatClueAlbum) => void;
  replayDisabled?: boolean;
  onReplay?: (messageId: string) => void;
}) {
  const palette = useTheme();
  const hostTextStyle = useMemo(
    () => [
      styles.hostMsgText,
      featured && styles.hostLead,
      { color: palette.ink, fontFamily: FONT.serif },
    ],
    [featured, palette.ink],
  );
  const meTextStyle = useMemo(
    () => [styles.meText, { color: palette.ink, fontFamily: FONT.sans }],
    [palette.ink],
  );
  const initialVisible = reducedMotion || message.enterDelayMs === undefined;
  const [entered, setEntered] = useState(initialVisible);

  useEffect(() => {
    if (reducedMotion) {
      setEntered(true);
      return;
    }
    if (!motionArmed && message.enterDelayMs !== undefined) {
      setEntered(false);
      return;
    }
    setEntered(true);
  }, [message.enterDelayMs, motionArmed, reducedMotion]);

  // 设计稿 `#t6s1 .in` / `#t6s1 .in.on`：
  //   opacity 0 + translateY(10px) → opacity 1 + transform none，
  //   transition: opacity .5s, transform .6s cubic-bezier(.25,1.3,.4,1)
  // 所以这里走 CSS transition 两个属性（时长/曲线各取设计稿那一条），
  // 不再用一个共享值同时驱动两者。
  const enterDelay = message.enterDelayMs ?? 0;
  const enterMotion = designTransition(['opacity', 'transform'], {
    duration: [dur('common.msgFade'), dur('common.msgRise')],
    timingFunction: [easingSpec('common.msgFade'), easingSpec('common.msgRise')],
    delay: [enterDelay, enterDelay],
    reducedMotion,
  });
  const animStyle = [
    { opacity: entered ? 1 : 0, transform: [{ translateY: entered ? 0 : 10 }] },
    enterMotion ?? null,
  ];

  // FlowEvent 金线在主持建议场景用 b2tab_draw，在管理员公聊用 t6draw；两条源关键帧同形。
  const isGoldDivider = Boolean(message.isGoldDivider);
  const drawName = message.kind === 'FlowEvent' ? (isGoldDivider ? 't6draw' : 'b2tab_draw') : null;
  const drawSelector = drawName === 't6draw' ? '#t6s1 .dv::before' : '#sL .dv::before';
  const drawMotion = useMemo(
    () =>
      drawName && !reducedMotion
        ? designAnimation(drawName, drawSelector, { reducedMotion })
        : null,
    [drawName, drawSelector, reducedMotion],
  );

  const displayBlocks = speaker.displayBlocks;
  const displayText = speaker.displayText;
  const hasBlocks = Boolean(displayBlocks && displayBlocks.length > 0);
  const mentionHighlight = useMemo(
    () => (mentionNames.length > 0 ? { names: mentionNames, color: palette.brass } : undefined),
    [mentionNames, palette.brass],
  );
  const mentionsMe = useMemo(() => {
    if (!myRoleName || speaker.side === 'me' || speaker.side === 'host' || speaker.side === 'system') {
      return false;
    }
    return splitMentions(displayText, [myRoleName]).some((s) => s.isMention);
  }, [displayText, myRoleName, speaker.side]);

  if (message.kind === 'FlowEvent') {
    const isGold = isLatestFlow || Boolean(message.isGoldDivider);
    const lineColor = isGold
      ? palette.isDark
        ? designAlpha(COLORS.night.brass, 0.50)
        : designAlpha(COLORS.night.accent, 0.45)
      : palette.isDark
        ? designAlpha(COLORS.night.ink, 0.14)
        : designAlpha(COLORS.night.text, 0.14);
    return (
      <MotionView style={[styles.flowRow, ...animStyle]}>
        <MotionView
          style={[
            styles.flowLine,
            { backgroundColor: lineColor },
            Platform.OS === 'web' ? ({ transformOrigin: 'right center' } as unknown as Record<string, unknown>) : null,
            drawMotion,
          ]}
        />
        <Text
          style={[
            styles.flowLabel,
            { color: isGold ? palette.brass : palette.ink2, fontFamily: FONT.serif },
          ]}
        >
          {message.text}
        </Text>
        <MotionView
          style={[
            styles.flowLine,
            { backgroundColor: lineColor },
            Platform.OS === 'web' ? ({ transformOrigin: 'left center' } as unknown as Record<string, unknown>) : null,
            drawMotion,
          ]}
        />
      </MotionView>
    );
  }

  const hideHostMeta =
    (displayBlocks?.length === 1 &&
      displayBlocks[0]?.kind === 'audio_clip' &&
      Boolean(displayBlocks[0].metaLabel)) ||
    (displayBlocks?.length === 1 &&
      displayBlocks[0]?.kind === 'clue_card' &&
      !displayText.trim());
  if (speaker.side === 'host') {
    const canReplay = Boolean(message.messageId && onReplay);
    return (
      <MotionView style={[styles.hostMsgWrap, ...animStyle]}>
        {showHeader && !hideHostMeta ? (
          <ChatAvatar
            avatar={hostAvatar}
            size={48}
            api={api}
            onPress={onPressHostAvatar}
            onLongPress={onLongPressAvatar ? () => onLongPressAvatar(HOST_MENTION) : undefined}
            onMentionAction={onLongPressAvatar ? () => onLongPressAvatar(HOST_MENTION) : undefined}
            accessibilityLabel="更换主持人头像"
            testID="talk-host-avatar"
          />
        ) : !hideHostMeta ? (
          <View style={styles.avatarSpacer} />
        ) : null}
        <View style={styles.hostColumn}>
          {message.hostModelLabel && !hideHostMeta ? (
            <HostModelMark label={message.hostModelLabel} />
          ) : showHeader && !hideHostMeta ? (
            <Text style={[styles.msgMeta, { color: palette.brass, fontFamily: FONT.serif }]}>主持人</Text>
          ) : null}
          {hasBlocks ? (
            <ChatMessageBlocks
              blocks={displayBlocks!}
              source="chat"
              isHost
              stackGap={isPortrait ? 14 : 12}
              textStyle={hostTextStyle}
              textColor={palette.ink}
              fanSpreadOpen={fanSpreadOpen}
              audioOverrides={audioOverrides}
              mentionNames={mentionNames}
              onOpenCards={onOpenCards}
            />
          ) : (
            <Text style={hostTextStyle}>
              <HostClueText text={displayText} color={palette.ink} names={mentionNames} open={onOpenCards} />
            </Text>
          )}
        </View>
        {canReplay ? (
          <ActionPressable
            hitSlop={hitArea(44)}
            testID={`talk-replay-${message.messageId}`}
            accessibilityRole="button"
            accessibilityLabel="重播"
            accessibilityState={{ disabled: replayDisabled }}
            disabled={replayDisabled}
            onPress={() => {
              if (message.messageId && onReplay) {
                onReplay(message.messageId);
              }
            }}
            style={[styles.replayBtn, { opacity: replayDisabled ? 0.45 : 1 }]}
          >
            <AppIcon name="play" size={16} color={palette.ink2} />
          </ActionPressable>
        ) : null}
      </MotionView>
    );
  }

  if (speaker.side === 'peer-anonymous') {
    return (
      <MotionView style={[styles.peerWrap, ...animStyle]}>
        <View
          style={[
            styles.peerBody,
            {
              backgroundColor: withAlpha(palette.ink, 0.065),
              borderColor: mentionsMe ? designAlpha(palette.brass, 0.55) : withAlpha(palette.ink, 0),
            },
          ]}
        >
          {hasBlocks ? (
            <ChatMessageBlocks
              blocks={displayBlocks!}
              source="chat"
              isHost
              textStyle={meTextStyle}
              textColor={palette.ink}
              audioOverrides={audioOverrides}
              mentionNames={mentionNames}
              onOpenCards={onOpenCards}
            />
          ) : (
            <Text style={meTextStyle}>
              {renderMarkdownBold(displayText, palette.ink, mentionHighlight)}
            </Text>
          )}
        </View>
      </MotionView>
    );
  }

  if (speaker.side === 'peer') {
    const speakerTitle = speaker.speakerName;
    const canMentionPeer = Boolean(!speaker.isAll && speaker.roleId && speakerTitle && onLongPressAvatar);
    return (
      <MotionView style={[styles.peerWrap, ...animStyle]}>
        {showHeader && peerAvatar ? (
          <ChatAvatar
            avatar={peerAvatar}
            size={48}
            api={api}
            onLongPress={canMentionPeer ? () => onLongPressAvatar?.(speakerTitle!) : undefined}
            onMentionAction={canMentionPeer ? () => onLongPressAvatar?.(speakerTitle!) : undefined}
            accessibilityLabel={canMentionPeer ? `${speakerTitle}，长按提及` : undefined}
          />
        ) : (
          <View style={styles.avatarSpacer} />
        )}
        <View style={styles.peerColumn}>
          {showHeader && speakerTitle ? (
            <Text style={[styles.peerMeta, { color: palette.ink2, fontFamily: FONT.serif }]}>
              {speakerTitle}
            </Text>
          ) : null}
          <View
            style={[
              styles.peerBody,
              {
                backgroundColor: withAlpha(palette.ink, 0.065),
                borderColor: mentionsMe ? designAlpha(palette.brass, 0.55) : withAlpha(palette.ink, 0),
              },
            ]}
          >
            {hasBlocks ? (
              <ChatMessageBlocks
                blocks={displayBlocks!}
                source="chat"
                isHost
                textStyle={meTextStyle}
                textColor={palette.ink}
                audioOverrides={audioOverrides}
                mentionNames={mentionNames}
                onOpenCards={onOpenCards}
              />
            ) : (
              <Text style={meTextStyle}>
                {renderMarkdownBold(displayText, palette.ink, mentionHighlight)}
              </Text>
            )}
          </View>
        </View>
      </MotionView>
    );
  }

  const isStandaloneAudio =
    Boolean(displayBlocks?.length) &&
    Boolean(displayBlocks?.every((b) => b.kind === 'audio_clip'));
  const meAvatarSlot = showHeader ? (
    <ChatAvatar
      avatar={meAvatar}
      size={48}
      api={api}
      onPress={onPressMeAvatar}
      accessibilityLabel="更换我的头像"
      testID="talk-me-avatar"
    />
  ) : (
    <View style={styles.avatarSpacer} />
  );

  if (isStandaloneAudio) {
    return (
      <MotionView style={[styles.meRow, ...animStyle]}>
        <ChatMessageBlocks
          blocks={displayBlocks!}
          source="chat"
          isHost={false}
          textStyle={meTextStyle}
          textColor={palette.ink}
          audioOverrides={audioOverrides}
          onOpenCards={onOpenCards}
        />
        {meAvatarSlot}
      </MotionView>
    );
  }

  return (
    <MotionView style={[styles.meRow, ...animStyle]}>
      <View
        style={[
          styles.meBubble,
          message.pending
            ? {
                backgroundColor: withAlpha(palette.ink, 0.06),
                borderStyle: 'dashed',
                borderColor: withAlpha(palette.warn, 0.42),
              }
            : message.settled
              ? {
                  backgroundColor: withAlpha(palette.brass, 0.18),
                  borderColor: withAlpha(palette.brass, 0.55),
                  shadowColor: palette.brass,
                  shadowOffset: { width: 0, height: 0 },
                  shadowOpacity: 0.25,
                  shadowRadius: 4,
                }
              : {
                  backgroundColor: withAlpha(palette.brass, 0.15),
                  borderColor: withAlpha(palette.brass, 0.04),
                },
        ]}
      >
        {hasBlocks ? (
          <ChatMessageBlocks
            blocks={displayBlocks!}
            source="chat"
            isHost={false}
            textStyle={meTextStyle}
            textColor={palette.ink}
            audioOverrides={audioOverrides}
            mentionNames={mentionNames}
            onOpenCards={onOpenCards}
          />
        ) : (
          <Text style={meTextStyle}>{renderMarkdownBold(displayText, palette.ink, mentionHighlight)}</Text>
        )}
        {message.pending ? <PendingWaitTag /> : null}
      </View>
      {meAvatarSlot}
    </MotionView>
  );
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
    position: 'relative',
  },
  mainWrap: {
    flex: 1,
  },
  modelLine: {
    position: 'absolute',
    maxWidth: '90%',
    top: 92,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE[2],
  },
  latestWrap: { position: 'absolute', alignSelf: 'center', bottom: 4 },
  talkScroll: {
    flex: 1,
    marginTop: 92,
  },
  talkContent: {
    flexGrow: 1,
    paddingTop: SPACE[6],
    paddingBottom: SPACE[3],
  },
  flowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    width: '84%',
    maxWidth: 560,
    gap: SPACE[4],
    marginVertical: SPACE[2],
  },
  flowLine: {
    flex: 1,
    height: SHAPE.rim,
  },
  flowLabel: {
    flexShrink: 1,
    maxWidth: '80%',
    textAlign: 'center',
    fontSize: TYPE_SCALE.prose,
    lineHeight: LEADING.body,
    letterSpacing: 1,
  },
  peerWrap: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    alignSelf: 'flex-start',
    gap: SPACE[4],
    maxWidth: '90%',
  },
  peerColumn: {
    minWidth: 0,
    flexShrink: 1,
    alignItems: 'flex-start',
    maxWidth: 624,
  },
  peerBody: {
    paddingHorizontal: SPACE[4],
    paddingVertical: SPACE[2],
    borderRadius: SHAPE.panel,
    borderTopLeftRadius: SPACE[1],
    borderWidth: SHAPE.rim,
    maxWidth: '100%',
    flexShrink: 1,
  },
  peerMeta: {
    fontSize: TYPE_SCALE.body,
    lineHeight: LEADING.control,
    marginBottom: SPACE[1],
    letterSpacing: 0.6,
  },
  hostMsgWrap: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: SPACE[4],
  },
  hostColumn: {
    flex: 1,
    minWidth: 0,
  },
  avatarSpacer: {
    width: SHAPE.androidTouch,
    height: 1,
    flexShrink: 0,
  },
  msgMeta: {
    fontSize: TYPE_SCALE.body,
    lineHeight: LEADING.control,
    fontWeight: '600',
    letterSpacing: 1,
    marginBottom: SPACE[1],
  },
  hostMsgText: {
    fontSize: TYPE_SCALE.section,
    fontWeight: '500',
    lineHeight: SPACE[8],
  },
  hostLead: {
    fontSize: TYPE_SCALE.title,
    fontWeight: '600',
    lineHeight: LEADING.prose + SPACE[4],
  },
  meRow: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'flex-start',
    gap: SPACE[4],
  },
  meBubble: {
    paddingHorizontal: SPACE[4],
    paddingVertical: SPACE[2],
    borderRadius: SHAPE.panel,
    borderTopRightRadius: SPACE[1],
    borderWidth: SHAPE.rim,
    maxWidth: '76%',
    flexShrink: 1,
  },
  meText: {
    fontSize: TYPE_SCALE.prose,
    lineHeight: LEADING.prose,
  },
  propWrap: {
    position: 'absolute',
    bottom: 176,
    zIndex: 10,
  },
  propGlass: {
    height: 68,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE[2],
    paddingLeft: 24,
    paddingRight: 12,
    position: 'relative',
  },
  propGlassReadonly: {
    height: 64,
    gap: 12,
    paddingLeft: SPACE[6],
    paddingRight: 20,
  },
  propAccent: {
    position: 'absolute',
    left: 0,
    top: 16,
    bottom: 16,
    width: 3,
    borderRadius: 2,
  },
  propAccentReadonly: {
    top: 14,
    bottom: 14,
  },
  propText: {
    flex: 1,
    minWidth: 0,
  },
  propKicker: {
    fontSize: 11,
    letterSpacing: 2.2,
  },
  propTitle: {
    fontSize: 16,
    marginTop: 2,
  },
  propBtns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  propGhostBtn: {
    height: 44,
    paddingHorizontal: SPACE[4],
    borderRadius: 999,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  propGhostText: {
    fontSize: 14,
  },
  propCtaBtn: {
    overflow: 'hidden',
    height: 44,
    paddingHorizontal: SPACE[6],
    borderRadius: 999,
    justifyContent: 'center',
    alignItems: 'center',
  },
  propCtaText: {
    fontSize: 14,
    fontWeight: '600',
  },
  roTagPill: {
    paddingHorizontal: 12,
    paddingVertical: SPACE[1],
    borderRadius: 999,
    borderWidth: 1,
  },
  roTagText: {
    fontSize: 12,
  },
  pickerOverlayAnchor: {
    position: 'absolute',
    bottom: 68,
    left: 0,
    right: 0,
    zIndex: 8,
  },
  scopePillGlass: {
    height: 56,
    justifyContent: 'center',
    marginRight: 2,
  },
  tipPill: {
    position: 'absolute',
    bottom: 160,
    alignSelf: 'center',
    height: 36,
    paddingHorizontal: 16,
    borderRadius: 18,
    justifyContent: 'center',
  },
  inputWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  playbackBarWrap: {
    alignSelf: 'center',
    maxWidth: '100%',
    marginBottom: SPACE[2],
  },
  playbackBarGlass: {
    minHeight: 52,
    gap: SPACE[2],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: SPACE[4],
    paddingRight: SPACE[2],
  },
  playbackBarText: {
    flexShrink: 1,
    fontSize: TYPE_SCALE.body,
    fontWeight: '500',
  },
  playbackBarBtns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  playbackIconBtn: {
    width: SHAPE.androidTouch,
    height: SHAPE.androidTouch,
    borderRadius: SHAPE.cap,
    alignItems: 'center',
    justifyContent: 'center',
  },
  replayBtn: {
    width: SHAPE.androidTouch,
    height: SHAPE.androidTouch,
    flexShrink: 0,
    justifyContent: 'center',
    alignItems: 'center',
  },
  inputRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    zIndex: 24,
  },
  fieldGlass: {
    flex: 1,
    height: SHAPE.rail,
    justifyContent: 'center',
  },
  fieldInner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACE[2],
    gap: SPACE[2],
  },
  draftReserve: { minWidth: 120 },
  attachmentRow: { alignItems: 'flex-start', paddingBottom: SPACE[2] },
  chipStrip: { flexShrink: 1, minWidth: 0 },
  draftColumn: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: SPACE[1],
    justifyContent: 'center',
  },
  moreMenuBackdrop: {
    position: 'absolute',
    top: -2000,
    bottom: -300,
    left: -2000,
    right: -2000,
    zIndex: 20,
  },
  moreMenuAnchor: {
    position: 'absolute',
    bottom: SHAPE.rail + SPACE[2],
    zIndex: 30,
  },
  moreMenuGlass: {
    padding: 12,
    gap: SPACE[2],
  },
  moreMenuActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  moreMenuItem: {
    minHeight: SHAPE.androidTouch,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE[2],
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
  },
  textInput: {
    minWidth: 0,
    fontSize: TYPE_SCALE.prose,
    height: SHAPE.androidTouch,
  },
  askHost: {
    paddingHorizontal: SPACE[4],
    minHeight: SHAPE.androidTouch,
    borderRadius: SHAPE.cap,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  askText: {
    fontSize: TYPE_SCALE.prose,
    fontWeight: '600',
  },
  cmpIconBtn: {
    width: SHAPE.androidTouch,
    height: SHAPE.androidTouch,
    borderRadius: SHAPE.cap,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  retractBtn: {
    paddingHorizontal: SPACE[2],
    minHeight: SHAPE.androidTouch,
    minWidth: SHAPE.androidTouch,
    justifyContent: 'center',
    alignItems: 'center',
  },
  revealLayer: {
    ...StyleSheet.absoluteFill,
    left: SPACE[1],
    right: SPACE[1],
    justifyContent: 'center',
  },
  revealText: {
    fontSize: TYPE_SCALE.prose,
  },
  sweepClip: {
    ...StyleSheet.absoluteFill,
    overflow: 'hidden',
    borderRadius: 26,
  },
  sweepBar: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 120,
  },
  waveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  waveBar: {
    width: 3,
    borderRadius: 1.5,
  },
  circleBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hintBtn: {
    height: 44,
    paddingHorizontal: SPACE[4],
    alignItems: 'center',
    justifyContent: 'center',
  },
  hintBtnText: {
    fontSize: 13,
    fontWeight: '500',
  },
  hintTopicDialog: {
    padding: 20,
  },
  hintTopicTitle: {
    fontSize: 18,
    fontWeight: '600',
    marginBottom: 16,
  },
  hintTopicList: {
    maxHeight: 320,
  },
  hintTopicRow: {
    minHeight: 52,
    paddingHorizontal: SPACE[4],
    paddingVertical: 12,
    justifyContent: 'center',
  },
  hintTopicText: {
    fontSize: 15,
    lineHeight: 22,
  },
  listTouchWrap: {
    flex: 1,
  },
  mentionBarWrap: {
    width: '100%',
    alignSelf: 'center',
    marginBottom: SPACE[2],
  },
  mentionBarGlass: {
    paddingVertical: 12,
    paddingHorizontal: SPACE[4],
  },
  mentionBarContent: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  mentionItem: {
    width: 68,
    minHeight: 72,
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACE[2],
  },
  mentionItemWithGap: {
    marginRight: 8,
  },
  mentionItemPressed: {
    transform: [{ scale: 0.94 }],
  },
  mentionName: {
    fontSize: 12,
    lineHeight: LEADING.meta,
    maxWidth: 68,
    textAlign: 'center',
  },
  mentionDivider: {
    width: 1,
    height: 40,
    marginRight: 8,
  },
});
