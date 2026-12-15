import type { ImageSource } from 'expo-image';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform, StyleSheet, Text, useColorScheme, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { MBTI_AVATARS } from '../../data/mbtiAvatars';
import { ensureLocalFonts } from '../../theme/loadFonts';
import { useAppReducedMotion } from '../../theme/motion';
import type { ClueImage, V2Clue } from '../../v2/ClueCard';
import type { FrameProps, V2Section } from '../../v2/Frame';
import { V2Provider } from '../../v2/theme';
import type { AvatarPickerModalProps, AvatarPickerOption } from '../AvatarPickerModal';
import type { ChatMessage, TalkRoleOption } from '../ChatCore';
import { DevicesModal, type DeviceItem } from '../DevicesModal';
import { PhaseDrawer, type PhaseConfirmKind, type PhaseDrawerMode, type PhaseToolPanel } from '../PhaseDrawer';
import { PEN_COLORS, type InkStroke, type PenTool } from '../PenToolbar';
import type { PdfExportModalProps, PdfExportStage } from '../PdfExportModal';
import { ReaderView, type ReaderPageItem } from '../ReaderView';
import type {
  FlipPrefMode,
  GlassPrefMode,
  PaperToneMode,
  ReadingLayoutMode,
  ThemePrefMode,
} from '../ReadingSettingsModal';
import type { RoleSeatModalProps } from '../RoleSeatModal';
import type { SecretQuestionItem, SecretSubmissionProps } from '../SecretSubmissionOverlay';
import type { StoryPickerItem } from '../StoryPickerModal';
import { ConnectView, type ConnectInputMode, type ConnectViewStatus } from '../ConnectView';
import { DownloadView, type DownloadStackItem, type DownloadViewStatus } from '../DownloadView';
import { LobbyView, type LobbyPeerItem, type LobbyStoryItem } from '../LobbyView';
import { TalkView } from '../TalkView';
import { WaitingView, type WaitingPeerItem, type WaitingViewMode } from '../WaitingView';
import { WhisperView } from '../WhisperView';

interface SampleJson {
  title: string;
  model: string;
  niceModel: string;
  R: [string, string, number][];
  PH: string[];
  DS?: Record<string, string>;
  LIB?: [string, string, number, string, string][];
  LR?: Record<string, string[]>;
  LSY?: Record<string, string>;
  G: [string, number[], boolean][];
  C: { id: string; group: string; groupIdx: number; order: number; ratio: number; hasBack: boolean; opened: boolean; front: string; back: string | null }[];
  pub: Array<{ f?: string; h?: string; d?: number; u?: number; t?: string; k?: string[]; au?: number; ac?: string }>;
  pri: Array<{ f?: string; h?: string; d?: number; u?: number; t?: string; k?: string[] }>;
  QS: {
    题: { n: 3, t: string[] };
    暗号: { n: 1, t: string[] };
    抉择: { n: 1, t: string[]; o: string[] };
  };
  MB?: string[];
  initialPhaseIndex: number;
}

const base = process.env.EXPO_PUBLIC_V2_PAGES_DEMO ?? '';
const query = Platform.OS === 'web' && typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();
const noop = () => {};

if (Platform.OS === 'web' && typeof document !== 'undefined') {
  document.addEventListener('dragstart', e => e.preventDefault());
}

const pic = (file: string | null | undefined): ImageSource | null => (file ? { uri: `${base}/${encodeURI(file)}` } : null);

export default function Demo() {
  const [sample, setSample] = useState<SampleJson | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    Promise.all([fetch(`${base}/sample.json`).then(r => r.json() as Promise<SampleJson>), ensureLocalFonts()])
      .then(([data]) => setSample(data), e => setErr(String(e)));
  }, []);
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        {sample ? (
          <Stage sample={sample} />
        ) : (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ opacity: 0.6 }}>{err ? `样例没取到：${err}` : '正在载入样例'}</Text>
          </View>
        )}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function Stage({ sample }: { sample: SampleJson }) {
  const sys = useColorScheme();
  const reduced = useAppReducedMotion();
  const page = query.get('page') ?? 'talk';
  const [themePref, setThemePref] = useState<ThemePrefMode>(() => {
    const t = query.get('theme');
    return t === 'light' ? 'day' : t === 'dark' ? 'night' : 'sys';
  });
  const [glass, setGlass] = useState<GlassPrefMode>('regular');
  const dark = themePref === 'sys' ? sys !== 'light' : themePref === 'night';
  const onSettings = useCallback(
    () => setThemePref(v => (v === 'day' ? 'night' : 'day')),
    [],
  );

  return (
    <V2Provider dark={dark} glass={glass} reduced={reduced}>
      {page === 'whisper' ? (
        <WhisperDemo sample={sample} onSettings={onSettings} />
      ) : page === 'connect' ? (
        <ConnectDemo />
      ) : page === 'download' ? (
        <DownloadDemo sample={sample} />
      ) : page === 'lobby' ? (
        <LobbyDemo
          sample={sample}
          themePref={themePref}
          onChangeThemePref={setThemePref}
          glass={glass}
          onChangeGlass={setGlass}
        />
      ) : page === 'waiting' ? (
        <WaitingDemo
          sample={sample}
          themePref={themePref}
          onChangeThemePref={setThemePref}
          glass={glass}
          onChangeGlass={setGlass}
        />
      ) : page === 'drawer' ? (
        <DrawerDemo
          sample={sample}
          onSettings={onSettings}
        />
      ) : page === 'reader' || page === 'manual' ? (
        <ReaderDemo
          sample={sample}
          section={page === 'manual' ? 'manual' : 'book'}
          themePref={themePref}
          onChangeThemePref={setThemePref}
          glass={glass}
          onChangeGlass={setGlass}
        />
      ) : (
        <TalkDemo sample={sample} onSettings={onSettings} />
      )}
    </V2Provider>
  );
}

