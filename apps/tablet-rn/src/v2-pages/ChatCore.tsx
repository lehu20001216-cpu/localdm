import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { PageErrorBoundary } from '../components/PageErrorBoundary';
import { v2ChatInputBottom, v2ChatListBottom } from '../components/androidLayout';
import { useAndroidBack } from '../components/androidSystemUi';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { toggleButtonA11y } from '../components/webAria';
import { useKeyboardInset } from '../components/useKeyboardInset';
import {
  HOST_MENTION,
  appendMentionAt,
  deleteMentionWhole,
  findMentionQuery,
  insertMention,
  mentionsHost,
  splitMentions,
} from '../data/mentions';
import type { ClueCard } from '../data/models';
import { APP_MOTION } from '../theme/appMotion';
import { FONT } from '../theme/fonts';
import { clueMentions, extractClueFacets, groupPath, matchesClue, matchesClueFacets, resolveClueGroupLabel } from '../utils/clueIndex';
import { ClueFace, ClueThumb, faceRatio, faceSide, type CardNode, type ClueImage, type V2Clue } from '../v2/ClueCard';
import { ClueZoom, type Box, type ClueZoomCardActions } from '../v2/ClueZoom';
import { FadeMask } from '../v2/FadeMask';
import { Frame, type FrameProps, type V2Section } from '../v2/Frame';
import { Capsule, Icon, IconButton, LiveStatusRegion, Rise, RoundButton, ScreenHeading, TextButton, Toast, V2Pressable, V2TextInput, useLiveAnnouncement } from '../v2/kit';
import { V2_LAYERS } from '../v2/layers';
import { SHADOW, SONG, fade, mix, useV2 } from '../v2/theme';
import { AvatarPickerModal, type AvatarPickerModalProps } from './AvatarPickerModal';
import { ClueFanGallery } from './ClueFanGallery';
import { ExtraIcon, ExtraIconButton, formatModelName, inferModelVendor, ModelLogo } from './icons';
import {
  AdminNoticeBanner,
  BackdropBlur,
  ChatAvatarButton,
  ChatAvatarThumb,
  DownloadBannerPill,
  HoldRingInline,
  WaveBars,
  type ChatAvatarSource,
} from './kitExtra';

export interface TalkRoleOption {
  id: string;
  name: string;
  avatar: ChatAvatarSource;
}

export interface ChatAudioPayload {
  id: string;
  playing: boolean;
  expired?: boolean;
  isPrivate?: boolean;
  badge?: string;
  receiptFailed?: boolean;
  onTogglePlay: () => void;
  onRetryReceipt?: () => void;
}

export interface ChatProposalPayload {
  label: string;
  handled?: boolean;
  onConfirm?: () => void;
  onDismiss?: () => void;
}

export interface ChatEntityLink {
  targetType: 'card' | 'role_page' | 'manual_page';
  targetId: string;
  label: string;
  page?: number;
  disabled?: boolean;
  onPress: () => void;
}

export type ChatMessage =
  | {
      id: string;
      kind: 'flow';
      text: string;
      latest?: boolean;
    }
  | {
      id: string;
      kind: 'host';
      text: string;
      /** 流式播报中当前已点亮的字符数；不传或 >= 文本长度视为已念完 */
      revealedCount?: number;
      showHeader: boolean;
      isLatest: boolean;
      modelLabel?: string;
      clues?: readonly V2Clue[];
      useFanGallery?: boolean;
      audio?: ChatAudioPayload;
      /** 原组件拥有播放进度、补报、纠错和引用权限，保留其生命周期。 */
      extra?: React.ReactNode;
      proposal?: ChatProposalPayload;
      entityLinks?: readonly ChatEntityLink[];
      canReplay?: boolean;
      replaying?: boolean;
      onReplay?: () => void;
    }
  | {
      id: string;
      kind: 'peer' | 'peer-anonymous' | 'me';
      speakerId?: string;
      speakerName?: string;
      avatar?: ChatAvatarSource;
      showHeader: boolean;
      text: string;
      mentionsMe?: boolean;
      clues?: readonly V2Clue[];
      audio?: ChatAudioPayload;
      /** 原组件拥有播放进度、补报、纠错和引用权限，保留其生命周期。 */
      extra?: React.ReactNode;
      sendState?: 'sent' | 'pending' | 'failed';
      onResend?: () => void;
    };

export interface ChatAdvanceProposal {
  scope?: string;
  actionLabel?: string;
  phaseName: string;
  adminName?: string;
  disabled?: boolean;
  holdMs: number;
  onHoldStart?: () => void;
  onHoldCancel?: () => void;
  onConfirm: () => void;
  onDismiss: () => void;
}

export interface ChatCoreProps {
  section: Extract<V2Section, 'talk' | 'whisper'>;
  frame: Omit<FrameProps, 'section'>;
  adminNotice?: boolean;
  downloadBanner?: { state: 'downloading' | 'failed'; progress?: number } | null;
  onDownloadBannerPress?: () => void;
  isAdmin: boolean;
  online: boolean;
  hostBusy: boolean;
  playback: 'idle' | 'speaking' | 'paused';
  onTogglePlayback: () => void;
  onStopPlayback: () => void;
  advanceProposal?: ChatAdvanceProposal | null;
  hostModelLabel?: string;
  hostAvatar: ChatAvatarSource;
  meAvatar: ChatAvatarSource;
  myRoleName?: string | null;
  roles: readonly TalkRoleOption[];
  messages: readonly ChatMessage[];
  draft: string;
  onDraftChange: (text: string) => void;
  hostMentionOnly?: boolean;
  attachedCardIds: readonly string[];
  availableCards: readonly V2Clue[];
  /** 用于识别宿主正文中的自然语言线索引用 */
  clueIndexCards?: readonly ClueCard[];
  clueImage: ClueImage;
  groupName: (group: string) => string;
  onAttachCardsChange: (cardIds: string[]) => void;
  onSend: () => void;
  onOfflineSend?: () => void;
  voiceState: 'idle' | 'recording' | 'transcribing';
  voiceIntent?: 'transcribe' | 'direct';
  voiceSeconds?: number;
  canUndoVoice?: boolean;
  onMicPress: () => void;
  onDirectVoicePress?: () => void;
  onUndoVoice?: () => void;
  /** 公聊点「+」出更多菜单（附卡/要提示）；私聊输入栏直接给「附卡」图标 */
  allowHints?: boolean;
  hintDisabled?: boolean;
  onOpenHints?: () => void;
  onPressMeAvatar?: () => void;
  onPressHostAvatar?: () => void;
  onFlipClue: (id: string) => void;
  onToggleClueSeen: (id: string) => void;
  onToggleClueBookmark?: (id: string) => void;
  onClueShown: (id: string) => void;
  onJumpToClues?: (id?: string) => void;
  onViewerChange?: (open: boolean) => void;
  cardActions?: ClueZoomCardActions;
  onLongPressMessageText?: (
    msg: Exclude<ChatMessage, { kind: 'flow' }>,
    anchorRect?: { x: number; y: number; width: number; height: number } | null,
  ) => void;
  focusMessageId?: string | null;
  onFocusMessageHandled?: () => void;
  avatarPicker?: AvatarPickerModalProps | null;
  tip?: string | null;
  onDismissTip?: () => void;
  topOverlay?: React.ReactNode;
  extraOverlay?: React.ReactNode;
  privateSubtitle?: string;
  placeholderOverride?: string;
  inputLocked?: boolean;
  sendLocked?: boolean;
}

const MAX_ATTACHED = 3;

/** 解析设计稿里 `[[cardId|label]]` 与普通正文 */
function splitInlineCardLinks(text: string): Array<{ type: 'text'; value: string } | { type: 'card'; cardId: string; label: string }> {
  const out: Array<{ type: 'text'; value: string } | { type: 'card'; cardId: string; label: string }> = [];
  const re = /\[\[([^\]]+?)\|([^\]]+?)\]\]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push({ type: 'text', value: text.slice(last, m.index) });
    out.push({ type: 'card', cardId: m[1]!, label: m[2]! });
    last = re.lastIndex;
  }
  if (last < text.length) out.push({ type: 'text', value: text.slice(last) });
  return out;
}

