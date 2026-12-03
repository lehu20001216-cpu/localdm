import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import { AppIcon } from './AppIcon';
import { GlassSurface } from './GlassSurface';
import { AudioProgressPill } from './AudioProgressPill';
import { NightFilterImage } from './NightFilterImage';
import { renderMarkdownBold } from './markdownText';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import {
  type ActionCardChatBlock,
  type AudioClipChatBlock,
  type ChatMessageBlock,
  type ClueCard,
  type ClueCardChatBlock,
  type EntityLinkChatBlock,
} from '../data/models';
import { cardImageSource, isCardFaceVisible } from '../data/pageImages';
import { SingleSideCardCover } from './SingleSideCardCover';
import { useTheme } from '../theme/ThemeContext';

export interface ChatClueAlbum {
  cards: readonly ClueCard[];
  initialSides: ReadonlyMap<string, 'front' | 'back'>;
}

export interface ChatMessageBlocksProps {
  blocks: readonly ChatMessageBlock[];
  source: 'chat' | 'whisper';
  deliveryId?: number;
  isHost: boolean;
  textStyle?: StyleProp<TextStyle>;
  textColor: string;
  onOpenCards?: (album: ChatClueAlbum) => void;
}

type RenderGroup =
  | { type: 'block'; block: Exclude<ChatMessageBlock, ClueCardChatBlock>; key: string }
  | { type: 'clues'; refs: ClueCardChatBlock['cards']; key: string }
  | { type: 'links'; links: EntityLinkChatBlock[]; key: string };

const ALBUM_PREVIEW_COUNT = 3;

/**
 * 富内容消息块渲染器：支持 text / clue_card / entity_link / action_card。
 */
export function ChatMessageBlocks({
  blocks,
  source,
  deliveryId,
  isHost,
  textStyle,
  textColor,
  onOpenCards,
}: ChatMessageBlocksProps) {
  const groups = useMemo<RenderGroup[]>(() => {
    const out: RenderGroup[] = [];
    let links: EntityLinkChatBlock[] = [];
    let refs: ClueCardChatBlock['cards'][number][] = [];
    const flush = (idx: number) => {
      if (links.length > 0) {
        out.push({ type: 'links', links, key: `links-${idx}` });
        links = [];
      }
      if (refs.length > 0) {
        out.push({ type: 'clues', refs, key: `clues-${idx}` });
        refs = [];
      }
    };
    blocks.forEach((block, idx) => {
      if (block.kind === 'entity_link') {
        if (refs.length > 0) flush(idx);
        links.push(block);
      } else if (block.kind === 'clue_card') {
        if (links.length > 0) flush(idx);
        refs.push(...block.cards);
      } else {
        flush(idx);
        out.push({ type: 'block', block, key: `${block.kind}-${idx}` });
      }
    });
    flush(blocks.length);
    return out;
  }, [blocks]);

  return (
    <View style={[styles.stack, !isHost && styles.playerStack]}>
      {groups.map((item) => {
        if (item.type === 'links') {
          return (
            <View key={item.key} style={[styles.linksWrap, !isHost && styles.playerLinksWrap]}>
              {item.links.map((link, idx) => (
                <EntityLinkChip key={`${link.targetType}-${link.targetId}-${link.page ?? 0}-${idx}`} block={link} />
              ))}
            </View>
          );
        }
        if (item.type === 'clues') {
          return (
            <ClueCardGalleryBlock
              key={item.key}
              refs={item.refs}
              source={source}
              isHost={isHost}
              onOpenCards={onOpenCards}
            />
          );
        }
        const { block } = item;
        if (block.kind === 'text') {
          return (
            <Text key={item.key} style={textStyle}>
              {renderMarkdownBold(block.text, textColor)}
            </Text>
          );
        }
        if (block.kind === 'action_card') {
          if (source === 'whisper') return null;
          return <ActionProposalCard key={item.key} block={block} />;
        }
        if (block.kind === 'audio_clip') {
          return <AudioClipCard key={item.key} block={block} deliveryId={deliveryId} />;
        }
        return null;
      })}
    </View>
  );
}

