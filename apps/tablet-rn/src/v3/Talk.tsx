import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Platform, ScrollView, StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import Animated, { useAnimatedStyle, useDerivedValue } from 'react-native-reanimated';
import { useAndroidBack } from '../components/androidSystemUi';
import { PageErrorBoundary } from '../components/PageErrorBoundary';
import { useKeyboardInset } from '../components/useKeyboardInset';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { HOST_MENTION } from '../data/mentions';
import type { ClueCard, HintTopicState, PhaseClueGroup } from '../data/models';
import { matchesClue } from '../utils/clueIndex';
import { FadeMask } from '../v2/FadeMask';
import { Frame, type FrameProps } from '../v2/Frame';
import { ScreenHeading, useLiveAnnouncement } from '../v2/kit';
import { WaveBars, type ChatAvatarSource } from '../v2-pages/kitExtra';
import type { Box } from './ClueFace';
import type { Clue, ClueImage } from './clueLayout';
import { Hand } from './Clues';
import { ClueViewer, type ClueActions } from './ClueViewer';
import { Composer, type ComposerHandle, type ComposerProps } from './Composer';
import { Hold, Icon, IconButton, Mark, Seg, T, Tap, TextTap } from './kit';
import { Faces, type FacesProps } from './Faces';
import { Field } from './ReaderTools';
import { TalkRow, type MessageProps, type Said, type TalkMessage } from './TalkMessage';
import { gateText } from './talkText';
import { MARK, useV3 } from './theme';

export type { TalkMessage } from './TalkMessage';

export interface AdvanceProposal {
  /** 换了一局或一环就重新来 */
  scope?: string;
  /** 下一环叫什么 */
  phaseName: string;
  /** 该由谁按 */
  adminName?: string;
  disabled?: boolean;
  holdMs: number;
  onConfirm: () => void;
  onDismiss: () => void;
  /** 必过卡点未完成时写明原因，仅管理员可按住强行推进 */
  blocked?: {
    count: number;
    labels: readonly string[];
    canForce: boolean;
  };
}

type Carried = 'online' | 'draft' | 'onDraftChange' | 'onSend' | 'onOfflineSend' | 'inputLocked' | 'sendLocked' | 'hostMentionOnly' | 'attachedCardIds' | 'onAttachCardsChange'
  | 'voiceState' | 'voiceSeconds' | 'onMicPress' | 'onVoiceCancel' | 'canUndoVoice' | 'onUndoVoice' | 'hintDisabled' | 'onRequestHint';
export interface TalkProps extends Pick<ComposerProps, Carried> {
  section: 'talk' | 'whisper';
  frame: Omit<FrameProps, 'section'>;
  messages: readonly TalkMessage[];
  roles: readonly { id: string; name: string; avatar: ChatAvatarSource }[];
  hostAvatar: ChatAvatarSource;
  meAvatar: ChatAvatarSource;
  hostModelLabel?: string;
  onPressHostAvatar?: () => void;
  onPressMeAvatar?: () => void;
  avatarPicker?: FacesProps | null;
  isAdmin: boolean;
  /** 主持人在想 */
  hostBusy: boolean;
  /** 排在正在回应的那位后面的人，按先后 */
  waiting?: readonly string[];
  /** 电脑正在念 */
  playback: 'idle' | 'speaking' | 'paused';
  onTogglePlayback: () => void;
  onStopPlayback: () => void;
  advanceProposal?: AdvanceProposal | null;
  phaseHint?: string | null;
  phaseNewGroups?: readonly PhaseClueGroup[];
  adminNotice?: boolean;
  /** 刚发生的一句话，比如没发出去的原因 */
  tip?: string | null;
  onDismissTip?: () => void;
  downloadBanner?: { state: 'downloading' | 'failed'; progress?: number } | null;
  onDownloadBannerPress?: () => void;

  availableCards: readonly Clue[];
  /** 识别正文里说到的线索，也给找卡用 */
  clueIndexCards?: readonly ClueCard[];
  clueImage: ClueImage;
  groupName: (group: string) => string;
  onFlipClue: (id: string) => void;
  onToggleClueSeen: (id: string) => void;
  onToggleClueBookmark?: (id: string) => void;
  onClueShown: (id: string) => void;
  onViewerChange?: (open: boolean) => void;
  clueActions?: ClueActions;

