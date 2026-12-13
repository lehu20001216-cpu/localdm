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
  type NativeScrollEvent,
  type NativeSyntheticEvent,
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
import { ChatFanGalleryOverlay } from '../components/ChatFanGalleryOverlay';
import { ChatMessageBlocks, type ChatClueAlbum } from '../components/ChatMessageBlocks';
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
import { FullscreenCardViewer } from '../components/FullscreenCardViewer';
import { GlassSurface } from '../components/GlassSurface';
import { GlassModal } from '../components/GlassModal';
import { SecretSubmissionCard } from '../components/SecretSubmissionCard';
import { renderMarkdownBold } from '../components/markdownText';
import { SegmentedControl } from '../components/SegmentedControl';
import { useAndroidBack } from '../components/androidSystemUi';
import { useKeyboardInset } from '../components/useKeyboardInset';
import { talkInputBottom } from '../components/androidLayout';
import { useAppState } from '../data/AppStateContext';
import { nextRecordingSequence } from '../data/api';
import type { ClueCard, PublicMessage } from '../data/models';
import { captureTaskIdentity, isTaskIdentityCurrent, type TabletTaskIdentity } from '../data/taskIdentity';
import { defaultAppleSpeechController } from '../data/appleSpeechStrategy';
import { isNativeAppleSpeechAvailable } from '../data/nativeBridge';
import { finishVoiceInputTask } from '../data/voiceInputTask';
import { useAndroidPcmRecorder } from '../data/useAndroidPcmRecorder';
import { mergeReleaseEvents } from '../utils/mergeReleaseEvents';
import { useTheme } from '../theme/ThemeContext';
import { useAppReducedMotion } from '../theme/motion';
import { FONT, MOTION } from '../theme/tokens';
import { playSfx } from '../utils/sfx';
import { COLORS, alpha as designAlpha, dur } from '../theme/design';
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

const talkKeyExtractor = (m: PublicMessage) => `${m.sequence}-${m.text.slice(0, 8)}`;

/**
 * 公开对话页（对照 a-glass/12.png、13.png）：
 * 剧场大字幕式主持人回应、输入框旁同尺寸麦克风按钮。
 *
 * 性能隔离：底部输入栏/语音/选卡状态完全隔离在 TalkComposer 内，
 * 消息流拆为 React.memo(TalkMessageList) + React.memo(MessageRow)，确保打字期间消息气泡 0 次重渲染。
 */
