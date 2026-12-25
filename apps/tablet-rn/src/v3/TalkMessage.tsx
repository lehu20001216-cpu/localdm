import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import { HOST_MENTION } from '../data/mentions';
import type { ClueCard } from '../data/models';
import { formatModelName, inferModelVendor, ModelLogo } from '../v2-pages/icons';
import { ChatAvatarThumb, type ChatAvatarSource } from '../v2-pages/kitExtra';
import { ClueFace, ClueThumb, COVER, type Box } from './ClueFace';
import { ratioOf, sideOf, type Clue, type ClueImage } from './clueLayout';
import { Icon, T, Tap, TextTap } from './kit';
import { bitsOf, voiceSize, type Bit } from './talkText';
import { HEI, INK, MARK, SONG, useV3 } from './theme';

export type TalkMessage =
  | { id: string; kind: 'flow'; text: string; latest?: boolean }
  | {
      id: string; kind: 'host'; text: string; isLatest: boolean; showHeader: boolean;
      /** 正在往外说时已经到了几个字；说完了不传 */
      revealedCount?: number;
      modelLabel?: string;
      clues?: readonly Clue[];
      /** 音频、引用、提议。播放进度、回执和权限由原来的组件管 */
      extra?: React.ReactNode;
      canReplay?: boolean;
      onReplay?: () => void;
    }
  | {
      id: string; kind: 'peer' | 'peer-anonymous' | 'me'; text: string; showHeader: boolean;
      speakerId?: string; speakerName?: string; avatar?: ChatAvatarSource;
      mentionsMe?: boolean;
      clues?: readonly Clue[];
      extra?: React.ReactNode;
      sendState?: 'sent' | 'pending' | 'failed';
      /** 没发出去的原因 */
      error?: string;
      onResend?: () => void;
    };
export type Said = Exclude<TalkMessage, { kind: 'flow' }>;

export interface MessageProps {
  /** 只给主持人的那一页：我靠右，主持人的话放在一块底上 */
  secret: boolean;
  hostAvatar: ChatAvatarSource;
  meAvatar: ChatAvatarSource;
  hostModelLabel?: string;
  names: readonly string[];
  /** 识别正文里说到的线索 */
  cards?: readonly ClueCard[];
  image: ClueImage;
  groupName: (group: string) => string;
  onHostFace?: () => void;
  onMyFace?: () => void;
  onMention?: (name: string) => void;
  onOpen: (clues: readonly Clue[], id: string, from: Box | null) => void;
  onOpenId: (id: string) => void;
  onGallery: (clues: readonly Clue[]) => void;
  onHold?: (message: Said, rect: { x: number; y: number; width: number; height: number } | null) => void;
}