/**
 * 语音消息：公屏上玩家的原声、私聊里只给一个人的专属音频，都是同一颗单行胶囊。
 *
 * - 播放/暂停、进度与时长；私聊那段放完会回报一次「已听完」，电脑场控据此显示 X/N；
 * - 私聊那段额外提醒戴耳机：从电脑音箱出来就变成全桌公放，串了别的角色的内容。
 */
function AudioClipCard({ block, deliveryId }: { block: AudioClipChatBlock; deliveryId?: number }) {
  const app = useAppState();
  const palette = useTheme();
  const isPrivate = Boolean(block.targetRoleId);
  const deliveryParameter = isPrivate && deliveryId !== undefined
    ? `deliveryId=${encodeURIComponent(String(deliveryId))}`
    : '';
  const audioUrl = deliveryParameter
    ? `${block.url}${block.url.includes('?') ? '&' : '?'}${deliveryParameter}`
    : block.url;
  const source = useMemo(
    () => (app.api ? app.api.audioSource(audioUrl) : audioUrl),
    [app.api, audioUrl],
  );
  const reported = useRef(false);
  const reporting = useRef(false);
  const [reportFailed, setReportFailed] = useState(false);
  const [reportingView, setReportingView] = useState(false);
  // 回执只针对 DM 分发的 Cue 音频；玩家自己那段原声的地址是 /tablet/audio/recording/…，没有分发项可回。
  const reportsPlayed = !block.url.startsWith('/tablet/audio/recording/');

  const onPlaybackStarted = useCallback(() => {
    // 重播一遍要能重新回报一次。
    reported.current = false;
    setReportFailed(false);
  }, []);

  const reportPlayed = useCallback(async () => {
    if (reported.current || reporting.current) return;
    const api = app.api;
    if (!api) {
      setReportFailed(true);
      return;
    }
    reporting.current = true;
    setReportingView(true);
    try {
      const response = await api.post(`/tablet/audio/${encodeURIComponent(block.cueId)}/played${deliveryParameter ? `?${deliveryParameter}` : ''}`);
      if (response.status < 200 || response.status >= 300) throw new Error(`HTTP ${response.status}`);
      reported.current = true;
      setReportFailed(false);
    } catch {
      // 回执失败不挡收听，可用下方按钮补报。
      reported.current = false;
      setReportFailed(true);
    } finally {
      reporting.current = false;
      setReportingView(false);
    }
  }, [app.api, block.cueId, deliveryParameter]);

  const onPlaybackFinished = useCallback(() => {
    void reportPlayed();
  }, [reportPlayed]);

  return (
    <View style={styles.audioClip}>
      <AudioProgressPill
        testId={`audio-clip-${block.cueId}`}
        accessibilityLabel={isPrivate ? `只给你听的语音 ${block.label}` : `语音 ${block.label}`}
        title={block.label}
        source={source}
        durationSeconds={block.durationSeconds}
        badge={isPrivate ? '🎧 仅你可听' : undefined}
        onPlaybackStarted={onPlaybackStarted}
        onPlaybackFinished={reportsPlayed ? onPlaybackFinished : undefined}
      />
      {isPrivate ? (
        <Text style={[styles.audioHint, { color: palette.ink2 }]} numberOfLines={1}>
          这段音频只给你，请戴耳机收听。
        </Text>
      ) : null}
      {reportFailed && reportsPlayed ? (
        <View style={styles.audioReceiptError}>
          <Text accessibilityRole="status" style={[styles.audioHint, { color: palette.warn }]}>
            收听完成，但回执未发送。
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="重新发送收听回执"
            disabled={reportingView || !app.api}
            onPress={() => void reportPlayed()}
          >
            <Text style={[styles.audioRetry, { color: palette.brass }]}>
              {reportingView ? '正在补报…' : '重试'}
            </Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

interface ResolvedCardItem {
  card: ClueCard;
  label: string;
  side: 'front' | 'back';
}
function ClueCardGalleryBlock({
  refs,
  source,
  isHost,
  onOpenCards,
}: {
  refs: ClueCardChatBlock['cards'];
  source: ChatMessageBlocksProps['source'];
  isHost: boolean;
  onOpenCards: ChatMessageBlocksProps['onOpenCards'];
}) {
  const app = useAppState();
  const palette = useTheme();
  const items = useMemo<ResolvedCardItem[]>(() => {
    const available = new Map(app.catalog.cards.filter((card) => card.isAvailable).map((card) => [card.cardId, card]));
    const out: ResolvedCardItem[] = [];
    const seen = new Set<string>();
    for (const ref of refs) {
      const card = available.get(ref.cardId);
      if (!card || seen.has(ref.cardId)) continue;
      seen.add(ref.cardId);
      out.push({
        card,
        label: ref.label || card.displayName,
        side: ref.side === 'back' && card.hasBack ? 'back' : 'front',
      });
    }
    return out;
  }, [refs, app.catalog.cards]);

  if (items.length === 0) return null;

  const first = items[0]!;
  const open = () => {
    if (onOpenCards) {
      onOpenCards({
        cards: items.map(({ card }) => card),
        initialSides: new Map(items.map(({ card, side }) => [card.cardId, side])),
      });
    } else {
      app.jumpToCard(first.card.cardId);
    }
  };
  const borderColor = palette.isDark ? '#6d564f' : palette.line;
  const panelColor = palette.isDark ? '#292428' : palette.panel;
  const renderPreview = (item: ResolvedCardItem, fit: 'contain' | 'cover') => {
    if (!isCardFaceVisible(item.card, app.cardView(item.card.cardId).showBack)) {
      return <SingleSideCardCover card={item.card} compact />;
    }
    return (
      <NightFilterImage
        source={resolveImageSource(cardImageSource(app, item.card.cardId, item.side))}
        nightMode={app.night}
        contentFit={fit}
        style={StyleSheet.absoluteFill}
      />
    );
  };

  if (items.length === 1) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`查看线索卡 ${first.label}`}
        onPress={open}
        style={({ pressed }) => [
          styles.singleClue, !isHost && styles.playerClue, { backgroundColor: panelColor, borderColor }, pressed && styles.galleryPressed,
        ]}
      >
        <View style={[styles.singlePreview, { backgroundColor: palette.deep }]}>
          {renderPreview(first, 'contain')}
        </View>
        <Text style={[styles.albumTitle, { color: palette.ink }]} numberOfLines={1}>
          {first.label}{first.side === 'back' ? ' · 背面' : ''}
        </Text>
        <AppIcon name="chevRight" size={15} color={palette.brass} />
      </Pressable>
    );
  }

  const preview = items.slice(0, ALBUM_PREVIEW_COUNT);
  const remaining = items.length - preview.length;
  const label = isHost ? (source === 'whisper' ? '私聊线索' : '公开线索') : '引用线索';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`查看 ${items.length} 张${label}`}
      accessibilityHint="打开后可逐张查看"
      onPress={open}
      style={({ pressed }) => [
        styles.album, !isHost && styles.playerClue, { backgroundColor: panelColor, borderColor }, pressed && styles.galleryPressed,
      ]}
    >
      <View style={[styles.albumPreview, { backgroundColor: palette.isDark ? '#433638' : '#E5D6C6' }]}>
        {preview.map((item, index) => (
          <View
            key={item.card.cardId}
            style={[
              styles.albumSheet,
              index === 0 ? styles.albumSheetCenter : index === 1 ? styles.albumSheetLeft : styles.albumSheetRight,
              { backgroundColor: palette.deep, borderColor },
            ]}
          >
            {renderPreview(item, 'cover')}
          </View>
        ))}
        {remaining > 0 ? (
          <View style={styles.albumRemainder}>
            <Text style={styles.albumRemainderText}>+{remaining}</Text>
          </View>
        ) : null}
      </View>
      <View style={[styles.albumCaption, { borderTopColor: borderColor }]}>
        <AppIcon name="cards" size={15} color={palette.brass} />
        <Text style={[styles.albumTitle, { color: palette.ink }]} numberOfLines={1}>{label}</Text>
        <Text style={[styles.albumCount, { color: palette.ink2 }]} numberOfLines={1}>
          {items.length} 张
        </Text>
        <AppIcon name="chevRight" size={15} color={palette.brass} />
      </View>
    </Pressable>
  );
}

