import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View, type TextInput } from 'react-native';
import Animated, { FadeInDown, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { useAndroidBack } from '../components/androidSystemUi';
import { HOST_MENTION, MAX_MESSAGE_LENGTH, appendMentionAt, deleteMentionWhole, findMentionQuery, insertMention, mentionsHost } from '../data/mentions';
import type { HintTopicState } from '../data/models';
import { extractClueFacets } from '../utils/clueIndex';
import { Capsule, V2TextInput } from '../v2/kit';
import { ChatAvatarThumb, WaveBars, type ChatAvatarSource } from '../v2-pages/kitExtra';
import { ClueFace, ClueThumb, type Box } from './ClueFace';
import { found, NO_FILTER, ratioOf, sideOf, type Clue, type ClueImage } from './clueLayout';
import { Icon, IconButton, Seg, T, Tap, TextTap } from './kit';
import { Field } from './ReaderTools';
import { HEI, INK, MARK, useV3 } from './theme';

export const MAX_CARDS = 3;

export interface ComposerProps {
  /** 只给主持人 */
  secret: boolean;
  /** 换到另一边。没有另一边时不传 */
  onSecret?: (secret: boolean) => void;
  /** 另一边有新的话 */
  freshOther?: boolean;
  online: boolean;
  draft: string;
  onDraftChange: (text: string) => void;
  onSend: () => void;
  /** 断线时点了发送 */
  onOfflineSend?: () => void;
  /** 正在发或在同步，字先不让改 */
  inputLocked?: boolean;
  /** 上一句还没回，可以写，先不能发 */
  sendLocked?: boolean;
  /** 主持人只理点了名的话 */
  hostMentionOnly?: boolean;
  people: readonly { id: string; name: string; avatar: ChatAvatarSource }[];
  hostAvatar: ChatAvatarSource;

  attachedCardIds: readonly string[];
  onAttachCardsChange: (ids: string[]) => void;
  clues: readonly Clue[];
  matches: (clue: Clue, query: string) => boolean;
  image: ClueImage;
  groupName: (group: string) => string;
  /** 长按一张卡看大图 */
  onPeek: (clue: Clue, from: Box | null) => void;

  voiceState: 'idle' | 'recording' | 'transcribing';
  voiceSeconds?: number;
  onMicPress: () => void;
  onVoiceCancel?: () => void;
  canUndoVoice?: boolean;
  onUndoVoice?: () => void;

  /** 能要提示的题。没有就不画灯泡 */
  topics?: readonly HintTopicState[];
  hintDisabled?: boolean;
  onRequestHint?: (topic?: string) => void;

  onSay?: (tip: string) => void;
}
export interface ComposerHandle { mention: (name: string) => void; close: () => void }

/** 底部输入条，和从它上面冒出来的几块：点名、附卡、要提示。lift 是键盘把它顶到多高。 */
export function Composer({ ref, lift, onHeight, ...p }: ComposerProps & { ref?: React.Ref<ComposerHandle>; lift: SharedValue<number>; onHeight: (height: number) => void }) {
  const { c, w, h, main, right } = useV3();
  const narrow = main.width < 600;
  const [pop, setPop] = useState<'cards' | 'hints' | null>(null);
  const [cursor, setCursor] = useState(p.draft.length);
  const [selection, setSelection] = useState<{ start: number; end: number }>();
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [lines, setLines] = useState(50);
  const [bar, setBar] = useState(72);
  const composing = useRef(false), input = useRef<React.ComponentRef<typeof TextInput>>(null);
  const names = useMemo(() => [HOST_MENTION, ...p.people.map(x => x.name)], [p.people]);

  useEffect(() => { if (!p.draft) setLines(50); }, [p.draft]);
  useEffect(() => {
    if (!selection) return;
    const id = requestAnimationFrame(() => setSelection(undefined));
    return () => cancelAnimationFrame(id);
  }, [selection]);

  // ---------- 点名 ----------
  const query = useMemo(() => (!p.secret && p.voiceState === 'idle' ? findMentionQuery(p.draft, cursor) : null), [cursor, p.draft, p.secret, p.voiceState]);
  useEffect(() => { if (dismissed !== null && query?.start !== dismissed) setDismissed(null); }, [dismissed, query]);
  const q = query?.query.trim().toLowerCase() ?? '';
  const named = query && dismissed !== query.start
    ? [{ id: 'host', name: HOST_MENTION, avatar: p.hostAvatar }, ...p.people].filter(x => !q || x.name.toLowerCase().includes(q)) : [];
  useAndroidBack(55, named.length > 0, () => { if (query) setDismissed(query.start); return true; });
  const put = (text: string, at: number) => { p.onDraftChange(text); setCursor(at); setSelection({ start: at, end: at }); };
  const mention = (name: string) => {
    if (p.inputLocked || p.voiceState !== 'idle') return;
    const next = query ? insertMention(p.draft, query, name) : appendMentionAt(p.draft, cursor, name);
    if (!next) return;
    setDismissed(null);
    put(next.text, next.cursor);
    input.current?.focus();
  };
  useImperativeHandle(ref, () => ({ mention, close: () => { setPop(null); if (query) setDismissed(query.start); } }));
  const change = (next: string) => {
    const whole = !composing.current && !p.secret ? deleteMentionWhole(p.draft, next, names) : null;
    if (whole) return put(whole.text, whole.cursor);
    let tail = 0;
    while (tail < Math.min(p.draft.length, next.length) && p.draft.at(-1 - tail) === next.at(-1 - tail)) tail++;
    setCursor(next.length - tail);
    p.onDraftChange(next);
  };

  // ---------- 要提示 ----------
  const topics = p.topics ?? [];
  const listed = topics.length > 1 || (topics.length === 1 && (topics[0]!.hintLevelGiven > 0 || topics[0]!.isExhausted || topics[0]!.isSolved));
  // 换环节后题没了就收掉，免得下次又自己弹出来
  useEffect(() => { if (pop === 'hints' && !listed) setPop(null); }, [listed, pop]);
  useAndroidBack(60, pop !== null, () => { setPop(null); return true; });

  const byId = useMemo(() => new Map(p.clues.map(clue => [clue.id, clue])), [p.clues]);
  const attached = p.attachedCardIds.flatMap(id => byId.get(id) ?? []);
  const toggle = (id: string) => {
    if (p.attachedCardIds.includes(id)) p.onAttachCardsChange(p.attachedCardIds.filter(x => x !== id));
    else if (p.attachedCardIds.length >= MAX_CARDS) p.onSay?.(`一次最多发 ${MAX_CARDS} 张`);
    else p.onAttachCardsChange([...p.attachedCardIds, id]);
  };

  const ready = p.draft.trim().length > 0, idle = p.voiceState === 'idle';
  const send = () => {
    if (!ready) return;
    if (!idle) return p.onSay?.('还在听写，等一下再发');
    if (p.inputLocked || p.sendLocked) return p.onSay?.('上一句还没好，等一下再发');
    if (!p.online) return p.onOfflineSend?.();
    setPop(null);
    p.onSend();
  };
  const place = !idle ? '正在听写' : !p.online ? '断线了，先写着，连上再发' : p.sendLocked ? '主持人在想，可以先写下一句' : p.secret ? '问点不想让别人听见的' : '说给大家';

  const side = narrow ? 14 : 32;
  const dock = useAnimatedStyle(() => ({ bottom: lift.value }));
  const room = useAnimatedStyle(() => ({ maxHeight: Math.max(170, h - lift.value - bar - main.top - 24) }), [bar, h, main.top]);
  const who = p.onSecret && (
    <Seg round testID="talk-to" label="说给谁" value={p.secret ? 'host' : 'all'} onChange={key => p.onSecret!(key === 'host')} items={[['all', '大家'], ['host', '只给主持人']]} fresh={p.freshOther ? (p.secret ? 'all' : 'host') : undefined} />
  );
  return (
    <>
      {pop && <Tap testID="talk-pop-backdrop" accessibilityLabel="收起" onPress={() => setPop(null)} style={StyleSheet.absoluteFill} />}
      <Animated.View testID="chat-bottom-dock" pointerEvents="box-none" style={[styles.dock, { left: main.left + side, right: right + side }, dock]}>
        {named.length > 0 && (
          <View testID="talk-mention-bar" style={[styles.pop, styles.names, { backgroundColor: c.sf, borderColor: c.ln }]}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={{ gap: 6 }}>
              {named.map(x => (
                <Tap key={x.id} testID={`mention-item-${x.id}`} accessibilityLabel={`${x.name}，点名`} onPress={() => mention(x.name)} style={styles.name}>
                  <ChatAvatarThumb avatar={x.avatar} size={36} ring={false} /><T size={17}>{x.name}</T>
                </Tap>
              ))}
            </ScrollView>
          </View>
        )}
        {pop === 'cards' && (
          <Animated.View testID="clue-attach-sheet" entering={FadeInDown.duration(180)} style={[styles.pop, { height: 416, backgroundColor: c.sf, borderColor: c.ln }, room]}>
            <PickCards {...p} onToggle={toggle} onClose={() => setPop(null)} />
          </Animated.View>
        )}
        {pop === 'hints' && (
          <Animated.View testID="talk-hint-dialog" entering={FadeInDown.duration(180)} style={[styles.pop, styles.hints, { width: Math.min(480, w - 28), backgroundColor: c.sf, borderColor: c.ln }, room]}>
            <T song bold size={28} style={{ lineHeight: 40, marginBottom: 6 }}>卡在哪了</T>
            <ScrollView showsVerticalScrollIndicator={false} style={{ flexShrink: 1 }}>
              {topics.map((topic, i) => <Topic key={topic.topicLabel} index={i} topic={topic} onPress={() => { setPop(null); p.onRequestHint?.(topic.topicLabel); }} />)}
            </ScrollView>
            <T dim={2} style={{ marginTop: 16, lineHeight: 24 }}>提示说给全桌听，亮着的是给过的。</T>
          </Animated.View>
        )}
        <View onLayout={e => { const { height } = e.nativeEvent.layout; setBar(height); onHeight(height); }} style={{ gap: 8 }}>
          {narrow && who}
          <Capsule radius={36} style={styles.bar}>
            {!narrow && who && <View style={{ marginRight: 8 }}>{who}</View>}
            {attached.map(clue => {
              const height = ratioOf(clue) > 1 ? 36 : 54, width = height * ratioOf(clue);
              return (
                <Tap key={clue.id} testID={`composer-attached-${clue.id}`} accessibilityLabel={`${p.groupName(clue.group)} 第 ${clue.order} 张，点一下不发它`} onPress={() => toggle(clue.id)} onLongPress={() => p.onPeek(clue, null)} style={{ width, height, marginLeft: 4 }}>
                  <ClueFace clue={clue} side={sideOf(clue, clue.showBack)} size="thumb" width={width} image={p.image} label="" radius={4} />
                </Tap>
              );
            })}
            {p.voiceState === 'recording' ? (
              <View accessibilityLabel="正在听" style={styles.listening}>
                <WaveBars seed={5} maxCount={90} height={40} running color={c.fg} />
                <T bold size={18} style={{ fontVariant: ['tabular-nums'] }}>{`${Math.floor((p.voiceSeconds ?? 0) / 60)}:${String((p.voiceSeconds ?? 0) % 60).padStart(2, '0')}`}</T>
                {p.onVoiceCancel && <TextTap testID="talk-voice-cancel" label="算了" onPress={p.onVoiceCancel} />}
              </View>
            ) : (
              // 外面这层让网页把字画在磨砂上面
              <View style={{ flex: 1, minWidth: 0 }}><V2TextInput ref={input} testID="chat-text-input" accessibilityLabel={p.secret ? '说给主持人' : '说给大家'} multiline maxLength={MAX_MESSAGE_LENGTH} editable={!p.inputLocked && idle}
                value={p.draft} selection={selection} onChangeText={change} onSelectionChange={e => setCursor(e.nativeEvent.selection.start)}
                onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
                onContentSizeChange={e => { const next = Math.ceil(e.nativeEvent.contentSize.height); if (next > 0) setLines(Math.max(50, Math.min(128, next))); }}
                scrollEnabled={lines >= 128} textAlignVertical="center" returnKeyType="send" onSubmitEditing={send}
                placeholder={place} placeholderTextColor={c.fg2} focusRingColor="transparent" style={[styles.input, { height: lines, color: c.fg }]} /></View>
            )}
            {p.hostMentionOnly && !p.secret && idle && !mentionsHost(p.draft) && !narrow && <TextTap testID="talk-ask-host" label={`@${HOST_MENTION}`} onPress={() => mention(HOST_MENTION)} />}
            {p.canUndoVoice && p.onUndoVoice && <IconButton testID="talk-undo-voice" icon="undo" label="撤回刚才说的" onPress={p.onUndoVoice} />}
            {p.voiceState !== 'recording' && <>
              {topics.length > 0 && <IconButton testID="talk-hint-btn" icon="hint" label="要提示" on={pop === 'hints'} disabled={p.hintDisabled} onPress={() => (listed ? setPop(pop === 'hints' ? null : 'hints') : p.onRequestHint?.(topics[0]!.topicLabel))} />}
              <IconButton testID="talk-attach-btn" icon="stack" label="附卡" on={pop === 'cards'} onPress={() => setPop(pop === 'cards' ? null : 'cards')} />
              <IconButton testID="talk-mic-btn" icon="mic" label="语音输入" disabled={!idle} onPress={() => { setPop(null); p.onMicPress(); }} />
            </>}
            {p.voiceState === 'recording'
              ? <Tap testID="talk-mic-btn" accessibilityLabel="说完了" onPress={p.onMicPress} style={styles.send}><View style={{ width: 17, height: 17, borderRadius: 4, backgroundColor: INK }} /></Tap>
              : <Tap testID="talk-send-btn" accessibilityLabel="发送" onPress={send} disabled={!ready} accessibilityState={{ disabled: !ready || !p.online || !!p.sendLocked || !idle }} style={styles.send}><Icon name="up" size={24} color={INK} /></Tap>}
          </Capsule>
        </View>
      </Animated.View>
    </>
  );
}

function Topic({ topic, index, onPress }: { topic: HintTopicState; index: number; onPress: () => void }) {
  const { c } = useV3();
  const total = Math.max(1, Math.min(3, topic.maxHintLevel)), given = Math.max(0, Math.min(total, topic.hintLevelGiven));
  const done = topic.isSolved ? '解开了' : topic.isExhausted ? '给完了' : null;
  return (
    <Tap testID={`hint-topic-${index}`} disabled={!!done} onPress={onPress} accessibilityLabel={`${topic.topicLabel}，给过 ${given} 档，共 ${total} 档${done ? `，${done}` : ''}`} style={[styles.topic, { borderColor: c.ln }]}>
      <T size={19} lines={2} style={{ flex: 1 }}>{topic.topicLabel}</T>
      {done && <T testID={`hint-topic-status-${index}`} size={14} dim={2}>{done}</T>}
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {Array.from({ length: total }, (_, k) => <View key={k} testID={`hint-topic-${index}-dot-${k}-${k < given ? 'filled' : 'open'}`} style={[styles.level, k < given ? { backgroundColor: MARK } : { borderWidth: 1.5, borderColor: c.ln2 }]} />)}
      </View>
    </Tap>
  );
}

/** 挑卡（t29）：点一下就贴进输入条，再点拿掉。 */
function PickCards({ clues, matches, image, groupName, attachedCardIds, onToggle, onClose, onPeek }: Pick<ComposerProps, 'clues' | 'matches' | 'image' | 'groupName' | 'attachedCardIds' | 'onPeek'> & { onToggle: (id: string) => void; onClose: () => void }) {
  const { c } = useV3();
  const [finding, setFinding] = useState(false);
  const [filter, setFilter] = useState(NO_FILTER);
  const [height, setHeight] = useState(0);
  const facets = useMemo(() => extractClueFacets(clues), [clues]);
  const groups = useMemo(() => {
    const out = new Map<string, Clue[]>();
    for (const clue of clues) if (found(clue, filter, matches)) out.set(clue.group, [...(out.get(clue.group) ?? []), clue]);
    return [...out];
  }, [clues, filter, matches]);
  const chip = (key: string, label: string, on: boolean, patch: Partial<typeof filter>) => (
    <Tap key={key} testID={`clue-picker-${key}`} accessibilityLabel={`只看${label}`} accessibilityState={{ selected: on }} onPress={() => setFilter({ ...filter, ...patch })} hitSlop={{ top: 5, bottom: 5 }}
      style={[styles.chip, { borderColor: on ? c.btn : c.ln2 }, on && { backgroundColor: c.btn }]}><T size={15} bold={on} style={on && { color: c.btnf }}>{label}</T></Tap>
  );
  const open = useCallback((clue: Clue) => onToggle(clue.id), [onToggle]);
  const card = Math.min(256, height - 56);
  return (
    <>
      <View style={styles.pickHead}>
        <T song bold size={22}>挑几张一起发</T>
        <T dim={2}>最多三张</T>
        <View style={{ flex: 1 }} />
        {clues.length > 0 && <IconButton testID="clue-picker-find" icon="find" label="找线索" on={finding} onPress={() => { setFinding(!finding); setFilter(NO_FILTER); }} />}
        <IconButton testID="clue-picker-close" icon="x" label="关闭附卡" onPress={onClose} />
      </View>
      {finding && (
        <View style={styles.finding}>
          <View style={[styles.query, { borderColor: c.ln2 }]}><Icon name="find" size={18} color={c.fg2} /><Field testID="clue-picker-search-input" autoFocus value={filter.query} onChangeText={query => setFilter({ ...filter, query })} placeholder="搜卡上的字" accessibilityLabel="搜卡上的字" returnKeyType="search" autoCorrect={false} focusRingColor="transparent" style={{ minHeight: 44, paddingHorizontal: 10 }} /></View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 10, alignItems: 'center' }}>
            {(filter.marked || clues.some(x => x.bookmarked)) && chip('filter-bookmarked', '收藏的', filter.marked, { marked: !filter.marked })}
            {facets.rounds.map(round => chip(`facet-round-${round}`, round, filter.round === round, { round: filter.round === round ? null : round }))}
            {facets.persons.map(person => chip(`facet-person-${person}`, person, filter.person === person, { person: filter.person === person ? null : person }))}
          </ScrollView>
        </View>
      )}
      <View style={{ flex: 1 }} onLayout={e => setHeight(e.nativeEvent.layout.height)}>
        {!groups.length ? (
          <View testID={clues.length ? 'clue-picker-no-match' : 'clue-picker-empty'} style={{ flex: 1, justifyContent: 'center', alignItems: 'flex-start', gap: 4 }}>
            <T song size={22}>{clues.length ? '没有这样的卡' : '还没有线索可发'}</T>
            {clues.length > 0 && <View style={{ marginLeft: -10 }}><TextTap testID="clue-picker-filter-reset" label="看全部" bold onPress={() => setFilter(NO_FILTER)} /></View>}
          </View>
        ) : height > 0 && (
          <ScrollView testID="clue-picker-card-strip" horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ marginHorizontal: -26 }} contentContainerStyle={{ gap: 30, paddingHorizontal: 26, paddingTop: 20 }}>
            {groups.map(([group, inside]) => (
              <View key={group} testID={`clue-picker-group-${group}`}>
                <View style={{ height: card, flexDirection: 'row', alignItems: 'flex-end', gap: 18 }}>
                  {inside.map(clue => {
                    const on = attachedCardIds.includes(clue.id), full = !on && attachedCardIds.length >= MAX_CARDS;
                    return (
                      <View key={clue.id} style={[{ transform: [{ translateY: on ? -12 : 0 }] }, full && { opacity: 0.45 }]}>
                        <ClueThumb clue={clue} height={ratioOf(clue) > 1 ? card * 0.7 : card} image={image} groupName={groupName(group)} ring={on} onOpen={open} onPeek={onPeek} />
                      </View>
                    );
                  })}
                </View>
                <T size={14} dim={2} lines={1} style={{ marginTop: 10 }}>{groupName(group)}</T>
              </View>
            ))}
          </ScrollView>
        )}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  dock: { position: 'absolute', gap: 14, zIndex: 20 },
  pop: { borderRadius: 20, borderWidth: 1, paddingVertical: 18, paddingHorizontal: 26, boxShadow: '0 24px 60px rgba(0,0,0,.4)', overflow: 'hidden' },
  names: { paddingVertical: 8, paddingHorizontal: 10, alignSelf: 'flex-start', maxWidth: '100%' },
  name: { height: 50, flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 6, paddingRight: 14, borderRadius: 14 },
  hints: { alignSelf: 'flex-end', paddingVertical: 26, paddingHorizontal: 32 },
  topic: { minHeight: 66, flexDirection: 'row', alignItems: 'center', gap: 14, borderBottomWidth: 1, paddingVertical: 10 },
  level: { width: 10, height: 10, borderRadius: 5 },
  bar: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 9 },
  input: { paddingHorizontal: 12, paddingVertical: 12, fontFamily: HEI, fontSize: 18, lineHeight: 26 },
  listening: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 18, paddingLeft: 12 },
  send: { width: 52, height: 52, borderRadius: 26, marginLeft: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: MARK },
  pickHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  finding: { flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 6 },
  query: { width: 250, height: 46, flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderRadius: 14, paddingLeft: 14 },
  chip: { height: 40, paddingHorizontal: 16, borderRadius: 12, borderWidth: 1.5, justifyContent: 'center' },
});
