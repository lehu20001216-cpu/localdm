import * as Haptics from 'expo-haptics';
import { IOSOutputFormat, RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { File } from 'expo-file-system';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { AppIcon } from '../components/AppIcon';
import { useKeyboardInset } from '../components/useKeyboardInset';
import { ChatMessageBlocks, type ChatClueAlbum } from '../components/ChatMessageBlocks';
import {
  ClueAttachButton,
  ClueAttachmentTray,
  ClueComposerChips,
  MAX_ATTACHED_CARDS,
} from '../components/ClueAttachmentControl';
import { FullscreenCardViewer } from '../components/FullscreenCardViewer';
import { GlassSurface } from '../components/GlassSurface';
import { renderMarkdownBold } from '../components/markdownText';
import { useAndroidBack } from '../components/androidSystemUi';
import { useAppState } from '../data/AppStateContext';
import { defaultAppleSpeechController } from '../data/appleSpeechStrategy';
import { useAndroidPcmRecorder } from '../data/useAndroidPcmRecorder';
import type { ClueCard, PrivateMessage } from '../data/models';
import { captureTaskIdentity, isTaskIdentityCurrent } from '../data/taskIdentity';
import { isNativeAppleSpeechAvailable } from '../data/nativeBridge';
import { useTheme } from '../theme/ThemeContext';
import { alpha, dur } from '../theme/design';
import { MOTION } from '../theme/tokens';

export interface WhisperDraftState {
  text: string;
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

const whisperKeyExtractor = (item: PrivateMessage) => String(item.sequence);

/**
 * 独立私聊页：视觉与公开对话页保持一致（居中流式消息、悬浮玻璃输入栏），
 * 仅当前角色与主持人可见，不进入公屏与电脑播音。
 */
export function WhisperScreen({
  draftState: sharedDraftState,
  onDraftStateChange: onSharedDraftStateChange,
  initialDraftState,
  onDraftPersist,
}: {
  draftState?: WhisperDraftState;
  onDraftStateChange?: React.Dispatch<React.SetStateAction<WhisperDraftState>>;
  initialDraftState?: WhisperDraftState;
  onDraftPersist?: (next: WhisperDraftState) => void;
} = {}) {
  const app = useAppState();
  const palette = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const topPad = insets.top > 0 ? insets.top : 24;
  const horizontalPad = Math.max(24, (width - 860) / 2);

  const scrollRef = useRef<{ scrollToEnd: (options?: { animated?: boolean }) => void } | null>(null);
  const isNearBottomRef = useRef(true);
  const [viewerState, setViewerState] = useState<ChatClueAlbum | null>(null);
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
    isNearBottomRef.current = true;
  }, [app.sessionId, app.generation, app.myRoleId]);

  useEffect(() => {
    if (isNearBottomRef.current) {
      scrollRef.current?.scrollToEnd({ animated: true });
    }
  }, [app.whisperMessages.length]);

  const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
    const distanceFromBottom = contentSize.height - (contentOffset.y + layoutMeasurement.height);
    isNearBottomRef.current = distanceFromBottom <= 80;
  }, []);

  const handleScrolledAfterSend = useCallback(() => {
    isNearBottomRef.current = true;
    scrollRef.current?.scrollToEnd({ animated: true });
  }, []);

  const handleInspectComposerCard = useCallback((card: ClueCard) => {
    setViewerState({
      cards: [card],
      initialSides: new Map([[card.cardId, 'front']]),
    });
  }, []);

  // 设计稿 #t6s6 .priv-hdr（frags/t6.html:44-59）= left/right 160px、top 88px，字号 12、字距 .16em；
  // 竖屏 #t6s7 .priv-hdr（t6.html:49）= left/right 40px、top 96px（DOM 同一份，两者只差这三项）。
  const whisperPortrait = width < 1000;
  const privacyInset = whisperPortrait ? 40 : Math.max(24, (width - 860) / 2);
  const privacyTop = topPad + (whisperPortrait ? 72 : 64);

  return (
    <View style={styles.root}>
      {/* 私聊顶栏：细线锁徽章「私聊 · 主持人」+「仅你可见」 */}
      <View
        style={[
          styles.privacyHeader,
          { marginTop: privacyTop, marginHorizontal: privacyInset },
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
        <Text style={[styles.privacyText, { color: palette.ink3 }]}>仅你可见</Text>
        <View style={[styles.privacyRule, { backgroundColor: alpha(palette.brass, 0.26) }]} />
      </View>

      {/* 居中流式私聊消息（独立记忆化组件，输入打字 0 重渲染） */}
      <WhisperMessageList
        messages={app.whisperMessages}
        horizontalPad={horizontalPad}
        whisperPortrait={whisperPortrait}
        bottomObstruction={listBottomObstruction}
        keyboardInset={keyboardInset}
        baseComposerBottom={baseComposerBottom}
        safeBottom={insets.bottom}
        scrollRef={scrollRef}
        onScroll={handleScroll}
        onOpenCards={setViewerState}
      />

      {/* 底部悬浮玻璃输入栏（独立草稿状态，不触发消息流或 Shell 重渲染） */}
      <WhisperComposer
        app={app}
        availableCards={availableCards}
        privacyInset={privacyInset}
        keyboardInset={keyboardInset}
        safeBottom={insets.bottom}
        baseComposerBottom={baseComposerBottom}
        androidKeyboardVisible={androidKeyboardVisible}
        onLayout={reportComposerLayout}
        sharedDraftState={sharedDraftState}
        onSharedDraftStateChange={onSharedDraftStateChange}
        initialDraftState={initialDraftState}
        onDraftPersist={onDraftPersist}
        onScrolledAfterSend={handleScrolledAfterSend}
        onInspectCard={handleInspectComposerCard}
      />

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
    </View>
  );
}

const WhisperMessageList = React.memo(function WhisperMessageList({
  messages,
  horizontalPad,
  whisperPortrait,
  bottomObstruction,
  keyboardInset,
  baseComposerBottom,
  safeBottom,
  scrollRef,
  onScroll,
  onOpenCards,
}: {
  messages: readonly PrivateMessage[];
  horizontalPad: number;
  whisperPortrait: boolean;
  bottomObstruction: number;
  keyboardInset: SharedValue<number>;
  baseComposerBottom: number;
  safeBottom: number;
  scrollRef: React.MutableRefObject<{ scrollToEnd: (options?: { animated?: boolean }) => void } | null>;
  onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  onOpenCards: (album: ChatClueAlbum) => void;
}) {
  const palette = useTheme();
  const hasMessages = messages.length > 0;
  const keyboardFooterStyle = useAnimatedStyle(() => ({
    height: Math.max(0, Math.max(safeBottom, keyboardInset.value) - baseComposerBottom),
  }));
  const contentStyle = useMemo(
    () => [
      styles.whisperContent,
      {
        paddingHorizontal: horizontalPad,
        paddingBottom: bottomObstruction + 24,
        gap: whisperPortrait ? 14 : 12,
        justifyContent: (hasMessages ? 'flex-end' : 'center') as 'flex-end' | 'center',
      },
    ],
    [bottomObstruction, hasMessages, horizontalPad, whisperPortrait],
  );

  const renderItem = useCallback(
    ({ item }: { item: PrivateMessage }) => (
      <WhisperMessageRow message={item} onOpenCards={onOpenCards} />
    ),
    [onOpenCards],
  );

  const hasFlatList =
    typeof FlatList === 'function' || (typeof FlatList === 'object' && FlatList !== null);

  if (hasFlatList) {
    return (
      <FlatList
        ref={scrollRef as never}
        data={messages as PrivateMessage[]}
        keyExtractor={whisperKeyExtractor}
        renderItem={renderItem}
        style={styles.whisperScroll}
        contentContainerStyle={contentStyle}
        initialNumToRender={40}
        maxToRenderPerBatch={16}
        windowSize={11}
        removeClippedSubviews={Platform.OS !== 'web'}
        onScroll={onScroll}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
        ListFooterComponent={<Animated.View style={keyboardFooterStyle} />}
      />
    );
  }

  return (
    <ScrollView
      ref={scrollRef as never}
      style={styles.whisperScroll}
      contentContainerStyle={contentStyle}
      onScroll={onScroll}
      scrollEventThrottle={16}
      keyboardShouldPersistTaps="handled"
    >
      {messages.map((message) => (
        <WhisperMessageRow
          key={message.sequence}
          message={message}
          onOpenCards={onOpenCards}
        />
      ))}
      <Animated.View style={keyboardFooterStyle} />
    </ScrollView>
  );
});

const WhisperComposer = React.memo(function WhisperComposer({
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
}) {
  const palette = useTheme();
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
      void active.stop().then(() => {
        if (active.uri) {
          try { new File(active.uri).delete(); } catch { /* 临时录音只在当前页使用。 */ }
        }
      }).catch(() => {}).finally(() => { void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false }).catch(() => {}); });
    }
  }, []);

  const prevIdentityRef = useRef(`${app.sessionId}|${app.generation}|${app.myRoleId}`);
  useEffect(() => {
    const nextIdentity = `${app.sessionId}|${app.generation}|${app.myRoleId}`;
    if (prevIdentityRef.current !== nextIdentity) {
      prevIdentityRef.current = nextIdentity;
      if (!isDraftControlled) setDraftState(initialDraftState ?? EMPTY_WHISPER_DRAFT);
      setError(null);
      setSending(false);
      setPickerOpen(false);
      setPickerDraftIds([]);
    }
  }, [app.sessionId, app.generation, app.myRoleId, initialDraftState, isDraftControlled, setDraftState]);

  const draft = draftState.text;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const attachedCardIds = useMemo(() => normalizeWhisperCardIds(draftState), [draftState]);
  const canAttachCard = Boolean(app.myRoleId) && availableCards.length > 0;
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
      setDraftState((previous) => ({ ...previous, text }));
    },
    [setDraftState],
  );

  const handleStartVoice = async () => {
    if (Platform.OS === 'web') {
      setError('浏览器暂不支持私聊录音，请直接输入文字');
      return;
    }
    if (voiceModeRef.current !== 'idle') return;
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
        await recorder.stop();
        if (recorder.uri) new File(recorder.uri).delete();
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
    if (voiceModeRef.current !== 'recording') return;
    if (voiceLimitTimerRef.current) clearTimeout(voiceLimitTimerRef.current);
    voiceLimitTimerRef.current = null;
    const identity = recordingIdentityRef.current;
    if (!identity) return;
    const isCurrent = () => mountedRef.current && recordingIdentityRef.current === identity && isTaskIdentityCurrent(app, identity);
    updateVoiceMode('transcribing');
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false });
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
        setDraftState((previous) => ({ ...previous, text: after }));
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
      await recorder.stop();
      if (recorder.uri) new File(recorder.uri).delete();
    } catch { /* 取消录音时尽力清理临时文件。 */ }
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false }).catch(() => {});
  };

  useEffect(() => {
    if (Platform.OS === 'ios' && isNativeAppleSpeechAvailable()) void defaultAppleSpeechController.warmUp();
  }, []);

  useEffect(() => {
    const identity = recordingIdentityRef.current;
    if (identity && voiceModeRef.current !== 'transcribing' && !isTaskIdentityCurrent(app, identity)) {
      void handleCancelVoice();
    }
  }, [app, app.api, app.generation, app.myRoleId, app.sessionId, app.taskIdentityEpoch]);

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

  const handleSend = async () => {
    const trimmed = draft.trim();
    if (!trimmed || !app.online || sending) return;
    const identity = captureTaskIdentity(app);
    setSending(true);
    setError(null);
    const attachOpts =
      selectedCards.length > 1
        ? { attachedCardIds: selectedCards.map((c) => c.cardId) }
        : selectedCards[0]
          ? { attachedCardId: selectedCards[0].cardId }
          : undefined;
    const result = attachOpts
      ? await app.whisper(trimmed, attachOpts)
      : await app.whisper(trimmed);
    if (!mountedRef.current || (identity && !isTaskIdentityCurrent(app, identity))) return;
    setSending(false);
    if (result.ok) {
      if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      setDraftState(EMPTY_WHISPER_DRAFT);
      setPickerOpen(false);
      setPickerDraftIds([]);
      onScrolledAfterSend();
    } else {
      setError(result.message);
    }
  };

  const canSend = app.online && !sending && voiceMode === 'idle' && draft.trim().length > 0;

  return (
    <Animated.View onLayout={onLayout} style={[styles.inputWrap, inputLiftStyle, { left: privacyInset, right: privacyInset }]}>
      {!app.online ? (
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

      <View style={styles.inputRow}>
        {/* 设计稿 .cmp（t6.html:174-190）：56px 高、999 圆囊、padding 0 8px 0 18px、gap 8，
            引用钮与发送钮都在玻璃内（.cbtn 40×40），不是播在胶囊外。 */}
        <GlassSurface borderRadius={999} style={styles.fieldGlass}>
          <View style={styles.fieldInner}>
            {selectedCards.length > 0 ? (
              <ClueComposerChips
                cards={selectedCards}
                onRemoveCard={(cardId) =>
                  updateAttachedCardIds(attachedCardIds.filter((id) => id !== cardId))
                }
                onInspectCard={onInspectCard}
              />
            ) : null}
            <TextInput
              value={draft}
              onChangeText={(text) => {
                updateDraft(text);
                if (error) setError(null);
              }}
              editable={!sending && voiceMode === 'idle'}
              maxLength={300}
              placeholder={
                sending
                  ? '正在等待私聊回复…'
                  : selectedCards.length > 0
                    ? '补充说明…'
                    : '只对主持人说…'
              }
              placeholderTextColor={palette.ink3}
              returnKeyType="send"
              onSubmitEditing={() => void handleSend()}
              style={[styles.textInput, { color: palette.ink }]}
            />
            {canAttachCard ? (
              <ClueAttachButton
                active={pickerOpen || selectedCards.length > 0}
                disabled={sending}
                onPress={() => {
                  setPickerOpen((v) => {
                    const next = !v;
                    if (next) setPickerDraftIds(attachedCardIds);
                    return next;
                  });
                }}
              />
            ) : null}
            {voiceMode === 'recording' ? (
              <Pressable accessibilityRole="button" accessibilityLabel="取消私聊录音" hitSlop={8} onPress={() => void handleCancelVoice()}>
                <Text style={{ color: palette.ink2 }}>取消</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={voiceMode === 'recording' ? '完成私聊语音并转写' : '开始私聊语音输入'}
              accessibilityState={{ selected: voiceMode === 'recording' }}
              disabled={sending || voiceMode === 'transcribing' || voiceMode === 'preparing'}
              hitSlop={6}
              onPress={() => void (voiceMode === 'recording' ? handleStopVoice() : handleStartVoice())}
              style={[styles.voiceButton, { backgroundColor: voiceMode === 'recording' ? palette.brass : alpha(palette.ink, 0.1) }]}
            >
              <AppIcon name={voiceMode === 'recording' ? 'stop' : 'mic'} size={16} color={voiceMode === 'recording' ? palette.on : palette.ink2} />
            </Pressable>
            {draft.trim().length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="发送私聊"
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
                <AppIcon name="send" size={16} color={canSend ? palette.on : palette.ink3} />
              </Pressable>
            ) : null}
          </View>
        </GlassSurface>
      </View>
    </Animated.View>
  );
});

const WhisperMessageRow = React.memo(function WhisperMessageRow({
  message,
  onOpenCards,
}: {
  message: PrivateMessage;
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
    () => [styles.hostMsgText, { color: palette.ink }],
    [palette.ink],
  );
  const meTextStyle = useMemo(
    () => [styles.meText, { color: palette.ink }],
    [palette.ink],
  );

  const hasBlocks = Boolean(message.blocks && message.blocks.length > 0);

  if (message.role === 'assistant') {
    return (
      <Animated.View style={[styles.hostMsgWrap, animStyle]}>
        <Text style={[styles.msgMeta, { color: palette.brass }]}>主持人</Text>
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
            {renderMarkdownBold(message.text, palette.ink)}
          </Text>
        )}
      </Animated.View>
    );
  }

  return (
    <Animated.View style={[styles.meMsgWrap, animStyle]}>
      <View
        style={[
          styles.meBubble,
          { backgroundColor: alpha(palette.ink, 0.09), borderColor: alpha(palette.ink, 0.07) },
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
    gap: 10,
  },
  privacyRule: {
    flex: 1,
    height: 1,
  },
  privacyBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
  },
  privacyBadgeText: {
    fontSize: 12,
    lineHeight: 19.2,
    letterSpacing: 1.92,
  },
  privacyText: {
    fontSize: 12,
    lineHeight: 19.2,
    letterSpacing: 1.92,
    textAlign: 'center',
  },
  whisperScroll: {
    flex: 1,
  },
  whisperContent: {
    flexGrow: 1,
    paddingTop: 0,
    paddingBottom: 24,
  },
  emptyWrap: {
    alignItems: 'center',
    gap: 8,
    paddingVertical: 24,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '600',
  },
  emptyDesc: {
    fontSize: 14,
    lineHeight: 22,
    textAlign: 'center',
  },
  hostMsgWrap: {
    width: '100%',
  },
  msgMeta: {
    // 设计稿 .host small（t6.html:106-109）：12px，行高继承 .host 的 1.65，字距 .2em，margin-bottom 2px。
    fontSize: 12,
    lineHeight: 19.8,
    letterSpacing: 2.4,
    marginBottom: 2,
  },
  hostMsgText: {
    // 设计稿 .host（t6.html:105）：16px/1.65。
    fontSize: 16,
    lineHeight: 26.4,
  },
  meMsgWrap: {
    width: '100%',
    alignItems: 'flex-end',
  },
  meBubble: {
    // 设计稿 .me（t6.html:67-72）：padding 12px 16px、圆角 18 18 4 18、max-width 500px、1px 墨 7% 描边。
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderWidth: 1,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderBottomLeftRadius: 18,
    borderBottomRightRadius: 4,
    maxWidth: 500,
  },
  meText: {
    // 设计稿 .me：15px/1.55。
    fontSize: 15,
    lineHeight: 23.25,
  },
  inputWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
  errorPill: {
    maxWidth: 860,
    marginBottom: 8,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  offlineHint: {
    maxWidth: 860,
    marginBottom: 8,
    fontSize: 12,
    textAlign: 'center',
  },
  errorText: {
    fontSize: 12,
    textAlign: 'center',
  },
  inputRow: {
    width: '100%',
    maxWidth: 860,
    flexDirection: 'row',
    alignItems: 'center',
  },
  fieldGlass: {
    flex: 1,
    height: 56,
    justifyContent: 'center',
  },
  fieldInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 56,
    paddingLeft: 18,
    paddingRight: 8,
  },
  textInput: {
    flex: 1,
    fontSize: 15,
    minWidth: 0,
  },
  circleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  voiceButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
});
