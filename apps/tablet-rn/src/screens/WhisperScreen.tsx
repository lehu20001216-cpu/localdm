import * as Haptics from 'expo-haptics';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Keyboard,
  Platform,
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
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { AppIcon } from '../components/AppIcon';
import { ChatMessageBlocks, type ChatClueAlbum } from '../components/ChatMessageBlocks';
import { ClueAttachButton, ClueAttachmentTray } from '../components/ClueAttachmentControl';
import { FullscreenCardViewer } from '../components/FullscreenCardViewer';
import { GlassSurface } from '../components/GlassSurface';
import { renderMarkdownBold } from '../components/markdownText';
import { useAndroidBack } from '../components/androidSystemUi';
import { useKeyboardInset } from '../components/useKeyboardInset';
import { talkInputBottom } from '../components/androidLayout';
import { useAppState } from '../data/AppStateContext';
import type { PrivateMessage } from '../data/models';
import { captureTaskIdentity, isTaskIdentityCurrent } from '../data/taskIdentity';
import { useTheme } from '../theme/ThemeContext';
import { MOTION } from '../theme/tokens';

export interface WhisperDraftState {
  text: string;
  attachedCardId: string | null;
}

const EMPTY_WHISPER_DRAFT: WhisperDraftState = { text: '', attachedCardId: null };

/**
 * 独立私聊页：视觉与公开对话页保持一致（居中流式消息、悬浮玻璃输入栏），
 * 仅当前角色与主持人可见，不进入公屏与电脑播音。
 */
