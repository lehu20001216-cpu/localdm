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
import { alpha, dur } from '../theme/design';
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
    // 设计稿 .cmp-row{bottom:104px}（t6.html:171）；Android 键盘弹起时让位。
    bottom: Math.max(104, talkInputBottom(androidKeyboardVisible, keyboardInset.value)),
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

  const setCardViewerOpenRef = useRef(app.setCardViewerOpen);
  setCardViewerOpenRef.current = app.setCardViewerOpen;
  const isViewerOpen = viewerState !== null;
  useEffect(() => {
    setCardViewerOpenRef.current?.(isViewerOpen);
  }, [isViewerOpen]);
  useEffect(() => () => {
    setCardViewerOpenRef.current?.(false);
  }, []);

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

  const hasMessages = app.whisperMessages.length > 0;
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

      {/* 居中流式私聊消息（设计稿 .msgs：gap 12/14，底边 184） */}
      <ScrollView
        ref={scrollRef as never}
        style={styles.whisperScroll}
        contentContainerStyle={[
          styles.whisperContent,
          {
            paddingHorizontal: horizontalPad,
            gap: whisperPortrait ? 14 : 12,
            justifyContent: hasMessages ? 'flex-end' : 'center',
          },
        ]}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
      >
        {!hasMessages ? (
          <View style={styles.emptyWrap}>
            <Text style={[styles.emptyDesc, { color: palette.ink3 }]}>只对主持人说…</Text>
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
      <Animated.View style={[styles.inputWrap, inputLiftStyle, { left: privacyInset, right: privacyInset }]}>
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
            selectedCard={selectedCard}
            pickerOpen={pickerOpen}
            onSelectCard={updateAttachedCardId}
            onClearCard={() => updateAttachedCardId(null)}
            onClosePicker={() => setPickerOpen(false)}
          />
        ) : null}

        <View style={styles.inputRow}>
          {/* 设计稿 .cmp（t6.html:174-190）：56px 高、999 圆囊、padding 0 8px 0 18px、gap 8，
              引用钮与发送钮都在玻璃内（.cbtn 40×40），不是播在胶囊外。 */}
          <GlassSurface borderRadius={999} style={styles.fieldGlass}>
            <View style={styles.fieldInner}>
              {canAttachCard ? (
                <ClueAttachButton
                  active={pickerOpen || selectedCard !== null}
                  disabled={sending}
                  onPress={() => setPickerOpen((v) => !v)}
                />
              ) : null}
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
              {(() => {
                const canSend = app.online && !sending && draft.trim().length > 0;
                return (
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
                );
              })()}
            </View>
          </GlassSurface>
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
    enter.value = withTiming(1, { duration: dur('common.settle420'), easing: MOTION.easeIos });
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
    marginBottom: 160,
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
  },
  circleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