function EntityLinkChip({ block }: { block: EntityLinkChatBlock }) {
  const app = useAppState();
  const palette = useTheme();

  const isForeignRolePage =
    block.targetType === 'role_page' && Boolean(app.myRoleId) && block.targetId !== app.myRoleId;

  const iconName =
    block.targetType === 'card'
      ? 'cards'
      : block.targetType === 'role_page'
        ? 'book'
        : 'manual';

  const displayLabel =
    block.page && !block.label.includes(String(block.page))
      ? `${block.label} · 第 ${block.page} 页`
      : block.label;

  const handlePress = () => {
    if (isForeignRolePage) return;
    if (block.targetType === 'card') {
      app.jumpToCard(block.targetId);
      return;
    }
    if (block.targetType === 'role_page') {
      app.jumpToPage('role', block.page ?? 1);
      return;
    }
    app.jumpToPage('manual', block.page ?? 1);
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`跳转引用 ${displayLabel}`}
      disabled={isForeignRolePage}
      onPress={handlePress}
      style={({ pressed }) => [
        pressed && !isForeignRolePage && { opacity: 0.78 },
        isForeignRolePage && { opacity: 0.55 },
      ]}
    >
      <GlassSurface
        borderRadius={16}
        style={[
          styles.linkChip,
          {
            borderColor: palette.glassBorder,
            backgroundColor: palette.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.52)',
          },
        ]}
      >
        <AppIcon name={iconName} size={13} color={palette.brass} />
        <Text style={[styles.linkChipText, { color: palette.ink }]} numberOfLines={1}>
          {displayLabel}
        </Text>
        {!isForeignRolePage ? (
          <AppIcon name="chevRight" size={12} color={palette.ink3} />
        ) : null}
      </GlassSurface>
    </Pressable>
  );
}

