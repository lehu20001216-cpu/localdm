import { ActionPressable } from './ActionPressable';
import { hitArea, targetFor } from '../theme/touch';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { AudioProgressPill } from './AudioProgressPill';
import { withAlpha } from './chatPalette';
import { GlassSurface } from './GlassSurface';
import { NightFilterImage } from './NightFilterImage';
import { renderMarkdownBold } from './markdownText';
import { captureTaskIdentity, isTaskIdentityCurrent } from '../data/taskIdentity';
import { useAppStateRef, useAppSelector } from '../data/useAppSelector';
import { resolveImageSource } from '../data/fakeAssets';
import { clueMentions, resolveClueGroupLabel } from '../utils/clueIndex';
import {
  type ActionCardChatBlock,
  type AudioClipChatBlock,
  type ChatMessageBlock,
  type ClueCard,
  type ClueCardChatBlock,
  type EntityLinkChatBlock,
} from '../data/models';
import { cardThumbImageSource, isCardFaceVisible } from '../data/pageImages';
import { SingleSideCardCover } from './SingleSideCardCover';
import { useAppReducedMotion } from '../theme/motion';
import { FONT } from '../theme/tokens';
import { useTheme } from '../theme/ThemeContext';
import { SPACE, COLORS, alpha as designAlpha, dur } from '../theme/design';
import { designTransition } from '../theme/designAnimation';
import { MotionView } from '../theme/cssMotion';
import { easingSpec } from '../theme/designEasing';
import { EASE, timing } from '../theme/designEasing';
import { APP_COLORS } from '../theme/appColors';

export interface ChatClueAlbum {
  cards: readonly ClueCard[];
  initialSides: ReadonlyMap<string, 'front' | 'back'>;
  useFanGallery?: boolean;
}

export interface PhotoViewerOpenRequest {
  card: ClueCard;
  label: string;
  side: 'front' | 'back';
  originRect: { x: number; y: number; width: number; height: number } | null;
}

export interface ChatMessageBlocksProps {
  blocks: readonly ChatMessageBlock[];
  source: 'chat' | 'whisper';
  deliveryId?: number;
  messageKey?: string;
  isHost: boolean;
  textStyle?: StyleProp<TextStyle>;
  textColor: string;
  stackGap?: number;
  onOpenCards?: (album: ChatClueAlbum) => void;
  onOpenPhotoViewer?: (req: PhotoViewerOpenRequest) => void;
  onLongPressText?: () => void;
  fanSpreadOpen?: boolean;
  audioOverrides?: Readonly<Record<string, { playing?: boolean; fraction?: number }>>;
  mentionNames?: readonly string[];
}

type RenderGroup =
  | { type: 'block'; block: Exclude<ChatMessageBlock, ClueCardChatBlock>; key: string; audioIdx?: number }
  | { type: 'clues'; refs: ClueCardChatBlock['cards']; layout?: ClueCardChatBlock['layout']; key: string }
  | { type: 'links'; links: EntityLinkChatBlock[]; key: string };

const ALBUM_PREVIEW_COUNT = 3;
const EASE_FAN_SPREAD = EASE.overshoot;

/**
 * 富内容消息块渲染器：支持 text / clue_card / entity_link / action_card / audio_clip。
 */
export function HostClueText({ text, color, names, open }: {
  text: string;
  color: string;
  names?: readonly string[];
  open?: ChatMessageBlocksProps['onOpenCards'];
}) {
  const cards = useAppSelector(s => s.catalog.cards);
  const clueGroups = useAppSelector(s => s.catalog.clueGroups);
  const app = useAppStateRef();
  const palette = useTheme();
  const highlight = names?.length ? { names, color: palette.brass } : undefined;
  const parts = useMemo(() => text.split(/(\*\*[^*]+\*\*)/g).map(part => {
    const bold = part.startsWith('**') && part.endsWith('**') && part.length > 4;
    const prose = bold ? part.slice(2, -2) : part;
    return { bold, prose, hits: clueMentions(prose, cards ?? []) };
  }), [cards, text]);
  return <>{parts.map(({ bold, prose, hits }, i) => {
    let start = 0;
    return <Text key={i} style={bold ? { fontWeight: '700' } : undefined}>
      {hits.map(({ from, to, card }) => {
        const before = prose.slice(start, from);
        start = to;
        return <React.Fragment key={from}>
          {renderMarkdownBold(before, color, highlight)}
          <Text accessibilityRole="link" accessibilityLabel={'查看 ' + resolveClueGroupLabel(card.groupName, clueGroups, card.groupDisplayName) + ' ' + card.sourceOrder}
            style={{ color: palette.brass, textDecorationLine: 'underline' }}
            onPress={() => open
              ? open({ cards: [card], initialSides: new Map([[card.cardId, 'front']]) })
              : app.jumpToCard(card.cardId)}
            onLongPress={(e) => {
              e?.stopPropagation?.();
              if (open) open({ cards: [card], initialSides: new Map([[card.cardId, 'front']]) });
              else app.jumpToCard(card.cardId);
            }}>
            {prose.slice(from, to)}
          </Text>
        </React.Fragment>;
      })}
      {renderMarkdownBold(prose.slice(start), color, highlight)}
    </Text>;
  })}</>;
}