function TalkDemo({ sample, onSettings }: { sample: SampleJson; onSettings: () => void }) {
  const state = query.get('state') ?? 'speaking';
  const me = Number(query.get('me') ?? 0);
  const isAdmin = query.get('admin') !== '0';
  const brokenImg = state === 'broken-img';
  const emptyMode = state === 'empty';
  const longMode = state === 'long';
  const manyMode = state === 'many';

  const [online, setOnline] = useState(state !== 'offline');
  const [draft, setDraft] = useState(state === 'mention' ? '@' : state === 'offline' ? '这条消息还没来得及发' : '');
  const [attachedIds, setAttachedIds] = useState<string[]>(state === 'attached' ? ['c0-2'] : []);
  const [playback, setPlayback] = useState<'idle' | 'speaking' | 'paused'>(
    state === 'paused' ? 'paused' : state === 'speaking' ? 'speaking' : 'idle',
  );
  const [hostBusy, setHostBusy] = useState(state === 'busy');
  const [voiceState, setVoiceState] = useState<'idle' | 'recording' | 'transcribing'>(
    state === 'transcribing' ? 'transcribing' : state === 'recording' ? 'recording' : 'idle',
  );
  const [voicePrevDraft, setVoicePrevDraft] = useState<string | null>(null);
  const [tip, setTip] = useState<string | null>(state === 'tip' ? '主持人还在回应，等一下再 @' : null);
  const [replayingId, setReplayingId] = useState<string | null>(null);
  const [advanceDismissed, setAdvanceDismissed] = useState(false);

  // 私密答题状态
  const [secretExpanded, setSecretExpanded] = useState(
    state === 'secret-text' || state === 'secret-code' || state === 'secret-choice' || state === 'secret-done',
  );
  const [secretSubmitted, setSecretSubmitted] = useState(state === 'secret-done');
  const [secretDrafts, setSecretDrafts] = useState<Record<string, string>>({});
  const [secretSelections, setSecretSelections] = useState<Record<string, readonly string[]>>({});

  // 头像选择弹窗
  const [avatarTarget, setAvatarTarget] = useState<'me' | 'host' | null>(state === 'avatar' ? 'me' : null);
  const [meAvatarId, setMeAvatarId] = useState(`role-${me}`);
  const [hostAvatarId, setHostAvatarId] = useState('codex');

  // 线索翻看状态
  const [cardView, setCardView] = useState(() => new Map(sample.C.map(c => [c.id, { showBack: c.opened && !c.hasBack, seen: c.opened, opened: c.opened }])));
  const files = useMemo(() => new Map(sample.C.map(c => [c.id, c])), [sample]);
  const clues = useMemo<V2Clue[]>(
    () =>
      sample.C.map(c => ({
        id: c.id,
        group: c.group,
        order: c.order,
        ratio: c.ratio,
        backRatio: c.ratio,
        hasBack: c.hasBack,
        fresh: false,
        ...cardView.get(c.id)!,
      })),
    [sample, cardView],
  );
  const clueById = useMemo(() => new Map(clues.map(c => [c.id, c])), [clues]);

  const clueImage = useCallback<ClueImage>(
    (id, side) => {
      if (brokenImg) return null;
      return pic(files.get(id)?.[side] ?? null);
    },
    [brokenImg, files],
  );

  // 音频条状态
  const [audioPlaying, setAudioPlaying] = useState<Record<string, boolean>>({});
  const [receiptFixed, setReceiptFixed] = useState(false);

  // 消息列表
  const [extraMessages, setExtraMessages] = useState<ChatMessage[]>([]);
  const [retriedIds, setRetriedIds] = useState<Set<string>>(new Set());

  const roles: TalkRoleOption[] = useMemo(
    () =>
      sample.R.map((r, idx) => ({
        id: `role-${idx}`,
        name: r[0],
        avatar: brokenImg
          ? { kind: 'initials' as const, name: r[0] }
          : { kind: 'image' as const, source: pic(`脸-${idx}.webp`)!, fallbackName: r[0] },
      })).filter((_, idx) => idx !== me),
    [sample.R, me, brokenImg],
  );

  const featuredAvatars: AvatarPickerOption[] = useMemo(
    () => [
      { id: 'codex', label: sample.niceModel, kind: 'model', vendor: 'codex' },
      ...sample.R.map((r, idx) => ({
        id: `role-${idx}`,
        label: r[0],
        kind: (brokenImg ? 'initials' : 'image') as 'initials' | 'image',
        source: brokenImg ? null : pic(`脸-${idx}.webp`),
      })),
    ],
    [sample, brokenImg],
  );

  const mbtiAvatars: AvatarPickerOption[] = useMemo(() => {
    const byId = new Map(MBTI_AVATARS.map(m => [m.id, m]));
    const ordered = sample.MB?.length
      ? sample.MB.map(id => byId.get(id)).filter((x): x is (typeof MBTI_AVATARS)[number] => Boolean(x))
      : MBTI_AVATARS;
    const finalList = ordered.length === MBTI_AVATARS.length ? ordered : MBTI_AVATARS;
    return finalList.map(m => ({
      id: `mbti-${m.id}`,
      label: m.label,
      kind: 'image' as const,
      source: brokenImg ? null : pic(`人-${m.id}.webp`),
    }));
  }, [sample.MB, brokenImg]);

  const resolveAvatar = (id: string, fallbackName: string): TalkRoleOption['avatar'] => {
    if (id === 'codex') return { kind: 'model', vendor: 'codex' };
    if (id.startsWith('role-')) {
      const idx = Number(id.slice(5));
      const r = sample.R[idx];
      if (r && !brokenImg) return { kind: 'image', source: pic(`脸-${idx}.webp`)!, fallbackName: r[0] };
    }
    if (id.startsWith('mbti-') && !brokenImg) {
      return { kind: 'image', source: pic(`人-${id.slice(5)}.webp`)!, fallbackName };
    }
    return { kind: 'initials', name: fallbackName };
  };

  const meAvatar = resolveAvatar(meAvatarId, sample.R[me]?.[0] ?? '我');
  const hostAvatar = resolveAvatar(hostAvatarId, '主持人');

  const messages = useMemo<ChatMessage[]>(() => {
    if (emptyMode) return [];
    const baseMsgs: ChatMessage[] = sample.pub.map((raw, idx) => {
      if (raw.f) {
        const lastFlow = sample.pub.map(x => !!x.f).lastIndexOf(true);
        return { id: `pub-${idx}`, kind: 'flow', text: raw.f, latest: idx === lastFlow };
      }
      if (raw.h != null) {
        const lastHost = sample.pub.map(x => x.h != null).lastIndexOf(true);
        const isLast = idx === lastHost && !longMode;
        const text = longMode && idx === lastHost
          ? '请各位再仔细核对一次凌晨零点半到一点十分之间的每一声声响，尤其是三楼走廊尽头教员休息室门锁被拧动的时刻，以及谁当时正站在楼梯转角处。哪怕只相差两分钟，整条时间线和不在场证明都会彻底颠倒过来。'
          : raw.h;
        return {
          id: `pub-${idx}`,
          kind: 'host',
          text,
          revealedCount: state === 'speaking' && isLast ? 5 : undefined,
          showHeader: true,
          isLatest: isLast,
          modelLabel: sample.model,
          clues: raw.k?.map(id => clueById.get(id)).filter((x): x is V2Clue => Boolean(x)),
          audio: raw.au
            ? {
                id: `au-${idx}`,
                playing: Boolean(audioPlaying[`au-${idx}`]),
                onTogglePlay: () => setAudioPlaying(prev => ({ ...prev, [`au-${idx}`]: !prev[`au-${idx}`] })),
              }
            : undefined,
          proposal: state === 'proposal' && idx === lastHost ? { label: '进入指认', onConfirm: noop, onDismiss: noop } : undefined,
          onReplay: () => setReplayingId(`pub-${idx}`),
          replaying: replayingId === `pub-${idx}`,
        };
      }
      const isMe = raw.u === me;
      const speakerName = sample.R[raw.u ?? 0]?.[0] ?? '玩家';
      return {
        id: `pub-${idx}`,
        kind: isMe ? 'me' : 'peer',
        speakerId: `role-${raw.u}`,
        speakerName,
        avatar: brokenImg ? { kind: 'initials', name: speakerName } : { kind: 'image', source: pic(`脸-${raw.u}.webp`)!, fallbackName: speakerName },
        showHeader: true,
        text: raw.t ?? '',
        clues: raw.k?.map(id => clueById.get(id)).filter((x): x is V2Clue => Boolean(x)),
      };
    });

    if (state === 'gallery') {
      baseMsgs.push({
        id: 'pub-gallery',
        kind: 'host',
        text: '这是警方初步调查公开的全部线索：',
        showHeader: false,
        isLatest: false,
        canReplay: false,
        useFanGallery: true,
        clues: clues.filter(c => c.group === sample.G[7]?.[0]),
      });
    } else if (state === 'private-audio') {
      baseMsgs.push({
        id: 'pub-pau',
        kind: 'host',
        text: '单独给你的一段，戴上耳机听。',
        showHeader: false,
        isLatest: false,
        canReplay: false,
        audio: {
          id: 'pau-1',
          playing: Boolean(audioPlaying['pau-1']),
          isPrivate: true,
          onTogglePlay: () => setAudioPlaying(prev => ({ ...prev, 'pau-1': !prev['pau-1'] })),
        },
      });
    } else if (state === 'expired-audio') {
      baseMsgs.push({
        id: 'pub-pau-exp',
        kind: 'host',
        text: '',
        showHeader: false,
        isLatest: false,
        canReplay: false,
        audio: {
          id: 'pau-exp',
          playing: false,
          expired: true,
          onTogglePlay: noop,
        },
      });
    } else if (state === 'receipt-fail') {
      baseMsgs.push({
        id: 'pub-pau-rec',
        kind: 'host',
        text: '单独给你的一段，戴上耳机听。',
        showHeader: false,
        isLatest: false,
        canReplay: false,
        audio: {
          id: 'pau-rec',
          playing: Boolean(audioPlaying['pau-rec']),
          isPrivate: true,
          receiptFailed: !receiptFixed,
          onTogglePlay: () => setAudioPlaying(prev => ({ ...prev, 'pau-rec': !prev['pau-rec'] })),
          onRetryReceipt: () => setReceiptFixed(true),
        },
      });
    } else if (state === 'pending') {
      baseMsgs.push({
        id: 'pub-pending',
        kind: 'me',
        showHeader: true,
        text: '我再看一眼卷宗。',
        sendState: 'pending',
      });
    } else if (state === 'failed') {
      baseMsgs.push({
        id: 'pub-failed',
        kind: 'me',
        showHeader: true,
        text: '我再看一眼卷宗。',
        sendState: retriedIds.has('pub-failed') ? 'pending' : 'failed',
        onResend: () => setRetriedIds(prev => new Set(prev).add('pub-failed')),
      });
    }

    if (manyMode) {
      const fillers: ChatMessage[] = Array.from({ length: 18 }, (_, i) => ({
        id: `many-${i}`,
        kind: i % 3 === 0 ? 'me' : 'peer',
        speakerName: sample.R[(i % 5) + 1]?.[0],
        avatar: brokenImg ? { kind: 'initials', name: '友' } : { kind: 'image', source: pic(`脸-${(i % 5) + 1}.webp`)!, fallbackName: '友' },
        showHeader: true,
        text: `第 ${i + 1} 条长列表核对记录：时间、门锁和走廊脚印已按顺序整理完毕。`,
      }));
      return [...fillers, ...baseMsgs, ...extraMessages];
    }

    return [...baseMsgs, ...extraMessages];
  }, [sample, emptyMode, longMode, manyMode, state, me, brokenImg, clueById, audioPlaying, replayingId, clues, receiptFixed, retriedIds, extraMessages]);

  const secretProps: SecretSubmissionProps | null = useMemo(() => {
    const isCode = state === 'secret-code';
    const isChoice = state === 'secret-choice';
    const isText = state === 'secret-text' || state === 'secret-done' || state === 'secret-pill';
    if (!isCode && !isChoice && !isText) return null;
    const items: SecretQuestionItem[] = isCode
      ? [{ id: 'sq-code', kind: 'Passcode', title: sample.QS.暗号.t[0]! }]
      : isChoice
        ? [{ id: 'sq-choice', kind: 'SecretChoice', title: sample.QS.抉择.t[0]!, options: sample.QS.抉择.o }]
        : sample.QS.题.t.map((t, k) => ({ id: `sq-t-${k}`, kind: 'SecretText', title: t }));
    return {
      items,
      drafts: secretDrafts,
      selections: secretSelections,
      expanded: secretExpanded,
      submitted: secretSubmitted,
      online,
      onToggleExpanded: setSecretExpanded,
      onChangeDraft: (id, val) => setSecretDrafts(prev => ({ ...prev, [id]: val })),
      onToggleOption: (id, opt) => setSecretSelections(prev => ({ ...prev, [id]: [opt] })),
      onSubmit: () => {
        if (online) setSecretSubmitted(true);
      },
    };
  }, [state, sample.QS, secretDrafts, secretSelections, secretExpanded, secretSubmitted, online]);

  const avatarPicker: AvatarPickerModalProps | null = avatarTarget
    ? {
        visible: true,
        target: avatarTarget,
        selectedId: avatarTarget === 'host' ? hostAvatarId : meAvatarId,
        modelLabel: sample.model,
        featured: featuredAvatars,
        mbti: mbtiAvatars,
        onSelect: id => {
          if (avatarTarget === 'host') setHostAvatarId(id);
          else setMeAvatarId(id);
          setAvatarTarget(null);
        },
        onPickPhoto: () => setAvatarTarget(null),
        onReset: () => {
          if (avatarTarget === 'host') setHostAvatarId('codex');
          else setMeAvatarId(`role-${me}`);
          setAvatarTarget(null);
        },
        onClose: () => setAvatarTarget(null),
      }
    : null;

  const frame: Omit<FrameProps, 'section'> = {
    onSection: noop as (s: V2Section) => void,
    fresh: ['talk'],
    seat: {
      name: sample.R[me]?.[0] ?? '小野可可',
      avatar: brokenImg ? null : pic(`脸-${me}.webp`),
      admin: isAdmin,
    },
    onSeat: noop,
    onDevices: noop,
    phase: { number: sample.initialPhaseIndex + 1, name: sample.PH[sample.initialPhaseIndex]! },
    onPhase: noop,
    network: online ? 'online' : 'offline',
    onReconnect: () => setOnline(true),
    onSettings,
  };

  const handleMicPress = () => {
    if (voiceState === 'recording') {
      setVoiceState('idle');
      setVoicePrevDraft(draft);
      setDraft(prev => prev + '时间对不上，我想再看一遍那张照片。');
    } else if (voiceState === 'idle') {
      setPlayback('idle');
      setVoiceState('recording');
    }
  };

  const handleSend = () => {
    if (!draft.trim() && !attachedIds.length) return;
    const text = draft.trim();
    const sentClues = attachedIds.map(id => clueById.get(id)).filter((x): x is V2Clue => Boolean(x));
    setExtraMessages(prev => [
      ...prev,
      { id: `sent-${Date.now()}`, kind: 'me', showHeader: true, text, clues: sentClues },
    ]);
    setDraft('');
    setAttachedIds([]);
    setVoicePrevDraft(null);
    if (text.includes('@主持人')) {
      setHostBusy(true);
      setTimeout(() => {
        setHostBusy(false);
        setExtraMessages(prev => [
          ...prev,
          {
            id: `host-reply-${Date.now()}`,
            kind: 'host',
            text: '可以。先把那张线索放大，看看画面的角落。',
            showHeader: true,
            isLatest: true,
            modelLabel: sample.model,
            proposal: { label: '进入指认', onConfirm: noop, onDismiss: noop },
          },
        ]);
      }, 900);
    }
  };

  return (
    <TalkView
      frame={frame}
      adminNotice={state === 'admin-notice'}
      isAdmin={isAdmin}
      online={online}
      hostBusy={hostBusy}
      playback={playback}
      onTogglePlayback={() => setPlayback(prev => (prev === 'speaking' ? 'paused' : 'speaking'))}
      onStopPlayback={() => setPlayback('idle')}
      advanceProposal={
        !advanceDismissed && ['advance', 'speaking', 'paused', 'offline', 'failed', 'private-audio'].includes(state)
          ? {
              phaseName: (sample.PH[sample.initialPhaseIndex + 1] ?? '指认').split('与')[0]!,
              adminName: sample.R[3]?.[0] ?? '酒井艺',
              holdMs: 850,
              onConfirm: () => setAdvanceDismissed(true),
              onDismiss: () => setAdvanceDismissed(true),
            }
          : null
      }
      hostModelLabel={sample.model}
      hostAvatar={hostAvatar}
      meAvatar={meAvatar}
      myRoleName={sample.R[me]?.[0]}
      roles={roles}
      messages={messages}
      draft={draft}
      onDraftChange={setDraft}
      hostMentionOnly
      attachedCardIds={attachedIds}
      availableCards={clues}
      clueImage={clueImage}
      groupName={g => g}
      onAttachCardsChange={setAttachedIds}
      onSend={handleSend}
      onOfflineSend={() => setTip('离线，草稿已保留，联网后请手动发送')}
      voiceState={voiceState}
      canUndoVoice={voicePrevDraft !== null}
      onMicPress={handleMicPress}
      onUndoVoice={() => {
        if (voicePrevDraft !== null) setDraft(voicePrevDraft);
        setVoicePrevDraft(null);
      }}
      hintTopics={['六人与死者的关系网', '死因与手法对不上', '讯问后的指认范围']}
      onRequestHint={topic => setTip(`已请求提示：${topic ?? '当前进度'}`)}
      secret={secretProps}
      onPressMeAvatar={() => setAvatarTarget('me')}
      onPressHostAvatar={() => setAvatarTarget('host')}
      onFlipClue={id =>
        setCardView(old => {
          const prev = old.get(id);
          return prev ? new Map(old).set(id, { ...prev, showBack: !prev.showBack }) : old;
        })
      }
      onToggleClueSeen={id =>
        setCardView(old => {
          const prev = old.get(id);
          return prev ? new Map(old).set(id, { ...prev, seen: !prev.seen }) : old;
        })
      }
      onClueShown={id =>
        setCardView(old => {
          const prev = old.get(id);
          return prev ? new Map(old).set(id, { ...prev, opened: true }) : old;
        })
      }
      avatarPicker={avatarPicker}
      tip={tip}
      onDismissTip={() => setTip(null)}
    />
  );
}

