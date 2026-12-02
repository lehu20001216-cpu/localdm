import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import { AppIcon } from './AppIcon';
import { GlassSurface } from './GlassSurface';
import { NightFilterImage } from './NightFilterImage';
import { renderMarkdownBold } from './markdownText';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import {
  cardFrontAspectRatio,
  type ActionCardChatBlock,
  type AudioClipChatBlock,
  type ChatMessageBlock,
  type ClueCard,
  type ClueCardChatBlock,
  type EntityLinkChatBlock,
} from '../data/models';
import { cardImageSource } from '../data/pageImages';
import { useAudioClipPlayback } from './audioClipPlayback';
import { useTheme } from '../theme/ThemeContext';

export interface ChatMessageBlocksProps {
  blocks: readonly ChatMessageBlock[];
  source: 'chat' | 'whisper';
  isHost: boolean;
  textStyle?: StyleProp<TextStyle>;
  textColor: string;
  onOpenCards?: (cards: readonly ClueCard[], initialIndex: number) => void;
}

type RenderGroup =
  | { type: 'block'; block: ChatMessageBlock; key: string }
  | { type: 'links'; links: EntityLinkChatBlock[]; key: string };

const GALLERY_THUMB_H = 122;

/**
 * 富内容消息块渲染器：支持 text / clue_card / entity_link / action_card。
 */
export function ChatMessageBlocks({
  blocks,
  source,
  isHost,
  textStyle,
  textColor,
  onOpenCards,
}: ChatMessageBlocksProps) {
  const groups = useMemo<RenderGroup[]>(() => {
    const out: RenderGroup[] = [];
    let linkBuf: EntityLinkChatBlock[] = [];
    const flushLinks = (idx: number) => {
      if (linkBuf.length > 0) {
        out.push({ type: 'links', links: linkBuf, key: `links-${idx}` });
        linkBuf = [];
      }
    };
    blocks.forEach((block, idx) => {
      if (block.kind === 'entity_link') {
        linkBuf.push(block);
      } else {
        flushLinks(idx);
        out.push({ type: 'block', block, key: `${block.kind}-${idx}` });
      }
    });
    flushLinks(blocks.length);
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
        const { block } = item;
        if (block.kind === 'text') {
          return (
            <Text key={item.key} style={textStyle}>
              {renderMarkdownBold(block.text, textColor)}
            </Text>
          );
        }
        if (block.kind === 'clue_card') {
          return (
            <ClueCardGalleryBlock
              key={item.key}
              block={block}
              isHost={isHost}
              onOpenCards={onOpenCards}
            />
          );
        }
        if (block.kind === 'action_card') {
          if (source === 'whisper') return null;
          return <ActionProposalCard key={item.key} block={block} />;
        }
        if (block.kind === 'audio_clip') {
          return <AudioClipCard key={item.key} block={block} textColor={textColor} />;
        }
        return null;
      })}
    </View>
  );
}

/**
 * 私聊专属音频卡：只为这个角色准备的声音，只有这块平板能播。
 *
 * - 播放/暂停、进度与时长；放完回报一次「已听完」，电脑场控据此显示 X/N；
 * - 提醒戴耳机：从电脑音箱出来就变成全桌公放，串了别的角色的内容。
 */