export function ChatMessageBlocks({
  blocks,
  source,
  deliveryId,
  messageKey,
  isHost,
  textStyle,
  textColor,
  stackGap = 12,
  onOpenCards,
  onOpenPhotoViewer,
  onLongPressText,
  fanSpreadOpen = false,
  audioOverrides,
  mentionNames,
}: ChatMessageBlocksProps) {
  const palette = useTheme();
  const groups = useMemo<RenderGroup[]>(() => {
    const out: RenderGroup[] = [];
    let links: EntityLinkChatBlock[] = [];
    let refs: ClueCardChatBlock['cards'][number][] = [];
    let clueLayout: ClueCardChatBlock['layout'];
    let audioCount = 0;
    const flush = (idx: number) => {
      if (links.length > 0) {
        out.push({ type: 'links', links, key: `links-${idx}` });
        links = [];
      }
      if (refs.length > 0) {
        out.push({ type: 'clues', refs, layout: clueLayout, key: `clues-${idx}` });
        refs = [];
        clueLayout = undefined;
      }
    };
    blocks.forEach((block, idx) => {
      if (block.kind === 'entity_link') {
        if (refs.length > 0) flush(idx);
        links.push(block);
      } else if (block.kind === 'clue_card') {
        if (links.length > 0) flush(idx);
        if (block.layout) clueLayout = block.layout;
        refs.push(...block.cards);
      } else {
        flush(idx);
        const audioIdx = block.kind === 'audio_clip' ? audioCount++ : undefined;
        out.push({ type: 'block', block, key: `${block.kind}-${idx}`, audioIdx });
      }
    });
    flush(blocks.length);
    return out;
  }, [blocks]);

  return (
    <View style={[styles.stack, { gap: stackGap }, !isHost && styles.playerStack]}>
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
              layout={item.layout}
              source={source}
              isHost={isHost}
              fanSpreadOpen={fanSpreadOpen}
              onOpenCards={onOpenCards}
              onOpenPhotoViewer={onOpenPhotoViewer}
            />
          );
        }
        const { block } = item;
        if (block.kind === 'text') {
          const textNode = (
            <Text style={textStyle}>
              {isHost ? <HostClueText text={block.text} color={textColor} names={mentionNames} open={onOpenCards} /> : renderMarkdownBold(
                block.text,
                textColor,
                mentionNames && mentionNames.length > 0
                  ? { names: mentionNames, color: palette.brass }
                  : undefined,
              )}
            </Text>
          );
          if (!onLongPressText) {
            return <React.Fragment key={item.key}>{textNode}</React.Fragment>;
          }
          return (
            <Pressable
              key={item.key}
              testID={messageKey ? `chat-msg-text-body-${messageKey}-${item.key}` : `chat-msg-text-body-${item.key}`}
              delayLongPress={380}
              onLongPress={onLongPressText}
            >
              {textNode}
            </Pressable>
          );
        }
        if (block.kind === 'action_card') {
          if (source === 'whisper') return null;
          return <ActionProposalCard key={item.key} block={block} />;
        }
        if (block.kind === 'audio_clip') {
          return (
            <AudioClipCard
              key={item.key}
              block={block}
              deliveryId={deliveryId}
              barSeedIndex={item.audioIdx ?? 0}
              demoOverride={audioOverrides?.[block.cueId]}
            />
          );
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
type ClipProps = {
  block: AudioClipChatBlock;
  deliveryId?: number;
  barSeedIndex?: number;
  demoOverride?: { playing?: boolean; fraction?: number };
};

type PrivateMedia = { uri: string; current: () => boolean };

function isDeliveredCue(block: AudioClipChatBlock) {
  return !block.url.startsWith('/tablet/audio/recording/');
}

function AudioClipCard(props: ClipProps) {
  const { block } = props;
  if (Platform.OS === 'web' && block.targetRoleId && isDeliveredCue(block)) {
    return <WebPrivateClip {...props} />;
  }
  return <PlayableClip {...props} />;
}

// 不走按 URL 共享的预载池。同一音频、同一投递号在换局或换座之后也必须重新授权。
function WebPrivateClip(props: ClipProps) {
  const { block, deliveryId } = props;
  const app = useAppStateRef();
  const palette = useTheme();
  const identity = useAppSelector(
    s => s.readerAuthorizationPending ? null : captureTaskIdentity(s),
    (a, b) => a === b || (!!a && !!b && a.api === b.api && a.sessionId === b.sessionId &&
      a.generation === b.generation && a.roleId === b.roleId && a.epoch === b.epoch),
  );
  const [attempt, retry] = useState(0);
  const scope = useMemo(() => ({ identity, attempt, deliveryId, target: block.targetRoleId, path: block.url,
    cueId: block.cueId, expired: block.isExpired }),
  [identity, attempt, deliveryId, block.targetRoleId, block.url, block.cueId, block.isExpired]);
  const [result, setResult] = useState<{ scope: typeof scope; media: PrivateMedia | null }>();
  const authorized = !!identity?.sessionId && identity.generation != null && identity.roleId === block.targetRoleId;
  React.useLayoutEffect(() => {
    if (!authorized || !identity || scope.expired) return;
    const controller = new AbortController();
    let uri: string | undefined;
    const current = () => !controller.signal.aborted && !app.readerAuthorizationPending && isTaskIdentityCurrent(app, identity);
    const load = async () => {
      if (!current()) return;
      const match = /^\/tablet\/audio\/([^/?#]+)$/.exec(scope.path);
      if (!match?.[1] || decodeURIComponent(match[1]) !== scope.cueId || !scope.deliveryId) throw Error('音频来源不可用');
      const audio = await identity.api.privateWebAudio(scope.cueId, scope.deliveryId, controller.signal);
      if (!current()) return;
      uri = URL.createObjectURL(audio);
      setResult({ scope, media: { uri, current } });
    };
    void load().catch(() => { if (current()) setResult({ scope, media: null }); });
    return () => {
      controller.abort();
      if (uri) URL.revokeObjectURL(uri);
    };
  }, [app, authorized, identity, scope]);
  if (!authorized) return null;
  if (scope.expired) return <Text style={{ color: palette.ink }}>语音已过期</Text>;
  if (result?.scope !== scope) return <Text style={{ color: palette.ink }}>正在加载音频…</Text>;
  if (result.media) return <PlayableClip {...props} privateMedia={result.media} />;
  return (
    <ActionPressable accessibilityRole="button" accessibilityLabel="重新加载私密音频"
      style={styles.audioRetryHit} onPress={() => retry(n => n + 1)}>
      <Text style={{ color: palette.warn }}>私密音频未载入，点此重试</Text>
    </ActionPressable>
  );
}

function PlayableClip({
  block, deliveryId, barSeedIndex = 0, demoOverride, privateMedia,
}: ClipProps & { privateMedia?: PrivateMedia }) {
  const api = useAppSelector((app) => app.api);
  const palette = useTheme();
  const isPrivate = Boolean(block.isPrivate ?? block.targetRoleId);
  const deliveryParameter = Boolean(block.targetRoleId) && deliveryId !== undefined
    ? `deliveryId=${encodeURIComponent(String(deliveryId))}`
    : '';
  const audioUrl = deliveryParameter
    ? `${block.url}${block.url.includes('?') ? '&' : '?'}${deliveryParameter}`
    : block.url;
  const source = useMemo(
    () => privateMedia?.uri ?? (api ? api.audioSource(audioUrl) : audioUrl),
    [api, audioUrl, privateMedia],
  );
  const reported = useRef(false);
  const reporting = useRef(false);
  const [reportFailed, setReportFailed] = useState(false);
  const [reportingView, setReportingView] = useState(false);
  // 回执只针对 DM 分发的 Cue 音频；玩家自己那段原声的地址是 /tablet/audio/recording/…，没有分发项可回。
  const reportsPlayed = isDeliveredCue(block);

  const onPlaybackStarted = useCallback(() => {
    // 重播一遍要能重新回报一次。
    reported.current = false;
    setReportFailed(false);
  }, []);

  const reportPlayed = useCallback(async () => {
    if (reported.current || reporting.current || (privateMedia && !privateMedia.current())) return;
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
  }, [api, block.cueId, deliveryParameter, privateMedia]);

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
        metaLabel={block.metaLabel}
        alignment={block.alignment ?? (isPrivate ? 'left' : 'right')}
        isPrivate={isPrivate}
        isExpired={block.isExpired}
        barSeedIndex={barSeedIndex}
        demoPlaying={privateMedia ? undefined : demoOverride?.playing}
        demoFraction={privateMedia ? undefined : demoOverride?.fraction ?? block.demoFraction}
        onPlaybackStarted={onPlaybackStarted}
        onPlaybackFinished={reportsPlayed ? onPlaybackFinished : undefined}
      />
      {reportFailed && reportsPlayed ? (
        <View style={styles.audioReceiptError}>
          <Text accessibilityRole="status" style={[styles.audioHint, { color: palette.warn }]}>
            收听完成，但回执未发送。
          </Text>
          <ActionPressable
            accessibilityRole="button"
            accessibilityLabel="重新发送收听回执"
            disabled={reportingView || !api}
            accessibilityState={{ disabled: reportingView || !api, busy: reportingView }}
            style={styles.audioRetryHit}
            onPress={() => void reportPlayed()}
          >
            <Text style={[styles.audioRetry, { color: palette.brass }]}>
              {reportingView ? '正在补报…' : '重试'}
            </Text>
          </ActionPressable>
        </View>
      ) : null}
    </View>
  );
}

interface ResolvedCardItem {
  card: ClueCard;
  label: string;
  side: 'front' | 'back';
  badge?: string;
  meta?: string;
}

function FanCardSheet({
  slot,
  darkCard,
  children,
  spread,
  paperColor,
  borderColor,
}: {
  slot: 'left' | 'right' | 'center';
  darkCard: boolean;
  children: React.ReactNode;
  spread: boolean;
  paperColor: string;
  borderColor: string;
}) {
  const reducedMotion = useAppReducedMotion();
  // 设计稿 `#t6s1 .fan i { transition: transform .55s cubic-bezier(.3,1.5,.5,1) }`，
  // 开合两态由 `:hover` / `.fan.open` 切换：
  //   i1  rotate(-10deg) translateX(-28px) → rotate(-6deg) translateX(-124px) translateY(6px)
  //   i2  rotate(8deg)  translateX(28px)   → rotate(6deg)  translateX(124px)  translateY(6px)
  //   i3  （无）                            → translateY(-4px) scale(1.05)
  // 所以这里直接用 CSS transition 交给 Reanimated，一个共享进度值的插值不再需要。
  const spreadTransition = designTransition(['transform'], {
    duration: dur('common.overshoot550'),
    timingFunction: [easingSpec('common.overshoot550')],
    reducedMotion,
  });
  const spreadTransform =
    slot === 'left'
      ? [
          { rotate: `${spread ? -6 : -10}deg` },
          { translateX: spread ? -124 : -28 },
          { translateY: spread ? 6 : 0 },
        ]
      : slot === 'right'
        ? [
            { rotate: `${spread ? 6 : 8}deg` },
            { translateX: spread ? 124 : 28 },
            { translateY: spread ? 6 : 0 },
          ]
        : [{ translateY: spread ? -4 : 0 }, { scale: spread ? 1.05 : 1 }];

  return (
    <MotionView
      style={[
        styles.albumSheet,
        {
          zIndex: slot === 'left' ? 1 : slot === 'right' ? 2 : 3,
          backgroundColor: darkCard ? APP_COLORS.nightPanel : paperColor,
          borderColor,
        },
        Platform.OS === 'web'
          ? ({
              boxShadow: `0 12px 24px -12px ${designAlpha(APP_COLORS.black, 0.65)}`,
              ...(darkCard
                ? { backgroundImage: `linear-gradient(160deg, ${APP_COLORS.nightHigh}, ${APP_COLORS.nightBg})` }
                : null),
            } as unknown as ViewStyle)
          : null,
        { transform: spreadTransform },
        spreadTransition ?? null,
      ]}
    >
      {children}
    </MotionView>
  );
}

const ClueCardGalleryBlock = React.memo(function ClueCardGalleryBlock({
  refs,
  layout,
  source,
  isHost,
  fanSpreadOpen = false,
  onOpenCards,
  onOpenPhotoViewer,
}: {
  refs: ClueCardChatBlock['cards'];
  layout?: ClueCardChatBlock['layout'];
  source: ChatMessageBlocksProps['source'];
  isHost: boolean;
  fanSpreadOpen?: boolean;
  onOpenCards: ChatMessageBlocksProps['onOpenCards'];
  onOpenPhotoViewer?: ChatMessageBlocksProps['onOpenPhotoViewer'];
}) {
  const app = useAppStateRef();
  const catalogCards = useAppSelector((s) => s.catalog.cards);
  const nightMode = useAppSelector((s) => s.night);
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const [hovered, setHovered] = useState(false);
  const photoRef = useRef<{
    measureInWindow?: (cb: (x: number, y: number, width: number, height: number) => void) => void;
  } | null>(null);
  // 设计稿里扇形展开由 `:hover` 与脚本加的 `.fan.open` 触发；
  // 真机上没有 hover，按压（onPressIn）就是「要展开」的那一下，两者同一态。
  const [pressed, setPressed] = useState(false);
  const spread = fanSpreadOpen || hovered || pressed;

  const items = useMemo<ResolvedCardItem[]>(() => {
    const available = new Map(catalogCards.filter((card) => card.isAvailable).map((card) => [card.cardId, card]));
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
        badge: ref.badge,
        meta: ref.meta,
      });
    }
    return out;
  }, [refs, app.catalog.cards]);

  if (items.length === 0) return null;

  const first = items[0]!;
  const open = (forceGallery = false) => {
    if (onOpenCards) {
      const useFan = forceGallery || layout === 'fan' || items.length === 3;
      onOpenCards({
        cards: items.map(({ card }) => card),
        initialSides: new Map(items.map(({ card, side }) => [card.cardId, side])),
        ...(useFan ? { useFanGallery: true } : {}),
      });
    } else {
      app.jumpToCard(first.card.cardId);
    }
  };

  const renderAbstractLines = (darkBackFallback = false, lineWidth: 'fan' | 'photo' | 'clue' = 'fan') => {
    const ink = palette.paperInk;
    const headBg = darkBackFallback ? designAlpha(COLORS.night.ink, 0.34) : withAlpha(ink, 0.42);
    const body1Bg = darkBackFallback ? designAlpha(COLORS.night.ink, 0.16) : withAlpha(ink, 0.2);
    const body2Bg = darkBackFallback ? designAlpha(COLORS.night.ink, 0.12) : withAlpha(ink, 0.18);
    const body3Bg = darkBackFallback ? designAlpha(COLORS.night.ink, 0.10) : withAlpha(ink, 0.14);
    if (lineWidth === 'photo') {
      return (
        <>
          <View style={{ width: '42%', height: 11, borderRadius: 3, backgroundColor: withAlpha(ink, 0.48), marginBottom: 12 }} />
          <View style={{ width: '100%', height: 5, borderRadius: 3, backgroundColor: withAlpha(ink, 0.22), marginBottom: 8 }} />
          <View style={{ width: '100%', height: 5, borderRadius: 3, backgroundColor: withAlpha(ink, 0.22), marginBottom: 8 }} />
          <View style={{ width: '68%', height: 5, borderRadius: 3, backgroundColor: withAlpha(ink, 0.22) }} />
        </>
      );
    }
    if (lineWidth === 'clue') {
      return (
        <>
          <View style={{ width: '52%', height: 4, borderRadius: 2, backgroundColor: withAlpha(ink, 0.52) }} />
          <View style={{ width: '100%', height: 4, borderRadius: 2, backgroundColor: withAlpha(ink, 0.28) }} />
          <View style={{ width: '100%', height: 4, borderRadius: 2, backgroundColor: withAlpha(ink, 0.28) }} />
        </>
      );
    }
    return (
      <>
        <View style={{ width: '42%', height: 6, borderRadius: 3, backgroundColor: headBg, marginBottom: 8 }} />
        <View style={{ width: '78%', height: 5, borderRadius: 3, backgroundColor: body1Bg, marginBottom: SPACE[1] }} />
        <View style={{ width: '78%', height: 5, borderRadius: 3, backgroundColor: body2Bg, marginBottom: SPACE[1] }} />
        <View style={{ width: '78%', height: 5, borderRadius: 3, backgroundColor: body3Bg }} />
      </>
    );
  };

  const renderPreview = (item: ResolvedCardItem, fit: 'contain' | 'cover', darkBackFallback = false) => {
    const imgSrc = resolveImageSource(cardThumbImageSource(app, item.card.cardId, item.side));
    if (!imgSrc || app.showDemoMode) {
      return (
        <View
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: darkBackFallback ? 'transparent' : palette.paper,
              borderRadius: 6,
            },
          ]}
        />
      );
    }
    if (!isCardFaceVisible(item.card, app.cardView(item.card.cardId).showBack)) {
      return <SingleSideCardCover card={item.card} compact />;
    }
    return (
      <NightFilterImage
        source={imgSrc}
        nightMode={nightMode}
        contentFit={fit}
        style={StyleSheet.absoluteFill}
      />
    );
  };

  if (items.length === 1) {
    if (layout === 'photo') {
      const displayLabel = first.badge ?? `${first.label}${first.side === 'back' ? ' · 背面' : ''}`;
      const imgSrc = resolveImageSource(cardThumbImageSource(app, first.card.cardId, first.side));
      const handlePhotoPress = () => {
        if (!onOpenPhotoViewer) {
          open(false);
          return;
        }
        const node = photoRef.current;
        if (node && typeof node.measureInWindow === 'function') {
          node.measureInWindow((x, y, width, height) => {
            onOpenPhotoViewer({
              card: first.card,
              label: displayLabel,
              side: first.side,
              originRect: width > 0 && height > 0 ? { x, y, width, height } : null,
            });
          });
        } else {
          onOpenPhotoViewer({
            card: first.card,
            label: displayLabel,
            side: first.side,
            originRect: null,
          });
        }
      };

      return (
        <ActionPressable
          accessibilityRole="button"
          accessibilityLabel={`查看线索卡 ${first.label}`}
          testID="whisper-photo-thumb"
          onPress={handlePhotoPress}
          style={({ pressed }) => [pressed && styles.galleryPressed]}
        >
          <View
            ref={photoRef as never}
            collapsable={false}
            style={[
              styles.imgMsg,
              !isHost && styles.playerClue,
              {
                backgroundColor: palette.paper,
                borderColor: withAlpha(palette.paperInk, 0.24),
              },
              // 设计稿 #t6s6 .img-msg（frags/t6.html:485-490）：box-shadow 0 12px 26px -14px 黑 60%。
              // RN 没有负 spread，web 用 box-shadow 原文字；原生保留 shadowRadius 近似。
              Platform.OS === 'web'
                ? ({
                    boxShadow: `0 12px 26px -14px ${designAlpha(APP_COLORS.black, 0.6)}`,
                  } as unknown as ViewStyle)
                : {
                    shadowColor: APP_COLORS.black,
                    shadowOffset: { width: 0, height: 12 },
                    shadowOpacity: 0.6,
                    shadowRadius: 13,
                    elevation: 6,
                  },
            ]}
          >
            <View
              style={[
                styles.imgMsgFrame,
                { borderColor: withAlpha(palette.paperInk, 0.42) },
              ]}
            >
              {imgSrc && !app.showDemoMode ? (
                <NightFilterImage
                  source={imgSrc}
                  nightMode={nightMode}
                  contentFit="cover"
                  style={StyleSheet.absoluteFill}
                />
              ) : (
                renderAbstractLines(false, 'photo')
              )}
              <Text style={[styles.imgMsgLabel, { color: palette.paperInk, fontFamily: FONT.sans }]}>
                {displayLabel}
              </Text>
            </View>
          </View>
        </ActionPressable>
      );
    }

    const clueTitle = first.badge ?? `${first.label}${first.side === 'back' ? ' · 背面' : ''}`;
    const seen = app.cardView(first.card.cardId).seen;
    const cleanGroup = first.card.groupName
      ? resolveClueGroupLabel(first.card.groupName, app.catalog.clueGroups, first.card.groupDisplayName)
      : '线索';
    const clueMeta = first.meta ?? `${cleanGroup} · ${seen ? '仅你已读' : '点击查看'}`;
    const thumbSrc = resolveImageSource(cardThumbImageSource(app, first.card.cardId, first.side));

    return (
      <ActionPressable
        accessibilityRole="button"
        accessibilityLabel={`查看线索卡 ${first.label}`}
        testID="whisper-single-clue"
        onPress={() => open(false)}
        style={({ pressed }) => [
          styles.clueCard,
          !isHost && styles.playerClue,
          {
            backgroundColor: withAlpha(palette.panel, 0.84),
            borderColor: withAlpha(palette.brass, 0.32),
          },
          pressed && styles.galleryPressed,
        ]}
      >
        <View
          style={[
            styles.clueThumb,
            {
              backgroundColor: palette.paper,
              borderColor: withAlpha(palette.paperInk, 0.22),
            },
          ]}
        >
          {thumbSrc && !app.showDemoMode ? (
            !isCardFaceVisible(first.card, app.cardView(first.card.cardId).showBack) ? (
              <SingleSideCardCover card={first.card} compact />
            ) : (
              <NightFilterImage
                source={thumbSrc}
                nightMode={nightMode}
                contentFit="cover"
                style={StyleSheet.absoluteFill}
              />
            )
          ) : (
            renderAbstractLines(false, 'clue')
          )}
        </View>
        <View style={styles.clueMetaCol}>
          <Text style={[styles.clueTitle, { color: palette.ink, fontFamily: FONT.sans }]} numberOfLines={1}>
            {clueTitle}
          </Text>
          <Text style={[styles.clueMeta, { color: palette.ink3, fontFamily: FONT.sans }]} numberOfLines={1}>
            {clueMeta}
          </Text>
        </View>
      </ActionPressable>
    );
  }

  const preview = items.slice(0, ALBUM_PREVIEW_COUNT);
  const remaining = items.length - preview.length;
  const label = isHost ? (source === 'whisper' ? '私聊线索' : '公开线索') : '引用线索';

  // 与 t6.html 扇形重叠顺序一致：0=左暗底背卡、1=右倾斜卡、2=顶层中卡
  const slots: ('left' | 'right' | 'center')[] =
    preview.length === 2 ? ['left', 'center'] : ['left', 'right', 'center'];

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`查看 ${items.length} 张${label}`}
      accessibilityHint="打开后可逐张查看"
      testID="chat-fan-stack"
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPress={() => open(false)}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={({ pressed: isPressed }) => [
        styles.album,
        !isHost && styles.playerClue,
        isPressed && styles.galleryPressed,
      ]}
    >
      <View style={styles.fanRow}>
        {preview.map((item, index) => {
          const slot = slots[index] ?? 'center';
          const isDarkBackCard = index === 0;
          return (
            <FanCardSheet
              key={item.card.cardId}
              slot={slot}
              darkCard={isDarkBackCard}
              spread={spread}
              paperColor={palette.paper}
              borderColor={isDarkBackCard ? designAlpha(COLORS.night.brass, 0.25) : withAlpha(palette.paperInk, 0.22)}
            >
              {renderPreview(item, 'cover', isDarkBackCard)}
            </FanCardSheet>
          );
        })}
        {remaining > 0 ? (
          <View style={styles.albumRemainder}>
            <Text style={styles.albumRemainderText}>+{remaining}</Text>
          </View>
        ) : null}
      </View>
      <Text style={[styles.albumMetaLine, { color: palette.ink3, fontFamily: FONT.sans }]}>
        {label} · {items.length} 张
      </Text>
    </Pressable>
  );
});