function WhisperDemo({ sample, onSettings }: { sample: SampleJson; onSettings: () => void }) {
  const state = query.get('state') ?? 'default';
  const me = Number(query.get('me') ?? 0);
  const isAdmin = query.get('admin') !== '0';
  const brokenImg = state === 'broken-img';
  const emptyMode = state === 'empty';
  const longMode = state === 'long';
  const manyMode = state === 'many';

  const [online, setOnline] = useState(state !== 'offline');
  const [draft, setDraft] = useState(state === 'offline' ? '这条私聊断线时不能丢' : '');
  const [attachedIds, setAttachedIds] = useState<string[]>(state === 'attached' ? ['c0-2'] : []);
  const [playback, setPlayback] = useState<'idle' | 'speaking' | 'paused'>(
    state === 'paused' ? 'paused' : state === 'speaking' ? 'speaking' : 'idle',
  );
  const [hostBusy, setHostBusy] = useState(state === 'pending-reply');
  const [voiceState, setVoiceState] = useState<'idle' | 'recording' | 'transcribing'>(
    state === 'transcribing' ? 'transcribing' : state === 'recording' ? 'recording' : 'idle',
  );
  const [voicePrevDraft, setVoicePrevDraft] = useState<string | null>(null);
  const [tip, setTip] = useState<string | null>(null);
  const [replayingId, setReplayingId] = useState<string | null>(null);
  const [avatarTarget, setAvatarTarget] = useState<'me' | 'host' | null>(null);
  const [meAvatarId, setMeAvatarId] = useState(`role-${me}`);
  const [hostAvatarId, setHostAvatarId] = useState('codex');
  const [audioPlaying, setAudioPlaying] = useState<Record<string, boolean>>({});
  const [receiptFixed, setReceiptFixed] = useState(false);
  const [extraMessages, setExtraMessages] = useState<ChatMessage[]>([]);
  const [retriedIds, setRetriedIds] = useState<Set<string>>(new Set());

  const [cardView, setCardView] = useState(() => new Map(sample.C.map(c => [c.id, { showBack: c.opened && !c.hasBack, seen: c.opened, opened: c.opened }])));
  const files = useMemo(() => new Map(sample.C.map(c => [c.id, c])), [sample]);
  const clues = useMemo<V2Clue[]>(
    () =>
      sample.C.map(c => ({
        id: c.id,
        group: c.group,
        order: c.order,
        ratio: c.ratio,
        backRatio: c.ratio,
        hasBack: c.hasBack,
        fresh: false,
        ...cardView.get(c.id)!,
      })),
    [sample, cardView],
  );
  const clueById = useMemo(() => new Map(clues.map(c => [c.id, c])), [clues]);

  const clueImage = useCallback<ClueImage>(
    (id, side) => (brokenImg ? null : pic(files.get(id)?.[side] ?? null)),
    [brokenImg, files],
  );

  const featuredAvatars: AvatarPickerOption[] = useMemo(
    () => [
      { id: 'codex', label: sample.niceModel, kind: 'model', vendor: 'codex' },
      ...sample.R.map((r, idx) => ({
        id: `role-${idx}`,
        label: r[0],
        kind: (brokenImg ? 'initials' : 'image') as 'initials' | 'image',
        source: brokenImg ? null : pic(`脸-${idx}.webp`),
      })),
    ],
    [sample, brokenImg],
  );

  const mbtiAvatars: AvatarPickerOption[] = useMemo(() => {
    const byId = new Map(MBTI_AVATARS.map(m => [m.id, m]));
    const ordered = sample.MB?.length
      ? sample.MB.map(id => byId.get(id)).filter((x): x is (typeof MBTI_AVATARS)[number] => Boolean(x))
      : MBTI_AVATARS;
    const finalList = ordered.length === MBTI_AVATARS.length ? ordered : MBTI_AVATARS;
    return finalList.map(m => ({
      id: `mbti-${m.id}`,
      label: m.label,
      kind: 'image' as const,
      source: brokenImg ? null : pic(`人-${m.id}.webp`),
    }));
  }, [sample.MB, brokenImg]);

  const resolveAvatar = (id: string, fallbackName: string): TalkRoleOption['avatar'] => {
    if (id === 'codex') return { kind: 'model', vendor: 'codex' };
    if (id.startsWith('role-')) {
      const idx = Number(id.slice(5));
      const r = sample.R[idx];
      if (r && !brokenImg) return { kind: 'image', source: pic(`脸-${idx}.webp`)!, fallbackName: r[0] };
    }
    if (id.startsWith('mbti-') && !brokenImg) {
      return { kind: 'image', source: pic(`人-${id.slice(5)}.webp`)!, fallbackName };
    }
    return { kind: 'initials', name: fallbackName };
  };

  const meAvatar = resolveAvatar(meAvatarId, sample.R[me]?.[0] ?? '我');
  const hostAvatar = resolveAvatar(hostAvatarId, '主持人');

  const messages = useMemo<ChatMessage[]>(() => {
    if (emptyMode) return [];
    const lastHost = sample.pri.map(x => x.h != null).lastIndexOf(true);
    const baseMsgs: ChatMessage[] = sample.pri.map((raw, idx) => {
      if (raw.h != null) {
        const isLast = idx === lastHost && !manyMode;
        const text =
          longMode && idx === lastHost
            ? '先别急着把那条时间差直接抛到公屏上。对照警方初步调查第五张与你个人角色本第三页里的实验室指纹时间记录，真正离开三楼茶水间的窗口前后只有四分钟。建议你再查一次钥匙交接顺序。'
            : raw.h;
        return {
          id: `pri-${idx}`,
          kind: 'host',
          text,
          revealedCount: state === 'speaking' && isLast ? 4 : undefined,
          showHeader: true,
          isLatest: isLast,
          modelLabel: sample.model,
          clues: raw.k?.map(id => clueById.get(id)).filter((x): x is V2Clue => Boolean(x)),
          onReplay: () => setReplayingId(`pri-${idx}`),
          replaying: replayingId === `pri-${idx}`,
        };
      }
      return {
        id: `pri-${idx}`,
        kind: 'me',
        showHeader: true,
        text: longMode ? '我仔细翻了两遍警方初步调查第五张和房间登记单，确实发现零点四十前后走廊灯曾闪过一次，但我担心此时提问会暴露自己刚才的位置。' : raw.t ?? '',
        clues: raw.k?.map(id => clueById.get(id)).filter((x): x is V2Clue => Boolean(x)),
      };
    });

    if (state === 'private-audio') {
      baseMsgs.push({
        id: 'pri-pau',
        kind: 'host',
        text: '单独给你的一段，戴上耳机听。',
        showHeader: false,
        isLatest: false,
        canReplay: false,
        audio: {
          id: 'pri-pau-1',
          playing: Boolean(audioPlaying['pri-pau-1']),
          isPrivate: true,
          onTogglePlay: () => setAudioPlaying(prev => ({ ...prev, 'pri-pau-1': !prev['pri-pau-1'] })),
        },
      });
    } else if (state === 'expired-audio') {
      baseMsgs.push({
        id: 'pri-pau-exp',
        kind: 'host',
        text: '',
        showHeader: false,
        isLatest: false,
        canReplay: false,
        audio: { id: 'pri-pau-exp', playing: false, expired: true, onTogglePlay: noop },
      });
    } else if (state === 'receipt-fail') {
      baseMsgs.push({
        id: 'pri-pau-rec',
        kind: 'host',
        text: '单独给你的一段，戴上耳机听。',
        showHeader: false,
        isLatest: false,
        canReplay: false,
        audio: {
          id: 'pri-pau-rec',
          playing: Boolean(audioPlaying['pri-pau-rec']),
          isPrivate: true,
          receiptFailed: !receiptFixed,
          onTogglePlay: () => setAudioPlaying(prev => ({ ...prev, 'pri-pau-rec': !prev['pri-pau-rec'] })),
          onRetryReceipt: () => setReceiptFixed(true),
        },
      });
    } else if (state === 'pending' || state === 'pending-reply') {
      baseMsgs.push({
        id: 'pri-pending',
        kind: 'me',
        showHeader: true,
        text: '我再看一眼卷宗。',
        sendState: 'pending',
      });
    } else if (state === 'failed') {
      baseMsgs.push({
        id: 'pri-failed',
        kind: 'me',
        showHeader: true,
        text: '我再看一眼卷宗。',
        sendState: retriedIds.has('pri-failed') ? 'pending' : 'failed',
        onResend: () => setRetriedIds(prev => new Set(prev).add('pri-failed')),
      });
    }

    if (manyMode) {
      const denseTail: ChatMessage[] = Array.from({ length: 12 }, (_, i) =>
        i % 2 === 0
          ? { id: `many-w-me-${i}`, kind: 'me', showHeader: true, text: `私聊追问第 ${i / 2 + 1} 项：茶水间门禁时间能对齐吗？` }
          : {
              id: `many-w-h-${i}`,
              kind: 'host',
              showHeader: true,
              isLatest: i === 11,
              modelLabel: sample.model,
              text: i === 11 ? '先把那两条时间点记下来，回公屏对齐就行。' : `第 ${(i + 1) / 2} 条单独核对已记下，这两处细节目前没有冲突。`,
            },
      );
      return [...baseMsgs, ...denseTail, ...extraMessages];
    }
    return [...baseMsgs, ...extraMessages];
  }, [sample, emptyMode, longMode, manyMode, state, clueById, replayingId, audioPlaying, receiptFixed, retriedIds, extraMessages]);

  const avatarPicker: AvatarPickerModalProps | null = avatarTarget
    ? {
        visible: true,
        target: avatarTarget,
        selectedId: avatarTarget === 'host' ? hostAvatarId : meAvatarId,
        modelLabel: sample.model,
        featured: featuredAvatars,
        mbti: mbtiAvatars,
        onSelect: id => {
          if (avatarTarget === 'host') setHostAvatarId(id);
          else setMeAvatarId(id);
          setAvatarTarget(null);
        },
        onPickPhoto: () => setAvatarTarget(null),
        onReset: () => {
          if (avatarTarget === 'host') setHostAvatarId('codex');
          else setMeAvatarId(`role-${me}`);
          setAvatarTarget(null);
        },
        onClose: () => setAvatarTarget(null),
      }
    : null;

  const frame: Omit<FrameProps, 'section'> = {
    onSection: noop as (s: V2Section) => void,
    fresh: ['talk'],
    seat: {
      name: sample.R[me]?.[0] ?? '小野可可',
      avatar: brokenImg ? null : pic(`脸-${me}.webp`),
      admin: isAdmin,
    },
    onSeat: noop,
    onDevices: noop,
    phase: { number: sample.initialPhaseIndex + 1, name: sample.PH[sample.initialPhaseIndex]! },
    onPhase: noop,
    network: online ? 'online' : 'offline',
    onReconnect: () => setOnline(true),
    onSettings,
  };

  const handleMicPress = () => {
    if (voiceState === 'recording') {
      setVoiceState('idle');
      setVoicePrevDraft(draft);
      setDraft(prev => prev + '这张门禁记录和前面不太一样。');
    } else if (voiceState === 'idle') {
      setPlayback('idle');
      setVoiceState('recording');
    }
  };

  const handleSend = () => {
    if (!draft.trim() && !attachedIds.length) return;
    const text = draft.trim();
    const sentClues = attachedIds.map(id => clueById.get(id)).filter((x): x is V2Clue => Boolean(x));
    setExtraMessages(prev => [...prev, { id: `w-sent-${Date.now()}`, kind: 'me', showHeader: true, text, clues: sentClues }]);
    setDraft('');
    setAttachedIds([]);
    setVoicePrevDraft(null);
    setHostBusy(true);
    setTimeout(() => {
      setHostBusy(false);
      setExtraMessages(prev => [
        ...prev,
        {
          id: `w-host-${Date.now()}`,
          kind: 'host',
          text: '这条只有你看得到，先把刚才那张线索卡标为已看过。',
          showHeader: true,
          isLatest: true,
          modelLabel: sample.model,
        },
      ]);
    }, 800);
  };

  return (
    <WhisperView
      frame={frame}
      adminNotice={state === 'admin-notice'}
      isAdmin={isAdmin}
      online={online}
      hostBusy={hostBusy}
      pendingReply={state === 'pending-reply'}
      playback={playback}
      onTogglePlayback={() => setPlayback(prev => (prev === 'speaking' ? 'paused' : 'speaking'))}
      onStopPlayback={() => setPlayback('idle')}
      hostModelLabel={sample.model}
      hostAvatar={hostAvatar}
      meAvatar={meAvatar}
      myRoleName={sample.R[me]?.[0]}
      messages={messages}
      draft={draft}
      onDraftChange={setDraft}
      attachedCardIds={attachedIds}
      availableCards={clues}
      clueImage={clueImage}
      groupName={g => g}
      onAttachCardsChange={setAttachedIds}
      onSend={handleSend}
      onOfflineSend={() => setTip('离线，草稿已保留，联网后请手动发送')}
      voiceState={voiceState}
      canUndoVoice={voicePrevDraft !== null}
      onMicPress={handleMicPress}
      onUndoVoice={() => {
        if (voicePrevDraft !== null) setDraft(voicePrevDraft);
        setVoicePrevDraft(null);
      }}
      onPressMeAvatar={() => setAvatarTarget('me')}
      onPressHostAvatar={() => setAvatarTarget('host')}
      onFlipClue={id =>
        setCardView(old => {
          const prev = old.get(id);
          return prev ? new Map(old).set(id, { ...prev, showBack: !prev.showBack }) : old;
        })
      }
      onToggleClueSeen={id =>
        setCardView(old => {
          const prev = old.get(id);
          return prev ? new Map(old).set(id, { ...prev, seen: !prev.seen }) : old;
        })
      }
      onClueShown={id =>
        setCardView(old => {
          const prev = old.get(id);
          return prev ? new Map(old).set(id, { ...prev, opened: true }) : old;
        })
      }
      avatarPicker={avatarPicker}
      tip={tip}
      onDismissTip={() => setTip(null)}
    />
  );
}