export function TalkScreen({
  draftState: sharedDraftState,
  onDraftStateChange: onSharedDraftStateChange,
  initialDraftState,
  onDraftPersist,
}: {
  draftState?: TalkDraftState;
  onDraftStateChange?: React.Dispatch<React.SetStateAction<TalkDraftState>>;
  initialDraftState?: TalkDraftState;
  onDraftPersist?: (next: TalkDraftState) => void;
} = {}) {
  const app = useAppState();
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const { width } = useWindowDimensions();
  const isPortrait = width < 900;
  const horizontalPad = isPortrait ? 40 : Math.max(40, (width - 860) / 2);
  const scrollRef = useRef<{
    scrollToEnd: (options?: { animated?: boolean }) => void;
    scrollTo: (options: { x?: number; y?: number; animated?: boolean }) => void;
  } | null>(null);
  const isNearBottomRef = useRef(true);
  const [hasPrivateSubmissions, setHasPrivateSubmissions] = useState(false);
  const [viewerState, setViewerState] = useState<ChatClueAlbum | null>(null);
  const [gallerySide, setGallerySide] = useState<'front' | 'back'>('front');
  const [statusTip, setStatusTip] = useState<string | null>(null);
  const tipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const proposalFlyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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
    if (proposalFlyTimerRef.current) clearTimeout(proposalFlyTimerRef.current);
  }, []);

  const prevIdentityRef = useRef(`${app.sessionId}|${app.generation}|${app.myRoleId}`);
  useEffect(() => {
    const nextIdentity = `${app.sessionId}|${app.generation}|${app.myRoleId}`;
    if (prevIdentityRef.current !== nextIdentity) {
      prevIdentityRef.current = nextIdentity;
      setHasPrivateSubmissions(false);
      isNearBottomRef.current = true;
    }
  }, [app.sessionId, app.generation, app.myRoleId]);

  useEffect(() => {
    if (isNearBottomRef.current) {
      scrollRef.current?.scrollToEnd({ animated: true });
    }
  }, [app.messages.length, app.streamingPublicMessage?.text]);

  const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
    const distanceFromBottom = contentSize.height - (contentOffset.y + layoutMeasurement.height);
    isNearBottomRef.current = distanceFromBottom <= 80;
  }, []);

  const handleScrolledAfterSend = useCallback(() => {
    isNearBottomRef.current = true;
    scrollRef.current?.scrollToEnd({ animated: true });
  }, []);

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

  const [proposalFlyOut, setProposalFlyOut] = useState(false);
  const [proposalSubmitting, setProposalSubmitting] = useState(false);
  const [localProposalDismissed, setLocalProposalDismissed] = useState(false);

  useEffect(() => {
    setLocalProposalDismissed(false);
    setProposalFlyOut(false);
  }, [app.ui.phaseId, app.ui.hint]);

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
  const hasProposalHint =
    Boolean(app.ui.hint) &&
    // 真相公开后已没有「推进」，下一步在环节面板的「进入复盘」。
    !(app.ui.controls ?? []).some((c) => c.kind === 'Complete' && c.visible) &&
    !(app.ui.phaseCount > 0 && app.ui.phaseIndex >= app.ui.phaseCount) &&
    !localProposalDismissed &&
    !hasPendingCorrection &&
    !hasUnhandledActionCard;
  const activeProposal = hasProposalHint
    ? {
        kicker: '主持提议',
        label: app.ui.hint as string,
        ctaLabel: '推进',
      }
    : null;

  const backDimStyle = hasPrivateSubmissions
    ? Platform.OS === 'web'
      ? ({ filter: 'blur(5px)', opacity: 0.42 } as unknown as Record<string, unknown>)
      : { opacity: 0.42 }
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

  const scrollMarginBottom = activeProposal || app.isAdmin || isPortrait ? 256 : 184;

  return (
    <View style={styles.root}>
      {/* 消息流（居中宽度）；私密提交浮层出现时整层虚化（设计稿 .back） */}
      <View style={[styles.mainWrap, hasPrivateSubmissions ? backDimStyle : null]}>
        <TalkMessageList
          streamingMessage={app.streamingPublicMessage}
          messages={shownMessages}
          latestFlowSequence={latestFlowSequence}
          isPortrait={isPortrait}
          reducedMotion={reducedMotion}
          horizontalPad={horizontalPad}
          marginBottom={scrollMarginBottom}
          scrollRef={scrollRef}
          onScroll={handleScroll}
          onOpenCards={setViewerState}
        />

        {statusTip ? (
          <Pressable
            testID="talk-tip-pill"
            accessibilityRole="button"
            accessibilityLabel={`关闭提示：${statusTip}`}
            hitSlop={{ top: 6, bottom: 6, left: 8, right: 8 }}
            onPress={() => setStatusTip(null)}
            style={[styles.tipPill, { backgroundColor: palette.ink }]}
          >
            <Text style={{ color: palette.bg, fontSize: 13, fontFamily: FONT.sans }}>{statusTip}</Text>
          </Pressable>
        ) : null}

        {/* 主持提议浮条 (.act / .act-ro) */}
        {activeProposal ? (
          <FloatingProposalBar
            kicker={activeProposal.kicker}
            label={activeProposal.label}
            ctaLabel={activeProposal.ctaLabel}
            readonlyTag={app.isAdmin ? undefined : '仅管理员可确认'}
            horizontalPad={horizontalPad}
            isAdmin={app.isAdmin}
            confirmDisabled={proposalSubmitting || !app.online || app.hostBusy}
            flyingOut={proposalFlyOut}
            flyDx={undefined}
            flyDy={undefined}
            reducedMotion={reducedMotion}
            onDismiss={() => {
              playSfx('tap');
              setLocalProposalDismissed(true);
            }}
            onConfirm={() => {
              if (!app.isAdmin || proposalSubmitting) return;
              if (!app.online) {
                showTip('当前离线，无法推进环节');
                return;
              }
              if (app.hostBusy) {
                showTip('主持人正在回应，请稍后再试');
                return;
              }
              void (async () => {
                playSfx('tap');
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
                  playSfx('done');
                  setProposalFlyOut(true);
                  if (proposalFlyTimerRef.current) clearTimeout(proposalFlyTimerRef.current);
                  proposalFlyTimerRef.current = setTimeout(() => {
                    if (!mountedRef.current) return;
                    setLocalProposalDismissed(true);
                    setProposalFlyOut(false);
                  }, reducedMotion ? 20 : 700);
                } else {
                  setProposalFlyOut(false);
                  showTip(res.message || '推进失败，请稍后再试');
                }
              })();
            }}
          />
        ) : null}

        {/* 输入栏（独立子组件，打字/录音态不重渲染消息列表） */}
        <TalkComposer
          app={app}
          availableCards={availableCards}
          horizontalPad={horizontalPad}
          isPortrait={isPortrait}
          reducedMotion={reducedMotion}
          sharedDraftState={sharedDraftState}
          onSharedDraftStateChange={onSharedDraftStateChange}
          initialDraftState={initialDraftState}
          onDraftPersist={onDraftPersist}
          onShowTip={showTip}
          onScrolledAfterSend={handleScrolledAfterSend}
          onInspectCard={handleInspectComposerCard}
        />
      </View>

      {/* 私密提交 / 简答：设计稿的全屏聚焦半屏浮层，常驻真实入口 */}
      <SecretSubmissionCard
        key={JSON.stringify([app.ui.sessionId, app.ui.contentGeneration, app.ui.phaseId, app.myRoleId])}
        api={app.api}
        online={app.online}
        sessionId={app.ui.sessionId}
        generation={app.ui.contentGeneration}
        phaseId={app.ui.phaseId}
        revision={app.ui.revision}
        roleId={app.myRoleId}
        onAvailabilityChange={onSubmissionAvailabilityChange}
      />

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
  marginBottom,
  scrollRef,
  onScroll,
  onOpenCards,
}: {
  messages: readonly PublicMessage[];
  streamingMessage: { messageId: string; text: string } | null;
  latestFlowSequence: number | null;
  isPortrait: boolean;
  reducedMotion: boolean;
  horizontalPad: number;
  marginBottom: number;
  scrollRef: React.MutableRefObject<{
    scrollToEnd: (options?: { animated?: boolean }) => void;
    scrollTo: (options: { x?: number; y?: number; animated?: boolean }) => void;
  } | null>;
  onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  onOpenCards: (album: ChatClueAlbum) => void;
}) {
  const scrollStyle = useMemo(
    () => [styles.talkScroll, { marginBottom }],
    [marginBottom],
  );
  const contentStyle = useMemo(
    () => [
      styles.talkContent,
      {
        paddingHorizontal: horizontalPad,
        gap: isPortrait ? 14 : 12,
      },
    ],
    [horizontalPad, isPortrait],
  );

  const renderItem = useCallback(
    ({ item }: { item: PublicMessage }) => (
      <MessageRow
        message={item}
        isLatestFlow={latestFlowSequence !== null && item.sequence === latestFlowSequence}
        isPortrait={isPortrait}
        reducedMotion={reducedMotion}
        onOpenCards={onOpenCards}
      />
    ),
    [isPortrait, latestFlowSequence, onOpenCards, reducedMotion],
  );

  const hasFlatList =
    typeof FlatList === 'function' || (typeof FlatList === 'object' && FlatList !== null);

  const streamingRow = useMemo(
    () =>
      streamingMessage ? (
        <MessageRow
          message={{
            sequence: 0,
            author: 'Host',
            kind: 'HostReply',
            text: streamingMessage.text,
            createdAt: new Date(0),
          }}
          isLatestFlow={false}
          isPortrait={isPortrait}
          reducedMotion={reducedMotion}
          onOpenCards={onOpenCards}
        />
      ) : null,
    [isPortrait, onOpenCards, reducedMotion, streamingMessage],
  );

  if (hasFlatList) {
    return (
      <FlatList
        ref={scrollRef as never}
        data={messages as PublicMessage[]}
        keyExtractor={talkKeyExtractor}
        renderItem={renderItem}
        showsVerticalScrollIndicator={false}
        style={scrollStyle}
        contentContainerStyle={contentStyle}
        initialNumToRender={40}
        maxToRenderPerBatch={16}
        windowSize={11}
        removeClippedSubviews={Platform.OS !== 'web'}
        onScroll={onScroll}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={<View style={{ flex: 1 }} />}
        ListFooterComponent={streamingRow ?? undefined}
      />
    );
  }

  return (
    <ScrollView
      ref={scrollRef as never}
      showsVerticalScrollIndicator={false}
      style={scrollStyle}
      contentContainerStyle={contentStyle}
      onScroll={onScroll}
      scrollEventThrottle={16}
      keyboardShouldPersistTaps="handled"
    >
      <View style={{ flex: 1 }} />
      {messages.map((m) => (
        <MessageRow
          key={talkKeyExtractor(m)}
          message={m}
          isLatestFlow={latestFlowSequence !== null && m.sequence === latestFlowSequence}
          isPortrait={isPortrait}
          reducedMotion={reducedMotion}
          onOpenCards={onOpenCards}
        />
      ))}
      {streamingRow}
    </ScrollView>
  );
});