export const TalkRow = React.memo(function TalkRow({ message: m, head, ...p }: MessageProps & { message: TalkMessage; /** 写上主持人和模型名 */ head: boolean }) {
  const { c, w } = useV3();
  if (m.kind === 'flow') return (
    <View style={styles.flow}>
      <T size={15} dim={m.latest ? 2 : 3} style={{ flexShrink: 1 }}>{m.text}</T>
      <View style={{ flex: 1, minWidth: 40, height: 1, backgroundColor: c.ln }} />
    </View>
  );
  if (m.kind === 'host') {
    const speaking = m.revealedCount !== undefined;
    const size = m.isLatest ? voiceSize([...m.text].length, speaking, w < 600) - (p.secret ? 6 : 0) : 20;
    const label = m.modelLabel ?? p.hostModelLabel;
    const body = (
      <>
        {!!m.text && (
          <Holdable message={m} onHold={speaking ? undefined : p.onHold} replay={!m.isLatest && m.onReplay ? { run: m.onReplay, can: m.canReplay !== false } : undefined}>
            <Words text={m.text} size={size} song color={m.isLatest ? c.fg : c.fg2} mark={m.isLatest} names={p.names} cards={p.cards} onOpenId={p.onOpenId} />
          </Holdable>
        )}
        {!!m.clues?.length && <Cards clues={m.clues} image={p.image} groupName={p.groupName} onOpen={p.onOpen} onGallery={p.onGallery} />}
        {m.extra && <View style={!!m.text && { marginTop: 16 }}>{m.extra}</View>}
      </>
    );
    return (
      <View style={{ marginTop: head ? 14 : 0 }}>
        {head && (
          <Tap testID="talk-host-avatar" accessibilityLabel="更换主持人头像" onPress={p.onHostFace} onLongPress={p.onMention && (() => p.onMention!(HOST_MENTION))} hitSlop={8} style={styles.host}>
            {p.hostAvatar.kind === 'model' ? <ModelLogo vendor={inferModelVendor(label)} size={18} /> : <ChatAvatarThumb avatar={p.hostAvatar} size={30} ring={false} />}
            <T bold>主持人</T>
            {!!label && <T dim={2}>{formatModelName(label)}</T>}
          </Tap>
        )}
        {p.secret ? (
          <View style={[styles.block, { backgroundColor: c.sf }, w < 600 && { paddingHorizontal: 22 }, !m.text && { alignSelf: 'stretch' }]}>
            <T size={14} dim={2} style={{ marginBottom: 8 }}>{m.text ? '只有你听得到' : '主持人只发给你，想什么时候听都行'}</T>
            {body}
          </View>
        ) : body}
      </View>
    );
  }

  const me = m.kind === 'me', right = p.secret && me;
  const face = me ? p.meAvatar : m.avatar;
  return (
    <View style={[styles.player, right && { alignSelf: 'flex-end' }]}>
      {!right && (m.showHeader && face && m.kind !== 'peer-anonymous' ? (
        <Tap testID={me ? 'talk-me-avatar' : undefined} accessibilityLabel={me ? '更换我的头像' : `${m.speakerName ?? '玩家'}，长按提到`} hitSlop={6} style={{ borderRadius: 20, alignSelf: 'flex-start' }}
          onPress={me ? p.onMyFace : undefined} onLongPress={!me && m.speakerName && p.onMention ? () => p.onMention!(m.speakerName!) : undefined}>
          <ChatAvatarThumb avatar={face} size={40} ring={false} />
        </Tap>
      ) : <View style={{ width: 40 }} />)}
      <View style={[{ flexShrink: 1 }, right && { alignItems: 'flex-end' }]}>
        {m.showHeader && <T size={14} dim={3}>{me ? '我' : m.speakerName ?? '有人'}</T>}
        {!!m.text && (
          <Holdable message={m} onHold={m.sendState === 'pending' || m.sendState === 'failed' ? undefined : p.onHold}>
            <View style={[m.sendState === 'pending' && { opacity: 0.55 }, m.mentionsMe && styles.named]}>
              <Words text={m.text} size={right ? 20 : 19} color={c.fg} names={p.names} onOpenId={p.onOpenId} align={right ? 'right' : undefined} />
            </View>
          </Holdable>
        )}
        {!!m.clues?.length && <Cards clues={m.clues} image={p.image} groupName={p.groupName} onOpen={p.onOpen} onGallery={p.onGallery} />}
        {m.extra}
        {m.sendState === 'pending' && <T size={14} dim={3} style={{ marginTop: 4 }}>正在发</T>}
        {m.sendState === 'failed' && (
          <View style={styles.failed}>
            <T dim={2}>{m.error || '没发出去'}</T>
            {m.onResend && <TextTap testID={`resend-${m.id}`} accessibilityLabel="没发出去，再发一次" label="再发一次" bold size={16} onPress={m.onResend} />}
          </View>
        )}
      </View>
    </View>
  );
});

function Words({ text, size, song, color, mark, align, names, cards, onOpenId }: Pick<MessageProps, 'names' | 'cards' | 'onOpenId'> & {
  text: string; size: number; song?: boolean; color: string; /** 加粗的画荧光笔 */ mark?: boolean; align?: 'right';
}) {
  const bits = useMemo(() => bitsOf(text, names, cards), [text, names, cards]);
  const look = (bit: Bit) => bit.cardId ? { fontWeight: '700' as const, textDecorationLine: 'underline' as const, textDecorationColor: MARK }
    : bit.bold && mark ? { fontWeight: '700' as const, backgroundColor: MARK, color: INK }
      : bit.bold || bit.mention ? { fontWeight: '700' as const } : undefined;
  return (
    <Text style={{ fontFamily: song ? SONG : HEI, fontWeight: song ? '600' : '500', fontSize: size, lineHeight: size * (song ? 1.55 : 1.6), color, textAlign: align }}>
      {bits.map((bit, i) => {
        const open = bit.cardId ? (e?: GestureResponderEvent) => { e?.stopPropagation?.(); onOpenId(bit.cardId!); } : undefined;
        return <Text key={i} style={look(bit)} {...(open && { onPress: open, onLongPress: open, accessibilityRole: 'link' as const, accessibilityLabel: `${bit.text}，看这张线索` })}>{bit.text}</Text>;
      })}
    </Text>
  );
}