  onLongPressMessageText?: MessageProps['onHold'];
  /** 从别处点过来要跳到的那句话 */
  focusMessageId?: string | null;
  onFocusMessageHandled?: () => void;

  hintTopics?: readonly string[];
  hintTopicStates?: readonly HintTopicState[];
  /** 写私密答案那一块，自己决定收着还是铺满 */
  question?: React.ReactNode;
}

/** 说（t27 到 t30、t33、t35、t52、t53）。大家和只给主持人是同一页，输入条左边换。 */
export function Talk(p: TalkProps) {
  const { c, main, w, h, tall, reduced } = useV3();
  const { messages, onViewerChange, clueActions, onFocusMessageHandled } = p;
  const secret = p.section === 'whisper', narrow = main.width < 600;
  const composer = useRef<ComposerHandle>(null);
  const [barHeight, setBarHeight] = useState(72);

  // ---------- 键盘 ----------
  const inset = useKeyboardInset();
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const subs = [Keyboard.addListener('keyboardDidShow', () => setTyping(true)), Keyboard.addListener('keyboardDidHide', () => setTyping(false))];
    return () => subs.forEach(s => s.remove());
  }, []);
  const under = h - main.top - main.height;
  // 安卓弹键盘时窗口自己会变矮，这里只贴着底
  const lift = useDerivedValue(() => (typing ? 12 : Math.max(under + (narrow ? 12 : 22), inset.value + 12)), [narrow, typing, under]);
  const above = useAnimatedStyle(() => ({ bottom: lift.value - under + barHeight + 4 }), [barHeight, under]);

  // ---------- 小提示 ----------
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(null), 2800);
    return () => clearTimeout(timer);
  }, [said]);

  // ---------- 看卡 ----------
  const [zoom, setZoom] = useState<{ album: readonly Clue[]; index: number; from: Box | null } | null>(null);
  const [gallery, setGallery] = useState<readonly Clue[] | null>(null);
  const live = useMemo(() => new Map(p.availableCards.map(clue => [clue.id, clue])), [p.availableCards]);
  const viewing = !!zoom || !!gallery;
  useEffect(() => {
    onViewerChange?.(viewing);
    if (viewing) return () => onViewerChange?.(false);
  }, [viewing, onViewerChange]);
  // 看着的卡被收回时留着打开那一刻的样子；一起翻的直接少一张
  const album = zoom?.album.map(clue => live.get(clue.id) ?? clue) ?? [], current = zoom ? album[zoom.index] : undefined;
  const spread = gallery?.flatMap(clue => live.get(clue.id) ?? []) ?? [];
  const open = useCallback((clues: readonly Clue[], id: string, from: Box | null) => {
    Keyboard.dismiss();
    setZoom({ album: clues, index: Math.max(0, clues.findIndex(clue => clue.id === id)), from });
  }, []);
  const openId = useCallback((id: string) => { const clue = live.get(id); if (clue) open([clue], id, null); else setSaid('这张线索现在看不到'); }, [live, open]);
  const cards = p.clueIndexCards;
  const index = useMemo(() => new Map((cards ?? []).map(card => [card.cardId, card])), [cards]);
  const matches = useCallback((clue: Clue, query: string) => { const card = index.get(clue.id); return card ? matchesClue(card, query, clue.opened) : p.groupName(clue.group).includes(query); }, [index, p]);

  // ---------- 滚动 ----------
  const list = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const following = useRef(true), wanted = useRef<string | null>(null), spots = useRef(new Map<string, number>());
  const [away, setAway] = useState(false);
  const toEnd = useCallback((animated = false) => { following.current = true; setAway(false); list.current?.scrollToEnd({ animated }); }, []);
  const stay = () => { if (following.current && !wanted.current) list.current?.scrollToEnd({ animated: false }); };
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    const far = contentSize.height - layoutMeasurement.height - contentOffset.y > 120;
    following.current = !far;
    setAway(far);
  };
  const jump = useCallback((id: string) => {
    const y = spots.current.get(id);
    if (y === undefined) return;
    wanted.current = null;
    following.current = false;
    setAway(true);
    list.current?.scrollTo({ y: Math.max(0, y - 48), animated: !reduced });
    onFocusMessageHandled?.();
  }, [onFocusMessageHandled, reduced]);
  useEffect(() => {
    if (!p.focusMessageId) return;
    wanted.current = p.focusMessageId;
    jump(p.focusMessageId);
  }, [jump, messages, p.focusMessageId]);

  // ---------- 找说过的话 ----------
  const [finding, setFinding] = useState(false);
  const stopFinding = () => { Keyboard.dismiss(); setFinding(false); };
  useAndroidBack(45, finding, () => { stopFinding(); return true; });

  // ---------- 读屏 ----------
  const { announce, LiveRegion } = useLiveAnnouncement({ mode: 'status', minIntervalMs: 800, testID: 'chat-live-status' });
  const heard = useRef<Set<string> | null>(null);
  useEffect(() => {
    const done = messages.filter((m): m is Extract<TalkMessage, { kind: 'host' }> => m.kind === 'host' && m.revealedCount === undefined);
    const last = heard.current && done.filter(m => !heard.current!.has(m.id)).at(-1);
    heard.current = new Set(done.map(m => m.id));
    if (last?.text.trim()) announce(`主持人：${last.text.trim()}`);
  }, [announce, messages]);
  const voice = useRef(p.voiceState);
  useEffect(() => {
    if (voice.current === p.voiceState) return;
    voice.current = p.voiceState;
    if (p.voiceState !== 'idle') announce(p.voiceState === 'recording' ? '开始录音' : '正在听写', { force: true });
  }, [announce, p.voiceState]);

  const names = useMemo(() => [HOST_MENTION, ...p.roles.map(r => r.name)], [p.roles]);
  const mention = useCallback((name: string) => composer.current?.mention(name), []);
  const topics = useMemo<readonly HintTopicState[]>(() => secret ? [] : p.hintTopicStates?.length ? p.hintTopicStates
    : (p.hintTopics ?? []).map(topicLabel => ({ topicLabel, hintLevelGiven: 0, maxHintLevel: 3, isExhausted: false, isSolved: false })), [p.hintTopicStates, p.hintTopics, secret]);
  const look = useMemo(() => secret ? [] : (p.phaseNewGroups ?? []).map(({ groupName, displayName, cardCount }) => {
    const ids = (cards ?? []).filter(card => card.isAvailable && card.groupName === groupName)
      .sort((a, b) => a.sourceOrder - b.sourceOrder).map(card => card.cardId);
    return { group: groupName, label: displayName, ids, count: ids.length || cardCount || 0 };
  }), [cards, p.phaseNewGroups, secret]);

  const can = (section: 'talk' | 'whisper') => !p.frame.availableSections || p.frame.availableSections.includes(section);
  const other = secret ? 'talk' : 'whisper';
  const row = { secret, hostAvatar: p.hostAvatar, meAvatar: p.meAvatar, hostModelLabel: p.hostModelLabel, names, cards, image: p.clueImage, groupName: p.groupName,
    onHostFace: p.onPressHostAvatar, onMyFace: p.onPressMeAvatar, onMention: secret ? undefined : mention, onOpen: open, onOpenId: openId, onGallery: setGallery, onHold: p.onLongPressMessageText };
  const latest = useAnimatedStyle(() => ({ bottom: lift.value + barHeight + 14 }), [barHeight]);
  let model: string | undefined;
  return (
    <Frame {...p.frame} fit section={p.section} hideNav={typing}
      tools={messages.length > 0 && <IconButton testID="chat-filter-toggle" icon="find" label="找说过的话" on={finding} onPress={() => { if (finding) stopFinding(); else setFinding(true); }} />}
      overlay={<>
        <Notices {...p} tip={p.tip || said} onDismissTip={() => { if (p.tip) p.onDismissTip?.(); else setSaid(null); }} />
        {away && !finding && (
          <Animated.View style={[styles.latest, { right: w - main.left - main.width + (narrow ? 16 : 34) }, latest]}>
            <Tap testID="chat-back-latest" accessibilityLabel="回到最新" onPress={() => toEnd(!reduced)} style={[styles.latestTap, { backgroundColor: c.sf, borderColor: c.ln }]}><T bold>回到最新</T></Tap>
          </Animated.View>
        )}
        {!finding && (
          <Composer ref={composer} lift={lift} onHeight={setBarHeight} secret={secret} people={p.roles} hostAvatar={p.hostAvatar} clues={p.availableCards} matches={matches} image={p.clueImage} groupName={p.groupName}
            onPeek={(clue, from) => open([clue], clue.id, from)} onSecret={can('talk') && can('whisper') ? to => p.frame.onSection(to ? 'whisper' : 'talk') : undefined} freshOther={p.frame.fresh.includes(other)}
            topics={topics} hintDisabled={p.hintDisabled || p.hostBusy} onRequestHint={p.onRequestHint} onSay={setSaid}
            online={p.online} draft={p.draft} onDraftChange={p.onDraftChange} onSend={() => { toEnd(); p.onSend(); }} onOfflineSend={p.onOfflineSend} inputLocked={p.inputLocked} sendLocked={p.sendLocked} hostMentionOnly={p.hostMentionOnly}
            attachedCardIds={p.attachedCardIds} onAttachCardsChange={p.onAttachCardsChange} voiceState={p.voiceState} voiceSeconds={p.voiceSeconds} onMicPress={p.onMicPress} onVoiceCancel={p.onVoiceCancel} canUndoVoice={p.canUndoVoice} onUndoVoice={p.onUndoVoice} />
        )}
        {spread.length > 0 && (
          <PageErrorBoundary scope="clue-fan-gallery">
            <Gallery clues={spread} image={p.clueImage} groupName={p.groupName} onOpen={(clue, from) => open(spread, clue.id, from)} onClose={() => setGallery(null)} />
          </PageErrorBoundary>
        )}
        {current && zoom && (
          <PageErrorBoundary scope="clue-zoom" resetKey={current.id}>
            <ClueViewer album={album} index={zoom.index} from={zoom.from} recalled={!live.has(current.id)} actions={clueActions} image={p.clueImage} groupName={p.groupName}
              onFlip={p.onFlipClue} onShown={p.onClueShown} onSeen={p.onToggleClueSeen} onBookmark={p.onToggleClueBookmark} onIndex={i => setZoom({ ...zoom, index: i, from: null })} onClose={() => setZoom(null)} />
          </PageErrorBoundary>
        )}
        {p.question}
        {p.avatarPicker && <Faces {...p.avatarPicker} />}
      </>}>
      {LiveRegion}
      <ScreenHeading level={1} visuallyHidden testID="chat-screen-heading">{secret ? '只给主持人' : '对话'}</ScreenHeading>
      {finding ? <Find messages={messages} onPick={id => { stopFinding(); wanted.current = id; }} />
        : !messages.length ? (
          <Animated.View testID="chat-empty-state" style={[styles.list, above, styles.empty, { paddingHorizontal: narrow ? 20 : 32 }]}>
            <T song size={narrow ? 25 : 32}>{secret ? '不想让别人听见的，在这儿问' : '还没人开口'}</T>
            <Now {...p} look={look} onGroup={ids => open(ids.flatMap(id => live.get(id) ?? []), ids[0]!, null)} />
          </Animated.View>
        ) : (
          <Animated.View testID="chat-list-frame" style={[styles.list, above]}>
            <FadeMask style={StyleSheet.absoluteFill} fades={[{ axis: 'y', stops: [[0, 0], [0.06, 1], [0.97, 1], [1, 0]] }]}>
              <ScrollView ref={list} testID="chat-scroll-list" accessibilityLabel={secret ? '和主持人说过的话' : '说过的话'} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" scrollEventThrottle={16}
                onScroll={onScroll} onContentSizeChange={stay} onLayout={stay} onTouchStart={() => composer.current?.close()} {...{ role: 'log', 'aria-live': 'off' } as object}
                contentContainerStyle={{ flexGrow: 1, justifyContent: 'flex-end', paddingTop: 40, paddingBottom: 24, paddingLeft: narrow ? 20 : 32, paddingRight: narrow ? 20 : tall ? 40 : 90 }}>
                {messages.map(m => {
                  const label = m.kind === 'host' ? m.modelLabel ?? p.hostModelLabel : undefined;
                  // 旧话不重复写主持人，只在换了模型和最新一句时写
                  const head = m.kind === 'host' && !secret && (m.isLatest || (model !== undefined && label !== model));
                  if (label) model = label;
                  return (
                    <View key={m.id} testID={`chat-msg-row-${m.id}`} onLayout={e => { spots.current.set(m.id, e.nativeEvent.layout.y); if (wanted.current === m.id) jump(m.id); }}>
                      <TalkRow {...row} message={m} head={head} />
                    </View>
                  );
                })}
                <Now {...p} look={look} onGroup={ids => open(ids.flatMap(id => live.get(id) ?? []), ids[0]!, null)} />
              </ScrollView>
            </FadeMask>
          </Animated.View>
        )}
    </Frame>
  );
}