const TalkComposer = React.memo(function TalkComposer({
  app,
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
}: {
  app: ReturnType<typeof useAppState>;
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
}) {
  const palette = useTheme();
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

  const keyboardInset = useKeyboardInset();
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
  const tapMode = app.talkMode === 'tap';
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

  const prevIdentityRef = useRef(`${app.sessionId}|${app.generation}|${app.myRoleId}`);
  useEffect(() => {
    const nextIdentity = `${app.sessionId}|${app.generation}|${app.myRoleId}`;
    if (prevIdentityRef.current !== nextIdentity) {
      prevIdentityRef.current = nextIdentity;
      if (!isDraftControlled) setDraftState(initialDraftState ?? EMPTY_TALK_DRAFT);
      setPickerOpen(false);
      setPickerDraftIds([]);
    }
  }, [app.sessionId, app.generation, app.myRoleId, initialDraftState, isDraftControlled, setDraftState]);

  const locked = app.hostBusy || sending || requestingHint;
  const inputLocked = sending || requestingHint || voiceBusy;
  const hintDisabled = !app.myRoleId || locked || voiceActive || voiceBusy;
  const canAttachCard = Boolean(app.myRoleId) && availableCards.length > 0;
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

  const handleSend = async () => {
    const trimmed = draft.trim();
    if (!trimmed || !app.online || locked || voiceActive || voiceBusy) return;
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
      asAll: app.isAdmin && app.speakerAll,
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

  const hintTopics = app.ui?.hintTopics ?? [];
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

  const startHoldToTalk = async () => {
    if (Platform.OS === 'web') {
      onShowTip('浏览器 SIL 模式暂不支持原声录音，请直接输入文字发言（真机麦克风留待 HIL 验收）');
      return;
    }
    if (locked || recordingRef.current !== 'idle') return;
    const identity = captureTaskIdentity(app);
    if (!identity || !identity.sessionId || identity.generation === null || !identity.roleId) {
      onShowTip('连上主持电脑并认领角色后可使用按住说话');
      return;
    }
    // 录音权限申请之前固定身份，绝不能在松手时重新取当前局。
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
        await recorder.stop();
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
      recordingRef.current = 'cancelled';
      setVoiceActive(false);
      onShowTip('请按住麦克风，看到录音提示后再说话');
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
            await recorder.stop();
            stopped = true;
          } finally {
            await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false });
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
    if (recordingRef.current === 'preparing') {
      recordingRef.current = 'cancelled';
      setVoiceActive(false);
    } else if (recordingRef.current === 'recording') {
      void stopRef.current();
    }
  }, [app, app.api, app.sessionId, app.generation, app.myRoleId, app.taskIdentityEpoch]);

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

  const showScopeSeg = app.isAdmin;

  const togglePicker = () => {
    setPickerOpen((prev) => {
      const next = !prev;
      if (next) {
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
            <GlassSurface borderRadius={20} style={styles.moreMenuGlass}>
              {showScopeSeg ? (
                <SegmentedControl
                  size="compact"
                  testIdPrefix="talk-scope"
                  options={[
                    { value: 'self', label: '本人' },
                    { value: 'all', label: '全体' },
                  ]}
                  value={app.speakerAll ? 'all' : 'self'}
                  onChange={(v) => app.setSpeakerAll(v === 'all')}
                />
              ) : null}
              <View style={styles.moreMenuActions}>
                {canAttachCard ? (
                  <Pressable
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
                  </Pressable>
                ) : null}
                <Pressable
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
                </Pressable>
              </View>
            </GlassSurface>
          </View>
        ) : null}

        <View style={[styles.inputRow, { maxWidth: isPortrait ? undefined : 860 }]}>
          <GlassSurface
            borderRadius={999}
            style={[styles.fieldGlass, !app.online && { opacity: 0.42 }]}
          >
            <View
              style={[
                styles.fieldInner,
                styles.fieldInnerRedesigned,
              ]}
              onLayout={(e) => {
                const w = e.nativeEvent.layout.width;
                setFieldW((prev) => (Math.abs(prev - w) < 0.5 ? prev : w));
              }}
            >
              {selectedCards.length > 0 ? (
                <View
                  collapsable={false}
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
              ) : null}

              <TextInput
                value={draft}
                onChangeText={updateDraft}
                editable={!inputLocked}
                maxLength={300}
                placeholder={
                  voiceActive
                    ? tapMode ? '正在听… 再点一下结束' : '正在听… 松开识别'
                    : voiceBusy
                      ? '正在识别语音…'
                      : !app.online
                        ? '当前离线，草稿已保留，联网后请手动发送'
                        : selectedCards.length > 0
                          ? '补充说明…'
                          : app.hostBusy
                            ? '主持正在回应，可先起草…'
                            : app.isAdmin
                              ? app.speakerAll
                                ? '对大家说…'
                                : '仅本人询问主持人…'
                              : '对大家说…'
                }
                placeholderTextColor={palette.ink3}
                returnKeyType="send"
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
              {voiceInsertion ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="撤回语音识别"
                  hitSlop={{ top: 11, bottom: 11, left: 8, right: 8 }}
                  onPress={retractVoice}
                  style={styles.retractBtn}
                >
                  <Text style={{ color: palette.brass, fontSize: 13 }}>撤回</Text>
                </Pressable>
              ) : null}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="更多操作"
                accessibilityState={{ expanded: moreMenuOpen }}
                hitSlop={4}
                testID="talk-more-btn"
                onPress={() => {
                  playSfx('tap');
                  setMoreMenuOpen((prev) => !prev);
                }}
                style={[
                  styles.cmpIconBtn,
                  {
                    backgroundColor: moreMenuOpen
                      ? withAlpha(palette.brass, 0.16)
                      : withAlpha(palette.ink, 0.08),
                  },
                ]}
              >
                <AppIcon
                  name="more"
                  size={18}
                  color={moreMenuOpen ? palette.brass : palette.ink2}
                />
              </Pressable>

              {tapMode && voiceActive ? (
                <Text style={{ color: palette.warn, fontSize: 14, fontVariant: ['tabular-nums'] }}>{secs}s</Text>
              ) : null}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={voiceActive ? '结束录音' : '按住说话'}
                accessibilityState={{ selected: voiceActive }}
                hitSlop={4}
                {...(tapMode
                  ? {
                      onPress: () => {
                        if (recordingRef.current === 'idle') void startHoldToTalk();
                        else if (recordingRef.current === 'recording') void stopHoldToTalk();
                      },
                    }
                  : {
                      onPressIn: () => void startHoldToTalk(),
                      onPressOut: () => void stopHoldToTalk(),
                    })}
                style={[
                  styles.cmpIconBtn,
                  {
                    backgroundColor: voiceActive
                      ? tapMode
                        ? palette.warn
                        : palette.brass
                      : withAlpha(palette.ink, 0.08),
                  },
                ]}
              >
                {voiceActive ? (
                  <WaveBars color={palette.on} />
                ) : (
                  <AppIcon name="mic" size={18} strokeWidth={1.6} color={palette.ink2} />
                )}
              </Pressable>

              {app.hostSpeaking && app.immersive ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="停止播报"
                  hitSlop={4}
                  onPress={() => app.stopSpeaking()}
                  style={[styles.cmpIconBtn, { backgroundColor: palette.high }]}
                >
                  <AppIcon name="stop" size={16} color={palette.ink} />
                </Pressable>
              ) : draft.trim().length > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="发送"
                  accessibilityState={{ disabled: !app.online || locked || voiceActive || voiceBusy }}
                  hitSlop={4}
                  testID="talk-send-btn"
                  disabled={!app.online || locked || voiceActive || voiceBusy}
                  onPress={() => void handleSend()}
                  style={[
                    styles.cmpIconBtn,
                    {
                      backgroundColor: palette.brass,
                      opacity: !app.online || locked ? 0.55 : 1,
                    },
                  ]}
                >
                  <AppIcon name="send" size={16} strokeWidth={1.7} color={palette.on} />
                </Pressable>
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
              <Pressable
                key={topic}
                accessibilityRole="button"
                accessibilityLabel={topic}
                onPress={() => {
                  setHintTopicsOpen(false);
                  void handleRequestHint(topic);
                }}
                style={({ pressed }) => [
                  styles.hintTopicRow,
                  index > 0 && { borderTopWidth: 1, borderTopColor: palette.line },
                  pressed && { backgroundColor: withAlpha(palette.ink, 0.08) },
                ]}
              >
                <Text style={[styles.hintTopicText, { color: palette.ink, fontFamily: FONT.sans }]}>
                  {topic}
                </Text>
              </Pressable>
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
  kicker = '主持提议',
  label,
  ctaLabel = '推进',
  readonlyTag = '仅管理员可确认',
  horizontalPad,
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
  readonlyTag?: string;
  horizontalPad: number;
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
        { left: horizontalPad, right: horizontalPad },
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
          <Text
            style={[
              styles.propKicker,
              !isAdmin && { letterSpacing: 1.98 },
              { color: palette.brass, fontFamily: FONT.sans },
            ]}
          >
            {kicker}
          </Text>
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
            <Pressable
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
            </Pressable>
            <Pressable
              testID="proposal-confirm-btn"
              accessibilityRole="button"
              accessibilityLabel={ctaLabel}
              hitSlop={{ top: 2, bottom: 2 }}
              disabled={confirmDisabled}
              onPress={onConfirm}
              style={[
                styles.propCtaBtn,
                {
                  backgroundColor: palette.brass,
                  opacity: confirmDisabled ? 0.55 : 1,
                },
              ]}
            >
              <Text style={[styles.propCtaText, { color: palette.on, fontFamily: FONT.sans }]}>
                {ctaLabel}
              </Text>
            </Pressable>
          </View>
        ) : (
          <View
            style={[
              styles.roTagPill,
              { borderColor: withAlpha(palette.ink, 0.12) },
            ]}
          >
            <Text style={[styles.roTagText, { color: palette.ink3, fontFamily: FONT.sans }]}>
              {readonlyTag}
            </Text>
          </View>
        )}
      </GlassSurface>
    </Animated.View>
  );
}