const EntityLinkChip = React.memo(function EntityLinkChip({ block }: { block: EntityLinkChatBlock }) {
  const app = useAppStateRef();
  const myRoleId = useAppSelector((s) => s.myRoleId);
  const palette = useTheme();

  const isForeignRolePage =
    block.targetType === 'role_page' && Boolean(myRoleId) && block.targetId !== myRoleId;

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
    <ActionPressable
      hitSlop={hitArea(28)}
      accessibilityRole="button"
      accessibilityLabel={`跳转引用 ${displayLabel}`}
      disabled={isForeignRolePage}
      onPress={handlePress}
      style={({ pressed }) => [
        styles.linkChip,
        {
          borderRadius: 999,
          borderColor: palette.isDark ? designAlpha(COLORS.night.ink, 0.16) : designAlpha(COLORS.night.text, 0.16),
          backgroundColor: palette.isDark ? designAlpha(COLORS.night.ink, 0.05) : designAlpha(COLORS.night.text, 0.04),
          opacity: isForeignRolePage ? 0.45 : pressed ? 0.72 : 1,
        },
      ]}
    >
      <Text style={[styles.linkChipText, { color: isForeignRolePage ? palette.ink3 : palette.ink2, fontFamily: FONT.serif }]} numberOfLines={1}>
        {displayLabel}
      </Text>
    </ActionPressable>
  );
});