/** 最后一句话下面：这一环做什么、看哪几组、念不念、在不在想、要不要进下一环。 */
function Now({ look, onGroup, playback, onTogglePlayback, onStopPlayback, hostBusy, waiting = [], messages, advanceProposal: next, phaseHint, isAdmin, section }: TalkProps & { look: { group: string; label: string; ids: string[]; count: number }[]; onGroup: (ids: string[]) => void }) {
  const { c, w } = useV3();
  const latest = messages.filter((m): m is Extract<TalkMessage, { kind: 'host' }> => m.kind === 'host').at(-1);
  const replay = playback === 'idle' && !hostBusy && latest?.isLatest && latest.canReplay !== false ? latest.onReplay : undefined;
  const thinking = `主持人在想${waiting.length ? `，后面还有${waiting.slice(0, 3).join('、')}${waiting.length > 3 ? `等 ${waiting.length} 人` : ''}` : ''}`;
  const line = (icon: 'pause' | 'play' | 're' | 'stop', label: string, testID: string, onPress: () => void) => (
    <Tap testID={testID} accessibilityLabel={label} onPress={onPress} style={styles.line}><Icon name={icon} size={20} color={c.fg2} /><T size={17} dim={2}>{label}</T></Tap>
  );
  return (
    <>
      {section === 'talk' && !!phaseHint?.trim() && (
        <T testID="talk-phase-hint" size={18} dim={2} style={{ marginTop: 14, lineHeight: 28 }}>{phaseHint.trim()}</T>
      )}
      {look.length > 0 && (
        <View style={styles.look}>
          <T size={20} dim={2}>这一环看</T>
          {look.map(({ group, label, ids, count }) => (
            <Tap key={group} testID={`talk-group-${group}`} accessibilityLabel={`${label}，${count} 张`} onPress={() => { if (ids.length > 0) onGroup(ids); }} hitSlop={6} style={styles.group}><T song bold size={20} lines={1}>{label}</T></Tap>
          ))}
        </View>
      )}
      {playback !== 'idle' ? (
        <View testID="chat-playback-status" accessibilityLiveRegion="polite" accessibilityLabel={playback === 'speaking' ? '主持人正在说' : '先停在这儿'} style={styles.lines}>
          {playback === 'speaking' ? line('pause', '先停一下', 'talk-playback-toggle', onTogglePlayback) : line('play', '接着念', 'talk-playback-toggle', onTogglePlayback)}
          {line('stop', '别念了', 'talk-playback-stop', onStopPlayback)}
        </View>
      ) : hostBusy ? (
        <View testID="chat-host-busy-status" accessibilityLiveRegion="polite" accessibilityLabel={thinking} style={[styles.lines, { gap: 14, minHeight: 44 }]}><WaveBars seed={3} count={5} height={24} running color={MARK} /><T size={17} dim={2} style={{ flexShrink: 1 }}>{thinking}</T></View>
      ) : replay && <View style={styles.lines}>{line('re', '再听一遍', `talk-replay-${latest!.id}`, replay)}</View>}
      {section === 'talk' && next && !hostBusy && playback === 'idle' && (
        <View testID="chat-proposal-status" accessibilityLiveRegion="polite" style={{ marginTop: 26 }}>
          {next.blocked ? (
            <>
              <T song size={w < 600 ? 24 : 32}>{gateText(next.blocked.count, next.blocked.labels)}</T>
              <View style={[styles.lines, { marginTop: isAdmin && next.blocked.canForce ? 18 : 4 }]}>
                {isAdmin && next.blocked.canForce && (
                  <Hold key={next.scope} testID="proposal-confirm-btn" hint="先不等，按住进入" label={next.phaseName} holdMs={next.holdMs} disabled={next.disabled} onDone={next.onConfirm} />
                )}
                <TextTap testID="proposal-dismiss-btn" label={isAdmin ? '再等等' : '知道了'} onPress={next.onDismiss} />
              </View>
            </>
          ) : (
            <>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' }}>
                <T song size={w < 600 ? 26 : 36}>{isAdmin ? '可以进' : `等${next.adminName || '管理员'}带大家进`}</T>
                <Mark size={w < 600 ? 26 : 36}>{next.phaseName}</Mark>
                {isAdmin && <T song size={w < 600 ? 26 : 36}>吗？</T>}
              </View>
              <View style={[styles.lines, { marginTop: isAdmin ? 18 : 4 }]}>
                {isAdmin && <Hold key={next.scope} testID="proposal-confirm-btn" hint="按住进入" label={next.phaseName} holdMs={next.holdMs} disabled={next.disabled} onDone={next.onConfirm} />}
                <TextTap testID="proposal-dismiss-btn" label={isAdmin ? '再等等' : '知道了'} onPress={next.onDismiss} />
              </View>
            </>
          )}
        </View>
      )}
    </>
  );
}