function ActionProposalCard({ block }: { block: ActionCardChatBlock }) {
  const app = useAppState();
  const palette = useTheme();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [demoHandled, setDemoHandled] = useState<'confirmed' | 'dismissed' | null>(null);

  const isDemoOffline = app.api == null;
  const hostActions = app.ui?.hostActions;
  const canConfirm = isDemoOffline
    ? demoHandled === null
    : Boolean(app.online && !app.hostBusy && hostActions?.confirmCorrection);
  const canDismiss = isDemoOffline
    ? demoHandled === null
    : Boolean(app.online && !app.hostBusy && hostActions?.dismissCorrection);

  const runAction = async (kind: 'confirm-correction' | 'dismiss-correction') => {
    if (busy) return;
    if (isDemoOffline) {
      setDemoHandled(kind === 'confirm-correction' ? 'confirmed' : 'dismissed');
      setFeedback(kind === 'confirm-correction' ? '演示模式：已确认该提议' : '演示模式：已忽略该提议');
      return;
    }
    setBusy(true);
    setFeedback(null);
    const context = app.adminActionContext();
    const res = await app.adminAction(kind, undefined, context);
    setBusy(false);
    if (!res.ok) {
      setFeedback(res.message);
    } else {
      setFeedback(kind === 'confirm-correction' ? '已确认执行' : '已忽略提议');
    }
  };

  return (
    <GlassSurface
      borderRadius={16}
      style={[
        styles.actionCard,
        {
          borderColor: 'rgba(217, 178, 111, 0.4)',
          backgroundColor: palette.isDark ? 'rgba(42, 16, 22, 0.62)' : 'rgba(255, 250, 242, 0.84)',
        },
      ]}
    >
      <View style={styles.actionHeader}>
        <View style={[styles.actionBadge, { backgroundColor: palette.brass }]}>
          <Text style={[styles.actionBadgeText, { color: palette.on }]}>主持提议</Text>
        </View>
        {!app.isAdmin ? (
          <Text style={[styles.actionReadonly, { color: palette.ink3 }]}>仅管理员可确认</Text>
        ) : null}
      </View>

      <Text style={[styles.actionLabel, { color: palette.ink }]}>{block.label}</Text>

      {app.isAdmin ? (
        <View style={styles.actionButtons}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="确认提案"
            disabled={busy || !canConfirm}
            onPress={() => void runAction('confirm-correction')}
            style={[
              styles.actionPrimaryBtn,
              {
                backgroundColor: palette.brass,
                opacity: busy || !canConfirm ? 0.45 : 1,
              },
            ]}
          >
            <AppIcon name="check" size={14} color={palette.on} />
            <Text style={[styles.actionPrimaryText, { color: palette.on }]}>
              {demoHandled === 'confirmed' ? '已确认' : '确认执行'}
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="忽略提案"
            disabled={busy || !canDismiss}
            onPress={() => void runAction('dismiss-correction')}
            style={[
              styles.actionSecondaryBtn,
              {
                borderColor: palette.line,
                opacity: busy || !canDismiss ? 0.45 : 1,
              },
            ]}
          >
            <Text style={[styles.actionSecondaryText, { color: palette.ink2 }]}>
              {demoHandled === 'dismissed' ? '已忽略' : '忽略'}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {feedback ? (
        <Text style={[styles.actionFeedback, { color: palette.ink2 }]}>{feedback}</Text>
      ) : null}
    </GlassSurface>
  );
}

const styles = StyleSheet.create({
  audioClip: {
    gap: 3,
    maxWidth: '100%',
  },
  audioHint: {
    fontSize: 11.5,
    letterSpacing: 0.2,
  },
  audioReceiptError: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  audioRetry: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  stack: {
    gap: 10,
  },
  playerStack: {
    alignItems: 'flex-end',
  },
  galleryPressed: {
    opacity: 0.78,
  },
  singleClue: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: '100%',
    minHeight: 44,
    padding: 5,
    paddingRight: 9,
    gap: 8,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
  },
  playerClue: {
    alignSelf: 'flex-end',
  },
  singlePreview: {
    width: 52,
    height: 34,
    borderRadius: 4,
    overflow: 'hidden',
  },
  album: {
    alignSelf: 'flex-start',
    width: 384,
    maxWidth: '100%',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 15,
    overflow: 'hidden',
  },
  albumPreview: {
    height: 146,
    alignItems: 'center',
    overflow: 'hidden',
  },
  albumSheet: {
    position: 'absolute',
    width: '52%',
    height: 116,
    top: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 5,
    overflow: 'hidden',
  },
  albumSheetCenter: {
    top: 11,
    zIndex: 2,
  },
  albumSheetLeft: {
    left: '8%',
    transform: [{ rotate: '-9deg' }],
  },
  albumSheetRight: {
    right: '8%',
    transform: [{ rotate: '9deg' }],
  },
  albumRemainder: {
    position: 'absolute',
    right: 9,
    bottom: 8,
    zIndex: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
    backgroundColor: 'rgba(25, 20, 23, 0.92)',
    borderRadius: 8,
  },
  albumRemainderText: {
    color: '#FFF2DF',
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  albumCaption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 39,
    paddingHorizontal: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  albumTitle: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: '600',
  },
  albumCount: {
    flex: 1,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  linksWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  playerLinksWrap: {
    justifyContent: 'flex-end',
  },
  linkChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderWidth: StyleSheet.hairlineWidth,
  },
  linkChipText: {
    fontSize: 13,
    fontWeight: '500',
    maxWidth: 240,
  },
  actionCard: {
    padding: 14,
    gap: 10,
    borderWidth: 1,
    maxWidth: 460,
  },
  actionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  actionBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  actionBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  actionReadonly: {
    fontSize: 12,
  },
  actionLabel: {
    fontSize: 16,
    fontWeight: '600',
    lineHeight: 22,
  },
  actionButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  actionPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 34,
    paddingHorizontal: 14,
    borderRadius: 17,
  },
  actionPrimaryText: {
    fontSize: 13,
    fontWeight: '600',
  },
  actionSecondaryBtn: {
    height: 34,
    paddingHorizontal: 14,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionSecondaryText: {
    fontSize: 13,
    fontWeight: '500',
  },
  actionFeedback: {
    fontSize: 12,
  },
});