function ActionProposalCard({ block }: { block: ActionCardChatBlock }) {
  const app = useAppStateRef();
  const actionState = useAppSelector(
    (s) => ({
      isDemoOffline: s.api == null,
      online: s.online,
      hostBusy: s.hostBusy,
      isAdmin: s.isAdmin,
      confirmCorrection: Boolean(s.ui?.hostActions?.confirmCorrection),
      dismissCorrection: Boolean(s.ui?.hostActions?.dismissCorrection),
    }),
    (a, b) =>
      a.isDemoOffline === b.isDemoOffline &&
      a.online === b.online &&
      a.hostBusy === b.hostBusy &&
      a.isAdmin === b.isAdmin &&
      a.confirmCorrection === b.confirmCorrection &&
      a.dismissCorrection === b.dismissCorrection,
  );
  const palette = useTheme();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [demoHandled, setDemoHandled] = useState<'confirmed' | 'dismissed' | null>(null);

  const isDemoOffline = actionState.isDemoOffline;
  const canConfirm = isDemoOffline
    ? demoHandled === null
    : Boolean(actionState.online && !actionState.hostBusy && actionState.confirmCorrection);
  const canDismiss = isDemoOffline
    ? demoHandled === null
    : Boolean(actionState.online && !actionState.hostBusy && actionState.dismissCorrection);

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
    <View style={styles.actionWrap}>
      <GlassSurface
        borderRadius={26}
        style={[
          styles.actionCard,
          !actionState.isAdmin && styles.actionCardReadonly,
          {
            borderColor: palette.isDark ? designAlpha(COLORS.night.ink, 0.14) : designAlpha(COLORS.night.text, 0.12),
            backgroundColor: palette.isDark ? designAlpha(COLORS.night.panel, 0.56) : designAlpha(APP_COLORS.dayPanel, 0.84),
          },
        ]}
      >
        <View style={styles.actionRow}>
          <Text style={[styles.actionBadgeText, { color: palette.ink2, fontFamily: FONT.serif }]}>主持提议</Text>
          <Text style={[styles.actionLabel, { color: palette.ink, fontFamily: FONT.serif }]}>{block.label}</Text>
          {!actionState.isAdmin ? (
            <Text style={[styles.actionReadonly, { color: palette.ink3, fontFamily: FONT.serif }]}>仅管理员可确认</Text>
          ) : (
            <View style={styles.actionButtons}>
              <ActionPressable
                hitSlop={hitArea(36)}
                accessibilityRole="button"
                accessibilityLabel="忽略提案"
                accessibilityState={{ disabled: busy || !canDismiss, busy }}
                disabled={busy || !canDismiss}
                onPress={() => void runAction('dismiss-correction')}
                style={[
                  styles.actionSecondaryBtn,
                  {
                    borderColor: palette.controlBorder,
                    opacity: busy || !canDismiss ? 0.45 : 1,
                  },
                ]}
              >
                <Text style={[styles.actionSecondaryText, { color: palette.ink2, fontFamily: FONT.serif }]}>
                  {demoHandled === 'dismissed' ? '已忽略' : '忽略'}
                </Text>
              </ActionPressable>

              <ActionPressable
                hitSlop={hitArea(36)}
                accessibilityRole="button"
                accessibilityLabel="确认提案"
                accessibilityState={{ disabled: busy || !canConfirm, busy }}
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
                <Text style={[styles.actionPrimaryText, { color: palette.on, fontFamily: FONT.serif }]}>
                  {demoHandled === 'confirmed' ? '已确认' : '确认执行'}
                </Text>
              </ActionPressable>
            </View>
          )}
        </View>
      </GlassSurface>
      {feedback ? (
        <Text style={[styles.actionFeedback, { color: palette.ink2, fontFamily: FONT.serif }]}>{feedback}</Text>
      ) : null}
    </View>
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
  audioRetryHit: {
    minHeight: targetFor(Platform.OS),
    minWidth: targetFor(Platform.OS),
    alignItems: 'center',
    justifyContent: 'center',
  },
  audioRetry: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  stack: {
    gap: SPACE[2],
  },
  playerStack: {
    alignItems: 'flex-end',
  },
  galleryPressed: {
    opacity: 0.78,
  },
  playerClue: {
    alignSelf: 'flex-end',
  },
  imgMsg: {
    width: 248,
    height: 156,
    borderRadius: 12,
    borderWidth: 1,
    padding: SPACE[4],
  },
  imgMsgFrame: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 6,
    padding: 12,
    overflow: 'hidden',
  },
  imgMsgLabel: {
    marginTop: 'auto',
    fontSize: 11,
    opacity: 0.72,
    letterSpacing: 0.88,
  },
  clueCard: {
    width: 320,
    maxWidth: '100%',
    height: 96,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: SPACE[4],
    paddingVertical: SPACE[2],
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE[4],
  },
  clueThumb: {
    width: 84,
    height: 68,
    borderRadius: 6,
    borderWidth: 1,
    padding: SPACE[2],
    justifyContent: 'center',
    gap: SPACE[2],
    overflow: 'hidden',
    flexShrink: 0,
  },
  clueMetaCol: {
    flex: 1,
    minWidth: 0,
  },
  clueTitle: {
    fontSize: 14,
  },
  clueMeta: {
    fontSize: 12,
    marginTop: 2,
  },
  album: {
    alignSelf: 'flex-start',
    width: 380,
    height: 128,
    maxWidth: '100%',
    position: 'relative',
  },
  fanRow: {
    height: 108,
    width: 380,
    maxWidth: '100%',
    position: 'relative',
  },
  albumSheet: {
    position: 'absolute',
    width: 132,
    height: 96,
    left: 124,
    top: 8,
    borderWidth: 1,
    borderRadius: 8,
    overflow: 'hidden',
    shadowColor: APP_COLORS.black,
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.65,
    shadowRadius: 12,
    elevation: 6,
  },
  albumMetaLine: {
    position: 'absolute',
    left: 4,
    bottom: 0,
    fontSize: 12,
    lineHeight: 19.2,
  },
  albumRemainder: {
    position: 'absolute',
    right: 9,
    bottom: 8,
    zIndex: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
    backgroundColor: designAlpha(APP_COLORS.nightPanel, 0.92),
    borderRadius: 8,
  },
  albumRemainderText: {
    color: APP_COLORS.tintFFF2DF,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  albumCaption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 40,
    paddingHorizontal: SPACE[2],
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
    gap: SPACE[2],
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderWidth: 1,
  },
  linkChipText: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500',
    maxWidth: 260,
  },
  actionWrap: {
    alignSelf: 'flex-start',
    gap: 6,
    maxWidth: '100%',
  },
  actionCard: {
    alignSelf: 'flex-start',
    paddingLeft: 20,
    paddingRight: 8,
    paddingVertical: 7,
    borderWidth: 1,
    maxWidth: '100%',
  },
  actionCardReadonly: {
    paddingRight: 20,
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 12,
  },
  actionBadgeText: {
    fontSize: 13,
    fontWeight: '500',
  },
  actionReadonly: {
    fontSize: 13,
  },
  actionLabel: {
    fontSize: 17,
    fontWeight: '600',
    lineHeight: 24,
  },
  actionButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  actionPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE[2],
    height: 36,
    paddingHorizontal: 18,
    borderRadius: 18,
  },
  actionPrimaryText: {
    fontSize: 15,
    fontWeight: '600',
  },
  actionSecondaryBtn: {
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionSecondaryText: {
    fontSize: 14,
    fontWeight: '500',
  },
  actionFeedback: {
    fontSize: 13,
    paddingLeft: 12,
  },
});