/** 顶上要让人看见的：剧本还在下、轮到你带大家往下走、刚才那下没成的原因。 */
function Notices({ downloadBanner: down, onDownloadBannerPress, adminNotice, tip, onDismissTip }: TalkProps) {
  const { c, main } = useV3();
  if (!down && !adminNotice && !tip) return null;
  const failed = down?.state === 'failed';
  return (
    <View pointerEvents="box-none" style={[styles.notices, { top: main.top + 6, left: main.left, width: main.width }]}>
      {adminNotice && <View testID="admin-notice-wrap" pointerEvents="none" accessibilityLiveRegion="polite"><Mark>你是管理员，由你带大家进下一环</Mark></View>}
      {down && (
        <Tap testID="download-banner-pill" onPress={onDownloadBannerPress} style={[styles.notice, { backgroundColor: c.sf, borderColor: c.ln }]}>
          <T>{failed ? '没下完，点这里接着下' : `剧本还在下，${Math.max(0, Math.min(100, Math.round(down.progress ?? 0)))}%`}</T>
        </Tap>
      )}
      {!!tip && <Tap testID="chat-tip" accessibilityRole="alert" accessibilityLabel={`关闭提示：${tip}`} onPress={onDismissTip} hitSlop={8} style={{ maxWidth: '86%' }}><Mark>{tip}</Mark></Tap>}
    </View>
  );
}