function ReaderDemo({
  sample,
  section,
  themePref,
  onChangeThemePref,
  glass,
  onChangeGlass,
}: {
  sample: SampleJson;
  section: 'book' | 'manual';
  themePref: ThemePrefMode;
  onChangeThemePref: (m: ThemePrefMode) => void;
  glass: GlassPrefMode;
  onChangeGlass: (g: GlassPrefMode) => void;
}) {
  const state = query.get('state') ?? 'default';
  const me = Number(query.get('me') ?? 0);
  const isAdmin = query.get('admin') !== '0';
  const brokenImg = state === 'broken-img';
  const emptyMode = state === 'empty';
  const onePageMode = state === 'one-page';
  const manyMode = state === 'many-pages';
  const longRole = state === 'long-role';
  const offlineMissingMode = state === 'offline-missing';

  const [manualTab, setManualTab] = useState<'manual' | 'truth'>(state === 'truth' ? 'truth' : 'manual');
  const [openedPages, setOpenedPages] = useState(manyMode ? 30 : 3);
  const [currentIndex, setCurrentIndex] = useState(() => {
    if (emptyMode || onePageMode) return 0;
    if (state === 'cover') return 0;
    if (state === 'truth') return 0;
    if (state === 'sealed') return 4;
    if (manyMode) return 20;
    return 1;
  });
  const [layout, setLayout] = useState<ReadingLayoutMode>(
    state === 'two' ? 'two' : state === 'fit' ? 'fit' : 'orig',
  );
  const [paperTone, setPaperTone] = useState<PaperToneMode>(
    state === 'paper-eye' ? 'eye' : state === 'paper-nr' ? 'nr' : 'orig',
  );
  const [flipMode, setFlipMode] = useState<FlipPrefMode>('swipe');
  const [online, setOnline] = useState(state !== 'offline-missing' && state !== 'offline');
  const [zoomIndex, setZoomIndex] = useState<number | null>(
    state === 'zoom' || state === 'zoom-pen' ? 1 : null,
  );
  const [jumpOpen, setJumpOpen] = useState(state === 'jump' || manyMode);
  const [penBarOpen, setPenBarOpen] = useState(state === 'pen' || state === 'zoom-pen');
  const [fingerWriting, setFingerWriting] = useState(state === 'zoom-pen');
  const [penTool, setPenTool] = useState<PenTool>('pen');
  const [penColor, setPenColor] = useState<string>(PEN_COLORS[2]!.color);
  const [strokesByKey, setStrokesByKey] = useState<Record<string, InkStroke[]>>({});
  const [redoByKey, setRedoByKey] = useState<Record<string, InkStroke[]>>({});
  const [settingsOpen, setSettingsOpen] = useState(state === 'settings');
  const [seatOpen, setSeatOpen] = useState(state === 'seat');
  const [pdfStage, setPdfStage] = useState<PdfExportStage | null>(
    state === 'pdf-pick'
      ? 'pick'
      : state === 'pdf-gen'
        ? 'generating'
        : state === 'pdf-done'
          ? 'done'
          : state === 'pdf-fail'
            ? 'failed'
            : null,
  );
  const [pdfProgress, setPdfProgress] = useState(state === 'pdf-gen' ? 48 : state === 'pdf-done' ? 100 : 0);
  const [tip, setTip] = useState<string | null>(null);
  const [meAvatarId, setMeAvatarId] = useState(`role-${me}`);
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false);

  const pages = useMemo<ReaderPageItem[]>(() => {
    if (emptyMode) return [];
    if (onePageMode) {
      return [{ index: 0, pageNum: 1, source: brokenImg ? null : pic(`本${me}-0.webp`) }];
    }
    if (section === 'book') {
      const cover: ReaderPageItem = {
        index: 0,
        pageNum: 0,
        isCover: true,
        source: brokenImg ? null : pic(`封-${me}.webp`),
      };
      const totalSample = manyMode ? 42 : 5;
      const body: ReaderPageItem[] = Array.from({ length: totalSample }, (_, k) => ({
        index: k + 1,
        pageNum: k + 1,
        offlineMissing: offlineMissingMode && k === 0,
        source: brokenImg ? null : pic(`本${me}-${k % 5}.webp`),
      }));
      return [cover, ...body];
    }
    if (manualTab === 'truth') {
      return Array.from({ length: 8 }, (_, k) => ({
        index: k,
        pageNum: k + 1,
        source: brokenImg ? null : pic(`真-${k}.webp`),
      }));
    }
    return [
      { index: 0, pageNum: 0, isCover: true, source: brokenImg ? null : pic('册-0.webp') },
      ...Array.from({ length: 9 }, (_, k) => ({
        index: k + 1,
        pageNum: k + 1,
        source: brokenImg ? null : pic(`册-${k + 1}.webp`),
      })),
    ];
  }, [emptyMode, onePageMode, section, manualTab, manyMode, offlineMissingMode, brokenImg, me]);

  const displayTotalPages = onePageMode
    ? 1
    : section === 'book'
      ? sample.R[me]?.[2] ?? 42
      : manualTab === 'truth'
        ? 35
        : 47;

  const activeKey = (() => {
    const it = pages[zoomIndex ?? currentIndex];
    if (!it) return '';
    return `${section === 'book' ? 'role' : manualTab}-${it.pageNum}`;
  })();

  const handleManualTabChange = (tab: 'manual' | 'truth') => {
    setManualTab(tab);
    setCurrentIndex(tab === 'truth' ? 0 : 1);
    setZoomIndex(null);
  };

  useEffect(() => {
    if (pdfStage !== 'generating' || state === 'pdf-gen') return;
    const id = setInterval(() => {
      setPdfProgress(p => {
        if (p + 14 >= 100) {
          setPdfStage('done');
          clearInterval(id);
          return 100;
        }
        return p + 14;
      });
    }, 110);
    return () => clearInterval(id);
  }, [pdfStage, state]);

  const roleName = longRole ? '爱新觉罗·小野可可罗德里格斯' : sample.R[me]?.[0] ?? '小野可可';
  const meAvatar: TalkRoleOption['avatar'] = brokenImg
    ? { kind: 'initials', name: roleName }
    : meAvatarId.startsWith('mbti-')
      ? { kind: 'image', source: pic(`人-${meAvatarId.slice(5)}.webp`)!, fallbackName: roleName }
      : { kind: 'image', source: pic(`脸-${me}.webp`)!, fallbackName: roleName };

  const featuredAvatars: AvatarPickerOption[] = [
    { id: 'codex', label: sample.niceModel, kind: 'model', vendor: 'codex' },
    ...sample.R.map((r, idx) => ({
      id: `role-${idx}`,
      label: r[0],
      kind: (brokenImg ? 'initials' : 'image') as 'initials' | 'image',
      source: brokenImg ? null : pic(`脸-${idx}.webp`),
    })),
  ];

  const mbtiSource = sample.MB?.length ? sample.MB : MBTI_AVATARS.map(m => m.id);
  const mbtiById = new Map(MBTI_AVATARS.map(m => [m.id, m]));
  const mbtiAvatars: AvatarPickerOption[] = mbtiSource
    .map(id => mbtiById.get(id))
    .filter((x): x is (typeof MBTI_AVATARS)[number] => Boolean(x))
    .map(m => ({
      id: `mbti-${m.id}`,
      label: m.label,
      kind: 'image' as const,
      source: brokenImg ? null : pic(`人-${m.id}.webp`),
    }));

  const frame: Omit<FrameProps, 'section'> = {
    onSection: sec => {
      if (sec === 'manual' && section !== 'manual') handleManualTabChange('manual');
    },
    fresh: ['talk'],
    seat: {
      name: roleName,
      avatar: brokenImg ? null : pic(`脸-${me}.webp`),
      admin: isAdmin,
    },
    onSeat: () => setSeatOpen(true),
    onDevices: noop,
    phase: {
      number: sample.initialPhaseIndex + 1,
      name: longRole ? '暴雪夜走廊尽头实验室加密档案复盘与公开指认' : sample.PH[sample.initialPhaseIndex]!,
    },
    onPhase: noop,
    network: online ? 'online' : 'offline',
    onReconnect: () => setOnline(true),
    onSettings: () => setSettingsOpen(v => !v),
  };

  return (
    <ReaderView
      section={section}
      frame={frame}
      pages={pages}
      displayTotalPages={displayTotalPages}
      currentIndex={currentIndex}
      onChangeIndex={setCurrentIndex}
      openedPages={openedPages}
      onUnsealPage={pageNum => {
        setOpenedPages(o => Math.max(o, pageNum));
        setTip(`已拆开第 ${pageNum} 页`);
      }}
      hasTruth
      manualTab={manualTab}
      onChangeManualTab={handleManualTabChange}
      layout={layout}
      onChangeLayout={l => {
        setLayout(l);
        if (l === 'two' && currentIndex > 0) setTip('已切到双页跨页');
      }}
      paperTone={paperTone}
      flipMode={flipMode}
      strokesByKey={strokesByKey}
      penTool={penTool}
      penColor={penColor}
      penBarOpen={penBarOpen}
      fingerWriting={fingerWriting}
      canUndo={(strokesByKey[activeKey]?.length ?? 0) > 0}
      canRedo={(redoByKey[activeKey]?.length ?? 0) > 0}
      onTogglePenBar={() => setPenBarOpen(v => !v)}
      onToggleFingerWriting={() => setFingerWriting(v => !v)}
      onChangePenTool={setPenTool}
      onChangePenColor={setPenColor}
      onCommitStroke={(key, st) => {
        setStrokesByKey(prev => ({ ...prev, [key]: [...(prev[key] ?? []), st] }));
        setRedoByKey(prev => ({ ...prev, [key]: [] }));
      }}
      onEraseAt={(key, [ax, ay]) => {
        setStrokesByKey(prev => {
          const cur = prev[key] ?? [];
          const next = cur.filter(s => !s.points.some(([x, y]) => Math.hypot(x - ax, y - ay) < 2.5));
          return next.length === cur.length ? prev : { ...prev, [key]: next };
        });
      }}
      onUndo={key => {
        const list = strokesByKey[key] ?? [];
        const pop = list[list.length - 1];
        if (!pop) return;
        setStrokesByKey(prev => ({ ...prev, [key]: list.slice(0, -1) }));
        setRedoByKey(prev => ({ ...prev, [key]: [...(prev[key] ?? []), pop] }));
      }}
      onRedo={key => {
        const list = redoByKey[key] ?? [];
        const pop = list[list.length - 1];
        if (!pop) return;
        setRedoByKey(prev => ({ ...prev, [key]: list.slice(0, -1) }));
        setStrokesByKey(prev => ({ ...prev, [key]: [...(prev[key] ?? []), pop] }));
      }}
      onClearPage={key => {
        setStrokesByKey(prev => ({ ...prev, [key]: [] }));
        setRedoByKey(prev => ({ ...prev, [key]: [] }));
        setTip('已清空本页笔迹');
      }}
      zoomIndex={zoomIndex}
      onChangeZoomIndex={setZoomIndex}
      jumpOpen={jumpOpen}
      onChangeJumpOpen={setJumpOpen}
      onOpenPdf={() => {
        setPdfProgress(0);
        setPdfStage('pick');
      }}
      pdfModal={
        pdfStage
          ? ({
              visible: true,
              stage: pdfStage,
              coverSource: brokenImg ? null : pic(`封-${me}.webp`),
              roleName,
              totalPages: displayTotalPages,
              openedPages,
              progress: pdfProgress,
              onExportAll: () => {
                setPdfProgress(6);
                setPdfStage('generating');
              },
              onExportOpenedWithNotes: () => {
                setPdfProgress(6);
                setPdfStage('generating');
              },
              onShare: () => setPdfStage(null),
              onRetry: () => {
                setPdfProgress(6);
                setPdfStage('generating');
              },
              onClose: () => setPdfStage(null),
            } satisfies PdfExportModalProps)
          : null
      }
      settingsModal={{
        visible: settingsOpen,
        layout,
        onChangeLayout: setLayout,
        themeMode: themePref,
        onChangeThemeMode: onChangeThemePref,
        paperTone,
        onChangePaperTone: setPaperTone,
        flipMode,
        onChangeFlipMode: setFlipMode,
        glass,
        onChangeGlass,
        initialExpanded: state === 'settings',
        onPickWallpaper: () => setTip('已保留壁纸入口回调'),
        onResetWallpaper: () => setTip('已恢复默认壁纸'),
        onCheckOffline: () => setTip('离线材料完整'),
        onClearOffline: () => setTip('已触发离线清理回调'),
        onExportLeaderboard: () => setTip('已导出榜单记录'),
        onExportData: () => setTip('已导出体验数据'),
        onClose: () => setSettingsOpen(false),
      }}
      seatModal={{
        visible: seatOpen,
        roleName,
        storyTitle: sample.title,
        seatNumber: me + 1,
        avatar: meAvatar,
        hostAddress: '192.168.1.20',
        onPressAvatar: () => {
          setSeatOpen(false);
          setAvatarPickerOpen(true);
        },
        onChangeHost: () => {
          setSeatOpen(false);
          setTip('触发换电脑回调');
        },
        onReleaseRole: () => {
          setSeatOpen(false);
          setTip('已触发退出角色回调');
        },
        onClose: () => setSeatOpen(false),
      }}
      avatarPicker={{
        visible: avatarPickerOpen,
        target: 'me',
        selectedId: meAvatarId,
        modelLabel: sample.model,
        featured: featuredAvatars,
        mbti: mbtiAvatars,
        onSelect: id => {
          setMeAvatarId(id);
          setAvatarPickerOpen(false);
        },
        onPickPhoto: () => setAvatarPickerOpen(false),
        onReset: () => {
          setMeAvatarId(`role-${me}`);
          setAvatarPickerOpen(false);
        },
        onClose: () => setAvatarPickerOpen(false),
      }}
      reauthorizing={state === 'reauth'}
      downloadBanner={state === 'download-banner' ? { state: 'downloading', progress: 62 } : null}
      hostStatus={state === 'host-speaking' ? { state: 'speaking', onStop: noop } : null}
      adminNotice={state === 'admin-notice'}
      tip={tip}
      onDismissTip={() => setTip(null)}
    />
  );
}