const MessageRow = React.memo(function MessageRow({
  message,
  isLatestFlow = false,
  isPortrait = false,
  reducedMotion = false,
  motionArmed = true,
  fanSpreadOpen = false,
  audioOverrides,
  onOpenCards,
}: {
  message: PublicMessage;
  isLatestFlow?: boolean;
  isPortrait?: boolean;
  reducedMotion?: boolean;
  motionArmed?: boolean;
  fanSpreadOpen?: boolean;
  audioOverrides?: Readonly<Record<string, { playing?: boolean; fraction?: number }>>;
  onOpenCards: (album: ChatClueAlbum) => void;
}) {
  const palette = useTheme();
  const hostTextStyle = useMemo(
    () => [styles.hostMsgText, { color: palette.ink, fontFamily: FONT.sans }],
    [palette.ink],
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
            { color: isGold ? palette.brass : palette.ink3, fontFamily: FONT.sans },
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

  const hasBlocks = Boolean(message.blocks && message.blocks.length > 0);
  const hideHostMeta =
    (message.blocks?.length === 1 &&
      message.blocks[0]?.kind === 'audio_clip' &&
      Boolean(message.blocks[0].metaLabel)) ||
    (message.blocks?.length === 1 &&
      message.blocks[0]?.kind === 'clue_card' &&
      !message.text?.trim());
  const isHost = message.author === 'Host';
  if (isHost) {
    return (
      <MotionView style={[styles.hostMsgWrap, ...animStyle]}>
        {!hideHostMeta ? (
          <Text style={[styles.msgMeta, { color: palette.brass, fontFamily: FONT.sans }]}>主持人</Text>
        ) : null}
        {hasBlocks ? (
          <ChatMessageBlocks
            blocks={message.blocks!}
            source="chat"
            isHost
            stackGap={isPortrait ? 14 : 12}
            textStyle={hostTextStyle}
            textColor={palette.ink}
            fanSpreadOpen={fanSpreadOpen}
            audioOverrides={audioOverrides}
            onOpenCards={onOpenCards}
          />
        ) : (
          <Text style={hostTextStyle}>
            {renderMarkdownBold(message.text, palette.ink)}
          </Text>
        )}
      </MotionView>
    );
  }

  const isPeer = Boolean(
    message.isPeer ||
      message.speakerSeat !== undefined ||
      (message.author !== 'Player' && message.author !== 'System'),
  );
  if (isPeer) {
    const seatStr = message.speakerSeat !== undefined ? String(message.speakerSeat) : '·';
    const speakerTitle = message.speakerName ?? message.author;
    return (
      <MotionView style={[styles.peerWrap, ...animStyle]}>
        <View
          style={[
            styles.peerAv,
            {
              backgroundColor: withAlpha(palette.brass, 0.16),
              borderColor: withAlpha(palette.brass, 0.45),
            },
          ]}
        >
          <Text style={[styles.peerAvText, { color: palette.brass, fontFamily: FONT.sans }, FONT.tabularNums]}>
            {seatStr}
          </Text>
        </View>
        <View
          style={[
            styles.peerBody,
            {
              backgroundColor: withAlpha(palette.panel, 0.84),
              borderColor: withAlpha(palette.ink, 0.09),
            },
          ]}
        >
          {speakerTitle ? (
            <Text style={[styles.peerMeta, { color: palette.ink3, fontFamily: FONT.sans }]}>
              {speakerTitle}
            </Text>
          ) : null}
          {hasBlocks ? (
            <ChatMessageBlocks
              blocks={message.blocks!}
              source="chat"
              isHost
              textStyle={meTextStyle}
              textColor={palette.ink}
              audioOverrides={audioOverrides}
              onOpenCards={onOpenCards}
            />
          ) : (
            <Text style={meTextStyle}>
              {renderMarkdownBold(message.text, palette.ink)}
            </Text>
          )}
        </View>
      </MotionView>
    );
  }

  const isStandaloneAudio =
    Boolean(message.blocks?.length) &&
    Boolean(message.blocks?.every((b) => b.kind === 'audio_clip'));
  if (isStandaloneAudio) {
    return (
      <MotionView style={[styles.meMsgWrap, ...animStyle]}>
        <ChatMessageBlocks
          blocks={message.blocks!}
          source="chat"
          isHost={false}
          textStyle={meTextStyle}
          textColor={palette.ink}
          audioOverrides={audioOverrides}
          onOpenCards={onOpenCards}
        />
      </MotionView>
    );
  }

  return (
    <MotionView style={[styles.meMsgWrap, ...animStyle]}>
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
                  backgroundColor: withAlpha(palette.ink, 0.09),
                  borderColor: withAlpha(palette.brass, 0.55),
                  shadowColor: palette.brass,
                  shadowOffset: { width: 0, height: 0 },
                  shadowOpacity: 0.25,
                  shadowRadius: 4,
                }
              : {
                  backgroundColor: withAlpha(palette.ink, 0.09),
                  borderColor: withAlpha(palette.ink, 0.07),
                },
        ]}
      >
        {hasBlocks ? (
          <ChatMessageBlocks
            blocks={message.blocks!}
            source="chat"
            isHost={false}
            textStyle={meTextStyle}
            textColor={palette.ink}
            audioOverrides={audioOverrides}
            onOpenCards={onOpenCards}
          />
        ) : (
          <Text style={meTextStyle}>{message.text}</Text>
        )}
        {message.pending ? <PendingWaitTag /> : null}
      </View>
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
  talkScroll: {
    flex: 1,
    marginTop: 92,
    marginBottom: 176,
  },
  talkContent: {
    flexGrow: 1,
    paddingTop: 20,
    gap: 12,
  },
  flowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    width: '100%',
    marginTop: 6,
  },
  flowLine: {
    flex: 1,
    height: 1,
  },
  flowLabel: {
    textAlign: 'center',
    fontSize: 12,
    lineHeight: 19.2,
    letterSpacing: 3.6,
  },
  peerWrap: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    maxWidth: 560,
  },
  peerAv: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    marginTop: 2,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  peerAvText: {
    fontSize: 12,
    fontWeight: '600',
  },
  peerBody: {
    paddingHorizontal: 15,
    paddingVertical: 10,
    borderTopLeftRadius: 4,
    borderTopRightRadius: 18,
    borderBottomLeftRadius: 18,
    borderBottomRightRadius: 18,
    borderWidth: 1,
    flexShrink: 1,
  },
  peerMeta: {
    fontSize: 11,
    lineHeight: 16,
    marginBottom: 4,
    letterSpacing: 0.66,
  },
  hostMsgWrap: {
    width: '100%',
  },
  msgMeta: {
    // 设计稿 `.host small{font-size:12px;letter-spacing:.2em}`（frags/b2tab.html:31），
    // 行高继承 `.host{line-height:1.7}` → 20.4；原文没有下边距。
    fontSize: 12,
    lineHeight: 20.4,
    letterSpacing: 2.4,
  },
  hostMsgText: {
    // 设计稿 `.host{font-size:17px;line-height:1.7}`（frags/b2tab.html:30）→ 17/28.9。
    fontSize: 17,
    lineHeight: 28.9,
  },
  meMsgWrap: {
    width: '100%',
    alignItems: 'flex-end',
  },
  meBubble: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderBottomLeftRadius: 18,
    borderBottomRightRadius: 4,
    borderWidth: 1,
    maxWidth: 470,
  },
  meText: {
    fontSize: 15,
    lineHeight: 24,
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
    gap: 10,
    paddingLeft: 24,
    paddingRight: 12,
    position: 'relative',
  },
  propGlassReadonly: {
    height: 64,
    gap: 12,
    paddingLeft: 22,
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
    paddingHorizontal: 18,
    borderRadius: 999,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  propGhostText: {
    fontSize: 14,
  },
  propCtaBtn: {
    height: 44,
    paddingHorizontal: 22,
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
    paddingVertical: 5,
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
  inputRow: {
    width: '100%',
    maxWidth: 860,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    zIndex: 24,
  },
  fieldGlass: {
    flex: 1,
    height: 56,
    justifyContent: 'center',
  },
  fieldInner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 20,
    paddingRight: 8,
    gap: 8,
  },
  fieldInnerRedesigned: {
    paddingLeft: 22,
    paddingRight: 8,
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
    bottom: 66,
    zIndex: 30,
  },
  moreMenuGlass: {
    padding: 12,
    gap: 10,
  },
  moreMenuActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  moreMenuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
  },
  textInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 15,
    height: 44,
  },
  qpillBtn: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  cmpIconBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  sendDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  retractBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  revealLayer: {
    ...StyleSheet.absoluteFill,
    left: 18,
    right: 18,
    justifyContent: 'center',
  },
  revealText: {
    fontSize: 15,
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
    paddingHorizontal: 14,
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
    paddingHorizontal: 14,
    paddingVertical: 12,
    justifyContent: 'center',
  },
  hintTopicText: {
    fontSize: 15,
    lineHeight: 22,
  },
});