const speaker = (m: Said) => m.kind === 'host' ? '主持人' : m.kind === 'me' ? '我' : m.speakerName ?? '有人';
/** 找说过的话：点一句就回到它当时在的地方。 */
function Find({ messages, onPick }: { messages: readonly TalkMessage[]; onPick: (id: string) => void }) {
  const { c, main } = useV3();
  const [query, setQuery] = useState(''), [who, setWho] = useState<string | null>(null), [focused, setFocused] = useState(false);
  const all = useMemo(() => messages.filter((m): m is Said => m.kind !== 'flow' && !!m.text), [messages]);
  const people = useMemo(() => [...new Set(all.map(speaker))], [all]);
  const q = query.trim().toLowerCase();
  const hits = all.filter(m => (!who || speaker(m) === who) && (!q || m.text.toLowerCase().includes(q)));
  const pad = main.width < 600 ? 16 : 32;
  return (
    <View testID="chat-filter-bar" style={{ flex: 1, paddingTop: 6 }}>
      <View style={{ paddingHorizontal: pad, gap: 14, marginBottom: 14 }}>
        <View style={[styles.field, { backgroundColor: c.sf, borderColor: focused ? MARK : c.ln }]}>
          <Icon name="find" color={c.fg2} />
          <Field testID="chat-search-input" autoFocus value={query} onChangeText={setQuery} onFocusChange={setFocused} placeholder="搜说过的话" accessibilityLabel="搜说过的话" returnKeyType="search" autoCorrect={false} focusRingColor="transparent" style={{ height: 62, fontSize: 20 }} />
          {!!query && <IconButton icon="x" label="清掉搜索" onPress={() => setQuery('')} />}
        </View>
        {people.length > 1 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            {people.map(name => {
              const on = who === name;
              return <Tap key={name} testID={`chat-speaker-chip-${name}`} accessibilityLabel={`只看${name}说的`} accessibilityState={{ selected: on }} onPress={() => setWho(on ? null : name)} hitSlop={{ top: 4, bottom: 4 }}
                style={[styles.chip, { borderColor: on ? c.btn : c.ln2 }, on && { backgroundColor: c.btn }]}><T bold={on} style={on && { color: c.btnf }}>{name}</T></Tap>;
            })}
          </View>
        )}
      </View>
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingHorizontal: pad, paddingBottom: 40 }}>
        {hits.length ? hits.map(m => (
          <Tap key={m.id} testID={`chat-hit-${m.id}`} accessibilityLabel={`${speaker(m)}：${m.text}，回到这句话`} onPress={() => onPick(m.id)} style={[styles.hit, { borderColor: c.ln }]}>
            <T size={14} dim={2} lines={1} style={{ width: main.width < 600 ? 64 : 120 }}>{speaker(m)}</T>
            <T song={m.kind === 'host'} size={19} lines={3} style={{ flex: 1, lineHeight: 30 }}>{m.text.replace(/\*\*|\[\[[^\]|]+\||\]\]/g, '')}</T>
          </Tap>
        )) : <View testID="chat-filter-empty" style={{ paddingTop: 40 }}><T song size={24}>没人说过这个</T></View>}
      </ScrollView>
    </View>
  );
}