function DrawerDemo({ sample, onSettings }: { sample: SampleJson; onSettings: () => void }) {
  const state = query.get('state') ?? 'mid';
  const me = Number(query.get('me') ?? 0);
  const isAdmin = query.get('admin') !== '0' && state !== 'non-admin';
  const brokenImg = state === 'broken-img';
  const emptyPhases = state === 'empty-phases';
  const longPhase = state === 'long-phase';
  const manyDevices = state === 'many-devices';

  const initialMode: PhaseDrawerMode =
    state === 'pre'
      ? 'pre'
      : state === 'checkpoint'
        ? 'checkpoint'
        : state === 'correction'
          ? 'correction'
          : state === 'last'
            ? 'last'
            : 'mid';

  const [mode, setMode] = useState<PhaseDrawerMode>(initialMode);
  const [phaseIdx, setPhaseIdx] = useState(() => {
    if (emptyPhases) return 0;
    if (state === 'pre') return 0;
    if (state === 'last') return sample.PH.length - 1;
    return sample.initialPhaseIndex;
  });
  const [drawerOpen, setDrawerOpen] = useState(state !== 'devices-modal');
  const [devicesModalOpen, setDevicesModalOpen] = useState(state === 'devices-modal');
  const [paused, setPaused] = useState(state === 'paused');
  const [tip, setTip] = useState<string | null>(null);

  const initialTool: PhaseToolPanel =
    state === 'devices-inline' || manyDevices
      ? 'devices'
      : state === 'more' || state === 'confirm-restart' || state === 'confirm-end' || state === 'confirm-swap'
        ? 'more'
        : '';
  const initialConfirm: PhaseConfirmKind | null =
    state === 'confirm-restart'
      ? 'restart'
      : state === 'confirm-end'
        ? 'end'
        : state === 'confirm-swap'
          ? 'swap'
          : null;
  const initialStoryPicker = state === 'story-picker';

  const pages: ReaderPageItem[] = useMemo(
    () => [
      { index: 0, pageNum: 0, isCover: true, source: brokenImg ? null : pic(`封-${me}.webp`) },
      { index: 1, pageNum: 1, source: brokenImg ? null : pic(`本${me}-0.webp`) },
      { index: 2, pageNum: 2, source: brokenImg ? null : pic(`本${me}-1.webp`) },
      { index: 3, pageNum: 3, source: brokenImg ? null : pic(`本${me}-2.webp`) },
      { index: 4, pageNum: 4, source: brokenImg ? null : pic(`本${me}-3.webp`) },
      { index: 5, pageNum: 5, source: brokenImg ? null : pic(`本${me}-4.webp`) },
    ],
    [me, brokenImg],
  );

  const phases = useMemo(() => {
    if (emptyPhases) return [];
    return sample.PH.map((title, k) => ({
      id: `ph-${k}`,
      title:
        longPhase && k === phaseIdx
          ? '深夜教学楼走廊尽头停电后教员休息室门锁被强行撬开与线索清点确认'
          : title,
      description:
        longPhase && k === phaseIdx
          ? '请把各位在第一轮搜证及补充调查阶段拿到的人证、物证、监控时间和指纹卡片逐条核对无误后再继续。'
          : sample.DS?.[String(k)],
    }));
  }, [emptyPhases, longPhase, phaseIdx, sample]);

  const devices: DeviceItem[] = useMemo(() => {
    const baseDevs = sample.R.map((r, k) => ({
      id: `dev-${k}`,
      name: r[0],
      avatar: brokenImg
        ? { kind: 'initials' as const, name: r[0] }
        : { kind: 'image' as const, source: pic(`脸-${k}.webp`)!, fallbackName: r[0] },
      isSelf: k === me,
      isAdmin: isAdmin ? k === me : k === 3,
      online: k !== 4,
    }));
    if (!manyDevices) return baseDevs;
    return [
      ...baseDevs,
      ...Array.from({ length: 8 }, (_, k) => ({
        id: `extra-dev-${k}`,
        name: `旁听平板 ${k + 7}`,
        avatar: { kind: 'initials' as const, name: String(k + 7) },
        online: k % 4 !== 0,
      })),
    ];
  }, [sample.R, brokenImg, me, isAdmin, manyDevices]);

  const stories: StoryPickerItem[] = useMemo(
    () =>
      (sample.LIB ?? []).map((entry, idx) => ({
        id: `story-${idx}`,
        title: entry[0],
        playerCount: entry[2],
        cover: brokenImg || !entry[1] ? null : pic(`剧-${entry[1]}.webp`),
        paletteIndex: idx,
      })),
    [sample.LIB, brokenImg],
  );

  const adminName = sample.R[3]?.[0] ?? '酒井艺';
  const adminAvatar = brokenImg
    ? { kind: 'initials' as const, name: adminName }
    : { kind: 'image' as const, source: pic('脸-3.webp')!, fallbackName: adminName };

  return (
    <View style={StyleSheet.absoluteFill}>
      <ReaderView
        section="book"
        frame={{
          onSection: noop as (s: V2Section) => void,
          fresh: ['talk'],
          seat: {
            name: longPhase ? '爱新觉罗·小野可可罗德里格斯' : sample.R[me]?.[0] ?? '小野可可',
            avatar: brokenImg ? null : pic(`脸-${me}.webp`),
            admin: isAdmin,
          },
          onSeat: noop,
          onDevices: () => setDevicesModalOpen(true),
          phase: emptyPhases ? null : { number: phaseIdx + 1, name: sample.PH[phaseIdx] ?? '' },
          onPhase: () => setDrawerOpen(true),
          network: 'online',
          onReconnect: noop,
          onSettings,
        }}
        pages={pages}
        displayTotalPages={sample.R[me]?.[2] ?? 42}
        currentIndex={1}
        onChangeIndex={noop}
        openedPages={3}
        layout="orig"
        onChangeLayout={noop}
        paperTone="orig"
        flipMode="swipe"
        strokesByKey={{}}
        penTool="pen"
        penColor={PEN_COLORS[2]!.color}
        penBarOpen={false}
        fingerWriting={false}
        canUndo={false}
        canRedo={false}
        onTogglePenBar={noop}
        onToggleFingerWriting={noop}
        onChangePenTool={noop}
        onChangePenColor={noop}
        onCommitStroke={noop}
        onEraseAt={noop}
        onUndo={noop}
        onRedo={noop}
        onClearPage={noop}
        tip={tip}
        onDismissTip={() => setTip(null)}
      />

      <PhaseDrawer
        visible={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        phases={phases}
        currentPhaseIndex={phaseIdx}
        mode={mode}
        remainingCheckpoints={2}
        correctionText={`主持人想退回「${sample.PH[Math.max(0, phaseIdx - 1)] ?? '上一环'}」。`}
        onConfirmCorrection={() => {
          setMode('mid');
          setTip('已确认 AI 纠错');
        }}
        onDismissCorrection={() => {
          setMode('mid');
          setTip('已忽略 AI 纠错');
        }}
        isAdmin={isAdmin}
        adminName={adminName}
        adminAvatar={adminAvatar}
        paused={paused}
        devices={devices}
        stories={stories}
        initialTool={initialTool}
        initialConfirm={initialConfirm}
        initialStoryPicker={initialStoryPicker}
        onStartGame={() => {
          setMode('mid');
          setPhaseIdx(0);
          setTip('已开始这一局');
        }}
        onAdvancePhase={() => {
          setPhaseIdx(idx => Math.min(Math.max(0, sample.PH.length - 1), idx + 1));
          setMode('mid');
        }}
        onOverrideCheckpoint={() => {
          setPhaseIdx(idx => Math.min(Math.max(0, sample.PH.length - 1), idx + 1));
          setMode('mid');
        }}
        onTogglePause={() => setPaused(v => !v)}
        onReplay={() => {
          setDrawerOpen(false);
          setTip('触发重播回调');
        }}
        onHostCommand={action => setTip(`已发送指令：${action}`)}
        onRevertPhase={() => {
          setPhaseIdx(idx => Math.max(0, idx - 1));
          setTip('已退回上一环');
        }}
        onRevealTruth={() => setTip('已触发公开真相回调')}
        onSelectStory={id => setTip(`已选择剧本：${id}`)}
        onRestartGame={() => {
          setDrawerOpen(false);
          setTip('已确认重新开始');
        }}
        onEndGame={() => {
          setDrawerOpen(false);
          setTip('已确认结束本局');
        }}
      />

      <DevicesModal
        visible={devicesModalOpen}
        devices={devices}
        onClose={() => setDevicesModalOpen(false)}
      />
    </View>
  );
}

function WaitingDemo({
  sample,
  themePref,
  onChangeThemePref,
  glass,
  onChangeGlass,
}: {
  sample: SampleJson;
  themePref: ThemePrefMode;
  onChangeThemePref: (m: ThemePrefMode) => void;
  glass: GlassPrefMode;
  onChangeGlass: (g: GlassPrefMode) => void;
}) {
  const state = query.get('state') ?? 'waiting';
  const brokenImg = state === 'broken-img';
  const emptyDevices = state === 'empty-devices';
  const manyDevices = state === 'many-devices';
  const longStory = state === 'long-story';

  const mode: WaitingViewMode =
    state === 'ready'
      ? 'ready'
      : state === 'reconnecting'
        ? 'reconnecting'
        : state === 'opened' || longStory || brokenImg
          ? 'opened'
          : 'waiting';

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [layout, setLayout] = useState<ReadingLayoutMode>('orig');
  const [paperTone, setPaperTone] = useState<PaperToneMode>('orig');
  const [flipMode, setFlipMode] = useState<FlipPrefMode>('swipe');
  const [tip, setTip] = useState<string | null>(null);

  const peers: WaitingPeerItem[] = useMemo(() => {
    if (emptyDevices) return [];
    if (manyDevices) {
      return Array.from({ length: 14 }, (_, idx) => ({
        id: `peer-${idx}`,
        label: idx === 0 ? '我的 iPad' : `平板 ${idx + 1}`,
        isSelf: idx === 0,
      }));
    }
    return [
      { id: 'peer-0', label: '我的 iPad', isSelf: true },
      { id: 'peer-1', label: '平板 2' },
      { id: 'peer-2', label: '平板 3' },
      { id: 'peer-3', label: '平板 4' },
    ];
  }, [emptyDevices, manyDevices]);

  const modalDevices: DeviceItem[] = useMemo(() => {
    if (emptyDevices) return [];
    const baseDevs: DeviceItem[] = sample.R.map((r, k) => ({
      id: `wait-dev-${k}`,
      name: r[0],
      avatar: brokenImg
        ? { kind: 'initials' as const, name: r[0] }
        : { kind: 'image' as const, source: pic(`脸-${k}.webp`)!, fallbackName: r[0] },
      isSelf: k === 0,
      isAdmin: k === 0,
      online: true,
    }));
    if (!manyDevices) return baseDevs;
    return [
      ...baseDevs,
      ...Array.from({ length: 8 }, (_, k) => ({
        id: `wait-extra-${k}`,
        name: `平板 ${k + 7}`,
        avatar: { kind: 'initials' as const, name: String(k + 7) },
        online: true,
      })),
    ];
  }, [sample.R, emptyDevices, manyDevices, brokenImg]);

  const readiness = emptyDevices
    ? { role: false, cards: false, handbook: false, truth: false }
    : mode === 'ready'
      ? { role: true, cards: true, handbook: true, truth: true }
      : { role: true, cards: true, handbook: false, truth: false };

  return (
    <WaitingView
      mode={mode}
      hostAddress="192.168.1.20"
      peers={peers}
      deviceCount={emptyDevices ? 0 : modalDevices.length}
      modalDevices={modalDevices}
      readiness={readiness}
      openedStory={{
        title: longStory ? '暴雪夜教学楼走廊尽头隐藏密室档案特别加长测试篇' : sample.title,
        playerCount: longStory ? 12 : sample.R.length,
        cover: brokenImg ? null : pic('剧-深埋.webp'),
        paletteIndex: 0,
      }}
      onChangePc={() => setTip('已触发换电脑回调')}
      onEnterRolePick={() => setTip('已触发去选角回调')}
      onOpenSettings={() => setSettingsOpen(true)}
      settingsModal={{
        visible: settingsOpen,
        layout,
        onChangeLayout: setLayout,
        themeMode: themePref,
        onChangeThemeMode: onChangeThemePref,
        paperTone,
        onChangePaperTone: setPaperTone,
        flipMode,
        onChangeFlipMode: setFlipMode,
        glass,
        onChangeGlass,
        onClose: () => setSettingsOpen(false),
      }}
      adminNotice={state === 'admin-notice'}
      tip={tip}
      onDismissTip={() => setTip(null)}
    />
  );
}

function LobbyDemo({
  sample,
  themePref,
  onChangeThemePref,
  glass,
  onChangeGlass,
}: {
  sample: SampleJson;
  themePref: ThemePrefMode;
  onChangeThemePref: (m: ThemePrefMode) => void;
  glass: GlassPrefMode;
  onChangeGlass: (g: GlassPrefMode) => void;
}) {
  const state = query.get('state') ?? 'browse';
  const brokenImg = state === 'broken-img';
  const longStory = state === 'long-story';
  const manyRoles = state === 'many-roles';
  const empty = state === 'empty';
  const isAdmin = state !== 'non-admin' && query.get('admin') !== '0';

  const [activeIndex, setActiveIndex] = useState(0);
  const [selected, setSelected] = useState(state === 'selected');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [layout, setLayout] = useState<ReadingLayoutMode>('orig');
  const [paperTone, setPaperTone] = useState<PaperToneMode>('orig');
  const [flipMode, setFlipMode] = useState<FlipPrefMode>('swipe');
  const [tip, setTip] = useState<string | null>(null);

  const stories: LobbyStoryItem[] = useMemo(() => {
    if (empty) return [];
    const lib = sample.LIB ?? [];
    return lib.map((item, idx) => {
      const [title, imgKey, playerCount, durationLabel] = item;
      const roleNames = sample.LR?.[String(idx)] ?? [];
      const baseRoles = roleNames.map((name, rIdx) => ({
        id: `r-${idx}-${rIdx}`,
        name,
        intro: idx === 0 ? sample.R[rIdx]?.[1] : undefined,
      }));
      const roles = manyRoles && idx === 0
        ? [
            ...baseRoles,
            ...Array.from({ length: 8 }, (_, k) => ({
              id: `extra-r-${k}`,
              name: `特邀角色 ${k + 7}`,
              intro: '扩展角色简介用于验证多角色换行展示。',
            })),
          ]
        : baseRoles;
      return {
        id: `story-${idx}`,
        title: longStory && idx === 0 ? '暴雪夜教学楼走廊尽头隐藏密室档案特别加长测试篇' : title,
        playerCount,
        durationLabel: durationLabel || undefined,
        cover: brokenImg ? null : imgKey ? pic(`剧-${imgKey}.webp`) : null,
        paletteIndex: idx,
        synopsis: longStory && idx === 0
          ? '这是一段用于测试超长简介的文本，确保在两行截断和不同屏幕宽度下不会溢出、重叠或影响下方分页指示器与按住选定按钮的位置。'
          : sample.LSY?.[String(idx)],
        roles,
      };
    });
  }, [empty, sample.LIB, sample.LR, sample.LSY, sample.R, brokenImg, longStory, manyRoles]);

  const peers: LobbyPeerItem[] = useMemo(
    () =>
      sample.R.map((_, idx) => ({
        id: `lobby-peer-${idx}`,
        label: idx === 0 ? '我的 iPad' : `平板 ${idx + 1}`,
        isSelf: idx === 0,
      })),
    [sample.R],
  );

  const modalDevices: DeviceItem[] = useMemo(
    () =>
      sample.R.map((r, k) => ({
        id: `lobby-dev-${k}`,
        name: r[0],
        avatar: brokenImg
          ? { kind: 'initials' as const, name: r[0] }
          : { kind: 'image' as const, source: pic(`脸-${k}.webp`)!, fallbackName: r[0] },
        isSelf: k === 0,
        isAdmin: k === 0,
        online: true,
      })),
    [sample.R, brokenImg],
  );

  return (
    <LobbyView
      stories={stories}
      activeIndex={activeIndex}
      onChangeIndex={setActiveIndex}
      selected={selected}
      peers={peers}
      isAdmin={isAdmin}
      hostAddress="192.168.1.20"
      deviceCount={modalDevices.length}
      modalDevices={modalDevices}
      onChangePc={() => setTip('已触发换电脑回调')}
      onRefresh={() => setTip('已触发刷新剧本回调')}
      onSelectStory={() => setSelected(true)}
      onOpenSettings={() => setSettingsOpen(true)}
      settingsModal={{
        visible: settingsOpen,
        layout,
        onChangeLayout: setLayout,
        themeMode: themePref,
        onChangeThemeMode: onChangeThemePref,
        paperTone,
        onChangePaperTone: setPaperTone,
        flipMode,
        onChangeFlipMode: setFlipMode,
        glass,
        onChangeGlass,
        onClose: () => setSettingsOpen(false),
      }}
      adminNotice={state === 'admin-notice'}
      tip={tip}
      onDismissTip={() => setTip(null)}
    />
  );
}

function ConnectDemo() {
  const state = query.get('state') ?? 'probing-saved';
  const modeParam = query.get('mode') === 'ip' ? 'ip' : 'code';
  const codeParam = query.get('code') ?? '';

  const statusMap: Record<string, ConnectViewStatus> = {
    'probing-saved': 'probing-saved',
    searching: 'searching',
    'not-found': 'not-found',
    connected: 'connected',
    'invalid-code': 'invalid-code',
    'no-camera': 'no-camera',
    'admin-notice': 'not-found',
    'long-error': 'invalid-code',
  };
  const status: ConnectViewStatus = statusMap[state] ?? 'probing-saved';
  const [inputMode, setInputMode] = useState<ConnectInputMode>(modeParam);
  const [roomCode, setRoomCode] = useState(state === 'invalid-code' ? '8241' : codeParam);
  const [ipSegs, setIpSegs] = useState<[string, string, string, string, string]>(['192', '168', '1', '20', '5388']);
  const [tip, setTip] = useState<string | null>(null);

  return (
    <ConnectView
      status={status}
      inputMode={inputMode}
      onChangeInputMode={setInputMode}
      roomCode={roomCode}
      onChangeRoomCode={setRoomCode}
      ipSegments={ipSegs}
      onChangeIpSegments={setIpSegs}
      connectedAddress="192.168.1.20"
      errorMessage={
        state === 'long-error'
          ? '房间码无效或未连上同一局域网 Wi-Fi，请确认电脑端防火墙已放行并改用 IP 地址手动连接'
          : undefined
      }
      onConnect={() => setTip(inputMode === 'code' ? `尝试房间码 ${roomCode}` : `尝试连接 ${ipSegs.slice(0, 4).join('.')}:${ipSegs[4]}`)}
      onOpenSystemSettings={() => setTip('已触发打开系统设置')}
      adminNotice={state === 'admin-notice'}
      tip={tip}
      onDismissTip={() => setTip(null)}
    />
  );
}

function DownloadDemo({ sample }: { sample: SampleJson }) {
  const state = query.get('state') ?? 'downloading';
  const brokenImg = state === 'broken-img';
  const largeGap = state === 'large-gap';
  const status: DownloadViewStatus =
    state === 'shortage' || largeGap
      ? 'shortage'
      : state === 'disconnected'
        ? 'disconnected'
        : state === 'done'
          ? 'done'
          : 'downloading';

  const pct =
    status === 'done'
      ? 100
      : status === 'shortage'
        ? 61
        : Number(query.get('dl') ?? (state === 'zero' ? 0 : 61));

  const seg = (a: number, b: number) => Math.max(0, Math.min(100, ((pct - a) / (b - a)) * 100));
  const [tip, setTip] = useState<string | null>(null);

  const stacks: DownloadStackItem[] = useMemo(
    () => [
      { key: 'role', label: '角色本', progress: seg(0, 30), image: brokenImg ? null : pic('封-0.webp'), paletteIndex: 0 },
      { key: 'handbook', label: '流程手册', progress: seg(30, 55), image: brokenImg ? null : pic('册-1.webp'), paletteIndex: 1 },
      { key: 'truth', label: '真相复盘', progress: seg(55, 75), image: brokenImg ? null : pic('真-0.webp'), paletteIndex: 2 },
      { key: 'cards', label: '线索卡', progress: seg(75, 100), image: brokenImg ? null : pic('c8-0-f.webp'), paletteIndex: 3 },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pct, brokenImg],
  );

  return (
    <DownloadView
      status={status}
      percent={pct}
      availableMb={largeGap ? 2 : 12}
      requiredMb={largeGap ? 1480 : 49}
      stacks={stacks}
      onRecheck={() => setTip('已触发清理后重新检查')}
      onRetry={() => setTip('已触发重试下载')}
      onEnter={() => setTip(status === 'done' ? '已触发开始阅读' : '已触发先进去玩')}
      adminNotice={state === 'admin-notice'}
      tip={tip}
      onDismissTip={() => setTip(null)}
    />
  );
}
