import * as Haptics from 'expo-haptics';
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
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { AppIcon } from '../components/AppIcon';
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
import type { ClueCard, PrivateMessage } from '../data/models';
import { captureTaskIdentity, isTaskIdentityCurrent } from '../data/taskIdentity';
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
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (event) => setKeyboardHeight(event.endCoordinates?.height ?? 0));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const composerBottom = keyboardHeight > 0
    ? Math.max(insets.bottom, keyboardHeight)
    : Math.max(104, insets.bottom + 104);
  const reportComposerLayout = useCallback((event: LayoutChangeEvent) => {
    setComposerHeight((height) => height === event.nativeEvent.layout.height ? height : event.nativeEvent.layout.height);
  }, []);
  const listBottomObstruction = composerHeight + composerBottom;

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
        scrollRef={scrollRef}
        onScroll={handleScroll}
        onOpenCards={setViewerState}
      />

      {/* 底部悬浮玻璃输入栏（独立草稿状态，不触发消息流或 Shell 重渲染） */}
      <WhisperComposer
        app={app}
        availableCards={availableCards}
        privacyInset={privacyInset}
        bottomInset={composerBottom}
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
  scrollRef,
  onScroll,
  onOpenCards,
}: {
  messages: readonly PrivateMessage[];
  horizontalPad: number;
  whisperPortrait: boolean;
  bottomObstruction: number;
  scrollRef: React.MutableRefObject<{ scrollToEnd: (options?: { animated?: boolean }) => void } | null>;
  onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  onOpenCards: (album: ChatClueAlbum) => void;
}) {
  const palette = useTheme();
  const hasMessages = messages.length > 0;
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
        ListEmptyComponent={
          <View style={styles.emptyWrap}>
            <Text style={[styles.emptyDesc, { color: palette.ink3 }]}>只对主持人说…</Text>
          </View>
        }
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
      {!hasMessages ? (
        <View style={styles.emptyWrap}>
          <Text style={[styles.emptyDesc, { color: palette.ink3 }]}>只对主持人说…</Text>
        </View>
      ) : null}

      {messages.map((message) => (
        <WhisperMessageRow
          key={message.sequence}
          message={message}
          onOpenCards={onOpenCards}
        />
      ))}
    </ScrollView>
  );
});

const WhisperComposer = React.memo(function WhisperComposer({
  app,
  availableCards,
  privacyInset,
  bottomInset,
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
  bottomInset: number;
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

  const inputLiftStyle = useAnimatedStyle(() => ({ bottom: bottomInset }));

  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerDraftIds, setPickerDraftIds] = useState<string[]>([]);
  const mountedRef = useRef(true);

  useEffect(() => () => {
    mountedRef.current = false;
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

  const canSend = app.online && !sending && draft.trim().length > 0;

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
              editable={!sending}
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
});