/** 一起翻卡（t33）：黑底摊成一把，点一张看大图，底下整把翻面。 */
function Gallery({ clues, image, groupName, onOpen, onClose }: { clues: readonly Clue[]; image: ClueImage; groupName: (group: string) => string; onOpen: (clue: Clue, from: Box | null) => void; onClose: () => void }) {
  const { w, h, top, bottom, right } = useV3();
  const [side, setSide] = useState<'front' | 'back'>('front');
  useAndroidBack(50, true, () => { onClose(); return true; });
  const turns = clues.some(clue => clue.hasBack);
  const shown = useMemo(() => clues.map(clue => clue.hasBack ? { ...clue, showBack: side === 'back' } : clue), [clues, side]);
  const box = { width: w, height: h - top - bottom - 200 };
  return (
    <WebDialogContainer visible onClose={onClose} accessibilityLabel="一起翻的线索" accessibilityViewIsModal testID="chat-fan-gallery" style={[StyleSheet.absoluteFill, { zIndex: 48, backgroundColor: '#141c19' }]}>
      <Tap accessibilityLabel="点空白关闭" onPress={onClose} style={StyleSheet.absoluteFill} />
      <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, top: top + 84, height: box.height }}><Hand clues={shown} box={box} onStep={() => {}} image={image} groupName={groupName} onOpen={onOpen} /></View>
      <View style={{ position: 'absolute', right: right + 18, top: top + 16 }}><IconButton testID="gallery-close-btn" icon="x" label="关闭线索画廊" onPress={onClose} /></View>
      {turns && <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: bottom + 40, alignItems: 'center' }}><Seg testID="gallery-side" label="看哪一面" value={side} onChange={setSide} items={[['front', '正面'], ['back', '背面']]} /></View>}
    </WebDialogContainer>
  );
}