function AudioClipCard({ block, textColor }: { block: AudioClipChatBlock; textColor: string }) {
  const app = useAppState();
  const palette = useTheme();
  const source = useMemo(
    () => (app.api ? app.api.audioSource(block.url) : block.url),
    [app.api, block.url],
  );
  const { player, status } = useAudioClipPlayback(source);
  const reported = useRef(false);
  const [reportFailed, setReportFailed] = useState(false);

  const duration = status.duration > 0 ? status.duration : (block.durationSeconds ?? 0);
  const current = Math.max(0, status.currentTime ?? 0);
  const fraction = duration > 0 ? Math.min(1, current / duration) : 0;
  const finished = status.didJustFinish || (duration > 0 && current >= duration - 0.3);

  useEffect(() => {
    if (reported.current || !finished) return;
    const api = app.api;
    if (!api) return;
    reported.current = true;
    void api.post(`/tablet/audio/${encodeURIComponent(block.cueId)}/played`).catch(() => {
      // 回执失败不挡收听：允许下次再报一次。
      reported.current = false;
      setReportFailed(true);
    });
  }, [finished, app.api, block.cueId]);

  const toggle = () => {
    try {
      if (status.playing) {
        player.pause();
        return;
      }
      if (finished) void player.seekTo(0);
      reported.current = false;
      setReportFailed(false);
      player.play();
    } catch {
      // 播放器未就绪时保持安静，不影响阅读。
    }
  };

  return (
    <GlassSurface borderRadius={14} style={styles.audioCard}>
      <View style={styles.audioRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={status.playing ? '暂停这段音频' : '播放这段音频'}
          onPress={toggle}
          style={[styles.audioButton, { borderColor: palette.brass }]}
        >
          <AppIcon name={status.playing ? 'pause' : 'play'} size={18} color={palette.brass} />
        </Pressable>
        <View style={styles.audioBody}>
          <Text style={[styles.audioTitle, { color: textColor }]} numberOfLines={2}>
            {block.label}
          </Text>
          <View style={[styles.audioTrack, { backgroundColor: palette.line }]}>
            <View
              style={[styles.audioFill, { backgroundColor: palette.brass, width: `${Math.round(fraction * 100)}%` }]}
            />
          </View>
          <Text style={[styles.audioMeta, { color: palette.ink2 }]}>
            {`${formatClock(current)} / ${duration > 0 ? formatClock(duration) : '--:--'}`}
          </Text>
        </View>
      </View>
      <Text style={[styles.audioHint, { color: palette.ink2 }]}>
        {reportFailed ? '这段音频只给你，请戴耳机收听（回执稍后重试）。' : '这段音频只给你，请戴耳机收听。'}
      </Text>
    </GlassSurface>
  );
}

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

interface ResolvedCardItem {
  card: ClueCard;
  label: string;
  side: 'front' | 'back';
}
function ClueCardGalleryBlock({
  block,
  isHost,
  onOpenCards,
}: {
  block: ClueCardChatBlock;
  isHost: boolean;
  onOpenCards?: (cards: readonly ClueCard[], initialIndex: number) => void;
}) {
  const app = useAppState();
  const palette = useTheme();

  const items = useMemo<ResolvedCardItem[]>(() => {
    const out: ResolvedCardItem[] = [];
    const seen = new Set<string>();
    for (const ref of block.cards) {
      if (seen.has(ref.cardId)) continue;
      const card = app.catalog.cards.find((c) => c.cardId === ref.cardId);
      if (!card || !card.isAvailable) continue;
      seen.add(ref.cardId);
      const side: 'front' | 'back' = ref.side === 'back' && card.hasBack ? 'back' : 'front';
      out.push({
        card,
        label: ref.label || card.displayName,
        side,
      });
    }
    return out;
  }, [block.cards, app.catalog.cards]);

  if (items.length === 0) return null;

  const cardsList = items.map((x) => x.card);

  return (
    <View style={styles.galleryBlock}>
      {items.length > 1 ? (
        <Text style={[styles.galleryHint, { color: palette.ink3 }, !isHost && styles.playerTextAlign]}>
          共 {items.length} 张线索卡 · 点图可左右连看
        </Text>
      ) : null}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.galleryRow}
      >
        {items.map((item, idx) => {
          const ratio = cardFrontAspectRatio(item.card) ?? 1.45;
          const clampedRatio = Math.max(0.68, Math.min(1.85, ratio));
          const thumbW = Math.max(132, Math.round(GALLERY_THUMB_H * clampedRatio));
          const src = resolveImageSource(cardImageSource(app, item.card.cardId, item.side));
          return (
            <GlassSurface
              key={item.card.cardId}
              borderRadius={14}
              style={[
                styles.cardTile,
                {
                  width: thumbW,
                  borderColor: palette.line,
                  backgroundColor: palette.isDark ? 'rgba(26, 10, 14, 0.54)' : 'rgba(255, 251, 245, 0.72)',
                },
              ]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`查看线索卡 ${item.label}`}
                onPress={() => onOpenCards?.(cardsList, idx)}
                style={styles.cardThumbPress}
              >
                <View style={styles.cardThumbBox}>
                  <NightFilterImage
                    source={src}
                    nightMode={app.night}
                    contentFit="contain"
                    style={StyleSheet.absoluteFill}
                  />
                  {item.side === 'back' ? (
                    <View style={[styles.sideTag, { backgroundColor: palette.panel }]}>
                      <Text style={[styles.sideTagText, { color: palette.ink2 }]}>背面</Text>
                    </View>
                  ) : null}
                </View>
              </Pressable>

              <View style={[styles.cardFooter, { borderTopColor: palette.line }]}>
                <Text style={[styles.cardName, { color: palette.ink }]} numberOfLines={1}>
                  {item.label}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`去线索页 ${item.label}`}
                  onPress={() => app.jumpToCard(item.card.cardId)}
                  style={styles.jumpBtn}
                >
                  <Text style={[styles.jumpBtnText, { color: palette.brass }]}>去线索页 ›</Text>
                </Pressable>
              </View>
            </GlassSurface>
          );
        })}
      </ScrollView>
    </View>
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
  audioCard: {
    padding: 12,
    gap: 8,
    maxWidth: '100%',
  },
  audioRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  audioButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  audioBody: {
    flex: 1,
    gap: 6,
  },
  audioTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  audioTrack: {
    height: 3,
    borderRadius: 2,
    overflow: 'hidden',
  },
  audioFill: {
    height: 3,
    borderRadius: 2,
  },
  audioMeta: {
    fontSize: 12,
    letterSpacing: 0.3,
  },
  audioHint: {
    fontSize: 12,
    letterSpacing: 0.3,
  },
  stack: {
    gap: 10,
  },
  playerStack: {
    alignItems: 'flex-end',
  },
  galleryBlock: {
    gap: 6,
    maxWidth: '100%',
  },
  galleryHint: {
    fontSize: 12,
    letterSpacing: 0.4,
  },
  playerTextAlign: {
    textAlign: 'right',
  },
  galleryRow: {
    gap: 10,
    paddingVertical: 2,
  },
  cardTile: {
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  cardThumbPress: {
    width: '100%',
    height: GALLERY_THUMB_H,
  },
  cardThumbBox: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.42)',
  },
  sideTag: {
    position: 'absolute',
    right: 6,
    top: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  sideTagText: {
    fontSize: 10,
    fontWeight: '600',
  },
  cardFooter: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 3,
  },
  cardName: {
    fontSize: 13,
    fontWeight: '600',
  },
  jumpBtn: {
    alignSelf: 'flex-start',
    paddingVertical: 1,
  },
  jumpBtnText: {
    fontSize: 12,
    fontWeight: '600',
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
