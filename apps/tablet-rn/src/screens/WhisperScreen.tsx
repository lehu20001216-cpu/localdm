import { ActionPressable } from '../components/ActionPressable';
import { toggleButtonA11y } from '../components/webAria';
import * as Crypto from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import { IOSOutputFormat, RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { File } from 'expo-file-system';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  FlatList,
  Keyboard,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { AppIcon } from '../components/AppIcon';
import { BackToLatest, useChatFollow, type ChatListProps } from '../components/ChatFollow';
import { useKeyboardInset } from '../components/useKeyboardInset';
import { ChatMessageBlocks, HostClueText, type ChatClueAlbum } from '../components/ChatMessageBlocks';
import {
  ClueAttachButton,
  ClueAttachmentTray,
  ClueComposerChips,
  MAX_ATTACHED_CARDS,
} from '../components/ClueAttachmentControl';
import { AvatarPicker } from '../components/AvatarPicker';
import { ChatAvatar } from '../components/ChatAvatar';
import { FullscreenCardViewer } from '../components/FullscreenCardViewer';
import { GlassSurface } from '../components/GlassSurface';
import { renderMarkdownBold } from '../components/markdownText';
import { useAndroidBack } from '../components/androidSystemUi';
import { useAppState } from '../data/AppStateContext';
import { useAppSelector } from '../data/useAppSelector';
import { defaultAppleSpeechController } from '../data/appleSpeechStrategy';
import { useAndroidPcmRecorder } from '../data/useAndroidPcmRecorder';
import type { TabletApi } from '../data/api';
import {
  type AvatarChoice,
  type AvatarTarget,
  type ResolvedAvatar,
  computeWhisperShowHeaders,
  resolveHostAvatar,
  resolveMyAvatar,
  shouldUseSeatPhotos,
} from '../data/chatAvatar';
import type { ClueCard, PrivateMessage, Role } from '../data/models';
import { captureTaskIdentity, isTaskIdentityCurrent } from '../data/taskIdentity';
import { isNativeAppleSpeechAvailable } from '../data/nativeBridge';
import { useTheme } from '../theme/ThemeContext';
import { hitArea } from '../theme/touch';
import { LEADING, SPACE, TYPE_SCALE, alpha, dur } from '../theme/design';
import { FONT, MOTION, SHAPE } from '../theme/tokens';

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

const WHISPER_PCM_PRESET = {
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

const WHISPER_STOP_TIMEOUT_MS = 5000;

async function stopWhisperRecorderWithTimeout(stopPromise: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    await Promise.race([
      stopPromise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('录音停止超时')), WHISPER_STOP_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function makeRequestId(): string {
  if (typeof Crypto?.randomUUID === 'function') {
    return Crypto.randomUUID();
  }
  return `w-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

const whisperKeyExtractor = (item: PrivateMessage) => String(item.sequence);

/**
 * 独立私聊页：视觉与公开对话页保持一致（居中流式消息、悬浮玻璃输入栏），
 * 仅当前角色与主持人可见，不进入公屏与电脑播音。
 */
export function WhisperScreen({
  renderChat,
  draftState: sharedDraftState,
  onDraftStateChange: onSharedDraftStateChange,
  initialDraftState,
  onDraftPersist,
}: {
  renderChat?: (binding: import('./ChatPort').WhisperBinding) => React.ReactElement;
  draftState?: WhisperDraftState;
  onDraftStateChange?: React.Dispatch<React.SetStateAction<WhisperDraftState>>;
  initialDraftState?: WhisperDraftState;
  onDraftPersist?: (next: WhisperDraftState) => void;
} = {}) {
  const app = useAppState();
  const palette = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const topPad = insets.top > 0 ? insets.top : 24;
  const whisperPortrait = height > width;
  const horizontalPad = width < 560 ? SPACE[4] : Math.max(SPACE[8], (width - (whisperPortrait ? 744 : 880)) / 2);

  const { listProps, readingHistory, toLatest } = useChatFollow(
    `${app.sessionId}|${app.generation}|${app.myRoleId}`,
    app.streamingWhisper != null, 'whisper',
  );
  const [viewerState, setViewerState] = useState<ChatClueAlbum | null>(null);
  const [failedWhisper, setFailedWhisper] = useState<FailedWhisperItem | null>(null);
  const [composerHeight, setComposerHeight] = useState(0);
  const keyboardInset = useKeyboardInset();
  const [androidKeyboardVisible, setAndroidKeyboardVisible] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', () => setAndroidKeyboardVisible(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setAndroidKeyboardVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const baseComposerBottom = Math.max(104, insets.bottom + 104);
  const reportComposerLayout = useCallback((event: LayoutChangeEvent) => {
    setComposerHeight((height) => height === event.nativeEvent.layout.height ? height : event.nativeEvent.layout.height);
  }, []);
  const listBottomObstruction = composerHeight + baseComposerBottom;
  const latestStyle = useAnimatedStyle(() => ({
    bottom: composerHeight + 8 + (androidKeyboardVisible
      ? Math.max(insets.bottom, keyboardInset.value || 12)
      : keyboardInset.value > 0 ? Math.max(insets.bottom, keyboardInset.value) : baseComposerBottom),
  }));

  const availableCards = useMemo(
    () => (app.catalog.cards ?? []).filter((c) => c.isAvailable),
    [app.catalog.cards],
  );

  const setCardViewerOpenRef = useRef(app.setCardViewerOpen);
  setCardViewerOpenRef.current = app.setCardViewerOpen;
  const isViewerOpen = viewerState !== null;
  useEffect(() => {
    setCardViewerOpenRef.current?.(isViewerOpen);
  }, [isViewerOpen]);
  useEffect(() => () => {
    setCardViewerOpenRef.current?.(false);
  }, []);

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
    return () => { retryOwner.current = null; };
  }, [app]);

  const handleRetryFailed = useCallback(async () => {
    if (!failedWhisper || !app.online || app.pendingWhisper) return;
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

  const handleInspectComposerCard = useCallback((card: ClueCard) => {
    setViewerState({
      cards: [card],
      initialSides: new Map([[card.cardId, 'front']]),
    });
  }, []);

  const [avatarTarget, setAvatarTarget] = useState<AvatarTarget | null>(null);
  const openMeAvatar = useCallback(() => {
    app.clearAvatarError?.();
    setAvatarTarget('me');
  }, [app]);
  const openHostAvatar = useCallback(() => {
    app.clearAvatarError?.();
    setAvatarTarget('host');
  }, [app]);
  const closeAvatarPicker = useCallback(() => {
    app.clearAvatarError?.();
    setAvatarTarget(null);
  }, [app]);

  const composer = (
    <WhisperComposer
        renderInput={renderChat ? input => renderChat({
          composer: input, available: availableCards, failed: failedWhisper,
          retry: () => { void handleRetryFailed(); },
        }) : undefined}
        app={app}
        availableCards={availableCards}
        privacyInset={horizontalPad}
        keyboardInset={keyboardInset}
        safeBottom={insets.bottom}
        baseComposerBottom={baseComposerBottom}
        androidKeyboardVisible={androidKeyboardVisible}
        onLayout={reportComposerLayout}
        sharedDraftState={sharedDraftState}
        onSharedDraftStateChange={onSharedDraftStateChange}
        initialDraftState={initialDraftState}
        onDraftPersist={onDraftPersist}
        onScrolledAfterSend={toLatest}
        onInspectCard={handleInspectComposerCard}
        onWhisperStarted={() => setFailedWhisper(null)}
        onWhisperFailed={setFailedWhisper}
      />
  );
  if (renderChat) return composer;

  // 私密提示与对话、输入栏共用同一列，避开顶部的座位与环节控件。
  const privacyTop = topPad + (whisperPortrait ? SHAPE.rail + SPACE[2] : SHAPE.rail);

  return (
    <View style={styles.root}>
      {/* 私聊顶栏：细线锁徽章「私聊 · 主持人」+「仅你可见」 */}
      <View
        style={[
          styles.privacyHeader,
          { marginTop: privacyTop, marginHorizontal: horizontalPad },
        ]}
      >
        <View style={[styles.privacyRule, { backgroundColor: alpha(palette.brass, 0.26) }]} />
        <View
          style={[
            styles.privacyBadge,
            { borderColor: alpha(palette.brass, 0.42), backgroundColor: alpha(palette.brass, 0.08) },
          ]}
        >
          <AppIcon name="seal" size={13} color={palette.brass} />
          <Text style={[styles.privacyBadgeText, { color: palette.brass }]}>私聊 · 主持人</Text>
        </View>
        <Text style={[styles.privacyText, { color: palette.ink2 }]}>仅你可见</Text>
        <View style={[styles.privacyRule, { backgroundColor: alpha(palette.brass, 0.26) }]} />
      </View>

      {/* 居中流式私聊消息（独立记忆化组件，输入打字 0 重渲染） */}
      <WhisperMessageList
        messages={app.whisperMessages}
        pendingWhisper={app.pendingWhisper ?? null}
        streamingWhisper={app.streamingWhisper ?? null}
        failedWhisper={failedWhisper}
        onRetryFailed={handleRetryFailed}
        horizontalPad={horizontalPad}
        whisperPortrait={whisperPortrait}
        bottomObstruction={listBottomObstruction}
        keyboardInset={keyboardInset}
        baseComposerBottom={baseComposerBottom}
        safeBottom={insets.bottom}
        listProps={listProps}
        onOpenCards={setViewerState}
        roles={app.catalog.roles}
        mine={app.catalog.mine ?? app.myRoleId}
        meChoice={app.effectiveMeAvatar ?? { kind: 'default' }}
        hostChoice={app.effectiveHostAvatar ?? { kind: 'default' }}
        api={app.api}
        onPressMeAvatar={openMeAvatar}
        onPressHostAvatar={openHostAvatar}
      />

      {readingHistory ? (
        <Animated.View style={[styles.latestWrap, latestStyle]}>
          <BackToLatest onPress={toLatest} />
        </Animated.View>
      ) : null}

      {/* 底部悬浮玻璃输入栏（独立草稿状态，不触发消息流或 Shell 重渲染） */}
      {composer}

      {viewerState ? (
        <FullscreenCardViewer
          cards={viewerState.cards}
          initialSides={viewerState.initialSides}
          onClose={() => setViewerState(null)}
          onJumpToCard={(cardId) => {
            setViewerState(null);
            app.jumpToCard(cardId);
          }}
          onCardViewed={(cardId) => {
            void app.inspectCard(cardId, 'whisper');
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

const WhisperMessageList = React.memo(function WhisperMessageList({
  messages,
  pendingWhisper,
  streamingWhisper,
  failedWhisper,
  onRetryFailed,
  horizontalPad,
  whisperPortrait,
  bottomObstruction,
  keyboardInset,
  baseComposerBottom,
  safeBottom,
  listProps,
  onOpenCards,
  roles,
  mine,
  meChoice,
  hostChoice,
  api,
  onPressMeAvatar,
  onPressHostAvatar,
}: {
  messages: readonly PrivateMessage[];
  pendingWhisper: { requestId: string; text: string; attachedCardIds: string[]; createdAt: Date } | null;
  streamingWhisper: { requestId: string; text: string } | null;
  failedWhisper: FailedWhisperItem | null;
  onRetryFailed: () => void;
  horizontalPad: number;
  whisperPortrait: boolean;
  bottomObstruction: number;
  keyboardInset: SharedValue<number>;
  baseComposerBottom: number;
  safeBottom: number;
  listProps: ChatListProps;
  onOpenCards: (album: ChatClueAlbum) => void;
  roles: readonly Role[];
  mine: string | null;
  meChoice: AvatarChoice;
  hostChoice: AvatarChoice;
  api?: TabletApi | null;
  onPressMeAvatar?: () => void;
  onPressHostAvatar?: () => void;
}) {
  const palette = useTheme();
  const hasMessages = messages.length > 0 || Boolean(pendingWhisper) || Boolean(failedWhisper);
  const keyboardFooterStyle = useAnimatedStyle(() => ({
    height: Math.max(0, Math.max(safeBottom, keyboardInset.value) - baseComposerBottom),
  }));
  const contentStyle = useMemo(
    () => [
      styles.whisperContent,
      {
        paddingHorizontal: horizontalPad,
        paddingBottom: bottomObstruction + SPACE[6],
        gap: whisperPortrait ? SPACE[6] : SPACE[5],
        justifyContent: (hasMessages ? 'flex-end' : 'center') as 'flex-end' | 'center',
      },
    ],
    [bottomObstruction, hasMessages, horizontalPad, whisperPortrait],
  );

  const useSeatPhotos = useMemo(() => shouldUseSeatPhotos(roles), [roles]);
  const myRole = useMemo(
    () => (mine ? roles.find((r) => r.roleId === mine) : undefined),
    [mine, roles],
  );
  const meAvatar = useMemo(
    () => resolveMyAvatar(meChoice, myRole, roles, useSeatPhotos),
    [meChoice, myRole, roles, useSeatPhotos],
  );
  const hostAvatar = useMemo(
    () => resolveHostAvatar(hostChoice, roles, useSeatPhotos),
    [hostChoice, roles, useSeatPhotos],
  );
  const showHeaders = useMemo(() => computeWhisperShowHeaders(messages), [messages]);
  const indexedMessages = useMemo(
    () => messages.map((message, index) => ({
      message,
      showHeader: showHeaders[index] ?? true,
      featured: index === messages.length - 1 && message.role === 'assistant' && !pendingWhisper,
    })),
    [messages, pendingWhisper, showHeaders],
  );
  const lastMessageIsUser = messages.length > 0 && messages[messages.length - 1]?.role === 'user';

  const renderItem = useCallback(
    ({ item }: { item: { message: PrivateMessage; showHeader: boolean; featured: boolean } }) => (
      <WhisperMessageRow
        message={item.message}
        showHeader={item.showHeader}
        featured={item.featured}
        meAvatar={meAvatar}
        hostAvatar={hostAvatar}
        api={api}
        onPressMeAvatar={onPressMeAvatar}
        onPressHostAvatar={onPressHostAvatar}
        onOpenCards={onOpenCards}
      />
    ),
    [api, hostAvatar, meAvatar, onOpenCards, onPressHostAvatar, onPressMeAvatar],
  );

  const pendingFooter = useMemo(() => {
    const showStreaming =
      pendingWhisper &&
      streamingWhisper &&
      streamingWhisper.requestId === pendingWhisper.requestId &&
      streamingWhisper.text.trim().length > 0;
    const footerMeAvatarSlot = !lastMessageIsUser ? (
      <ChatAvatar
        avatar={meAvatar}
        size={SHAPE.androidTouch}
        api={api}
        onPress={onPressMeAvatar}
        accessibilityLabel="更换我的头像"
        testID="whisper-me-avatar"
      />
    ) : (
      <View style={styles.avatarSpacer} />
    );
    return (
      <>
        {pendingWhisper ? (
          <View style={styles.pendingGroup}>
            <View testID="whisper-pending-bubble" style={styles.meRow}>
              <View
                style={[
                  styles.meBubble,
                  {
                    backgroundColor: alpha(palette.ink, 0.06),
                    borderColor: alpha(palette.brass, 0.38),
                    borderStyle: 'dashed',
                  },
                ]}
              >
                <Text style={[styles.meText, { color: palette.ink }]}>{pendingWhisper.text}</Text>
              </View>
              {footerMeAvatarSlot}
            </View>
            <View style={styles.hostMsgWrap}>
              <ChatAvatar
                avatar={hostAvatar}
                size={SHAPE.androidTouch}
                api={api}
                onPress={onPressHostAvatar}
                accessibilityLabel="更换主持人头像"
                testID="whisper-host-avatar"
              />
              <View style={styles.hostColumn}>
                <Text style={[styles.msgMeta, { color: palette.brass }]}>主持人</Text>
                {showStreaming ? (
                  <Text testID="whisper-streaming-preview" style={[styles.hostMsgText, styles.hostLead, { color: palette.ink }]}>
                    {renderMarkdownBold(streamingWhisper.text, palette.ink)}
                  </Text>
                ) : (
                  <Text testID="whisper-waiting-status" style={[styles.waitingStatusText, { color: palette.ink2 }]}>
                    正在回应…
                  </Text>
                )}
              </View>
            </View>
          </View>
        ) : null}
        {failedWhisper && !pendingWhisper ? (
          <View style={styles.meRow}>
            <ActionPressable
              testID="whisper-failed-bubble"
              accessibilityRole="button"
              accessibilityLabel={`发送失败：${failedWhisper.error}，点击重发`}
              onPress={onRetryFailed}
              style={[
                styles.meBubble,
                {
                  backgroundColor: alpha(palette.warn, 0.1),
                  borderColor: alpha(palette.warn, 0.5),
                },
              ]}
            >
              <Text style={[styles.meText, { color: palette.ink }]}>{failedWhisper.text}</Text>
              <Text style={[styles.failedRetryHint, { color: palette.warn }]}>
                {failedWhisper.error} · 点击重发
              </Text>
            </ActionPressable>
            {footerMeAvatarSlot}
          </View>
        ) : null}
        <Animated.View style={keyboardFooterStyle} />
      </>
    );
  }, [
    api,
    failedWhisper,
    hostAvatar,
    keyboardFooterStyle,
    lastMessageIsUser,
    meAvatar,
    onPressHostAvatar,
    onPressMeAvatar,
    onRetryFailed,
    palette.brass,
    palette.ink,
    palette.ink2,
    palette.warn,
    pendingWhisper,
    streamingWhisper,
  ]);

  const hasFlatList =
    typeof FlatList === 'function' || (typeof FlatList === 'object' && FlatList !== null);

  if (hasFlatList) {
    return (
      <FlatList
        {...listProps}
        data={indexedMessages}
        keyExtractor={(item) => whisperKeyExtractor(item.message)}
        renderItem={renderItem}
        style={styles.whisperScroll}
        contentContainerStyle={contentStyle}
        initialNumToRender={40}
        maxToRenderPerBatch={16}
        windowSize={11}
        removeClippedSubviews={Platform.OS !== 'web'}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
        ListFooterComponent={pendingFooter}
      />
    );
  }

  return (
    <ScrollView
      {...listProps}
      style={styles.whisperScroll}
      contentContainerStyle={contentStyle}
      scrollEventThrottle={16}
      keyboardShouldPersistTaps="handled"
    >
      {indexedMessages.map((item) => (
        <WhisperMessageRow
          key={item.message.sequence}
          message={item.message}
          showHeader={item.showHeader}
          featured={item.featured}
          meAvatar={meAvatar}
          hostAvatar={hostAvatar}
          api={api}
          onPressMeAvatar={onPressMeAvatar}
          onPressHostAvatar={onPressHostAvatar}
          onOpenCards={onOpenCards}
        />
      ))}
      {pendingFooter}
    </ScrollView>
  );
});

const WhisperComposer = React.memo(function WhisperComposer({
  renderInput,
  app,
  availableCards,
  privacyInset,
  keyboardInset,
  safeBottom,
  baseComposerBottom,
  androidKeyboardVisible,
  onLayout,
  sharedDraftState,
  onSharedDraftStateChange,
  initialDraftState,
  onDraftPersist,
  onScrolledAfterSend,
  onInspectCard,
  onWhisperStarted,
  onWhisperFailed,
}: {
  app: ReturnType<typeof useAppState>;
  availableCards: readonly ClueCard[];
  privacyInset: number;
  keyboardInset: SharedValue<number>;
  safeBottom: number;
  baseComposerBottom: number;
  androidKeyboardVisible: boolean;
  onLayout: (event: LayoutChangeEvent) => void;
  sharedDraftState?: WhisperDraftState;
  onSharedDraftStateChange?: React.Dispatch<React.SetStateAction<WhisperDraftState>>;
  initialDraftState?: WhisperDraftState;
  onDraftPersist?: (next: WhisperDraftState) => void;
  onScrolledAfterSend: () => void;
  onInspectCard: (card: ClueCard) => void;
  onWhisperStarted?: () => void;
  onWhisperFailed?: (item: FailedWhisperItem) => void;
  renderInput?: (input: import('./ChatPort').WhisperInput) => React.ReactElement;
}) {
  const palette = useTheme();
  const online = useAppSelector((s) => s.online);
  const myRoleId = useAppSelector((s) => s.myRoleId);
  const sessionId = useAppSelector((s) => s.sessionId);
  const generation = useAppSelector((s) => s.generation);
  const taskIdentityEpoch = useAppSelector((s) => s.taskIdentityEpoch);
  const api = useAppSelector((s) => s.api);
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

  const inputLiftStyle = useAnimatedStyle(() => {
    const k = keyboardInset.value;
    const bottom = androidKeyboardVisible
      ? Math.max(safeBottom, k > 0 ? k : 12)
      : k > 0
        ? Math.max(safeBottom, k)
        : baseComposerBottom;
    return { bottom };
  });

  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerDraftIds, setPickerDraftIds] = useState<string[]>([]);
  const [voiceMode, setVoiceMode] = useState<'idle' | 'preparing' | 'recording' | 'transcribing'>('idle');
  const [secs, setSecs] = useState(0);
  const mountedRef = useRef(true);
  const voiceModeRef = useRef(voiceMode);
  voiceModeRef.current = voiceMode;
  const recordingIdentityRef = useRef<ReturnType<typeof captureTaskIdentity>>(null);
  const expoRecorder = useAudioRecorder(WHISPER_PCM_PRESET);
  const androidRecorder = useAndroidPcmRecorder();
  const recorder = androidRecorder ?? expoRecorder;
  const recorderRef = useRef(recorder);
  recorderRef.current = recorder;
  const voiceLimitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const updateVoiceMode = (next: typeof voiceMode) => {
    voiceModeRef.current = next;
    if (mountedRef.current) setVoiceMode(next);
  };

  useEffect(() => () => {
    mountedRef.current = false;
    if (voiceLimitTimerRef.current) clearTimeout(voiceLimitTimerRef.current);
    const active = recorderRef.current;
    if (voiceModeRef.current === 'recording' || voiceModeRef.current === 'preparing') {
      void stopWhisperRecorderWithTimeout(active.stop()).then(() => {
        if (active.uri) {
          try { new File(active.uri).delete(); } catch { /* 临时录音只在当前页使用。 */ }
        }
      }).catch(() => {}).finally(() => { void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false }).catch(() => {}); });
    }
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
      setPickerOpen(false);
      setPickerDraftIds([]);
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
  const canAttachCard = Boolean(myRoleId) && availableCards.length > 0;
  const selectedCards = useMemo(() => {
    const byId = new Map(availableCards.map((c) => [c.cardId, c]));
    return attachedCardIds
      .map((id) => byId.get(id))
      .filter((c): c is ClueCard => Boolean(c));
  }, [attachedCardIds, availableCards]);

  useAndroidBack(50, pickerOpen, () => {
    setPickerOpen(false);
    return true;
  });

  const updateDraft = useCallback(
    (text: string) => {
      setDraftState(({ voiceInsertion: _old, ...previous }) => ({ ...previous, text }));
    },
    [setDraftState],
  );

  const handleStartVoice = async () => {
    if (Platform.OS === 'web') {
      setError('浏览器暂不支持私聊录音，请直接输入文字');
      return;
    }
    if (voiceModeRef.current !== 'idle') return;
    if (hostBusy && !hostSpeaking) {
      setError('主持人正在回应，请稍后再试');
      return;
    }
    if (hostSpeaking) {
      app.stopSpeaking();
    }
    const identity = captureTaskIdentity(app);
    if (!identity || !identity.sessionId || identity.generation === null || !identity.roleId) {
      setError('连上主持电脑并认领角色后可使用私聊语音输入');
      return;
    }
    recordingIdentityRef.current = identity;
    const isCurrent = () => mountedRef.current && recordingIdentityRef.current === identity && isTaskIdentityCurrent(app, identity);
    updateVoiceMode('preparing');
    setError(null);
    try {
      const { granted } = await requestRecordingPermissionsAsync();
      if (!granted || !isCurrent()) {
        if (!granted && isCurrent()) setError('请允许使用麦克风');
        recordingIdentityRef.current = null;
        updateVoiceMode('idle');
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      if (!isCurrent()) {
        recordingIdentityRef.current = null;
        updateVoiceMode('idle');
        void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false }).catch(() => {});
        return;
      }
      if (Platform.OS === 'android' && !androidRecorder) throw new Error('安卓 PCM 录音模块不可用');
      await recorder.prepareToRecordAsync();
      if (!isCurrent()) {
        try {
          await stopWhisperRecorderWithTimeout(recorder.stop());
        } catch {
          // ignore
        }
        if (recorder.uri) {
          try { new File(recorder.uri).delete(); } catch { /* ignore */ }
        }
        recordingIdentityRef.current = null;
        updateVoiceMode('idle');
        return;
      }
      recorder.record();
      updateVoiceMode('recording');
      voiceLimitTimerRef.current = setTimeout(() => { void handleStopVoice(); }, 60_000);
    } catch (error) {
      if (isCurrent()) setError(`录音失败：${String(error)}`);
      recordingIdentityRef.current = null;
      updateVoiceMode('idle');
      void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false }).catch(() => {});
    }
  };

  const handleStopVoice = async () => {
    if (voiceModeRef.current === 'preparing') {
      await handleCancelVoice();
      return;
    }
    if (voiceModeRef.current !== 'recording') return;
    if (voiceLimitTimerRef.current) clearTimeout(voiceLimitTimerRef.current);
    voiceLimitTimerRef.current = null;
    const identity = recordingIdentityRef.current;
    if (!identity) return;
    const isCurrent = () => mountedRef.current && recordingIdentityRef.current === identity && isTaskIdentityCurrent(app, identity);
    updateVoiceMode('transcribing');
    try {
      await stopWhisperRecorderWithTimeout(recorder.stop());
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false }).catch(() => {});
      const uri = recorder.uri;
      if (!uri) throw new Error('未录到声音，请重新录音');
      const file = new File(uri);
      try {
        const wav = await file.bytes();
        if (!isCurrent()) return;
        const isWav = wav.length > 44 && String.fromCharCode(...wav.subarray(0, 4)) === 'RIFF' &&
          String.fromCharCode(...wav.subarray(8, 12)) === 'WAVE';
        if (Platform.OS === 'ios' && !isWav) throw new Error('没有收到有效的 WAV 录音，请重新录音');
        let transcriptionError: string | null = null;
        const result = await defaultAppleSpeechController.transcribeWithFallback({
          fileUri: uri,
          wavBytes: wav,
          isCurrent,
          fallbackToServer: async () => {
            const response = await identity.api.transcribeWhisperAudio(wav, isWav ? 'audio/wav' : undefined);
            if (!isCurrent()) return null;
            if (response.status !== 200) {
              transcriptionError = response.status === 429 ? '语音识别队列繁忙，请稍后重新录音' :
                response.status === 408 ? '语音识别等待超时，请重试' :
                  response.status === 503 ? '电脑语音模型未就绪，请检查主持端语音设置' :
                    response.status === 403 ? '请先认领角色，再使用私聊语音' : `识别失败（${response.status}），请重试`;
              return null;
            }
            const payload: unknown = JSON.parse(await response.text());
            const text = typeof payload === 'object' && payload !== null && 'text' in payload && typeof payload.text === 'string'
              ? payload.text.trim() : '';
            return text ? { text, serverRecordingSaved: false } : null;
          },
        });
        if (!isCurrent()) return;
        if (!result) {
          setError(transcriptionError ?? '未识别到有效语音，请重试');
          return;
        }
        const before = draftRef.current;
        const separator = /[A-Za-z0-9]$/.test(before) && /^[A-Za-z0-9]/.test(result.text) ? ' ' : '';
        const after = (before + separator + result.text).slice(0, 300);
        if (after === before) {
          setError(before.length >= 300 ? '输入框已满，先编辑或发送当前内容' : '未识别到有效语音');
          return;
        }
        draftRef.current = after;
        setDraftState((previous) => ({ ...previous, text: after, voiceInsertion: { before, after } }));
      } finally {
        try { file.delete(); } catch { /* 临时录音只在当前页使用。 */ }
      }
    } catch (error) {
      if (isCurrent()) setError(`语音识别失败：${String(error)}`);
    } finally {
      recordingIdentityRef.current = null;
      updateVoiceMode('idle');
    }
  };

  const handleCancelVoice = async () => {
    if (voiceModeRef.current !== 'recording' && voiceModeRef.current !== 'preparing') return;
    if (voiceLimitTimerRef.current) clearTimeout(voiceLimitTimerRef.current);
    voiceLimitTimerRef.current = null;
    recordingIdentityRef.current = null;
    updateVoiceMode('idle');
    try {
      await stopWhisperRecorderWithTimeout(recorder.stop());
      if (recorder.uri) {
        try { new File(recorder.uri).delete(); } catch { /* ignore */ }
      }
    } catch { /* 取消录音时尽力清理临时文件。 */ }
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false }).catch(() => {});
  };

  useEffect(() => {
    if (Platform.OS === 'ios' && isNativeAppleSpeechAvailable()) void defaultAppleSpeechController.warmUp();
  }, []);

  useEffect(() => {
    if (typeof AppState?.addEventListener !== 'function') return;
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'background' && (voiceModeRef.current === 'preparing' || voiceModeRef.current === 'recording')) {
        void handleCancelVoice();
      }
    });
    return () => {
      sub?.remove?.();
    };
  }, []);

  useEffect(() => {
    if (voiceMode !== 'preparing' && voiceMode !== 'recording') {
      setSecs(0);
      return;
    }
    const t0 = Date.now();
    const id = setInterval(() => {
      const s = Math.floor((Date.now() - t0) / 1000);
      setSecs(s);
      if (s >= 60 && voiceModeRef.current === 'recording') {
        clearInterval(id);
        void handleStopVoice();
      }
    }, 250);
    return () => clearInterval(id);
  }, [voiceMode]);

  useEffect(() => {
    const identity = recordingIdentityRef.current;
    if (identity && voiceModeRef.current !== 'transcribing' && !isTaskIdentityCurrent(app, identity)) {
      void handleCancelVoice();
    }
  }, [app, api, generation, myRoleId, sessionId, taskIdentityEpoch]);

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

  const handleToggleDraftCard = useCallback((cardId: string) => {
    setPickerDraftIds((prev) => {
      if (prev.includes(cardId)) return prev.filter((id) => id !== cardId);
      if (prev.length >= MAX_ATTACHED_CARDS) {
        setError(`一次最多附带 ${MAX_ATTACHED_CARDS} 张线索卡`);
        return prev;
      }
      return [...prev, cardId];
    });
  }, []);

  const handleConfirmCards = useCallback(
    (cardIds: string[]) => {
      setPickerOpen(false);
      setPickerDraftIds([]);
      updateAttachedCardIds(cardIds);
    },
    [updateAttachedCardIds],
  );

  const isPendingReply = Boolean(pendingWhisper) || (sending && (!sawPendingForRequestRef.current || Boolean(app.pendingWhisper)));

  const handleSend = async () => {
    const trimmed = draft.trim();
    if (!trimmed || !online || isPendingReply || voiceMode !== 'idle') return;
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
    setPickerOpen(false);
    setPickerDraftIds([]);
    onScrolledAfterSend();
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

  const availableWidth = useWindowDimensions().width - 2 * privacyInset;
  if (renderInput) {
    const insertion = draftState.voiceInsertion;
    const canUndoVoice = voiceMode === 'idle' && !!insertion && draft === insertion.after;
    return renderInput({
      draft, attachedCardIds: selectedCards.map(card => card.cardId),
      onDraftChange: text => { updateDraft(text); if (error) setError(null); },
      onAttachCardsChange: handleConfirmCards,
      pendingReply: isPendingReply,
      inputLocked: !myRoleId || voiceMode !== 'idle' || app.readerAuthorizationPending,
      onSend: () => { if (!app.pendingWhisper && !app.readerAuthorizationPending) void handleSend(); },
      onOfflineSend: () => setError('离线，草稿已保留，联网后请手动发送'),
      tip: error, onDismissTip: () => setError(null),
      voiceState: voiceMode === 'preparing' ? 'recording' : voiceMode, voiceSeconds: secs,
      onMicPress: () => {
        if (voiceModeRef.current === 'idle') void handleStartVoice();
        else if (voiceModeRef.current === 'preparing' || voiceModeRef.current === 'recording') void handleStopVoice();
      },
      canUndoVoice,
      onUndoVoice: () => {
        if (!insertion || !canUndoVoice || draftRef.current !== insertion.after) return;
        draftRef.current = insertion.before;
        updateDraft(insertion.before);
      },
    });
  }

  const dockCards = selectedCards.length > 1 || availableWidth < 560;
  const chips = selectedCards.length > 0 ? (
    <View style={styles.chipStrip}>
      <ClueComposerChips
        cards={selectedCards}
        onRemoveCard={(cardId) =>
          updateAttachedCardIds(attachedCardIds.filter((id) => id !== cardId))
        }
        onInspectCard={onInspectCard}
      />
    </View>
  ) : null;
  const canSend = online && !isPendingReply && voiceMode === 'idle' && draft.trim().length > 0;

  return (
    <Animated.View onLayout={onLayout} style={[styles.inputWrap, inputLiftStyle, { left: privacyInset, right: privacyInset }]}>
      {!online ? (
        <Text accessibilityRole="status" style={[styles.offlineHint, { color: palette.ink2 }]}>
          当前离线，草稿已保留，联网后请手动发送
        </Text>
      ) : null}
      {error ? (
        <View style={[styles.errorPill, { backgroundColor: palette.panel, borderColor: palette.line }]}>
          <Text style={[styles.errorText, { color: palette.warn }]}>{error}</Text>
        </View>
      ) : null}

      {canAttachCard ? (
        <ClueAttachmentTray
          cards={availableCards}
          selectedCardIds={selectedCards.map((c) => c.cardId)}
          draftCardIds={pickerDraftIds}
          pickerOpen={pickerOpen}
          maxSelection={MAX_ATTACHED_CARDS}
          onToggleDraftCard={handleToggleDraftCard}
          onSelectionLimitReached={(max) => setError(`一次最多附带 ${max} 张线索卡`)}
          onConfirmCards={handleConfirmCards}
          onSelectCard={(cardId) => updateAttachedCardIds([cardId])}
          onClosePicker={() => setPickerOpen(false)}
        />
      ) : null}

      {dockCards && chips ? <View style={styles.attachmentRow}>{chips}</View> : null}
      <View style={styles.inputRow}>
        <GlassSurface borderRadius={SHAPE.capsule} style={styles.fieldGlass}>
          <View style={styles.fieldInner}>
            {dockCards ? null : chips}
            <TextInput
              accessibilityLabel="输入私聊内容"
              value={draft}
              onChangeText={(text) => {
                updateDraft(text);
                if (error) setError(null);
              }}
              editable={voiceMode === 'idle'}
              maxLength={300}
              placeholder={
                voiceMode === 'preparing' || voiceMode === 'recording'
                  ? '正在听… 再点一下结束'
                  : voiceMode === 'transcribing'
                    ? '正在识别语音…'
                    : isPendingReply
                      ? '正在等待私聊回复，可先起草…'
                      : selectedCards.length > 0
                        ? '补充说明…'
                        : '只对主持人说…'
              }
              placeholderTextColor={palette.ink3}
              returnKeyType="send"
              onSubmitEditing={() => void handleSend()}
              style={[styles.textInput, !dockCards && chips ? styles.draftReserve : null, { color: palette.ink }]}
            />
            {canAttachCard ? (
              <ClueAttachButton
                active={pickerOpen || selectedCards.length > 0}
                disabled={isPendingReply}
                onPress={() => {
                  setPickerOpen((v) => {
                    const next = !v;
                    if (next) setPickerDraftIds(attachedCardIds);
                    return next;
                  });
                }}
              />
            ) : null}
            {voiceMode === 'preparing' || voiceMode === 'recording' ? (
              <Text style={{ color: palette.warn, fontSize: TYPE_SCALE.caption, fontVariant: ['tabular-nums'] }}>{secs}s</Text>
            ) : null}
            <ActionPressable
              testID="whisper-mic-btn"
              {...toggleButtonA11y(voiceMode === 'preparing' || voiceMode === 'recording', {
                disabled: voiceMode === 'transcribing' || (voiceMode === 'idle' && hostBusy && !hostSpeaking),
                busy: voiceMode === 'transcribing',
              })}
              accessibilityLabel={voiceMode === 'preparing' || voiceMode === 'recording' ? '结束录音' : '开始私聊语音输入'}
              disabled={voiceMode === 'transcribing'}
              hitSlop={6}
              onPress={() => {
                if (voiceMode === 'idle') void handleStartVoice();
                else if (voiceMode === 'preparing' || voiceMode === 'recording') void handleStopVoice();
              }}
              style={[
                styles.circleBtn,
                {
                  backgroundColor:
                    voiceMode === 'preparing' || voiceMode === 'recording' ? palette.warn : alpha(palette.ink, 0.1),
                  opacity: voiceMode === 'transcribing' || (voiceMode === 'idle' && hostBusy && !hostSpeaking) ? 0.45 : 1,
                },
              ]}
            >
              <AppIcon
                name={voiceMode === 'preparing' || voiceMode === 'recording' ? 'stop' : 'mic'}
                size={20}
                color={voiceMode === 'preparing' || voiceMode === 'recording' ? palette.on : palette.ink2}
              />
            </ActionPressable>
            {draft.trim().length > 0 ? (
              <ActionPressable
                accessibilityRole="button"
                accessibilityLabel="发送私聊"
                hitSlop={hitArea(40, { top: 4, bottom: 4, left: 2, right: 2 })}
                disabled={!canSend}
                onPress={() => void handleSend()}
                style={[
                  styles.circleBtn,
                  {
                    backgroundColor: canSend ? palette.brass : alpha(palette.ink, 0.14),
                    opacity: canSend ? 1 : 0.45,
                  },
                ]}
              >
                <AppIcon name="send" size={20} color={canSend ? palette.on : palette.ink3} />
              </ActionPressable>
            ) : null}
          </View>
        </GlassSurface>
      </View>
    </Animated.View>
  );
});

const WhisperMessageRow = React.memo(function WhisperMessageRow({
  message,
  showHeader = true,
  featured = false,
  meAvatar,
  hostAvatar,
  api,
  onPressMeAvatar,
  onPressHostAvatar,
  onOpenCards,
}: {
  message: PrivateMessage;
  showHeader?: boolean;
  featured?: boolean;
  meAvatar: ResolvedAvatar;
  hostAvatar: ResolvedAvatar;
  api?: TabletApi | null;
  onPressMeAvatar?: () => void;
  onPressHostAvatar?: () => void;
  onOpenCards: (album: ChatClueAlbum) => void;
}) {
  const palette = useTheme();
  const enter = useSharedValue(0);

  useEffect(() => {
    enter.value = withTiming(1, { duration: dur('common.settle420'), easing: MOTION.easeIos });
  }, [enter]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: enter.value,
    transform: [{ translateY: (1 - enter.value) * 14 }],
  }));

  const hostTextStyle = useMemo(
    () => [styles.hostMsgText, featured && styles.hostLead, { color: palette.ink }],
    [featured, palette.ink],
  );
  const meTextStyle = useMemo(
    () => [styles.meText, { color: palette.ink }],
    [palette.ink],
  );

  const hasBlocks = Boolean(message.blocks && message.blocks.length > 0);

  if (message.role === 'assistant') {
    return (
      <Animated.View style={[styles.hostMsgWrap, animStyle]}>
        {showHeader ? (
          <ChatAvatar
            avatar={hostAvatar}
            size={SHAPE.androidTouch}
            api={api}
            onPress={onPressHostAvatar}
            accessibilityLabel="更换主持人头像"
            testID="whisper-host-avatar"
          />
        ) : (
          <View style={styles.avatarSpacer} />
        )}
        <View style={styles.hostColumn}>
          {showHeader ? (
            <Text style={[styles.msgMeta, { color: palette.brass }]}>主持人</Text>
          ) : null}
          {hasBlocks ? (
            <ChatMessageBlocks
              blocks={message.blocks!}
              source="whisper"
              deliveryId={message.sequence}
              isHost
              textStyle={hostTextStyle}
              textColor={palette.ink}
              onOpenCards={onOpenCards}
            />
          ) : (
            <Text style={hostTextStyle}>
              <HostClueText text={message.text} color={palette.ink} open={onOpenCards} />
            </Text>
          )}
        </View>
      </Animated.View>
    );
  }

  return (
    <Animated.View style={[styles.meRow, animStyle]}>
      <View
        style={[
          styles.meBubble,
          { backgroundColor: alpha(palette.brass, 0.16), borderColor: alpha(palette.brass, 0.1) },
        ]}
      >
        {hasBlocks ? (
          <ChatMessageBlocks
            blocks={message.blocks!}
            source="whisper"
            deliveryId={message.sequence}
            isHost={false}
            textStyle={meTextStyle}
            textColor={palette.ink}
            onOpenCards={onOpenCards}
          />
        ) : (
          <Text style={meTextStyle}>{message.text}</Text>
        )}
      </View>
      {showHeader ? (
        <ChatAvatar
          avatar={meAvatar}
          size={SHAPE.androidTouch}
          api={api}
          onPress={onPressMeAvatar}
          accessibilityLabel="更换我的头像"
          testID="whisper-me-avatar"
        />
      ) : (
        <View style={styles.avatarSpacer} />
      )}
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  privacyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACE[2],
  },
  privacyRule: {
    flex: 1,
    height: SHAPE.rim,
  },
  privacyBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE[2],
    paddingVertical: SPACE[1],
    paddingHorizontal: SPACE[3],
    borderRadius: SHAPE.cap,
    borderWidth: SHAPE.rim,
  },
  privacyBadgeText: {
    fontFamily: FONT.serif,
    fontSize: TYPE_SCALE.body,
    lineHeight: LEADING.control,
    letterSpacing: 1,
  },
  privacyText: {
    fontFamily: FONT.sans,
    fontSize: TYPE_SCALE.caption,
    lineHeight: LEADING.control,
    letterSpacing: 1,
  },
  latestWrap: { position: 'absolute', alignSelf: 'center' },
  whisperScroll: { flex: 1 },
  whisperContent: {
    flexGrow: 1,
    paddingTop: SPACE[5],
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
    fontFamily: FONT.serif,
    fontSize: TYPE_SCALE.body,
    lineHeight: LEADING.control,
    fontWeight: '600',
    letterSpacing: 1,
    marginBottom: SPACE[1],
  },
  hostMsgText: {
    fontFamily: FONT.serif,
    fontSize: TYPE_SCALE.section,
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
    fontFamily: FONT.sans,
    fontSize: TYPE_SCALE.prose,
    lineHeight: LEADING.prose,
  },
  inputWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
  errorPill: {
    marginBottom: SPACE[2],
    paddingHorizontal: SPACE[4],
    paddingVertical: SPACE[2],
    borderRadius: SHAPE.chip,
    borderWidth: StyleSheet.hairlineWidth,
  },
  offlineHint: {
    marginBottom: SPACE[2],
    fontSize: TYPE_SCALE.caption,
    textAlign: 'center',
  },
  errorText: {
    fontSize: TYPE_SCALE.caption,
    textAlign: 'center',
  },
  inputRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
  },
  fieldGlass: {
    flex: 1,
    height: SHAPE.rail,
    justifyContent: 'center',
  },
  fieldInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE[2],
    paddingLeft: SPACE[5],
    paddingRight: SPACE[2],
  },
  draftReserve: { minWidth: 120 },
  attachmentRow: { alignItems: 'flex-start', paddingBottom: SPACE[2] },
  chipStrip: { flexShrink: 1, minWidth: 0 },
  textInput: {
    flex: 1,
    fontFamily: FONT.sans,
    fontSize: TYPE_SCALE.prose,
    height: SHAPE.androidTouch,
    minWidth: 0,
  },
  circleBtn: {
    width: SHAPE.androidTouch,
    height: SHAPE.androidTouch,
    borderRadius: SHAPE.cap,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  pendingGroup: {
    gap: SPACE[5],
  },
  waitingStatusText: {
    fontSize: TYPE_SCALE.body,
    lineHeight: LEADING.body,
  },
  failedRetryHint: {
    fontSize: TYPE_SCALE.caption,
    marginTop: SPACE[2],
  },
});