const styles = StyleSheet.create({
  list: { position: 'absolute', left: 0, right: 0, top: 0 },
  empty: { justifyContent: 'flex-end', paddingBottom: 28 },
  latest: { position: 'absolute', zIndex: 15 },
  latestTap: { height: 48, paddingHorizontal: 20, borderRadius: 24, borderWidth: 1, justifyContent: 'center', boxShadow: '0 10px 30px rgba(0,0,0,.35)' },
  look: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 26, rowGap: 10, marginTop: 18 },
  group: { minHeight: 40, justifyContent: 'center', borderBottomWidth: 3, borderBottomColor: MARK },
  lines: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 18, marginTop: 14 },
  line: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 8 },
  notices: { position: 'absolute', alignItems: 'center', gap: 10, zIndex: 18 },
  notice: { minHeight: 46, paddingHorizontal: 20, borderRadius: 23, borderWidth: 1, justifyContent: 'center' },
  field: { height: 64, flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 20, paddingRight: 8, borderRadius: 16, borderWidth: 1 },
  chip: { height: 46, paddingHorizontal: 18, borderRadius: 14, borderWidth: 1.5, justifyContent: 'center' },
  hit: { flexDirection: 'row', alignItems: 'flex-start', gap: 16, paddingVertical: 14, borderBottomWidth: 1 },
});