export function ChatCore(p: ChatCoreProps) {
  const { c, w, h, tall, insets, dt, db, dl, dr } = useV2();
  const keyboardInset = useKeyboardInset();

  const [plusOpen, setPlusOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetDraftIds, setSheetDraftIds] = useState<string[]>([]);
  const [sheetQuery, setSheetQuery] = useState('');
  const [sheetSearchFocused, setSheetSearchFocused] = useState(false);
  const [sheetBookmarkedOnly, setSheetBookmarkedOnly] = useState(false);
  const [sheetRound, setSheetRound] = useState<string | null>(null);
  const [sheetPerson, setSheetPerson] = useState<string | null>(null);
  const [historySearchOpen, setHistorySearchOpen] = useState(false);
  const [historySearchQuery, setHistorySearchQuery] = useState('');
  const [historySpeakerFilter, setHistorySpeakerFilter] = useState<string>('all');

  const speakerOptions = useMemo(() => {
    const names = new Set<string>();
    let hasHost = false;
    for (const msg of p.messages) {
      if (msg.kind === 'host') hasHost = true;
      else if (msg.kind === 'me') names.add(msg.speakerName?.trim() || '我');
      else if (msg.kind === 'peer' || msg.kind === 'peer-anonymous') {
        const label = msg.speakerName?.trim();
        if (label) names.add(label);
      }
    }
    const items: Array<{ key: string; label: string }> = [{ key: 'all', label: '全部' }];
    if (hasHost) items.push({ key: 'host', label: '主持人' });
    for (const label of names) {
      items.push({ key: `speaker:${label}`, label });
    }
    return items;
  }, [p.messages]);

  const filteredMessages = useMemo(() => {
    const q = historySearchQuery.trim().toLowerCase();
    if (!q && historySpeakerFilter === 'all') return p.messages;
    return p.messages.filter((msg) => {
      if (historySpeakerFilter === 'host') {
        if (msg.kind !== 'host') return false;
      } else if (historySpeakerFilter.startsWith('speaker:')) {
        const target = historySpeakerFilter.slice('speaker:'.length);
        const label = msg.kind === 'me'
          ? (msg.speakerName?.trim() || '我')
          : (msg.kind === 'peer' || msg.kind === 'peer-anonymous' ? (msg.speakerName?.trim() || '') : '');
        if (label !== target) return false;
      }
      if (!q) return true;
      return (msg.text || '').toLowerCase().includes(q);
    });
  }, [p.messages, historySearchQuery, historySpeakerFilter]);
  const [localTip, setLocalTip] = useState<string | null>(null);
  const localTipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showLocalTip = useCallback((msg: string) => {
    setLocalTip(msg);
    if (localTipTimerRef.current) clearTimeout(localTipTimerRef.current);
    localTipTimerRef.current = setTimeout(() => {
      localTipTimerRef.current = null;
      setLocalTip(null);
    }, 2800);
  }, []);
  useEffect(() => () => {
    if (localTipTimerRef.current) clearTimeout(localTipTimerRef.current);
  }, []);
  const [zoom, setZoom] = useState<{ album: readonly V2Clue[]; index: number; from: Box | null } | null>(null);
  const [gallery, setGallery] = useState<{ clues: readonly V2Clue[]; side: 'front' | 'back' } | null>(null);

  const [cursorPos, setCursorPos] = useState(p.draft.length);
  const [controlledSel, setControlledSel] = useState<{ start: number; end: number } | undefined>(undefined);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [androidKeyboardVisible, setAndroidKeyboardVisible] = useState(false);
  const composingRef = useRef(false);
  const inputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', () => setAndroidKeyboardVisible(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setAndroidKeyboardVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  // 回滚历史与回到最新状态
  const followingRef = useRef(true);
  const [readingHistory, setReadingHistory] = useState(false);
  const metricsRef = useRef({ contentH: 0, layoutH: 0, scrollY: 0 });
  const messageOffsetsRef = useRef<Map<string, number>>(new Map());
  const pendingFocusIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!controlledSel) return;
    const id = requestAnimationFrame(() => setControlledSel(undefined));
    return () => cancelAnimationFrame(id);
  }, [controlledSel]);

  const viewing = Boolean(zoom || gallery);
  const { onViewerChange } = p;
  useEffect(() => {
    onViewerChange?.(viewing);
    if (viewing) return () => onViewerChange?.(false);
  }, [viewing, onViewerChange]);

  useAndroidBack(60, sheetOpen, () => {
    setSheetOpen(false);
    return true;
  });
  useAndroidBack(50, plusOpen || Boolean(gallery), () => {
    if (gallery) setGallery(null);
    else if (plusOpen) setPlusOpen(false);
    return true;
  });

  const allCardsById = useMemo(() => {
    const map = new Map<string, V2Clue>();
    for (const card of p.availableCards) map.set(card.id, card);
    for (const msg of p.messages) {
      if (msg.kind === 'host' || msg.kind === 'peer' || msg.kind === 'peer-anonymous' || msg.kind === 'me') {
        msg.clues?.forEach(cl => map.set(cl.id, cl));
      }
    }
    return map;
  }, [p.availableCards, p.messages]);

  // 放大和扇形仅保留操作顺序，不保留已过期的背面、已看或权限快照；
  // 接入 cardActions 后允许已收回卡停留在放大视图中展示「已收回」态与相关记录。
  const refresh = useCallback((items: readonly V2Clue[]) => items.flatMap(c => {
    const current = allCardsById.get(c.id);
    return current ? [current] : [];
  }), [allCardsById]);
  const album = useMemo(() => {
    if (!zoom) return [];
    if (p.cardActions) {
      return zoom.album.map(c => allCardsById.get(c.id) ?? c);
    }
    return refresh(zoom.album);
  }, [zoom, allCardsById, p.cardActions, refresh]);
  const galleryCards = useMemo(() => gallery ? refresh(gallery.clues) : [], [gallery, refresh]);
  useEffect(() => {
    if (!p.cardActions && zoom && album.length !== zoom.album.length) setZoom(null);
    if (gallery && galleryCards.length !== gallery.clues.length) setGallery(null);
  }, [zoom, gallery, album, galleryCards, p.cardActions]);

  const attachedCards = useMemo(
    () => p.attachedCardIds.map(id => allCardsById.get(id)).filter((x): x is V2Clue => Boolean(x)),
    [p.attachedCardIds, allCardsById],
  );

  const mentionNames = useMemo(() => [HOST_MENTION, ...p.roles.map(r => r.name)], [p.roles]);
  const mentionQuery = useMemo(
    () => (p.section === 'talk' && p.voiceState === 'idle' ? findMentionQuery(p.draft, cursorPos) : null),
    [p.section, p.voiceState, p.draft, cursorPos],
  );
  useEffect(() => {
    if (dismissedAt !== null && (!mentionQuery || mentionQuery.start !== dismissedAt)) {
      setDismissedAt(null);
    }
  }, [dismissedAt, mentionQuery]);

  const mentionBarOpen = Boolean(mentionQuery && dismissedAt !== mentionQuery.start);
  useAndroidBack(55, mentionBarOpen, () => {
    if (mentionQuery) setDismissedAt(mentionQuery.start);
    return true;
  });
  const mentionCandidates = useMemo(() => {
    if (!mentionQuery) return { showHost: false, peers: [] as readonly TalkRoleOption[] };
    const q = mentionQuery.query.trim().toLowerCase();
    const showHost = !q || HOST_MENTION.toLowerCase().includes(q);
    const peers = p.roles.filter(r => !q || r.name.toLowerCase().includes(q));
    return { showHost, peers };
  }, [mentionQuery, p.roles]);

  const draftStateRef = useRef({
    draft: p.draft,
    cursorPos,
    mentionQuery,
    inputLocked: p.inputLocked,
    voiceState: p.voiceState,
    onDraftChange: p.onDraftChange,
  });
  draftStateRef.current = {
    draft: p.draft,
    cursorPos,
    mentionQuery,
    inputLocked: p.inputLocked,
    voiceState: p.voiceState,
    onDraftChange: p.onDraftChange,
  };

  const applyTextAndCursor = useCallback(
    (nextText: string, nextCursor: number) => {
      draftStateRef.current.onDraftChange(nextText);
      setCursorPos(nextCursor);
      setControlledSel({ start: nextCursor, end: nextCursor });
    },
    [],
  );

  const handleTextChange = useCallback(
    (next: string) => {
      const prev = draftStateRef.current.draft;
      if (!composingRef.current && p.section === 'talk') {
        const deleted = deleteMentionWhole(prev, next, mentionNames);
        if (deleted) {
          applyTextAndCursor(deleted.text, deleted.cursor);
          return;
        }
      }
      let suffix = 0;
      while (suffix < Math.min(prev.length, next.length) && prev[prev.length - 1 - suffix] === next[next.length - 1 - suffix]) {
        suffix += 1;
      }
      const nextCursor = next.length - suffix;
      setCursorPos(nextCursor);
      draftStateRef.current.onDraftChange(next);
    },
    [applyTextAndCursor, mentionNames, p.section],
  );

  const insertMentionByName = useCallback(
    (name: string) => {
      const state = draftStateRef.current;
      if (state.inputLocked || state.voiceState !== 'idle') return;
      const res = state.mentionQuery
        ? insertMention(state.draft, state.mentionQuery, name)
        : appendMentionAt(state.draft, state.cursorPos, name);
      if (!res) return;
      setDismissedAt(null);
      applyTextAndCursor(res.text, res.cursor);
      inputRef.current?.focus();
    },
    [applyTextAndCursor],
  );

  const openClueZoom = useCallback((clues: readonly V2Clue[], index: number, node: CardNode | null) => {
    Keyboard.dismiss();
    const show = (from: Box | null) => setZoom({ album: clues, index, from });
    if (!node) return show(null);
    node.measureInWindow((x, y, bw, bh) => show(bw > 0 ? { x, y, w: bw, h: bh } : null));
  }, []);

  const openGallery = useCallback((clues: readonly V2Clue[]) => {
    setGallery({ clues, side: 'front' });
  }, []);

  const openSingleClueById = useCallback(
    (cardId: string) => {
      const found = allCardsById.get(cardId);
      if (found) setZoom({ album: [found], index: 0, from: null });
    },
    [allCardsById],
  );

  const openSheet = useCallback(() => {
    setPlusOpen(false);
    setSheetDraftIds([...p.attachedCardIds]);
    setSheetQuery('');
    setSheetBookmarkedOnly(false);
    setSheetRound(null);
    setSheetPerson(null);
    setSheetOpen(true);
  }, [p.attachedCardIds]);

  const clueIndexById = useMemo(
    () => new Map((p.clueIndexCards ?? []).map(card => [card.cardId, card])),
    [p.clueIndexCards],
  );
  const sheetFacets = useMemo(() => extractClueFacets(p.availableCards), [p.availableCards]);
  const hasSheetFacets = sheetFacets.rounds.length > 0 || sheetFacets.persons.length > 0;
  const activeSheetRound = sheetRound && sheetFacets.rounds.includes(sheetRound) ? sheetRound : null;
  const activeSheetPerson = sheetPerson && sheetFacets.persons.includes(sheetPerson) ? sheetPerson : null;
  const filteredSheetCards = useMemo(() => {
    const criteria = {
      bookmarkedOnly: sheetBookmarkedOnly,
      round: activeSheetRound,
      person: activeSheetPerson,
      query: sheetQuery,
    };
    return p.availableCards.filter(card =>
      matchesClueFacets(card, criteria, q => {
        const indexCard = clueIndexById.get(card.id);
        if (indexCard) return matchesClue(indexCard, q, card.opened);
        const norm = q.trim().toLowerCase();
        return (
          card.group.toLowerCase().includes(norm) ||
          p.groupName(card.group).toLowerCase().includes(norm) ||
          String(card.order) === norm
        );
      }),
    );
  }, [p, clueIndexById, sheetBookmarkedOnly, activeSheetRound, activeSheetPerson, sheetQuery]);
  const clearSheetFilters = useCallback(() => {
    setSheetQuery('');
    setSheetBookmarkedOnly(false);
    setSheetRound(null);
    setSheetPerson(null);
  }, []);

  const groupedSheetCards = useMemo(() => {
    const groups = new Map<string, V2Clue[]>();
    for (const card of filteredSheetCards) {
      const indexCard = clueIndexById.get(card.id);
      const phaseLabel =
        indexCard?.phaseTitle?.trim() ||
        groupPath(card.group).round ||
        p.groupName(card.group) ||
        '其他线索';
      const bucket = groups.get(phaseLabel);
      if (bucket) bucket.push(card);
      else groups.set(phaseLabel, [card]);
    }
    return Array.from(groups.entries()).map(([phase, cards]) => ({ phase, cards }));
  }, [filteredSheetCards, clueIndexById, p]);

  const commitSheet = useCallback(() => {
    if (p.availableCards.length === 0 || sheetDraftIds.length === 0) return;
    p.onAttachCardsChange(sheetDraftIds.slice(0, MAX_ATTACHED));
    setSheetOpen(false);
  }, [p, sheetDraftIds]);

  const toggleSheetCard = useCallback((id: string) => {
    if (sheetDraftIds.includes(id)) {
      setSheetDraftIds(prev => prev.filter(x => x !== id));
      return;
    }
    if (sheetDraftIds.length >= MAX_ATTACHED) {
      showLocalTip('最多附带 3 张线索卡');
      return;
    }
    setSheetDraftIds(prev => (prev.includes(id) || prev.length >= MAX_ATTACHED ? prev : [...prev, id]));
  }, [sheetDraftIds, showLocalTip]);

  // 滚动跟随
  const scrollToLatest = useCallback((animated = false) => {
    followingRef.current = true;
    setReadingHistory(false);
    scrollRef.current?.scrollToEnd({ animated });
  }, []);

  const handleScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    metricsRef.current = { contentH: contentSize.height, layoutH: layoutMeasurement.height, scrollY: contentOffset.y };
    const distance = contentSize.height - layoutMeasurement.height - contentOffset.y;
    const away = distance > 120;
    followingRef.current = !away;
    setReadingHistory(away);
  }, []);

  const handleContentSizeChange = useCallback((_w: number, ch: number) => {
    metricsRef.current.contentH = ch;
    if (followingRef.current && !pendingFocusIdRef.current) {
      scrollRef.current?.scrollToEnd({ animated: false });
    }
  }, []);

  const handleLayoutScroll = useCallback((e: { nativeEvent: { layout: { height: number } } }) => {
    metricsRef.current.layoutH = e.nativeEvent.layout.height;
    if (followingRef.current && !pendingFocusIdRef.current) {
      scrollRef.current?.scrollToEnd({ animated: false });
    }
  }, []);

  const { onFocusMessageHandled } = p;
  const scrollToFocusedMessage = useCallback(
    (targetId: string): boolean => {
      const y = messageOffsetsRef.current.get(targetId);
      if (y === undefined) return false;
      followingRef.current = false;
      setReadingHistory(true);
      scrollRef.current?.scrollTo({ y: Math.max(0, y - 48), animated: true });
      pendingFocusIdRef.current = null;
      onFocusMessageHandled?.();
      return true;
    },
    [onFocusMessageHandled],
  );

  useEffect(() => {
    if (!p.focusMessageId) {
      pendingFocusIdRef.current = null;
      return;
    }
    pendingFocusIdRef.current = p.focusMessageId;
    scrollToFocusedMessage(p.focusMessageId);
  }, [p.focusMessageId, p.messages, scrollToFocusedMessage]);

  const whisperHeaderShifted = p.section === 'whisper' && p.frame.network !== 'online';
  const adminBannerVisible = Boolean(p.adminNotice);
  const topPillVisible = Boolean(p.downloadBanner || p.topOverlay);
  const chatW = Math.min(tall ? 738 : 880, Math.max(280, w - 48 - dl - dr));
  const chatLeft = dl + (w - dl - dr - chatW) / 2;
  const chTop = 66 + dt + (whisperHeaderShifted ? 34 : 0) + (adminBannerVisible ? 54 : 0) + (topPillVisible ? 56 : 0);
  const chBottom = androidKeyboardVisible ? 148 : 208 + db;
  const chHeight = Math.max(200, h - chTop - chBottom);
  const maxListBottom = Math.max(0, h - chTop - 120);

  const inputLiftStyle = useAnimatedStyle(() => ({
    bottom: v2ChatInputBottom(androidKeyboardVisible, keyboardInset.value, db),
  }), [androidKeyboardVisible, db, keyboardInset]);

  const listLiftStyle = useAnimatedStyle(() => ({
    bottom: Math.min(maxListBottom, v2ChatListBottom(androidKeyboardVisible, keyboardInset.value, db)),
  }), [androidKeyboardVisible, db, keyboardInset, maxListBottom]);

  const sheetBaseHeight = (p.availableCards.length > 0 ? 484 : 430) + db;
  const sheetTopReserve = Math.max(16, insets.top + 12);
  const sheetPadX = w < 640 ? 20 : 48;
  const sheetKeyboardStyle = useAnimatedStyle(() => {
    const kb = Math.max(0, keyboardInset.value);
    const availH = Math.max(180, h - sheetTopReserve - kb);
    const sheetH = Math.min(sheetBaseHeight, availH);
    return {
      bottom: kb,
      height: sheetH,
      maxHeight: availH,
      paddingBottom: kb > 0 ? 8 : db,
    };
  }, [h, sheetTopReserve, sheetBaseHeight, db, keyboardInset]);

  const [inputHeight, setInputHeight] = useState(46);
  useEffect(() => {
    if (p.draft.length === 0) {
      setInputHeight(46);
    }
  }, [p.draft]);
  const composerHeight = Math.max(64, Math.min(138, inputHeight + 18));

  const placeholderText = p.placeholderOverride
    ? p.placeholderOverride
    : p.voiceState === 'transcribing'
      ? '正在识别语音'
      : !p.online
        ? '离线，草稿已保留，联网后请手动发送'
        : p.section === 'whisper'
          ? '只对主持人说'
          : '对大家说';

  const hasContentToSend = p.draft.trim().length > 0;
  const submit = () => {
    if (!hasContentToSend) return;
    if (p.voiceState !== 'idle') {
      showLocalTip('语音处理中，请稍候再发');
      return;
    }
    if (p.inputLocked || p.sendLocked) {
      showLocalTip('正在发送或同步中，请稍候');
      return;
    }
    if (!p.online) return p.onOfflineSend?.();
    scrollToLatest();
    p.onSend();
  };

  // 状态条 .nb 显示逻辑：hostBusy > playback > advanceProposal
  const showAdvanceBar =
    p.section === 'talk' &&
    p.advanceProposal != null &&
    !p.hostBusy &&
    p.playback === 'idle' &&
    !p.messages.some(m => m.kind === 'host' && m.proposal && !m.proposal.handled && (m.revealedCount == null || m.revealedCount >= [...m.text].length));

  const statusBarVisible = p.hostBusy || p.playback !== 'idle' || showAdvanceBar;
  const staggerBackLatest = readingHistory && statusBarVisible && chatW < 620;
  const nbBottom = composerHeight + 14;
  const backLatestBottom = staggerBackLatest ? composerHeight + 74 : nbBottom;

  const { announce: announceChat, LiveRegion: chatLiveRegion } = useLiveAnnouncement({
    mode: 'status',
    minIntervalMs: 800,
    testID: 'chat-live-status',
  });
  const announcedCompletedHostIdsRef = useRef<Set<string> | null>(null);
  const prevVoiceStateRef = useRef(p.voiceState);

  useEffect(() => {
    const completedHostMsgs = p.messages.filter(
      (m): m is Extract<ChatMessage, { kind: 'host' }> =>
        m.kind === 'host' && (m.revealedCount == null || m.revealedCount >= [...m.text].length),
    );
    if (announcedCompletedHostIdsRef.current === null) {
      announcedCompletedHostIdsRef.current = new Set(completedHostMsgs.map(m => m.id));
      return;
    }
    const newlyCompleted = completedHostMsgs.filter(m => !announcedCompletedHostIdsRef.current!.has(m.id));
    if (newlyCompleted.length > 0) {
      for (const m of newlyCompleted) announcedCompletedHostIdsRef.current.add(m.id);
      const latest = newlyCompleted[newlyCompleted.length - 1]!;
      const preview = latest.text.trim();
      if (preview) {
        announceChat(`主持人：${preview}`);
      }
    }
  }, [p.messages, announceChat]);

  useEffect(() => {
    const prev = prevVoiceStateRef.current;
    prevVoiceStateRef.current = p.voiceState;
    if (prev !== p.voiceState) {
      if (p.voiceState === 'recording') {
        announceChat('开始录音', { force: true });
      } else if (p.voiceState === 'transcribing') {
        announceChat('正在识别语音', { force: true });
      }
    }
  }, [p.voiceState, announceChat]);

  const logAriaProps = {
    role: 'log',
    'aria-live': 'off',
  } as Record<string, unknown>;

  const frameOverlay = (
    <>
      {p.downloadBanner && <DownloadBannerPill state={p.downloadBanner.state} progress={p.downloadBanner.progress} onRetry={p.onDownloadBannerPress} />}
      {!p.downloadBanner && p.topOverlay}

      {/* + 更多菜单点击外部关闭遮罩（置于抬升停靠层之下） */}
      {plusOpen && p.section === 'talk' && (
        <Pressable
          testID="talk-plus-backdrop"
          accessibilityRole="button"
          accessibilityLabel="关闭更多操作"
          onPress={() => setPlusOpen(false)}
          style={[StyleSheet.absoluteFill, styles.plusBackdrop]}
        />
      )}

      {/* 随键盘同步抬升的底部停靠层：输入栏与全部底部浮层共用同一 bottom 动画 */}
      <Animated.View testID="chat-bottom-dock" pointerEvents="box-none" style={[styles.bottomDock, inputLiftStyle]}>
        {/* 回到最新按钮 .cap.jl */}
        {readingHistory && (
          <View testID="chat-back-latest-wrap" style={[styles.backLatestWrap, { right: chatLeft, bottom: backLatestBottom }]}>
            <V2Pressable
              testID="chat-back-latest"
              feedback="scale"
              accessibilityRole="button"
              accessibilityLabel="回到最新"
              onPress={() => scrollToLatest(true)}
            >
              {({ pressed }) => (
                <Capsule radius={26} pressed={pressed} style={styles.backLatestCap}>
                  <Text style={{ fontFamily: SONG, fontWeight: '600', fontSize: 18, color: c.ink }}>回到最新</Text>
                </Capsule>
              )}
            </V2Pressable>
          </View>
        )}

        {/* 状态与推进控制浮条 .nb */}
        {statusBarVisible && (
          <View testID="chat-nb-wrap" pointerEvents="box-none" style={[styles.nbWrap, { bottom: nbBottom }]}>
            <Rise from={22} duration={APP_MOTION.ringEnter.duration}>
              <Capsule
                radius={26}
                style={[
                  styles.nbCap,
                  { paddingLeft: 20, paddingRight: p.hostBusy ? 20 : 5 },
                ]}
              >
                {p.hostBusy ? (
                  <LiveStatusRegion mode="status" testID="chat-host-busy-status" accessibilityLabel="正在回应">
                    <WaveBars seed={3} count={5} height={30} running />
                  </LiveStatusRegion>
                ) : p.playback !== 'idle' ? (
                  <LiveStatusRegion
                    mode="status"
                    testID="chat-playback-status"
                    accessibilityLabel={p.playback === 'speaking' ? '主持人正在说' : '已暂停'}
                    style={styles.nbInner}
                  >
                    <WaveBars seed={7} count={18} height={30} running={p.playback === 'speaking'} style={{ marginRight: 12 }} />
                    <ExtraIconButton
                      testID="talk-playback-toggle"
                      icon={p.playback === 'speaking' ? 'pause' : 'play'}
                      size={42}
                      iconSize={19}
                      label={p.playback === 'speaking' ? '暂停播报' : '继续播报'}
                      onPress={p.onTogglePlayback}
                    />
                    <ExtraIconButton
                      testID="talk-playback-stop"
                      icon="stop"
                      size={42}
                      iconSize={19}
                      label="停止播报"
                      onPress={p.onStopPlayback}
                    />
                  </LiveStatusRegion>
                ) : p.advanceProposal ? (
                  <LiveStatusRegion mode="status" testID="chat-proposal-status" style={styles.nbInner}>
                    {p.isAdmin ? (
                      <HoldRingInline
                        testID="proposal-confirm-btn"
                        key={p.advanceProposal.scope}
                        text={p.advanceProposal.actionLabel ?? `按住进入${p.advanceProposal.phaseName}`}
                        holdMs={p.advanceProposal.holdMs}
                        disabled={p.advanceProposal.disabled}
                        onStart={p.advanceProposal.onHoldStart}
                        onCancel={p.advanceProposal.onHoldCancel}
                        onDone={p.advanceProposal.onConfirm}
                      />
                    ) : (
                      <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 17, color: c.ink2, paddingRight: 14 }}>
                        {`等${p.advanceProposal.adminName || '管理员'}进入${p.advanceProposal.phaseName}`}
                      </Text>
                    )}
                    <IconButton
                      testID="proposal-dismiss-btn"
                      icon="x"
                      size={19}
                      label="稍后"
                      style={{ width: 42, height: 42 }}
                      onPress={p.advanceProposal.onDismiss}
                    />
                  </LiveStatusRegion>
                ) : null}
              </Capsule>
            </Rise>
          </View>
        )}

        {/* @ 提及浮条 */}
        {mentionBarOpen && (mentionCandidates.showHost || mentionCandidates.peers.length > 0) && (
          <View
            testID="talk-mention-bar"
            style={[
              styles.mentionBar,
              {
                left: Math.max(16, chatLeft - 25),
                maxWidth: w - Math.max(16, chatLeft - 25) - 16,
                bottom: composerHeight + 10,
                backgroundColor: c.pop,
                boxShadow: `${SHADOW.toast}, 0 0 0 1px ${c.hair}`,
              },
            ]}
          >
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={{ gap: 8, alignItems: 'center' }}>
              {mentionCandidates.showHost && (
                <V2Pressable
                  testID="mention-item-host"
                  feedback="soft"
                  accessibilityRole="button"
                  accessibilityLabel="主持人，提及主持人"
                  onPress={() => insertMentionByName(HOST_MENTION)}
                  style={styles.mentionItem}
                >
                  <ChatAvatarThumb avatar={p.hostAvatar} size={36} />
                  <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 17, color: c.ink }}>主持人</Text>
                </V2Pressable>
              )}
              {mentionCandidates.peers.map(peer => (
                <V2Pressable
                  key={peer.id}
                  testID={`mention-item-${peer.id}`}
                  feedback="soft"
                  accessibilityRole="button"
                  accessibilityLabel={`${peer.name}，提及`}
                  onPress={() => insertMentionByName(peer.name)}
                  style={styles.mentionItem}
                >
                  <ChatAvatarThumb avatar={peer.avatar} size={36} />
                  <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 17, color: c.ink }}>{peer.name}</Text>
                </V2Pressable>
              ))}
            </ScrollView>
          </View>
        )}

        {/* + 更多菜单 .pl0 */}
        {plusOpen && p.section === 'talk' && (
          <Rise
            from={18}
            duration={APP_MOTION.fadeQuick.duration}
            style={[
              styles.plusMenu,
              {
                right: Math.max(20, chatLeft + 50),
                bottom: composerHeight + 10,
                backgroundColor: mix(c.pop, 0.94),
                boxShadow: `${SHADOW.toast}, 0 0 0 0.5px ${c.hair}`,
              },
            ]}
          >
            <V2Pressable
              testID="talk-attach-btn"
              feedback="soft"
              accessibilityRole="button"
              accessibilityLabel="附卡"
              onPress={openSheet}
              style={styles.plusItem}
            >
              <ExtraIcon name="card" size={22} color={c.ink} />
              <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 19, color: c.ink }}>附卡</Text>
            </V2Pressable>
          </Rise>
        )}

        {/* 底部输入栏 .ip */}
        <View style={[styles.ipWrap, { left: chatLeft, width: chatW, bottom: 0 }]}>
        <Capsule radius={32} style={styles.ipCap}>
          {p.section === 'talk' && (
            <ChatAvatarButton
              testID="talk-ask-host"
              avatar={p.hostAvatar}
              size={48}
              ring={false}
              label="问主持人"
              onPress={() => {
                setPlusOpen(false);
                if (mentionsHost(p.draft)) inputRef.current?.focus();
                else insertMentionByName(HOST_MENTION);
              }}
            />
          )}

          {attachedCards.map(card => {
            const landscape = card.ratio > 1;
            const hCard = landscape ? 34 : 48;
            return (
              <V2Pressable
                key={card.id}
                testID={`composer-attached-${card.id}`}
                feedback="scale"
                accessibilityRole="button"
                accessibilityLabel={`移除附卡 ${p.groupName(card.group)} 第 ${card.order} 张`}
                onLongPress={() => openSingleClueById(card.id)}
                onPress={() => p.onAttachCardsChange(p.attachedCardIds.filter(id => id !== card.id))}
                style={{ marginLeft: 4 }}
              >
                <View style={{ height: hCard, width: hCard * faceRatio(card), borderRadius: 5, overflow: 'hidden' }}>
                  <ClueFace
                    clue={card}
                    side={faceSide(card, card.showBack)}
                    image={p.clueImage}
                    size="thumb"
                    height={hCard}
                    radius={5}
                    groupName={p.groupName(card.group)}
                  />
                </View>
              </V2Pressable>
            );
          })}

          {p.voiceState === 'recording' ? (
            <View style={styles.recordingWave} accessibilityLabel={p.voiceIntent === 'direct' ? '正在录直发语音' : '正在听'}>
              <WaveBars seed={5} count={tall ? 44 : 60} height={40} running />
              {typeof p.voiceSeconds === 'number' && (
                <Text style={{ fontFamily: FONT.sans, fontSize: 14, color: c.acc, marginLeft: 8 }}>{p.voiceSeconds}s</Text>
              )}
            </View>
          ) : (
            <View style={[styles.ipInputWrap, { minHeight: 46, maxHeight: 120 }]}>
              <V2TextInput
                ref={inputRef}
                testID="chat-text-input"
                accessibilityLabel="输入"
                multiline
                maxLength={300}
                editable={!p.inputLocked && p.voiceState !== 'transcribing'}
                value={p.draft}
                selection={controlledSel}
                onChangeText={handleTextChange}
                onContentSizeChange={e => {
                  const nextH = Math.ceil(e.nativeEvent.contentSize.height);
                  if (Number.isFinite(nextH) && nextH > 0) {
                    setInputHeight(Math.max(46, Math.min(120, nextH)));
                  }
                }}
                onSelectionChange={e => setCursorPos(e.nativeEvent.selection.start)}
                onCompositionStart={() => {
                  composingRef.current = true;
                }}
                onCompositionEnd={() => {
                  composingRef.current = false;
                }}
                scrollEnabled={inputHeight >= 120}
                textAlignVertical="center"
                focusRingRadius={22}
                placeholder={placeholderText}
                placeholderTextColor={c.ink3}
                returnKeyType="send"
                onSubmitEditing={submit}
                style={[styles.ipInput, { color: c.ink, height: inputHeight }]}
              />
            </View>
          )}

          {p.canUndoVoice && p.onUndoVoice && (
            <ExtraIconButton testID="talk-undo-voice" icon="undo" label="撤回语音" onPress={p.onUndoVoice} />
          )}

          {p.section === 'talk' && p.allowHints && (
            <ExtraIconButton
              testID="talk-hint-btn"
              icon="hint"
              label="要提示"
              disabled={p.hintDisabled || p.hostBusy}
              onPress={() => {
                setPlusOpen(false);
                p.onOpenHints?.();
              }}
            />
          )}

          {p.section === 'whisper' ? (
            <ExtraIconButton testID="whisper-attach-btn" icon="card" label="附卡" onPress={openSheet} />
          ) : (
            <ExtraIconButton
              testID="talk-more-btn"
              icon="plus"
              label="更多操作"
              on={plusOpen}
              onPress={() => setPlusOpen(v => !v)}
            />
          )}

          {p.voiceState === 'recording' ? (
            <View style={[styles.micPulseRing, { boxShadow: `0 0 0 8px ${mix(c.acc, 0.18)}` }]}>
              <ExtraIconButton
                testID="talk-mic-btn"
                icon="stop"
                accent
                size={48}
                iconSize={19}
                label={p.voiceIntent === 'direct' ? '发送直发语音' : '结束录音'}
                onPress={p.voiceIntent === 'direct' && p.onDirectVoicePress ? p.onDirectVoicePress : p.onMicPress}
              />
            </View>
          ) : (
            <>
              {p.onDirectVoicePress && (
                <V2Pressable
                  testID="talk-direct-voice-btn"
                  feedback="scale"
                  accessibilityRole="button"
                  accessibilityLabel="直发语音"
                  accessibilityState={{ disabled: p.voiceState === 'transcribing' || p.sendLocked || !p.online }}
                  disabled={p.voiceState === 'transcribing' || p.sendLocked || !p.online}
                  onPress={p.onDirectVoicePress}
                  style={[
                    styles.directVoiceBtn,
                    {
                      borderColor: c.controlBorder,
                      backgroundColor: mix(c.acc, 0.1),
                      opacity: p.voiceState === 'transcribing' || p.sendLocked || !p.online ? 0.45 : 1,
                    },
                  ]}
                >
                  <Text style={{ fontFamily: SONG, fontWeight: '600', fontSize: 15, color: c.acc }}>直发语音</Text>
                </V2Pressable>
              )}
              {hasContentToSend ? (
                <>
                  <ExtraIconButton
                    testID="talk-mic-btn"
                    icon="mic"
                    label="语音输入"
                    disabled={p.voiceState === 'transcribing'}
                    onPress={p.onMicPress}
                  />
                  <ExtraIconButton
                    testID="talk-send-btn"
                    icon="send"
                    accent
                    size={48}
                    label="发送"
                    disabled={p.sendLocked || p.voiceState === 'transcribing'}
                    accessibilityState={{ disabled: !p.online || p.sendLocked || p.voiceState === 'transcribing' }}
                    style={{ marginLeft: 4 }}
                    onPress={submit}
                  />
                </>
              ) : (
                <ExtraIconButton
                  testID="talk-mic-btn"
                  icon="mic"
                  accent
                  size={48}
                  label="语音输入"
                  disabled={p.voiceState === 'transcribing'}
                  style={{ marginLeft: 4 }}
                  onPress={p.onMicPress}
                />
              )}
            </>
          )}
        </Capsule>
        </View>

        {(p.tip || localTip) && (
          <Toast
            text={(p.tip || localTip)!}
            bottom={144}
            onPress={() => {
              if (p.tip) p.onDismissTip?.();
              else setLocalTip(null);
            }}
            label={`关闭提示：${p.tip || localTip}`}
          />
        )}
      </Animated.View>
    </>
  );

  return (
    <View style={StyleSheet.absoluteFill}>
      <Frame {...p.frame} section={p.section} hideNav={androidKeyboardVisible} overlay={frameOverlay}>
        {chatLiveRegion}
        {/* 屏幕主标题：私聊可见展示，公聊视觉隐藏供读屏定位 */}
        {p.section === 'whisper' ? (
          <View
            pointerEvents="none"
            style={[
              styles.pvtWrap,
              {
                top: whisperHeaderShifted ? 64 + dt : 14 + dt,
                height: whisperHeaderShifted ? 36 : 50,
              },
            ]}
          >
            <ScreenHeading
              level={1}
              testID="chat-screen-heading"
              style={{ fontFamily: SONG, fontWeight: '600', fontSize: 19, color: c.acc }}
            >
              私聊 · 主持人
            </ScreenHeading>
            <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 16, color: c.ink2 }}>
              {p.privateSubtitle ?? '仅你可见'}
            </Text>
          </View>
        ) : (
          <ScreenHeading level={1} visuallyHidden testID="chat-screen-heading">
            对话
          </ScreenHeading>
        )}

        {/* 消息流 .ch */}
        <Animated.View
          testID="chat-list-frame"
          style={[
            { position: 'absolute', left: chatLeft, width: chatW, top: chTop },
            listLiftStyle,
          ]}
        >
          <FadeMask
            style={StyleSheet.absoluteFill}
            fades={[
              {
                axis: 'y',
                stops: [
                  [0, 0],
                  [Math.min(0.45, 90 / chHeight), 1],
                  [Math.max(0.55, 1 - 24 / chHeight), 1],
                  [1, 0],
                ],
              },
            ]}
          >
          <ScrollView
            ref={scrollRef}
            testID="chat-scroll-list"
            accessibilityLabel={p.section === 'whisper' ? '私聊消息记录' : '对话消息记录'}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            scrollEventThrottle={16}
            onScroll={handleScroll}
            onContentSizeChange={handleContentSizeChange}
            onLayout={handleLayoutScroll}
            onTouchStart={() => {
              if (plusOpen) setPlusOpen(false);
              if (mentionBarOpen && mentionQuery) setDismissedAt(mentionQuery.start);
            }}
            contentContainerStyle={[
              styles.chatContent,
              adminBannerVisible && styles.chatContentAdminBanner,
              p.messages.length === 0 && styles.chatContentEmpty,
              { paddingBottom: (statusBarVisible ? 88 : 24) + Math.max(0, composerHeight - 64) },
            ]}
            {...logAriaProps}
          >
            {p.messages.length > 0 && (
              <View style={{ marginBottom: 10, gap: 6 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
                  <Pressable
                    testID="chat-filter-toggle"
                    accessibilityRole="button"
                    accessibilityLabel={historySearchOpen ? '收起消息筛选' : '搜索与筛选消息'}
                    onPress={() => {
                      if (historySearchOpen) {
                        setHistorySearchQuery('');
                        setHistorySpeakerFilter('all');
                      }
                      setHistorySearchOpen((v) => !v);
                    }}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 4,
                      borderRadius: 999,
                      borderWidth: 1,
                      borderColor: historySearchOpen || historySearchQuery || historySpeakerFilter !== 'all' ? c.acc : c.hair,
                      backgroundColor: historySearchOpen ? c.soft : 'transparent',
                    }}
                  >
                    <Text style={{ fontSize: 12, color: historySearchOpen ? c.acc : c.ink2 }}>
                      {historySearchOpen ? '收起筛选' : '搜索 / 筛选'}
                    </Text>
                  </Pressable>
                </View>
                {historySearchOpen && (
                  <View
                    testID="chat-filter-bar"
                    style={{
                      gap: 8,
                      padding: 8,
                      borderRadius: 12,
                      borderWidth: 1,
                      borderColor: c.hair,
                      backgroundColor: c.soft,
                    }}
                  >
                    <TextInput
                      testID="chat-search-input"
                      value={historySearchQuery}
                      onChangeText={setHistorySearchQuery}
                      placeholder="搜索聊天关键词…"
                      placeholderTextColor={c.ink3}
                      accessibilityLabel="搜索聊天关键词"
                      style={{
                        minHeight: 34,
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: c.hair,
                        color: c.ink,
                        fontSize: 13,
                      }}
                    />
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                      {speakerOptions.map((opt) => {
                        const active = historySpeakerFilter === opt.key;
                        return (
                          <Pressable
                            key={opt.key}
                            testID={`chat-speaker-chip-${opt.key}`}
                            accessibilityRole="button"
                            accessibilityState={{ selected: active }}
                            onPress={() => setHistorySpeakerFilter(opt.key)}
                            style={{
                              paddingHorizontal: 10,
                              paddingVertical: 4,
                              borderRadius: 999,
                              borderWidth: 1,
                              borderColor: active ? c.acc : c.hair,
                              backgroundColor: active ? c.acc : 'transparent',
                            }}
                          >
                            <Text style={{ fontSize: 12, color: active ? c.bg : c.ink2 }}>
                              {opt.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  </View>
                )}
              </View>
            )}
            {p.messages.length === 0 ? (
              <View testID="chat-empty-state" style={styles.emptyState}>
                <Text style={[styles.emptyTitle, { color: c.ink2 }]}>
                  {p.section === 'whisper' ? '还没有私聊记录' : '还没有对话记录'}
                </Text>
                <Text style={[styles.emptyHint, { color: c.ink3 }]}>
                  {p.section === 'whisper' ? '在下方输入内容，消息仅你和主持人可见' : '在下方发一句话，或等主持人开场'}
                </Text>
              </View>
            ) : filteredMessages.length === 0 ? (
              <View testID="chat-filter-empty" style={styles.emptyState}>
                <Text style={[styles.emptyTitle, { color: c.ink2 }]}>没有匹配的聊天记录</Text>
                <Text style={[styles.emptyHint, { color: c.ink3 }]}>请调整关键词或发言人筛选条件</Text>
              </View>
            ) : (
              filteredMessages.map((msg, idx) => {
                const prev = idx > 0 ? filteredMessages[idx - 1] : undefined;
                return (
                  <View
                    key={msg.id}
                    testID={`chat-msg-row-${msg.id}`}
                    onLayout={(e) => {
                      messageOffsetsRef.current.set(msg.id, e.nativeEvent.layout.y);
                      if (pendingFocusIdRef.current === msg.id) {
                        scrollToFocusedMessage(msg.id);
                      }
                    }}
                  >
                    <MessageItem
                      msg={msg}
                      prev={prev}
                      chatW={chatW}
                      hostAvatar={p.hostAvatar}
                      meAvatar={p.meAvatar}
                      hostModelLabel={p.hostModelLabel}
                      mentionNames={mentionNames}
                      clueIndexCards={p.clueIndexCards}
                      allCardsById={allCardsById}
                      clueImage={p.clueImage}
                      groupName={p.groupName}
                      onPressHostAvatar={p.onPressHostAvatar}
                      onPressMeAvatar={p.onPressMeAvatar}
                      onLongPressAvatar={p.section === 'talk' ? insertMentionByName : undefined}
                      onOpenClues={openClueZoom}
                      onOpenSingleClueId={openSingleClueById}
                      onOpenGallery={openGallery}
                      onLongPressMessageText={p.onLongPressMessageText}
                    />
                  </View>
                );
              })
            )}
          </ScrollView>
          </FadeMask>
        </Animated.View>

      </Frame>

      {/* 附卡抽屉 .sh */}
      {sheetOpen && (
        <WebDialogContainer
          visible={sheetOpen}
          onClose={() => setSheetOpen(false)}
          accessibilityLabel="选择要引用的线索"
          accessibilityViewIsModal
          testID="clue-attach-sheet"
          style={[StyleSheet.absoluteFill, { zIndex: V2_LAYERS.sheet }]}
        >
          <BackdropBlur opacity={0.6} blurPx={10} onPress={() => setSheetOpen(false)} label="关闭附卡抽屉" />
          <Animated.View
            testID="clue-attach-sheet-panel"
            style={[
              styles.sheet,
              {
                backgroundColor: mix(c.pop, 0.96),
                boxShadow: `0 -30px 80px ${mix(c.bg, 0.45)}, 0 0 0 1px ${c.hair}`,
              },
              sheetKeyboardStyle,
            ]}
          >
            <Rise
              from={80}
              duration={APP_MOTION.sheetShift.duration}
              style={styles.sheetInner}
            >
              <View style={[styles.sheetHd, { paddingLeft: sheetPadX + dl, paddingRight: Math.max(20, sheetPadX - 14) + dr }]}>
                <Text style={{ fontFamily: SONG, fontWeight: '600', fontSize: w < 640 ? 22 : 26, color: c.ink }}>选择要引用的线索</Text>
                <Text
                  testID={localTip ? 'clue-picker-limit-tip' : undefined}
                  accessibilityRole={localTip ? 'alert' : undefined}
                  style={{ fontFamily: SONG, fontWeight: '500', fontSize: w < 640 ? 15 : 17, color: localTip ? c.acc : c.ink2 }}
                >
                  {localTip
                    ? localTip
                    : p.availableCards.length === 0
                      ? '暂无可附线索'
                      : sheetDraftIds.length
                        ? `已选 ${sheetDraftIds.length} / ${MAX_ATTACHED}`
                        : `最多选 ${MAX_ATTACHED} 张`}
                </Text>
                <View style={{ flex: 1 }} />
                <RoundButton
                  testID="clue-picker-confirm"
                  text="附上"
                  size={w < 640 ? 58 : 72}
                  fontSize={w < 640 ? 17 : 19}
                  disabled={p.availableCards.length === 0 || sheetDraftIds.length === 0}
                  onPress={commitSheet}
                />
              </View>
              {p.availableCards.length > 0 && (
                <View style={[styles.sheetFilterBar, { paddingLeft: sheetPadX + dl, paddingRight: sheetPadX + dr }]}>
                  <View style={[styles.sheetSearch, { width: w < 640 ? Math.min(168, Math.max(120, Math.floor(w * 0.36))) : 196, borderColor: sheetSearchFocused ? c.acc : c.ink3 }]}>
                    <Icon name="find" size={18} color={c.ink2} />
                    <V2TextInput
                      testID="clue-picker-search-input"
                      accessibilityLabel="搜索线索卡"
                      value={sheetQuery}
                      onChangeText={setSheetQuery}
                      onFocusChange={setSheetSearchFocused}
                      placeholder="搜索线索"
                      placeholderTextColor={c.ink3}
                      returnKeyType="search"
                      autoCorrect={false}
                      style={[styles.sheetSearchInput, { color: c.ink }]}
                    />
                    {!!sheetQuery && (
                      <IconButton
                        testID="clue-picker-search-clear"
                        icon="x"
                        size={14}
                        label="清空线索搜索"
                        style={{ width: 32, height: 32 }}
                        onPress={() => setSheetQuery('')}
                      />
                    )}
                  </View>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.sheetChipsRow}
                    style={styles.sheetChipsScroll}
                  >
                    <V2Pressable
                      testID="clue-picker-filter-bookmarked"
                      accessibilityLabel="已收藏，仅看已收藏线索"
                      {...toggleButtonA11y(sheetBookmarkedOnly)}
                      onPress={() => setSheetBookmarkedOnly(v => !v)}
                      style={[
                        styles.sheetChip,
                        {
                          borderColor: sheetBookmarkedOnly ? c.acc : c.controlBorder,
                          backgroundColor: sheetBookmarkedOnly ? mix(c.acc, 0.16) : 'transparent',
                        },
                      ]}
                    >
                      <Icon name={sheetBookmarkedOnly ? 'starFill' : 'star'} size={14} color={sheetBookmarkedOnly ? c.acc : c.ink2} />
                      <Text style={{ fontFamily: SONG, fontSize: 15, fontWeight: sheetBookmarkedOnly ? '700' : '500', color: sheetBookmarkedOnly ? c.acc : c.ink2 }}>已收藏</Text>
                    </V2Pressable>
                    {hasSheetFacets && sheetFacets.rounds.map(r => {
                      const on = activeSheetRound === r;
                      return (
                        <V2Pressable
                          key={`sr-${r}`}
                          testID={`clue-picker-facet-round-${r}`}
                          accessibilityLabel={`${r}，筛选回合`}
                          {...toggleButtonA11y(on)}
                          onPress={() => setSheetRound(on ? null : r)}
                          style={[
                            styles.sheetChip,
                            { borderColor: on ? c.acc : c.controlBorder, backgroundColor: on ? mix(c.acc, 0.16) : 'transparent' },
                          ]}
                        >
                          <Text style={{ fontFamily: SONG, fontSize: 15, fontWeight: on ? '700' : '500', color: on ? c.acc : c.ink2 }}>{r}</Text>
                        </V2Pressable>
                      );
                    })}
                    {hasSheetFacets && sheetFacets.persons.map(person => {
                      const on = activeSheetPerson === person;
                      return (
                        <V2Pressable
                          key={`sp-${person}`}
                          testID={`clue-picker-facet-person-${person}`}
                          accessibilityLabel={`${person}，筛选人物`}
                          {...toggleButtonA11y(on)}
                          onPress={() => setSheetPerson(on ? null : person)}
                          style={[
                            styles.sheetChip,
                            { borderColor: on ? c.acc : c.controlBorder, backgroundColor: on ? mix(c.acc, 0.16) : 'transparent' },
                          ]}
                        >
                          <Text style={{ fontFamily: SONG, fontSize: 15, fontWeight: on ? '700' : '500', color: on ? c.acc : c.ink2 }}>{person}</Text>
                        </V2Pressable>
                      );
                    })}
                  </ScrollView>
                </View>
              )}
              {p.availableCards.length === 0 ? (
                <View testID="clue-picker-empty" style={[styles.sheetBody, styles.sheetEmpty]}>
                  <Text style={[styles.emptyTitle, { color: c.ink2 }]}>还没有可附上的线索卡</Text>
                  <Text style={[styles.emptyHint, { color: c.ink3 }]}>等搜证获得线索后，可在这里选择并引用</Text>
                </View>
              ) : filteredSheetCards.length === 0 ? (
                <View testID="clue-picker-no-match" style={[styles.sheetBody, styles.sheetEmpty]}>
                  <Text style={[styles.emptyTitle, { color: c.ink2 }]}>没有匹配的线索卡</Text>
                  <TextButton testID="clue-picker-filter-reset" text="清除筛选" on onPress={clearSheetFilters} />
                </View>
              ) : (
                <ScrollView
                  testID="clue-picker-card-strip"
                  showsVerticalScrollIndicator={false}
                  contentContainerStyle={[styles.sheetGroupedBody, { paddingHorizontal: sheetPadX }]}
                  style={styles.sheetBody}
                >
                  {groupedSheetCards.map(group => (
                    <View key={group.phase} testID={`clue-picker-phase-group-${group.phase}`} style={styles.sheetPhaseGroup}>
                      <Text
                        testID="clue-picker-phase-header"
                        style={[styles.sheetPhaseHeader, { color: c.ink2 }]}
                      >
                        {`${group.phase}（${group.cards.length}）`}
                      </Text>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.sheetPhaseRow}
                      >
                        {group.cards.map(card => {
                          const picked = sheetDraftIds.includes(card.id);
                          const limitReached = !picked && sheetDraftIds.length >= MAX_ATTACHED;
                          const cardH = card.ratio > 1 ? 150 : 204;
                          return (
                            <View
                              key={card.id}
                              style={[
                                { transform: [{ translateY: picked ? -14 : 0 }] },
                                picked && {
                                  borderRadius: 10,
                                  boxShadow: `0 0 0 4px ${c.acc}`,
                                },
                                limitReached && { opacity: 0.45 },
                              ]}
                            >
                              <ClueThumb
                                clue={card}
                                height={cardH}
                                radius={10}
                                ring={false}
                                shadow={!picked}
                                image={p.clueImage}
                                groupName={p.groupName(card.group)}
                                onOpen={() => toggleSheetCard(card.id)}
                              />
                            </View>
                          );
                        })}
                      </ScrollView>
                    </View>
                  ))}
                </ScrollView>
              )}
            </Rise>
          </Animated.View>
        </WebDialogContainer>
      )}

      {/* 多张公开线索扇形画廊 .ga */}
      {gallery && galleryCards.length > 0 && galleryCards.length === gallery.clues.length && (
        <PageErrorBoundary scope="clue-fan-gallery">
          <ClueFanGallery
            visible
            clues={galleryCards}
            image={p.clueImage}
            groupName={p.groupName}
            side={gallery.side}
            onChangeSide={side => setGallery(prev => (prev ? { ...prev, side } : null))}
            onOpenCard={(clue, node) => {
              const idx = Math.max(0, gallery.clues.findIndex(c => c.id === clue.id));
              openClueZoom(galleryCards, idx, node);
            }}
            onClose={() => setGallery(null)}
          />
        </PageErrorBoundary>
      )}

      {/* 线索放大看大图 */}
      {zoom && album[zoom.index] && (p.cardActions || album.length === zoom.album.length) && (
        <PageErrorBoundary scope="clue-zoom" resetKey={album[zoom.index]?.id}>
          <ClueZoom
            album={album}
            index={zoom.index}
            from={zoom.from}
            total={album.length}
            positionOf={cl => album.indexOf(cl) + 1}
            image={p.clueImage}
            groupName={p.groupName}
            cardActions={p.cardActions}
            onFlip={p.onFlipClue}
            onToggleSeen={p.onToggleClueSeen}
            onToggleBookmark={p.onToggleClueBookmark}
            onShown={p.onClueShown}
            onStep={index => setZoom(prev => (prev ? { ...prev, index, from: null } : null))}
            onToGroup={p.onJumpToClues ? () => { setZoom(null); setGallery(null); p.onJumpToClues?.(album[zoom.index]?.id); } : undefined}
            onClose={() => setZoom(null)}
          />
        </PageErrorBoundary>
      )}

      {p.extraOverlay}
      {p.avatarPicker && <AvatarPickerModal {...p.avatarPicker} />}
      <AdminNoticeBanner visible={Boolean(p.adminNotice)} topOffset={whisperHeaderShifted ? 36 : 0} />
    </View>
  );
}

// ---------- 单条消息 ----------
const MessageItem = React.memo(function MessageItem({
  msg,
  prev,
  chatW,
  hostAvatar,
  meAvatar,
  hostModelLabel,
  mentionNames,
  clueIndexCards,
  allCardsById: _allCardsById,
  clueImage,
  groupName,
  onPressHostAvatar,
  onPressMeAvatar,
  onLongPressAvatar,
  onOpenClues,
  onOpenSingleClueId,
  onOpenGallery,
  onLongPressMessageText,
}: {
  msg: ChatMessage;
  prev?: ChatMessage;
  chatW: number;
  hostAvatar: ChatAvatarSource;
  meAvatar: ChatAvatarSource;
  hostModelLabel?: string;
  mentionNames: readonly string[];
  clueIndexCards?: readonly ClueCard[];
  allCardsById: ReadonlyMap<string, V2Clue>;
  clueImage: ClueImage;
  groupName: (group: string) => string;
  onPressHostAvatar?: () => void;
  onPressMeAvatar?: () => void;
  onLongPressAvatar?: (name: string) => void;
  onOpenClues: (clues: readonly V2Clue[], index: number, node: CardNode | null) => void;
  onOpenSingleClueId: (id: string) => void;
  onOpenGallery: (clues: readonly V2Clue[]) => void;
  onLongPressMessageText?: (
    msg: Exclude<ChatMessage, { kind: 'flow' }>,
    anchorRect?: { x: number; y: number; width: number; height: number } | null,
  ) => void;
}) {
  const { c, tall } = useV2();

  const revealedCount = msg.kind === 'host' ? msg.revealedCount : undefined;
  const chars = useMemo(
    () => (revealedCount != null ? [...msg.text] : null),
    [msg.text, revealedCount],
  );
  const streaming = chars != null && revealedCount! < chars.length;

  const parsedHostParts = useMemo(() => {
    if (msg.kind !== 'host' || !msg.text || streaming) return null;
    type ParsedProseToken =
      | { kind: 'mentions'; bold: boolean; segments: ReturnType<typeof splitMentions> }
      | { kind: 'clue'; labelText: string; card: ClueCard };
    type ParsedHostPart =
      | { type: 'card'; cardId: string; label: string }
      | { type: 'prose'; blocks: ParsedProseToken[][] };

    return splitInlineCardLinks(msg.text).map((part): ParsedHostPart => {
      if (part.type === 'card') {
        return { type: 'card', cardId: part.cardId, label: part.label };
      }
      const boldParts = part.value.split(/(\*\*[^*]+\*\*)/g);
      const blocks = boldParts.map((bp): ParsedProseToken[] => {
        const isBold = bp.startsWith('**') && bp.endsWith('**') && bp.length > 4;
        const inner = isBold ? bp.slice(2, -2) : bp;
        if (!clueIndexCards?.length) {
          return [{ kind: 'mentions', bold: isBold, segments: splitMentions(inner, mentionNames) }];
        }
        const hits = clueMentions(inner, clueIndexCards);
        if (!hits.length) {
          return [{ kind: 'mentions', bold: isBold, segments: splitMentions(inner, mentionNames) }];
        }
        const tokens: ParsedProseToken[] = [];
        let cursor = 0;
        for (const hit of hits) {
          if (hit.from > cursor) {
            tokens.push({
              kind: 'mentions',
              bold: isBold,
              segments: splitMentions(inner.slice(cursor, hit.from), mentionNames),
            });
          }
          tokens.push({
            kind: 'clue',
            labelText: inner.slice(hit.from, hit.to),
            card: hit.card,
          });
          cursor = hit.to;
        }
        if (cursor < inner.length) {
          tokens.push({
            kind: 'mentions',
            bold: isBold,
            segments: splitMentions(inner.slice(cursor), mentionNames),
          });
        }
        return tokens;
      });
      return { type: 'prose', blocks };
    });
  }, [msg.kind, msg.text, streaming, clueIndexCards, mentionNames]);

  const playerMentionSegments = useMemo(
    () => (msg.kind !== 'flow' && msg.kind !== 'host' && msg.text ? splitMentions(msg.text, mentionNames) : null),
    [msg.kind, msg.text, mentionNames],
  );

  if (msg.kind === 'flow') {
    const lineColor = msg.latest ? mix(c.acc, 0.45) : c.hair;
    const flowText = msg.text.trim();
    const phaseClues = (clueIndexCards ?? [])
      .filter(card => {
        if (!card.isAvailable || !flowText) return false;
        const pTitle = card.phaseTitle?.trim();
        if (pTitle && (flowText.includes(pTitle) || pTitle.includes(flowText))) return true;
        const round = groupPath(card.groupName).round;
        if (round && flowText.includes(round)) return true;
        const gLabel = card.groupDisplayName?.trim() || resolveClueGroupLabel(card.groupName);
        return Boolean(gLabel && flowText.includes(gLabel));
      })
      .sort((a, b) => a.sourceOrder - b.sourceOrder);
    return (
      <View style={styles.flowWrap}>
        <View style={[styles.flowRow, { paddingHorizontal: tall ? 80 : 180 }]}>
          <View style={[styles.flowLine, { backgroundColor: lineColor }]} />
          <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 16, color: msg.latest ? c.acc : c.ink2 }}>
            {msg.text}
          </Text>
          <View style={[styles.flowLine, { backgroundColor: lineColor }]} />
        </View>
        {phaseClues.length > 0 && (
          <View testID={`flow-phase-clues-${msg.id}`} style={styles.flowClueList}>
            {phaseClues.map(card => {
              const groupLabel = card.groupDisplayName?.trim() || resolveClueGroupLabel(card.groupName);
              const label = card.displayName?.trim() || `${groupLabel} #${card.sourceOrder}`;
              return (
                <V2Pressable
                  key={card.cardId}
                  testID={`flow-phase-clue-${card.cardId}`}
                  feedback="soft"
                  accessibilityRole="link"
                  accessibilityLabel={`${label}，查看线索`}
                  onPress={() => onOpenSingleClueId(card.cardId)}
                  style={[
                    styles.flowClueChip,
                    { borderColor: mix(c.acc, 0.4), backgroundColor: mix(c.acc, 0.08) },
                  ]}
                >
                  <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 14, color: c.acc }}>
                    {label}
                  </Text>
                </V2Pressable>
              );
            })}
          </View>
        )}
      </View>
    );
  }

  if (msg.kind === 'host') {
    const showHeader = (msg.showHeader && prev?.kind !== 'host') ||
      (prev?.kind === 'host' && msg.modelLabel !== prev.modelLabel && !!msg.modelLabel);
    const modelStr = formatModelName(msg.modelLabel ?? hostModelLabel);
    const vendor = inferModelVendor(msg.modelLabel ?? hostModelLabel);
    const bodyStyle = msg.isLatest
      ? { fontFamily: SONG, fontWeight: '600' as const, fontSize: 34, lineHeight: 51, color: c.ink }
      : { fontFamily: SONG, fontWeight: '500' as const, fontSize: 22, lineHeight: 37.4, color: c.ink2 };

    return (
      <View style={[styles.hostRow, { maxWidth: Math.min(800, chatW) }]}>
        <View style={styles.hostAvatarCol}>
          {showHeader ? (
            <ChatAvatarButton
              testID="talk-host-avatar"
              avatar={hostAvatar}
              size={48}
              label="更换主持人头像"
              onPress={onPressHostAvatar}
              onLongPress={onLongPressAvatar ? () => onLongPressAvatar(HOST_MENTION) : undefined}
            />
          ) : null}
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          {showHeader && (
            <View style={styles.hostHead}>
              <Text style={{ fontFamily: SONG, fontWeight: '600', fontSize: 15, color: c.acc }}>主持人</Text>
              {!!modelStr && (
                <View style={styles.modelTag}>
                  {hostAvatar.kind !== 'model' && <ModelLogo vendor={vendor} size={14} />}
                  <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 15, color: c.ink3 }}>{modelStr}</Text>
                </View>
              )}
            </View>
          )}

          {!!msg.text && (
            <View style={{ marginTop: showHeader ? 6 : 0 }}>
              {(() => {
                const textContent = (
                  <Text style={bodyStyle}>
                    {streaming && chars
                      ? chars.map((ch, idx) => (
                          <Text key={idx} style={{ opacity: idx < (msg.revealedCount ?? 0) ? 1 : 0.25 }}>
                            {ch}
                          </Text>
                        ))
                      : parsedHostParts?.map((part, idx) =>
                          part.type === 'card' ? (
                            <Text
                              key={idx}
                              accessibilityRole="link"
                              accessibilityLabel={`${part.label}，查看线索`}
                              onPress={() => onOpenSingleClueId(part.cardId)}
                              onLongPress={(e) => {
                                e?.stopPropagation?.();
                                onOpenSingleClueId(part.cardId);
                              }}
                              style={{ color: c.acc, textDecorationLine: 'underline' }}
                            >
                              {part.label}
                            </Text>
                          ) : (
                            <React.Fragment key={idx}>
                              {part.blocks.map((tokens, bi) => (
                                <React.Fragment key={`p-${idx}-b-${bi}`}>
                                  {tokens.map((tok, ti) =>
                                    tok.kind === 'clue' ? (
                                      <Text
                                        key={`p-${idx}-b-${bi}-c-${ti}`}
                                        accessibilityRole="link"
                                        accessibilityLabel={`查看 ${resolveClueGroupLabel(
                                          tok.card.groupName,
                                          undefined,
                                          groupName ? groupName(tok.card.groupName) : tok.card.groupDisplayName,
                                        )} ${tok.card.sourceOrder}`}
                                        onPress={() => onOpenSingleClueId(tok.card.cardId)}
                                        onLongPress={(e) => {
                                          e?.stopPropagation?.();
                                          onOpenSingleClueId(tok.card.cardId);
                                        }}
                                        style={{ color: c.acc, textDecorationLine: 'underline' }}
                                      >
                                        {tok.labelText}
                                      </Text>
                                    ) : (
                                      <React.Fragment key={`p-${idx}-b-${bi}-m-${ti}`}>
                                        {tok.segments.map((s, si) => (
                                          <Text
                                            key={`p-${idx}-b-${bi}-m-${ti}-${si}`}
                                            style={[
                                              tok.bold ? { fontWeight: '700' as const } : undefined,
                                              s.isMention ? { color: c.acc, fontWeight: '600' as const } : undefined,
                                            ]}
                                          >
                                            {s.text}
                                          </Text>
                                        ))}
                                      </React.Fragment>
                                    ),
                                  )}
                                </React.Fragment>
                              ))}
                            </React.Fragment>
                          ),
                        )}
                    {!streaming && msg.canReplay !== false && msg.onReplay && (
                      <Text> </Text>
                    )}
                    {!streaming && msg.canReplay !== false && msg.onReplay && (
                      <V2Pressable
                        testID={`talk-replay-${msg.id}`}
                        accessibilityRole="button"
                        accessibilityLabel="重播"
                        onPress={msg.onReplay}
                        onLongPress={(e) => {
                          e?.stopPropagation?.();
                        }}
                        hitSlop={6}
                        style={styles.inlineReplayBtn}
                      >
                        <Icon name="re" size={18} color={msg.replaying ? c.acc : c.ink3} />
                      </V2Pressable>
                    )}
                  </Text>
                );
                if (streaming || !onLongPressMessageText) return textContent;
                return (
                  <Pressable
                    testID={`chat-msg-text-body-${msg.id}`}
                    delayLongPress={380}
                    onLongPress={(event) => {
                      const target = event?.currentTarget as unknown as {
                        getBoundingClientRect?: () => { left: number; top: number; width: number; height: number };
                        measureInWindow?: (cb: (x: number, y: number, w: number, h: number) => void) => void;
                      } | undefined;
                      if (typeof target?.getBoundingClientRect === 'function') {
                        const r = target.getBoundingClientRect();
                        onLongPressMessageText(msg, { x: r.left, y: r.top, width: r.width, height: r.height });
                      } else if (typeof target?.measureInWindow === 'function') {
                        target.measureInWindow((x, y, width, height) => {
                          onLongPressMessageText(msg, { x, y, width, height });
                        });
                      } else {
                        onLongPressMessageText(msg, null);
                      }
                    }}
                  >
                    {textContent}
                  </Pressable>
                );
              })()}
            </View>
          )}

          {msg.clues && msg.clues.length > 0 && (
            msg.useFanGallery || msg.clues.length >= 3 ? (
              <V2Pressable
                testID="chat-fan-stack"
                feedback="scale"
                accessibilityRole="button"
                accessibilityLabel={`查看 ${msg.clues.length} 张公开线索`}
                onPress={() => onOpenGallery(msg.clues!)}
                style={styles.gstWrap}
              >
                {msg.clues.slice(0, 4).map((clue, i) => (
                  <View
                    key={clue.id}
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      left: i * 46,
                      top: 12,
                      height: 190,
                      width: 190 * faceRatio(clue),
                      borderRadius: 8,
                      overflow: 'hidden',
                      boxShadow: SHADOW.card,
                      transform: [{ rotate: `${(i - 2) * 3}deg` }],
                    }}
                  >
                    <ClueFace
                      clue={clue}
                      side={faceSide(clue, clue.showBack)}
                      image={clueImage}
                      size="thumb"
                      height={190}
                      radius={8}
                      groupName={groupName(clue.group)}
                    />
                  </View>
                ))}
              </V2Pressable>
            ) : (
              <View style={styles.atsRow}>
                {msg.clues.map((clue, i) => {
                  const hCard = clue.ratio > 1 ? 150 : 210;
                  const rot = msg.clues!.length > 1 ? (i === 0 ? '-3deg' : '4deg') : '0deg';
                  return (
                    <View
                      key={clue.id}
                      style={[
                        clue.ratio > 1 && { alignSelf: 'center' },
                        i > 0 && { marginLeft: -16 },
                        { borderRadius: 8, boxShadow: `0 10px 24px ${fade(0.4)}`, transform: [{ rotate: rot }] },
                      ]}
                    >
                      <ClueThumb
                        clue={clue}
                        height={hCard}
                        radius={8}
                        shadow={false}
                        image={clueImage}
                        groupName={groupName(clue.group)}
                        onOpen={(_cl, node) => onOpenClues(msg.clues!, i, node)}
                      />
                    </View>
                  );
                })}
              </View>
            )
          )}

          {msg.audio && <MessageAudioBlock audio={msg.audio} />}
          {msg.extra}

          {msg.entityLinks && msg.entityLinks.length > 0 && (
            <View style={styles.entityRow}>
              {msg.entityLinks.map((lnk, k) => {
                const chipText = lnk.page && !lnk.label.includes(String(lnk.page))
                  ? `${lnk.label} · 第 ${lnk.page} 页`
                  : lnk.label;
                return (
                  <V2Pressable
                    key={`${lnk.targetId}-${k}`}
                    feedback="soft"
                    accessibilityRole="button"
                    accessibilityLabel={`${chipText}，跳转引用`}
                    disabled={lnk.disabled}
                    onPress={lnk.onPress}
                    style={[styles.entityChip, { borderColor: c.controlBorder }]}
                  >
                    <Text style={{ fontFamily: SONG, fontSize: 15, color: lnk.disabled ? c.ink3 : c.ink2 }}>
                      {chipText}
                    </Text>
                  </V2Pressable>
                );
              })}
            </View>
          )}

          {msg.proposal && !msg.proposal.handled && !streaming && (
            <Capsule radius={28} style={styles.proposalCap}>
              <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 15, color: c.acc, marginRight: 8, flexShrink: 0 }}>主持提议</Text>
              <Text style={{ fontFamily: SONG, fontWeight: '600', fontSize: 20, lineHeight: 28, color: c.ink, flexShrink: 1 }}>{msg.proposal.label}</Text>
              {msg.proposal.onConfirm ? (
                <>
                  {msg.proposal.onDismiss && (
                    <IconButton icon="x" label="忽略提议" onPress={msg.proposal.onDismiss} />
                  )}
                  <TextButton text="确认" on onPress={msg.proposal.onConfirm} style={{ paddingHorizontal: 14 }} />
                </>
              ) : (
                <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 16, color: c.ink2, paddingRight: 18 }}>
                  等管理员确认
                </Text>
              )}
            </Capsule>
          )}
        </View>
      </View>
    );
  }

  // 玩家消息（自己 .um.me / 他人 .um / 匿名他人）
  const isMe = msg.kind === 'me';
  const showPeerName = !isMe && msg.kind === 'peer' && msg.showHeader && Boolean(msg.speakerName);
  const avatar = isMe ? meAvatar : msg.avatar;

  return (
    <View
      style={[
        styles.umRow,
        isMe ? styles.umMe : styles.umPeer,
        { maxWidth: Math.min(700, chatW) },
      ]}
    >
      {msg.kind !== 'peer-anonymous' && avatar && (
        <ChatAvatarButton
          testID={isMe ? 'talk-me-avatar' : undefined}
          avatar={avatar}
          size={48}
          label={isMe ? '更换我的头像' : `${msg.speakerName ?? '玩家'}，长按提及`}
          onPress={isMe ? onPressMeAvatar : undefined}
          onLongPress={!isMe && msg.speakerId && msg.speakerName && onLongPressAvatar ? () => onLongPressAvatar(msg.speakerName!) : undefined}
        />
      )}

      <View style={[styles.umBodyCol, isMe ? { alignItems: 'flex-end' } : { alignItems: 'flex-start' }]}>
        {showPeerName && (
          <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 15, color: c.ink2 }}>{msg.speakerName}</Text>
        )}

        {!!msg.text && (() => {
          const bubbleStyle = [
            styles.umBubble,
            isMe
              ? {
                  backgroundColor: mix(c.acc, 0.2),
                  borderTopLeftRadius: 20,
                  borderTopRightRadius: 4,
                  borderBottomRightRadius: 20,
                  borderBottomLeftRadius: 20,
                }
              : {
                  backgroundColor: c.soft,
                  borderTopLeftRadius: 4,
                  borderTopRightRadius: 20,
                  borderBottomRightRadius: 20,
                  borderBottomLeftRadius: 20,
                },
            msg.mentionsMe && { borderWidth: 1, borderColor: mix(c.acc, 0.55) },
            msg.sendState === 'pending' && { opacity: 0.55 },
          ];
          const bubbleText = (
            <Text style={{ fontFamily: FONT.sans, fontSize: 19, lineHeight: 30.4, color: c.ink }}>
              {(playerMentionSegments ?? []).map((seg, idx) => (
                <Text
                  key={idx}
                  style={seg.isMention ? { color: c.acc, fontWeight: '600' } : undefined}
                >
                  {seg.text}
                </Text>
              ))}
            </Text>
          );
          if (!onLongPressMessageText || msg.sendState === 'pending' || msg.sendState === 'failed') {
            return <View style={bubbleStyle}>{bubbleText}</View>;
          }
          return (
            <Pressable
              testID={`chat-msg-text-body-${msg.id}`}
              delayLongPress={380}
              onLongPress={(event) => {
                const target = event?.currentTarget as unknown as {
                  getBoundingClientRect?: () => { left: number; top: number; width: number; height: number };
                  measureInWindow?: (cb: (x: number, y: number, w: number, h: number) => void) => void;
                } | undefined;
                if (typeof target?.getBoundingClientRect === 'function') {
                  const r = target.getBoundingClientRect();
                  onLongPressMessageText(msg, { x: r.left, y: r.top, width: r.width, height: r.height });
                } else if (typeof target?.measureInWindow === 'function') {
                  target.measureInWindow((x, y, width, height) => {
                    onLongPressMessageText(msg, { x, y, width, height });
                  });
                } else {
                  onLongPressMessageText(msg, null);
                }
              }}
              style={bubbleStyle}
            >
              {bubbleText}
            </Pressable>
          );
        })()}

        {msg.clues && msg.clues.length > 0 && (
          <View style={styles.atsRow}>
            {msg.clues.map((clue, i) => {
              const hCard = clue.ratio > 1 ? 150 : 210;
              const rot = msg.clues!.length > 1 ? (i === 0 ? '-3deg' : '4deg') : '0deg';
              return (
                <View
                  key={clue.id}
                  style={[
                    clue.ratio > 1 && { alignSelf: 'center' },
                    i > 0 && { marginLeft: -16 },
                    { borderRadius: 8, boxShadow: `0 10px 24px ${fade(0.4)}`, transform: [{ rotate: rot }] },
                  ]}
                >
                  <ClueThumb
                    clue={clue}
                    height={hCard}
                    radius={8}
                    shadow={false}
                    image={clueImage}
                    groupName={groupName(clue.group)}
                    onOpen={(_cl, node) => onOpenClues(msg.clues!, i, node)}
                  />
                </View>
              );
            })}
          </View>
        )}

        {msg.audio && <MessageAudioBlock audio={msg.audio} />}
          {msg.extra}

        {msg.sendState === 'failed' && msg.onResend && (
          <V2Pressable
            testID={`resend-${msg.id}`}
            accessibilityRole="button"
            accessibilityLabel="没发出去，点击重发"
            onPress={msg.onResend}
            style={styles.resendBtn}
          >
            <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 14, color: c.acc }}>没发出去，点击重发</Text>
          </V2Pressable>
        )}
      </View>

      {msg.sendState === 'pending' && (
        <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 14, color: c.ink3, alignSelf: 'flex-end' }}>等待发送</Text>
      )}
    </View>
  );
});