export function WhisperScreen({
  draftState: sharedDraftState,
  onDraftStateChange: onSharedDraftStateChange,
}: {
  draftState?: WhisperDraftState;
  onDraftStateChange?: React.Dispatch<React.SetStateAction<WhisperDraftState>>;
} = {}) {
  const app = useAppState();
  const [localDraftState, setLocalDraftState] = useState<WhisperDraftState>(EMPTY_WHISPER_DRAFT);
  const draftState = sharedDraftState ?? localDraftState;
  const setDraftState = onSharedDraftStateChange ?? setLocalDraftState;
  const isDraftControlled = sharedDraftState !== undefined && onSharedDraftStateChange !== undefined;
  const palette = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const topPad = insets.top > 0 ? insets.top : 24;
  const horizontalPad = Math.max(24, (width - 860) / 2);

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

  const inputLiftStyle = useAnimatedStyle(() => ({
    bottom: talkInputBottom(androidKeyboardVisible, keyboardInset.value),
  }));

  const scrollRef = useRef<{ scrollToEnd: (options?: { animated?: boolean }) => void } | null>(null);
  const isNearBottomRef = useRef(true);
  const draft = draftState.text;
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attachedCardId = draftState.attachedCardId;
  const [pickerOpen, setPickerOpen] = useState(false);
  const [viewerState, setViewerState] = useState<ChatClueAlbum | null>(null);
  const mountedRef = useRef(true);

  const availableCards = useMemo(
    () => (app.catalog.cards ?? []).filter((c) => c.isAvailable),
    [app.catalog.cards],
  );
  const canAttachCard = Boolean(app.myRoleId) && availableCards.length > 0;
  const selectedCard = useMemo(
    () => (attachedCardId ? availableCards.find((c) => c.cardId === attachedCardId) ?? null : null),
    [attachedCardId, availableCards],
  );

  useAndroidBack(50, pickerOpen, () => {
    setPickerOpen(false);
    return true;
  });

  useEffect(() => () => {
    mountedRef.current = false;
  }, []);

  useEffect(() => {
    if (!isDraftControlled) setDraftState(EMPTY_WHISPER_DRAFT);
    setError(null);
    setSending(false);
    setPickerOpen(false);
    isNearBottomRef.current = true;
  }, [app.sessionId, app.generation, app.myRoleId]);

  const updateDraft = (text: string) => {
    setDraftState((previous) => ({ ...previous, text }));
  };
  const updateAttachedCardId = (cardId: string | null) => {
    setDraftState((previous) => ({ ...previous, attachedCardId: cardId }));
  };

  useEffect(() => {
    if (attachedCardId && !selectedCard) {
      setDraftState((previous) => ({ ...previous, attachedCardId: null }));
    }
  }, [attachedCardId, selectedCard]);

  useEffect(() => {
    if (isNearBottomRef.current) {
      scrollRef.current?.scrollToEnd({ animated: true });
    }
  }, [app.whisperMessages.length]);

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
    const distanceFromBottom = contentSize.height - (contentOffset.y + layoutMeasurement.height);
    isNearBottomRef.current = distanceFromBottom <= 80;
  };

  const handleSend = async () => {
    const trimmed = draft.trim();
    if (!trimmed || !app.online || sending) return;
    const identity = captureTaskIdentity(app);
    setSending(true);
    setError(null);
    const result = selectedCard
      ? await app.whisper(trimmed, { attachedCardId: selectedCard.cardId })
      : await app.whisper(trimmed);
    if (!mountedRef.current || (identity && !isTaskIdentityCurrent(app, identity))) return;
    setSending(false);
    if (result.ok) {
      if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      setDraftState(EMPTY_WHISPER_DRAFT);
      setPickerOpen(false);
      isNearBottomRef.current = true;
      scrollRef.current?.scrollToEnd({ animated: true });
    } else {
      setError(result.message);
    }
  };

  const roleLabel = app.myRole?.displayName ?? '当前角色';
  const hasMessages = app.whisperMessages.length > 0;

  return (
    <View style={styles.root}>
      {/* 顶部克制隐私提示，避开左上角色/阶段胶囊与右上三按钮 */}
      <View style={[styles.privacyHeader, { marginTop: topPad + 62, paddingHorizontal: horizontalPad }]}>
        <AppIcon name="seal" size={12} color={palette.ink3} />
        <Text style={[styles.privacyText, { color: palette.ink3 }]}>
          {roleLabel} · 仅你可见，不进入公屏，也不会从电脑播音
        </Text>
      </View>

      {/* 居中流式私聊消息 */}
      <ScrollView
        ref={scrollRef as never}
        style={styles.whisperScroll}
        contentContainerStyle={[
          styles.whisperContent,
          {
            paddingHorizontal: horizontalPad,
            justifyContent: hasMessages ? 'flex-end' : 'center',
          },
        ]}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
      >
        {!hasMessages ? (
          <View style={styles.emptyWrap}>
            <Text style={[styles.emptyTitle, { color: palette.ink2 }]}>
              和主持人私聊
            </Text>
            <Text style={[styles.emptyDesc, { color: palette.ink3 }]}>
              这里是你和主持人的单独对话，只发往当前平板。
            </Text>
          </View>
        ) : null}

        {app.whisperMessages.map((message) => (
          <WhisperMessageRow
            key={message.sequence}
            message={message}
            onOpenCards={setViewerState}
          />
        ))}
      </ScrollView>

      {/* 底部悬浮玻璃输入栏（在底部胶囊上方，不加语音按钮） */}
      <Animated.View style={[styles.inputWrap, inputLiftStyle]}>
        {!app.online ? (
          <Text accessibilityRole="status" style={[styles.offlineHint, { color: palette.ink2 }]}>
            离线草稿，连接恢复后可发送。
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
            selectedCard={selectedCard}
            pickerOpen={pickerOpen}
            onSelectCard={updateAttachedCardId}
            onClearCard={() => updateAttachedCardId(null)}
            onClosePicker={() => setPickerOpen(false)}
          />
        ) : null}

        <View style={styles.inputRow}>
          {canAttachCard ? (
            <ClueAttachButton
              active={pickerOpen || selectedCard !== null}
              disabled={sending}
              onPress={() => setPickerOpen((v) => !v)}
            />
          ) : null}

          <GlassSurface borderRadius={26} style={styles.fieldGlass}>
            <View style={styles.fieldInner}>
              <TextInput
                value={draft}
                onChangeText={(text) => {
                  updateDraft(text);
                  if (error) setError(null);
                }}
                editable={!sending}
                maxLength={300}
                placeholder={sending ? '正在等待私聊回复…' : '只对主持人说…'}
                placeholderTextColor={palette.ink3}
                returnKeyType="send"
                onSubmitEditing={() => void handleSend()}
                style={[styles.textInput, { color: palette.ink }]}
              />
            </View>
          </GlassSurface>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="发送私聊"
            disabled={!app.online || sending || draft.trim().length === 0}
            onPress={() => void handleSend()}
            style={[
              styles.circleBtn,
              {
                backgroundColor: palette.brass,
                borderRadius: 22,
                opacity: !app.online || sending || draft.trim().length === 0 ? 0.5 : 1,
              },
            ]}
          >
            <AppIcon name="send" size={18} color={palette.on} />
          </Pressable>
        </View>
      </Animated.View>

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

function WhisperMessageRow({
  message,
  onOpenCards,
}: {
  message: PrivateMessage;
  onOpenCards: (album: ChatClueAlbum) => void;
}) {
  const palette = useTheme();
  const enter = useSharedValue(0);

  useEffect(() => {
    enter.value = withTiming(1, { duration: 420, easing: MOTION.easeIos });
  }, [enter]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: enter.value,
    transform: [{ translateY: (1 - enter.value) * 14 }],
  }));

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
            textStyle={[styles.hostMsgText, { color: palette.ink }]}
            textColor={palette.ink}
            onOpenCards={onOpenCards}
          />
        ) : (
          <Text style={[styles.hostMsgText, { color: palette.ink }]}>
            {renderMarkdownBold(message.text, palette.ink)}
          </Text>
        )}
      </Animated.View>
    );
  }

  return (
    <Animated.View style={[styles.meMsgWrap, animStyle]}>
      <Text style={[styles.msgMeta, { color: palette.ink3, textAlign: 'right' }]}>我</Text>
      <View style={[styles.meBubble, { backgroundColor: palette.high }]}>
        {hasBlocks ? (
          <ChatMessageBlocks
            blocks={message.blocks!}
            source="whisper"
            deliveryId={message.sequence}
            isHost={false}
            textStyle={[styles.meText, { color: palette.ink }]}
            textColor={palette.ink}
            onOpenCards={onOpenCards}
          />
        ) : (
          <Text style={[styles.meText, { color: palette.ink }]}>{message.text}</Text>
        )}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  privacyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingBottom: 6,
  },
  privacyText: {
    fontSize: 12,
    letterSpacing: 0.5,
    textAlign: 'center',
  },
  whisperScroll: {
    flex: 1,
    marginBottom: 162,
  },
  whisperContent: {
    flexGrow: 1,
    gap: 18,
    paddingTop: 12,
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
    fontSize: 12,
    letterSpacing: 1,
    marginBottom: 4,
  },
  hostMsgText: {
    fontSize: 19,
    lineHeight: 30,
  },
  meMsgWrap: {
    width: '100%',
    alignItems: 'flex-end',
  },
  meBubble: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderBottomLeftRadius: 18,
    borderBottomRightRadius: 4,
    maxWidth: '75%',
  },
  meText: {
    fontSize: 17,
    lineHeight: 26,
  },
  inputWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    paddingHorizontal: 24,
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
    gap: 8,
  },
  fieldGlass: {
    flex: 1,
    height: 52,
    justifyContent: 'center',
  },
  fieldInner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
  },
  textInput: {
    flex: 1,
    fontSize: 15,
    height: 44,
  },
  circleBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