/** 长按一句话出菜单，菜单要知道这句话在屏幕哪里。主持人的旧话点一下，下面出「再听一遍」，平时不占地方。 */
function Holdable({ message, onHold, replay, children }: { message: Said; onHold: MessageProps['onHold']; replay?: { run: () => void; can: boolean }; children: React.ReactNode }) {
  const { c } = useV3();
  const [asked, setAsked] = useState(false);
  if (!onHold && !replay) return <>{children}</>;
  const body = (
    <Pressable testID={`chat-msg-text-body-${message.id}`} delayLongPress={380} style={{ alignSelf: 'flex-start' }} onPress={replay && (() => setAsked(x => !x))}
      accessibilityHint={replay && '点一下可以再听一遍'} onLongPress={onHold && (e => {
      const node = e?.currentTarget as unknown as { getBoundingClientRect?: () => DOMRect; measureInWindow?: (cb: (x: number, y: number, width: number, height: number) => void) => void } | undefined;
      if (node?.getBoundingClientRect) { const r = node.getBoundingClientRect(); onHold(message, { x: r.left, y: r.top, width: r.width, height: r.height }); }
      else if (node?.measureInWindow) node.measureInWindow((x, y, width, height) => onHold(message, { x, y, width, height }));
      else onHold(message, null);
    })}>{children}</Pressable>
  );
  return !replay || !asked ? body : <>
    {body}
    <Tap testID={`chat-replay-${message.id}`} accessibilityLabel="再听一遍" disabled={!replay.can} onPress={() => { setAsked(false); replay.run(); }} style={[styles.replay, !replay.can && { opacity: 0.4 }]}>
      <Icon name="re" size={20} color={c.fg2} /><T size={17} dim={2}>再听一遍</T>
    </Tap>
  </>;
}

/** 话下面摊着的卡（t28）。多的折成一小叠，点开一起翻。 */
function Cards({ clues, image, groupName, onOpen, onGallery }: Pick<MessageProps, 'image' | 'groupName' | 'onOpen' | 'onGallery'> & { clues: readonly Clue[] }) {
  const { main } = useV3();
  const small = main.width < 600, shown = clues.length > (small ? 2 : 3) ? clues.slice(0, 2) : clues, rest = clues.slice(shown.length);
  return (
    <View style={styles.cards}>
      {shown.map((clue, i) => (
        <View key={clue.id} style={{ transform: [{ rotate: `${clues.length > 1 ? (i % 2 ? 2 : -2) : 0}deg` }] }}>
          <ClueThumb clue={clue} height={small ? 170 / Math.max(1, ratioOf(clue)) : ratioOf(clue) > 1 ? 190 : 276} image={image} groupName={groupName(clue.group)} onOpen={(_, from) => onOpen(clues, clue.id, from)} />
        </View>
      ))}
      {rest[0] ? (
        <Tap testID="chat-fan-stack" accessibilityLabel={`还有 ${rest.length} 张，一起翻`} onPress={() => onGallery(clues)} style={styles.pile}>
          <View style={{ width: 62, height: 86 }}>
            <View style={[styles.under, { transform: [{ rotate: '-6deg' }] }]} />
            <View style={[styles.under, { transform: [{ rotate: '4deg' }] }]} />
            <View style={styles.under}><ClueFace clue={rest[0]} side={sideOf(rest[0], rest[0].showBack)} size="thumb" width={62} image={image} label="" radius={5} /></View>
          </View>
          <T size={14} dim={2}>{`还有 ${rest.length} 张`}</T>
        </Tap>
      ) : clues.length > 1 && <View style={{ alignSelf: 'flex-end' }}><TextTap testID="chat-fan-stack" label="一起翻" onPress={() => onGallery(clues)} /></View>}
    </View>
  );
}

const styles = StyleSheet.create({
  replay: { alignSelf: 'flex-start', minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 10, paddingRight: 12 },
  flow: { flexDirection: 'row', alignItems: 'center', gap: 16, marginVertical: 18 },
  host: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 9, marginBottom: 8 },
  block: { borderRadius: 24, paddingVertical: 26, paddingHorizontal: 32, maxWidth: 860, alignSelf: 'flex-start', marginTop: 8, marginBottom: 12 },
  player: { flexDirection: 'row', gap: 14, marginVertical: 13, maxWidth: 760 },
  named: { borderLeftWidth: 3, borderLeftColor: MARK, paddingLeft: 12 },
  failed: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  cards: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 20, marginTop: 20, marginBottom: 10, marginLeft: 4 },
  pile: { alignItems: 'center', alignSelf: 'flex-end', gap: 13, width: 96 },
  under: { ...StyleSheet.absoluteFill, borderRadius: 5, backgroundColor: COVER, boxShadow: '0 3px 9px rgba(0,0,0,.4)' },
});