function MessageAudioBlock({ audio }: { audio: ChatAudioPayload }) {
  const { c } = useV2();
  const expired = Boolean(audio.expired);
  const tag = expired ? '语音已过期' : audio.isPrivate ? '仅你可听' : audio.badge ?? '';
  return (
    <View style={{ marginTop: 10 }}>
      <View style={[styles.auRow, expired && { opacity: 0.55 }]}>
        <ExtraIconButton
          testID={`audio-clip-${audio.id}-play`}
          icon={audio.playing ? 'pause' : 'play'}
          accent={!expired}
          size={48}
          iconSize={19}
          disabled={expired}
          label={expired ? '语音已过期' : audio.playing ? '暂停这段音频' : '播放这段音频'}
          onPress={audio.onTogglePlay}
        />
        <WaveBars
          testID={`audio-clip-${audio.id}-wave`}
          seed={5}
          maxCount={46}
          height={44}
          gap={5}
          running={audio.playing && !expired}
          expired={expired}
        />
        {!!tag && (
          <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 16, color: expired ? c.ink3 : c.ink2 }}>{tag}</Text>
        )}
      </View>
      {audio.receiptFailed && audio.onRetryReceipt && (
        <View style={styles.receiptRow}>
          <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 17, color: c.ink2 }}>听完了，但电脑还不知道</Text>
          <TextButton testID={`audio-receipt-${audio.id}`} text="再发一次" on onPress={audio.onRetryReceipt} textStyle={{ fontSize: 17 }} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  pvtWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 50,
    zIndex: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  chatContent: {
    flexGrow: 1,
    justifyContent: 'flex-end',
    gap: 46,
    paddingTop: 90,
    paddingBottom: 26,
  },
  chatContentAdminBanner: {
    paddingTop: 108,
  },
  chatContentEmpty: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 28,
  },
  emptyTitle: {
    fontFamily: SONG,
    fontWeight: '600',
    fontSize: 22,
    textAlign: 'center',
  },
  emptyHint: {
    fontFamily: SONG,
    fontWeight: '500',
    fontSize: 16,
    lineHeight: 24,
    textAlign: 'center',
  },
  flowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
  },
  flowLine: {
    flex: 1,
    height: 1,
  },
  hostRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 20,
    alignSelf: 'flex-start',
    width: '100%',
  },
  hostAvatarCol: {
    width: 48,
    alignItems: 'center',
  },
  hostHead: {
    height: 22,
    marginBottom: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  modelTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  inlineReplayBtn: {
    width: 34,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  atsRow: {
    flexDirection: 'row',
    paddingVertical: 8,
    paddingHorizontal: 6,
    marginTop: 6,
  },
  gstWrap: {
    width: 350,
    height: 220,
    marginTop: 12,
    position: 'relative',
  },
  auRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
    height: 60,
    width: '100%',
  },
  receiptRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 4,
  },
  entityRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
  },
  entityChip: {
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  proposalCap: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    marginTop: 16,
    paddingLeft: 24,
    paddingRight: 6,
    paddingVertical: 5,
    gap: 8,
  },
  umRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 14,
  },
  umPeer: {
    alignSelf: 'flex-start',
  },
  umMe: {
    alignSelf: 'flex-end',
    flexDirection: 'row-reverse',
  },
  umBodyCol: {
    flexShrink: 1,
    gap: 6,
  },
  umBubble: {
    paddingVertical: 9,
    paddingHorizontal: 18,
  },
  resendBtn: {
    height: 36,
    justifyContent: 'center',
  },
  plusBackdrop: {
    zIndex: V2_LAYERS.menuBackdrop,
  },
  bottomDock: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: V2_LAYERS.bottomDock,
  },
  backLatestWrap: {
    position: 'absolute',
    zIndex: V2_LAYERS.floatingControl,
  },
  backLatestCap: {
    height: 52,
    paddingHorizontal: 24,
  },
  nbWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: V2_LAYERS.floatingControl,
    alignItems: 'center',
  },
  nbCap: {
    height: 52,
    gap: 6,
  },
  nbInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  ipWrap: {
    position: 'absolute',
    zIndex: V2_LAYERS.composer,
  },
  ipCap: {
    minHeight: 64,
    paddingHorizontal: 8,
    paddingVertical: 8,
    gap: 4,
    width: '100%',
  },
  ipInputWrap: {
    flex: 1,
    minWidth: 0,
    minHeight: 46,
    maxHeight: 120,
    justifyContent: 'center',
    position: 'relative',
    zIndex: 1,
  },
  ipInput: {
    width: '100%',
    minHeight: 46,
    maxHeight: 120,
    fontSize: 19,
    lineHeight: 26,
    fontFamily: FONT.sans,
    paddingHorizontal: 8,
    paddingVertical: 8,
  },
  recordingWave: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 40,
  },
  micPulseRing: {
    borderRadius: 28,
  },
  mentionBar: {
    position: 'absolute',
    zIndex: V2_LAYERS.bottomDock,
    flexDirection: 'row',
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderRadius: 20,
  },
  mentionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 48,
    paddingHorizontal: 10,
  },
  plusMenu: {
    position: 'absolute',
    zIndex: V2_LAYERS.bottomDock,
    borderRadius: 22,
    padding: 8,
  },
  plusItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    height: 54,
    paddingLeft: 18,
    paddingRight: 26,
  },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    overflow: 'hidden',
  },
  sheetInner: {
    flex: 1,
    minHeight: 0,
  },
  sheetHd: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    paddingTop: 18,
    paddingLeft: 48,
    paddingRight: 34,
  },
  sheetBody: {
    flex: 1,
    minHeight: 0,
    marginTop: 12,
  },
  sheetFilterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 48,
    paddingTop: 10,
  },
  sheetSearch: {
    width: 196,
    height: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderBottomWidth: 1.5,
  },
  sheetSearchInput: {
    flex: 1,
    minWidth: 0,
    height: 36,
    padding: 0,
    fontSize: 16,
  },
  sheetChipsScroll: {
    flex: 1,
  },
  sheetChipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingRight: 12,
  },
  sheetChip: {
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  sheetRow: {
    alignItems: 'center',
    paddingHorizontal: 48,
    gap: 16,
  },
  sheetGroupedBody: {
    gap: 18,
    paddingTop: 12,
    paddingBottom: 24,
  },
  sheetPhaseGroup: {
    gap: 10,
  },
  sheetPhaseHeader: {
    fontFamily: SONG,
    fontWeight: '600',
    fontSize: 15,
  },
  sheetPhaseRow: {
    alignItems: 'center',
    gap: 14,
    paddingTop: 16,
    paddingBottom: 4,
  },
  flowWrap: {
    gap: 8,
  },
  flowClueList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 24,
  },
  flowClueChip: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  sheetEmpty: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 36,
  },
  directVoiceBtn: {
    height: 40,
    paddingHorizontal: 12,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 4,
  },
});
