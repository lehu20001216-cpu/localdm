import * as Haptics from 'expo-haptics';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { AppIcon } from './AppIcon';
import { GlassModal } from './GlassModal';
import { useAppState } from '../data/AppStateContext';
import type { AdminActionContext, PackageSummary, UiControl } from '../data/models';
import { useTheme } from '../theme/ThemeContext';
import { FONT, SHAPE } from '../theme/tokens';
import { getPhaseGroups, getPhaseProgress } from '../utils/phaseGroups';
import { playSfx } from '../utils/sfx';
import Animated, {
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { timing } from '../theme/designEasing';
import { designAnimation } from '../theme/designAnimation';
import { MotionView } from '../theme/cssMotion';
import { designGlowFromRule } from '../theme/designEquivalents';
import { DesignGlowLayer } from './DesignOverlayLayers';
import { useAppReducedMotion } from '../theme/motion';
import { COLORS, alpha as designAlpha, dur } from '../theme/design';
import { APP_COLORS } from '../theme/appColors';

type PhaseTab = 'control' | 'roadmap' | 'vote';
type T7ConfirmKind = 'next' | 'truth' | 'pause';

/**
 * t7s5 裁决：三种二次确认在舞台右上同屏，不放进控场面板。
 * 外观与位置取自 spec `t7s5.json` 的 `div.modeseg.glass`：高 38、padding 3、半径 999、
 * 三个按钮 80/80/91 宽，黄铜指示片 left 3 / 83 / 163；动效是 `common.modeShift`（滑动）
 * 与 `common.colorShift`（文字颜色）。
 */
const T7_MODE_SEG: { kind: T7ConfirmKind; key: 'Advance' | 'Reveal' | 'PauseResume'; label: string; width: number }[] = [
  { kind: 'next', key: 'Advance', label: '推进环节', width: 80 },
  { kind: 'truth', key: 'Reveal', label: '公开真相', width: 80 },
  { kind: 'pause', key: 'PauseResume', label: '暂停 / 继续', width: 91 },
];
const T7_MODE_LEFTS = [3, 83, 163];

/** 分段器文字：颜色随指示片位置过渡（spec 的 button color 250ms）。 */
function ModeSegLabel({
  progress,
  index,
  onColor,
  offColor,
  children,
}: {
  progress: { value: number };
  index: number;
  onColor: string;
  offColor: string;
  children: React.ReactNode;
}) {
  const style = useAnimatedStyle(() => ({
    color: interpolateColor(
      progress.value,
      [index - 0.5, index, index + 0.5],
      [offColor, onColor, offColor],
    ),
  }));
  return <Animated.Text style={[styles.t7ModeLabel, style]}>{children}</Animated.Text>;
}

const ROLE_NUMS = ['壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖', '拾'];

function controlIcon(kind: string): 'next' | 'cards' | 'back' | 'reveal' | 'stop' | 'pause' | 'all' | 'swap' | 'restart' {
  switch (kind) {
    case 'Advance':
    case 'Start':
      return 'next';
    case 'ReleaseMaterials':
      return 'cards';
    case 'RevertPhase':
      return 'back';
    case 'Reveal':
      return 'reveal';
    case 'Complete':
    case 'end':
      return 'stop';
    case 'PauseResume':
      return 'pause';
    case 'swap':
      return 'swap';
    case 'restart':
      return 'restart';
    default:
      return 'all';
  }
}

function RoadmapRing({
  progress,
  brass,
  track,
  panelBg,
}: {
  progress: number;
  brass: string;
  track: string;
  panelBg: string;
}) {
  const pct = Math.max(0, Math.min(100, Math.round(progress)));
  const deg = Math.round((pct / 100) * 360);
  if (Platform?.OS === 'web') {
    return (
      <View
        style={[
          styles.tlRingBox,
          ({
            backgroundImage: `conic-gradient(${brass} 0deg ${deg}deg, ${track} ${deg}deg 360deg)`,
          } as unknown as Record<string, unknown>),
        ]}
      >
        <View style={[styles.tlRingHole, { backgroundColor: panelBg }]}>
          <Text style={[styles.tlRingText, { color: brass }]}>{pct}%</Text>
        </View>
      </View>
    );
  }
  const rightDeg = Math.min(180, deg);
  const leftDeg = Math.max(0, deg - 180);
  return (
    <View style={[styles.tlRingBox, { backgroundColor: 'transparent', borderWidth: 2.5, borderColor: track }]}>
      <View style={[styles.tlHalfClip, { right: 0 }]}>
        <View
          style={[
            styles.tlHalfCircle,
            {
              left: -24,
              borderColor: brass,
              transform: [{ rotate: `${-135 + rightDeg}deg` }],
            },
          ]}
        />
      </View>
      {leftDeg > 0 ? (
        <View style={[styles.tlHalfClip, { left: 0 }]}>
          <View
            style={[
              styles.tlHalfCircle,
              {
                left: 0,
                borderColor: brass,
                transform: [{ rotate: `${45 + leftDeg}deg` }],
              },
            ]}
          />
        </View>
      ) : null}
      <Text style={[styles.tlRingText, { color: brass }]}>{pct}%</Text>
    </View>
  );
}

interface AdminActionItem {
  key: string;
  label: string;
  primary?: boolean;
  warn?: boolean;
  detail?: string;
  enabled: boolean;
  confirmTitle: string;
  confirmDesc: string;
  confirmActionText: string;
  onConfirm: () => Promise<{ ok: boolean; message: string }>;
}

export function PhaseSheet({
  visible,
  onClose,
  onVoteCastAnim,
  onOpenDevices,
}: {
  visible: boolean;
  onClose: () => void;
  onVoteCastAnim?: (ord: string) => void;
  onOpenDevices?: () => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const { height } = useWindowDimensions();
  const ui = app.ui;

  const [selectedTab, setSelectedTab] = useState<PhaseTab | null>(null);
  const scrollView = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const scrollOffsets = useRef<Partial<Record<PhaseTab, number>>>({});
  const roadmapItemOffsets = useRef<Record<number, number>>({});
  const roadmapItemHeights = useRef<Record<number, number>>({});
  const roadmapViewHeight = useRef(0);
  const [selectedVote, setSelectedVote] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<AdminActionItem | null>(null);
  const [packages, setPackages] = useState<PackageSummary[] | null>(null);
  const [packageContext, setPackageContext] = useState<AdminActionContext | null>(null);
  const adminContext = app.adminActionContext();

  const [holdKey, setHoldKey] = useState<string | null>(null);
  const [holdProg, setHoldProg] = useState(0);
  const holdRaf = useRef<number | null>(null);
  const [dealProg, setDealProg] = useState<number | null>(null);
  const [dealtDone, setDealtDone] = useState(false);
  const dealRaf = useRef<number | null>(null);
  const [inlineLitKey, setInlineLitKey] = useState<string | null>(null);
  const [t7Mode, setT7Mode] = useState<T7ConfirmKind | null>(null);
  const [t7Target, setT7Target] = useState<AdminActionItem | null>(null);
  const [t7NextDone, setT7NextDone] = useState(false);
  const [t7TruthDone, setT7TruthDone] = useState(false);
  const [t7Paused, setT7Paused] = useState(false);
  const [t7Error, setT7Error] = useState<string | null>(null);
  const [auxExpanded, setAuxExpanded] = useState(false);
  const [dangerExpanded, setDangerExpanded] = useState(false);

  const vote = ui.voteProgress;
  const tab = selectedTab && (selectedTab !== 'control' || app.isAdmin) && (selectedTab !== 'vote' || Boolean(vote))
    ? selectedTab
    : app.isAdmin
      ? 'control'
      : vote
        ? 'vote'
        : 'roadmap';
  const tabs: { key: PhaseTab; label: string }[] = [
    ...(app.isAdmin ? [{ key: 'control' as const, label: '控场' }] : []),
    { key: 'roadmap', label: '全剧路线图' },
    ...(vote ? [{ key: 'vote' as const, label: '匿名投票' }] : []),
  ];
  const groups = getPhaseGroups(ui.phases);
  const railGroups = groups.length || ui.phaseCount <= 0
    ? groups
    : [{ label: '全剧', start: 0, end: ui.phaseCount }];
  const phasePosition = ui.phases.findIndex((phase) => phase.status === 'Current');
  const currentPhaseIndex = phasePosition === -1 ? ui.phaseIndex - 1 : phasePosition;
  const currentGroup = groups.find(({ start, end }) => currentPhaseIndex >= start && currentPhaseIndex < end);
  const nextPhase = currentPhaseIndex >= 0 ? ui.phases[currentPhaseIndex + 1] : undefined;
  const progress = Math.round(100 * getPhaseProgress(ui.phaseIndex, ui.phaseCount));
  const isDark = palette.isDark !== false;
  const lineCol = palette.line ?? designAlpha(COLORS.night.ink, 0.14);
  const inkFaintCol = palette.inkFaint ?? (isDark ? designAlpha(APP_COLORS.white, 0.06) : designAlpha(APP_COLORS.tint1A1817, 0.06));
  const panelCol = palette.panel ?? APP_COLORS.tint231015;
  const currentTint = isDark ? designAlpha(APP_COLORS.tintDFC18A, 0.12) : designAlpha(APP_COLORS.tint8F2E37, 0.09);
  const railColor = isDark ? designAlpha(APP_COLORS.white, 0.14) : designAlpha(APP_COLORS.tint1A1817, 0.15);

  const clearHold = (animateBack = false) => {
    if (holdRaf.current !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(holdRaf.current);
      holdRaf.current = null;
    }
    if (!animateBack || holdProg <= 0.02 || typeof requestAnimationFrame === 'undefined') {
      setHoldKey(null);
      setHoldProg(0);
      return;
    }
    const startVal = holdProg;
    const t0 = Date.now();
    const tickBack = () => {
      const t = Math.min(1, (Date.now() - t0) / dur('common.holdDecay'));
      const next = startVal * (1 - t);
      setHoldProg(next);
      if (t >= 1) {
        holdRaf.current = null;
        setHoldKey(null);
        setHoldProg(0);
        return;
      }
      holdRaf.current = requestAnimationFrame(tickBack);
    };
    holdRaf.current = requestAnimationFrame(tickBack);
  };

  const beginHold = (key: string, durationMs: number, onComplete: () => void) => {
    if (holdRaf.current !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(holdRaf.current);
    }
    setHoldKey(key);
    setHoldProg(0);
    playSfx('down');
    const t0 = Date.now();
    const tick = () => {
      const p = Math.min(1, (Date.now() - t0) / durationMs);
      setHoldProg(p);
      if (p >= 1) {
        holdRaf.current = null;
        setHoldKey(null);
        setHoldProg(0);
        playSfx('done');
        onComplete();
        return;
      }
      if (typeof requestAnimationFrame !== 'undefined') {
        holdRaf.current = requestAnimationFrame(tick);
      }
    };
    if (typeof requestAnimationFrame !== 'undefined') {
      holdRaf.current = requestAnimationFrame(tick);
    } else {
      onComplete();
    }
  };

  useEffect(() => {
    return () => {
      if (holdRaf.current !== null && typeof cancelAnimationFrame !== 'undefined') {
        cancelAnimationFrame(holdRaf.current);
      }
      if (dealRaf.current !== null && typeof cancelAnimationFrame !== 'undefined') {
        cancelAnimationFrame(dealRaf.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!visible) {
      setSelectedTab(null);
      setAuxExpanded(false);
      setDangerExpanded(false);
      setT7Error(null);
    }
  }, [visible]);

  useEffect(() => {
    if (!visible || tab !== 'roadmap' || railGroups.length > 1) return;
    const delay = 260;
    const timer = setTimeout(() => {
      const y = roadmapItemOffsets.current[currentPhaseIndex];
      // 设计稿驱动脚本：`target = cur.offsetTop - (view.clientHeight - cur.offsetHeight) / 2`
      // （frags/t7.html L700 附近），即把当前环居中；原来写死 `y - 131` 会差十几像素。
      const itemH = roadmapItemHeights.current[currentPhaseIndex] ?? 0;
      const viewH = roadmapViewHeight.current || height;
      if (typeof y === 'number' && y > 0) {
        scrollView.current?.scrollTo({
          y: Math.max(0, y - Math.max(0, (viewH - itemH) / 2)),
          animated: true,
        });
      }
    }, delay);
    return () => clearTimeout(timer);
  }, [visible, tab, currentPhaseIndex, railGroups.length, height]);

  useEffect(() => {
    scrollOffsets.current = {};
  }, [ui.sessionId, ui.contentGeneration]);

  useEffect(() => {
    setSelectedVote(null);
  }, [ui.sessionId, ui.contentGeneration, ui.phaseId, ui.voteRoundId]);

  const findCtl = (kind: string): UiControl | undefined =>
    ui.controls.find((c) => c.kind === kind);

  const buildFlowItem = (
    kind: string,
    defaultLabel: string,
    opts?: { primary?: boolean; detail?: string; confirmDesc?: string },
  ): AdminActionItem => {
    const ctl = findCtl(kind);
    const label = kind === 'Advance' && nextPhase
      ? `进入下一环 · ${nextPhase.title}`
      : ctl?.label || defaultLabel;
    const captured = {
      sessionId: ui.sessionId,
      contentGeneration: ui.contentGeneration,
      phaseId: ui.phaseId,
      expectedRevision: ui.revision,
    };
    return {
      key: kind,
      label,
      primary: opts?.primary,
      detail: opts?.detail,
      enabled: ctl ? ctl.enabled : false,
      confirmTitle: `${label}？`,
      confirmDesc:
        opts?.confirmDesc ?? `确认执行「${label}」？所有平板会同步更新当前状态。`,
      confirmActionText: '确认',
      onConfirm: () => app.executeFlow(kind, captured),
    };
  };

  const adminSections: { id: 'primary' | 'aux' | 'danger'; title: string | null; collapsible?: boolean; warn?: boolean; items: AdminActionItem[] }[] = app.isAdmin
    ? [{ id: 'primary', title: null, items: [
        // 真相公开后没有「进入下一环」，主位换成「进入复盘」，不让人去折叠的高危区里找。
        findCtl('Complete')?.visible
          ? buildFlowItem('Complete', '进入复盘', { primary: true, detail: '按住进入', confirmDesc: '确认结束推进并进入复盘？' })
          : buildFlowItem('Advance', '进入下一环', {
              primary: true,
              detail: '同步全桌',
              confirmDesc: '进入下一环节后，所有平板会同时切换过去。',
            }),
        ...(findCtl('Start')?.visible ? [buildFlowItem('Start', '开始这一局', {
          primary: true,
          confirmDesc: '确认所有玩家已准备好，开始这一局。',
        })] : []),
        buildFlowItem('ReleaseMaterials', '发材料', {
          primary: true,
          detail: `${dealtDone ? 0 : ui.pendingMaterialCount} 份待发`,
          confirmDesc: '将本环节待发材料与线索卡发放给全体平板。',
        }),
        buildFlowItem('PauseResume', '暂停 / 继续', {
          detail: t7Paused ? '已暂停 · 继续' : '全桌暂停',
          confirmDesc: '确认切换本局暂停/继续状态？',
        }),
        {
          // 设计稿 t7s2 的第 7 行就是「管理员授权 · N 台设备」这一行（frags/t7.html L305–L309），
          // 点开就是设备弹层 t7s3；逐台授权/撤销在那一层里做，面板不再按设备铺行。
          key: 'Devices',
          label: '管理员授权',
          detail: `${(app.catalog.devices ?? []).filter((d) => d.online !== false).length} 台设备`,
          enabled: app.isAdmin,
          confirmTitle: '管理员授权',
          confirmDesc: '在设备列表里授予或撤销控场权限。',
          confirmActionText: '打开',
          onConfirm: async () => ({ ok: true, message: '' }),
        },
      ] }, { id: 'aux', title: '主持快捷指令', collapsible: true, items:
            ([
              ['opening', '开场白'],
              ['ask-status', '问进度'],
              ['ask-rules', '问规则'],
              ['replay', '重播上一句'],
              ['confirm-correction', '确认 AI 纠错'],
              ['dismiss-correction', '忽略 AI 纠错'],
            ] as const).map(([action, label]): AdminActionItem => ({
              key: action,
              label,
              enabled: app.api != null && app.online && ({
                opening: ui.hostActions?.opening,
                'ask-status': ui.hostActions?.askStatus,
                'ask-rules': ui.hostActions?.askRules,
                replay: ui.hostActions?.replay,
                'confirm-correction': ui.hostActions?.confirmCorrection,
                'dismiss-correction': ui.hostActions?.dismissCorrection,
              }[action] === true),
              confirmTitle: label + '？',
              confirmDesc: action === 'confirm-correction' || action === 'dismiss-correction'
                ? ui.hostActions?.correctionText ?? '当前没有待确认的提议。'
                : '由电脑主持台执行此操作。',
              confirmActionText: '确认',
              onConfirm: () => app.adminAction(action, undefined, adminContext),
            })),
          }, { id: 'danger', title: '终局与高危操作', collapsible: true, warn: true, items: [
            buildFlowItem('RevertPhase', '退回上一环节', {
              detail: '按住退回',
              confirmDesc: `确认退回到上一环节「${ui.previousPhaseTitle ?? '上一环'}」？`,
            }),
            buildFlowItem('Reveal', '公开真相', {
              detail: '按住公开',
              confirmDesc: '确认公开全部真相？全桌将立即看到结局与复盘页。',
            }),
            ...(findCtl('Complete')?.visible ? [] : [buildFlowItem('Complete', '结束推进 · 复盘', {
              detail: '按住结束',
              confirmDesc: '确认结束推进并进入复盘？',
            })]),
            {
              key: 'end',
              label: '结束本局，回到大厅',
              warn: true,
              enabled: app.api != null,
              confirmTitle: '结束本局？',
              confirmDesc: '本局归档后清除当前进度，所有平板返回大厅。管理员身份保留。',
              confirmActionText: '结束本局',
              onConfirm: () => app.adminAction('end', undefined, adminContext),
            },
            {
              key: 'restart',
              label: '重新开始',
              warn: true,
              enabled: app.api != null,
              confirmTitle: '重新开始本局？',
              confirmDesc: '操作后所有平板需要重新认领角色，管理员权限会保留在当前平板。',
              confirmActionText: '重新开始',
              onConfirm: () => app.adminAction('restart', undefined, adminContext),
            },
            {
              key: 'swap',
              label: '切换剧本',
              warn: true,
              enabled: app.api != null,
              confirmTitle: '切换剧本？',
              confirmDesc: '选择新剧本后将重开本局，所有平板需要重新认领角色。',
              confirmActionText: '选择剧本',
              onConfirm: async () => {
                const list = await app.fetchPackages();
                setPackageContext(adminContext);
                setPackages(list);
                return { ok: true, message: '' };
              },
            },
          ] }]
    : [];

  const handleSubmitVote = async (overrideTarget?: string) => {
    const choice = overrideTarget ?? selectedVote;
    if (!vote?.canVote || !choice || submitting || app.hasVotedThisPhase) return;
    setSubmitting(true);
    const res = await app.submitVote(choice);
    setSubmitting(false);
    if (res.ok && Platform.OS !== 'web') {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
    setFeedback(res.message);
    if (res.ok && overrideTarget === undefined) {
      const idx = app.catalog.roles.findIndex((r) => r.roleId === choice || r.displayName === choice);
      onVoteCastAnim?.(ROLE_NUMS[idx >= 0 ? idx : 1] ?? '贰');
    }
  };

  const triggerInlineDeal = (item: AdminActionItem) => {
    if (dealProg !== null || dealtDone || submitting) return;
    const finishDeal = async () => {
      setSubmitting(true);
      const res = await item.onConfirm();
      setSubmitting(false);
      if (res.ok) {
        setDealtDone(true);
        playSfx('done');
      } else if (res.message) {
        setFeedback(res.message);
      }
    };
    setDealProg(0);
    const t0 = Date.now();
    const tick = () => {
      const p = Math.min(1, (Date.now() - t0) / 950);
      setDealProg(p);
      if (p >= 1) {
        dealRaf.current = null;
        setDealProg(null);
        void finishDeal();
        return;
      }
      if (typeof requestAnimationFrame !== 'undefined') {
        dealRaf.current = requestAnimationFrame(tick);
      }
    };
    if (typeof requestAnimationFrame !== 'undefined') {
      dealRaf.current = requestAnimationFrame(tick);
    } else {
      void finishDeal();
    }
  };

  const runConfirmedAdmin = async () => {
    if (!pendingConfirm || submitting) return;
    const item = pendingConfirm;
    setPendingConfirm(null);
    setSubmitting(true);
    const res = await item.onConfirm();
    setSubmitting(false);
    if (res.message) setFeedback(res.message);
    if (res.ok && item.key !== 'swap') {
      onClose();
    }
  };

  const handleSelectPackage = async (pkg: PackageSummary) => {
    setPackages(null);
    setSubmitting(true);
    if (!packageContext) { setSubmitting(false); return; }
    const res = await app.adminAction('open', pkg.id, packageContext);
    setSubmitting(false);
    if (res.message) setFeedback(res.message);
    if (res.ok) onClose();
  };

  const isCompactSingleGroup = railGroups.length <= 1;
  const compactRoadmapGroup = isCompactSingleGroup ? groups[0] : undefined;
  const isT7Confirm = t7Mode !== null;
  // 设计稿用 top/bottom 夹出定高面板：`#t7s2 .sheet{top:96px;bottom:24px}`（frags/t7.html L69）、
  // `#t7s4 .sheet{top:272px;bottom:28px}`。t7s1 不钉高，高度由内容自然得出（与母本一致）。
  const pinnedSheetHeight =
    isCompactSingleGroup && tab === 'control'
      ? height - 96 - 24
      : isCompactSingleGroup && tab === 'roadmap'
        ? height - 272 - 28
        : undefined;

  const prefersReducedMotion = useAppReducedMotion();
  const roadmapPulse = designGlowFromRule('t7pulse', 0.24, { reducedMotion: prefersReducedMotion });

  // t7s5：右上三态分段器（指示片位置/宽度与文字色调随激活项过渡）
  const t7ModeIndex = t7Mode === 'truth' ? 1 : t7Mode === 'pause' ? 2 : 0;
  const t7ModeProgress = useSharedValue(0);
  useEffect(() => {
    t7ModeProgress.value = withTiming(t7ModeIndex, timing('common.modeShift'));
  }, [t7ModeIndex, t7ModeProgress]);
  const t7ColorShift = useSharedValue(0);
  useEffect(() => {
    t7ColorShift.value = withTiming(t7ModeIndex, timing('common.colorShift'));
  }, [t7ColorShift, t7ModeIndex]);
  const t7ModePillStyle = useAnimatedStyle(() => ({
    left: interpolate(t7ModeProgress.value, [0, 1, 2], T7_MODE_LEFTS),
    width: interpolate(t7ModeProgress.value, [0, 1, 2], T7_MODE_SEG.map((seg) => seg.width)),
  }));
  // 设计稿 `#t7s5 .pane.on` 的入口动效就是 @keyframes `t7fade`
  // （.32s cubic-bezier(.2,.8,.2,1)：translateY 6→0、scale .98→1、透明度 0→1）。
  // 换页时重新取一次关键帧规则（css.keyframes 生成新名字）才会重播。
  const t7PaneFade = useMemo(
    () =>
      isT7Confirm
        ? designAnimation('t7fade', '#t7s5 .pane.on', { reducedMotion: prefersReducedMotion })
        : null,
    [t7Mode, isT7Confirm, prefersReducedMotion],
  );
  const t7PaneStyle = t7PaneFade;
  const t7ModeItems = T7_MODE_SEG.map((seg) => ({
    ...seg,
    item:
      adminSections
        .flatMap((section) => section.items)
        .find((entry) => entry.key === seg.key) ?? null,
  }));
  const openT7Mode = (item: AdminActionItem | null, kind: T7ConfirmKind) => {
    if (!item || !item.enabled || submitting) return;
    playSfx('tap');
    setT7Target(item);
    setT7NextDone(false);
    setT7TruthDone(false);
    setT7Error(null);
    setT7Mode(kind);
  };

  return (
    <>
      {/* 设计稿 t7s5（三种二次确认）在舞台右上有分段器；t7s2 控场面板原稿没有它，
          那三个动作在面板列表里各占一行（frags/t7.html L273–L309）。所以这里只随确认面板出现。 */}
      {visible && app.isAdmin && isT7Confirm ? (
        <View style={styles.t7ModeSegWrap} pointerEvents="box-none">
          <View
            testID="t7-mode-seg"
            style={[
              styles.t7ModeSeg,
              { backgroundColor: palette.glassFillTop, borderColor: palette.glassBorder },
            ]}
          >
            <Animated.View
              pointerEvents="none"
              style={[styles.t7ModePill, { backgroundColor: palette.brass }, t7ModePillStyle]}
            />
            {t7ModeItems.map((seg, index) => (
              <Pressable
                key={seg.kind}
                testID={`phase-ctrl-${seg.key}`}
                accessibilityRole="button"
                accessibilityLabel={seg.label}
                accessibilityState={{ selected: t7ModeIndex === index, disabled: !seg.item?.enabled || submitting }}
                hitSlop={{ top: 8, bottom: 8, left: 2, right: 2 }}
                disabled={!seg.item?.enabled || submitting}
                onPress={() => openT7Mode(seg.item, seg.kind)}
                style={[styles.t7ModeBtn, { width: seg.width }]}
              >
                <ModeSegLabel
                  progress={t7ColorShift}
                  index={index}
                  onColor={palette.on}
                  offColor={palette.ink2}
                >
                  {seg.label}
                </ModeSegLabel>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
      <GlassModal
        visible={visible}
        onClose={onClose}
        variant="sheet"
        sheetMaxWidth={tab === 'control' ? 700 : 680}
        sheetBottom={isCompactSingleGroup ? (tab === 'control' ? 24 : 28) : 48}
        // 设计稿 `#t7s2 .sheet{top:96px;bottom:24px;width:700px}`：控场面板是定高，
        // 多出来的条目在列表里滚动，不把面板抽高。
        sheetHeight={pinnedSheetHeight}
        blurDim={false}
        hideHandle={isCompactSingleGroup}
        sheetRoundAll={isCompactSingleGroup}
        sheetStyle={
          isT7Confirm
            ? Platform?.OS === 'web'
              ? ({ filter: 'blur(5px)', opacity: 0.315, pointerEvents: 'none' } as unknown as Record<string, unknown>)
              : { opacity: 0.315 }
            : null
        }
      >
        <View style={pinnedSheetHeight ? styles.sheetFill : undefined}>
        <View style={styles.heading}>
          <Text style={[styles.title, { color: palette.ink }]}>{ui.phaseTitle}</Text>
          <Text style={[styles.progressText, { color: palette.ink3 }]}>
            {ui.phaseIndex}/{ui.phaseCount} · {progress}%
          </Text>
        </View>
        {!isCompactSingleGroup && ui.releasedMaterialCount > 0 ? (
          <Text style={[styles.lead, { color: palette.ink3 }]}>
            已发材料 {ui.releasedMaterialCount} 份
          </Text>
        ) : null}

        <View
          accessibilityRole="progressbar"
          accessibilityLabel="全剧进度"
          accessibilityValue={{ min: 0, max: 100, now: progress }}
          style={[styles.rail, isCompactSingleGroup ? { marginTop: 12, marginBottom: 16 } : null]}
        >
          {railGroups.map(({ label, start, end }) => {
            const count = end - start;
            const elapsed = Math.max(0, Math.min(count, currentPhaseIndex + 1 - start));
            const active = currentPhaseIndex >= start && currentPhaseIndex < end;
            return (
              <View key={start} style={{ flex: Math.max(count, 3) }}>
                {railGroups.length > 1 ? (
                  <View style={styles.railLabel}>
                    <Text
                      style={[styles.railTitle, { color: active ? palette.ink : palette.ink3 }]}
                      numberOfLines={1}
                    >
                      {label}
                    </Text>
                    <Text style={[styles.railCount, { color: active ? palette.brass : palette.ink3 }]}>
                      {active ? `${elapsed}/${count}` : count}
                    </Text>
                  </View>
                ) : null}
                <View testID="phase-rail" style={[styles.railTrack, { backgroundColor: railColor }]}>
                  <View
                    style={[
                      styles.railFill,
                      { width: `${(elapsed / count) * 100}%`, backgroundColor: palette.brass },
                    ]}
                  />
                </View>
              </View>
            );
          })}
        </View>

        <View
            accessibilityRole="tablist"
            style={[
              styles.tabsSeg,
              {
                backgroundColor: inkFaintCol,
              },
              // 设计稿 `#t7s2 .sheet`/`#t7s4 .sheet` 是 flex column，`.tseg` 作为子项被拉满整行（L69）；
              // t7s1 的 sheet 不是 flex，`.tseg` 保持 inline 宽。
              tab === 'vote' ? null : styles.tabsSegFull,
            ]}
          >
            {tabs.map(({ key, label }) => {
              const on = tab === key;
              return (
                <Pressable
                  key={key}
                  testID={`phase-tab-${key}`}
                  accessibilityRole="tab"
                  accessibilityLabel={label}
                  accessibilityState={{ selected: on }}
                  hitSlop={{ top: 8, bottom: 8, left: 2, right: 2 }}
                  onPress={() => {
                    playSfx('tap');
                    setSelectedTab(key);
                  }}
                  style={[
                    styles.tabPill,
                    on
                      ? {
                          backgroundColor: panelCol,
                          shadowColor: APP_COLORS.black,
                          shadowOpacity: 0.25,
                          shadowRadius: 6,
                          shadowOffset: { width: 0, height: 2 },
                        }
                      : null,
                  ]}
                >
                  <Text style={[styles.tabLabel, { color: on ? palette.ink : palette.ink2, fontWeight: on ? '600' : '400' }]}>
                    {label}
                  </Text>
                  {key === 'vote' && vote?.canVote && !app.hasVotedThisPhase ? (
                    <View style={[styles.dot, { backgroundColor: palette.brass }]} />
                  ) : null}
                </Pressable>
              );
            })}
          </View>

        {tab === 'roadmap' && compactRoadmapGroup ? (
          // 设计稿里 `.tl-cap` 在 `.tl-view` 外面，列表滚动时它不动（frags/t7.html L387–L388）。
          <Text style={[styles.tlCap, { color: palette.ink3 }]}>
            {compactRoadmapGroup.label} · {compactRoadmapGroup.end - compactRoadmapGroup.start} 环
          </Text>
        ) : null}
        <ScrollView
          key={tab}
          ref={scrollView}
          showsVerticalScrollIndicator={false}
          onLayout={(event) => {
            roadmapViewHeight.current = event.nativeEvent.layout.height;
          }}
          style={[
            {
              maxHeight: Math.min(
                tab === 'control' ? 420 : tab === 'roadmap' ? (isCompactSingleGroup ? 360 : 304) : 440,
                height * 0.66,
              ),
              // 设计稿控场面板的 alist 就是 7×54 + 6×7 = 420（frags/t7.html L273–L310），
              // 更多的分组（主持快捷指令 / 危险操作）在同一个列表里往下滚。
              ...(tab === 'control' ? { height: 420 } : null),
              // 设计稿 `#t7s4 .tl-view{flex:1}`：路线图列表占满面板剩下的一切高度。
              ...(tab === 'roadmap' ? { flex: 1 } : null),
            },
            tab === 'roadmap' && isCompactSingleGroup && Platform?.OS === 'web'
              ? ({
                  WebkitMaskImage: `linear-gradient(180deg, transparent 0%, ${APP_COLORS.black} 7%, ${APP_COLORS.black} 91%, transparent 100%)`,
                  maskImage: `linear-gradient(180deg, transparent 0%, ${APP_COLORS.black} 7%, ${APP_COLORS.black} 91%, transparent 100%)`,
                } as unknown as Record<string, unknown>)
              : null,
          ]}
          scrollEventThrottle={16}
          onScroll={(event) => {
            scrollOffsets.current[tab] = event.nativeEvent.contentOffset.y;
          }}
          onContentSizeChange={() => {
            const y = scrollOffsets.current[tab];
            if (y && y > 0) scrollView.current?.scrollTo({ y, animated: false });
          }}
        >
          {ui.hint ? <Text style={[styles.hint, { color: palette.ink2 }]}>{ui.hint}</Text> : null}
          {tab === 'control' && adminSections.map(({ id, title, collapsible, warn, items }, sIdx) => {
            if (items.length === 0) return null;
            const expanded = !collapsible || (id === 'aux' ? auxExpanded : dangerExpanded);
            const heroItems = id === 'primary' ? items.filter((item) => item.primary) : [];
            const listItems = id === 'primary' ? items.filter((item) => !item.primary) : items;
            const renderControlCard = (item: AdminActionItem, compactHero = false) => {
              const isWarn =
                item.warn ||
                item.key === 'RevertPhase' ||
                item.key === 'Reveal' ||
                (item.key === 'Complete' && !item.primary);
              const color = isWarn ? palette.warn : palette.ink;
              const isHoldRow = item.key === 'RevertPhase' || item.key === 'Complete';
              const holdingThis = holdKey === item.key;
              const isDealRow = item.key === 'ReleaseMaterials';
              const isPauseRow = item.key === 'PauseResume';
              const isNextRow = item.key === 'Advance';
              const isLit = inlineLitKey === item.key || (isPauseRow && t7Paused);
              const displayLabel = isPauseRow && t7Paused ? '继续本局' : item.label;
              const displayDetail =
                isPauseRow && t7Paused
                  ? '点击继续'
                  : isNextRow && inlineLitKey === 'Advance'
                    ? '已切换'
                    : holdKey === 'RevertPhase' && holdProg >= 0.99
                      ? '已退回'
                      : item.detail;

              return (
                <Pressable
                  key={item.key}
                  testID={`phase-ctrl-${item.key}`}
                  accessibilityRole="button"
                  accessibilityLabel={displayDetail ? `${displayLabel}，${displayDetail}` : displayLabel}
                  accessibilityState={{ disabled: !item.enabled || submitting, selected: isLit }}
                  disabled={!item.enabled || submitting}
                  onPress={() => {
                    if (isHoldRow) return;
                    if (item.key === 'Devices') {
                      playSfx('tap');
                      onOpenDevices?.();
                      return;
                    }
                    if (isDealRow) {
                      triggerInlineDeal(item);
                      return;
                    }
                    if (isNextRow || item.key === 'Reveal' || isPauseRow) {
                      playSfx('tap');
                      setT7Target(item);
                      setT7NextDone(false);
                      setT7TruthDone(false);
                      setT7Error(null);
                      setT7Mode(
                        isNextRow ? 'next' : item.key === 'Reveal' ? 'truth' : 'pause',
                      );
                      return;
                    }
                    if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    setPendingConfirm(item);
                  }}
                  onPressIn={
                    isHoldRow
                      ? () =>
                          beginHold(item.key, dur('t7s2.holdRevert'), () => {
                            void (async () => {
                              setSubmitting(true);
                              const res = await item.onConfirm();
                              setSubmitting(false);
                              if (res.ok) {
                                setInlineLitKey(item.key);
                              } else if (res.message) {
                                setFeedback(res.message);
                              }
                            })();
                          })
                      : undefined
                  }
                  onPressOut={isHoldRow ? () => clearHold(true) : undefined}
                  style={[
                    compactHero ? styles.actionHeroCard : styles.actionCard,
                    {
                      borderColor: isLit
                        ? `${palette.brass}8C`
                        : compactHero
                          ? `${palette.brass}4D`
                          : lineCol,
                      backgroundColor: isLit
                        ? `${palette.brass}1A`
                        : compactHero
                          ? `${palette.brass}12`
                          : inkFaintCol,
                      opacity: item.enabled && !submitting ? 1 : 0.42,
                    },
                  ]}
                >
                  {isHoldRow && holdingThis ? (
                    <View
                      pointerEvents="none"
                      style={[
                        styles.inlineFillBg,
                        {
                          width: `${Math.round(holdProg * 100)}%`,
                          backgroundColor: `${palette.warn}42`,
                        },
                      ]}
                    />
                  ) : null}
                  <View style={[styles.actionIconBox, { backgroundColor: inkFaintCol }]}>
                    <AppIcon name={controlIcon(item.key)} size={16} color={isWarn ? palette.warn : compactHero ? palette.brass : palette.ink2} />
                  </View>
                  <View style={compactHero ? styles.actionHeroTextWrap : styles.actionLabelWrap}>
                    <Text style={[styles.actionLabel, { color, fontWeight: item.primary ? '500' : '400' }]} numberOfLines={1}>
                      {displayLabel}
                    </Text>
                    {compactHero && displayDetail ? (
                      <View style={styles.actionMetaRow}>
                        {item.key === 'ReleaseMaterials' ? (
                          <View
                            style={[
                              styles.dot,
                              {
                                backgroundColor:
                                  dealtDone || ui.pendingMaterialCount === 0
                                    ? palette.ink3
                                    : palette.brass,
                                opacity: dealtDone || ui.pendingMaterialCount === 0 ? 0.45 : 1,
                              },
                            ]}
                          />
                        ) : null}
                        <Text
                          style={[
                            styles.actionDetail,
                            { color: isWarn ? `${palette.warn}C8` : palette.ink3 },
                          ]}
                        >
                          {displayDetail}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  {!compactHero && displayDetail ? (
                    <View style={styles.actionMetaRow}>
                      {item.key === 'ReleaseMaterials' ? (
                        <View
                          style={[
                            styles.dot,
                            {
                              backgroundColor:
                                dealtDone || ui.pendingMaterialCount === 0
                                  ? palette.ink3
                                  : palette.brass,
                              opacity: dealtDone || ui.pendingMaterialCount === 0 ? 0.45 : 1,
                            },
                          ]}
                        />
                      ) : null}
                      <Text
                        style={[
                          styles.actionDetail,
                          { color: isWarn ? `${palette.warn}C8` : palette.ink3 },
                        ]}
                      >
                        {displayDetail}
                      </Text>
                    </View>
                  ) : null}
                  {isDealRow && dealProg !== null ? (
                    <View
                      pointerEvents="none"
                      style={[
                        styles.dealProgLine,
                        { width: `${Math.round(dealProg * 100)}%`, backgroundColor: palette.brass },
                      ]}
                    />
                  ) : null}
                </Pressable>
              );
            };
            return (
              <View
                key={id}
                style={[
                  styles.actionGroup,
                  { paddingTop: sIdx === 0 ? 0 : 10 },
                ]}
              >
                {title ? (
                  collapsible ? (
                    <Pressable
                      testID={`phase-section-toggle-${id}`}
                      accessibilityRole="button"
                      accessibilityState={{ expanded }}
                      onPress={() => {
                        playSfx('tap');
                        if (id === 'aux') setAuxExpanded((v) => !v);
                        else setDangerExpanded((v) => !v);
                      }}
                      style={[
                        styles.sectionToggleRow,
                        {
                          borderColor: warn ? `${palette.warn}38` : lineCol,
                          backgroundColor: warn ? `${palette.warn}0D` : inkFaintCol,
                        },
                      ]}
                    >
                      <Text style={[styles.groupTitleInline, { color: warn ? palette.warn : palette.ink2 }]}>
                        {title}
                      </Text>
                      <Text style={[styles.sectionToggleMeta, { color: palette.ink3 }]}>
                        {items.length} 项 · {expanded ? '收起' : '展开'}
                      </Text>
                    </Pressable>
                  ) : (
                    <Text style={[styles.groupTitle, { color: palette.ink3 }]}>{title}</Text>
                  )
                ) : null}
                {expanded ? (
                  <View style={styles.actionCardsWrap}>
                    {heroItems.length > 0 ? (
                      <View style={styles.actionHeroGrid}>
                        {heroItems.map((item) => renderControlCard(item, true))}
                      </View>
                    ) : null}
                    {listItems.map((item) => renderControlCard(item, false))}
                  </View>
                ) : null}
              </View>
            );
          })}

          {tab === 'roadmap' && (groups.length ? groups.map(({ label, start, end }) => (
            <View key={start} style={styles.roadmapGroup}>
              {isCompactSingleGroup ? null : (
                <Text style={[styles.tlCap, { color: palette.ink3 }]}>{label} · {end - start} 环</Text>
              )}
              <View style={styles.tlWrap}>
                {isCompactSingleGroup ? (
                  <View style={[styles.tlRail, { backgroundColor: railColor }]}>
                    <View
                      style={[
                        styles.tlRailFill,
                        {
                          height: `${Math.max(12, Math.min(100, Math.round(((currentPhaseIndex + 0.5) / Math.max(1, end - start)) * 100)))}%`,
                          backgroundColor: palette.brass,
                        },
                      ]}
                    />
                  </View>
                ) : null}
                {ui.phases.slice(start, end).map((phase, index) => {
                  const position = start + index;
                  const current = position === currentPhaseIndex;
                  const done = position < currentPhaseIndex;
                  const rowColor = current ? palette.ink : done ? palette.ink2 : palette.ink3;
                  return (
                    <View
                      key={position}
                      onLayout={(e) => {
                        roadmapItemOffsets.current[position] = e.nativeEvent.layout.y;
                        roadmapItemHeights.current[position] = e.nativeEvent.layout.height;
                      }}
                      style={[
                        styles.roadmapRow,
                        current && styles.roadmapRowCur,
                        current && {
                          backgroundColor: currentTint,
                          borderWidth: 1,
                          borderColor: `${palette.brass}8C`,
                        },
                      ]}
                    >
                      <View style={styles.tlNodeCell}>
                        {current ? (
                          <DesignGlowLayer
                            testID="phase-roadmap-pulse"
                            animation={roadmapPulse}
                            color={palette.brass}
                            borderRadius={10}
                            spread={9}
                          />
                        ) : null}
                        <View
                          style={[
                            current ? styles.tlNodeCur : styles.tlNodeDot,
                            done || current
                              ? { backgroundColor: palette.brass, borderColor: palette.brass }
                              : { backgroundColor: panelCol, borderColor: `${palette.ink3}73`, borderWidth: 2 },
                            current && Platform?.OS === 'web'
                              ? ({ boxShadow: `0 0 0 5px ${palette.brass}3D` } as unknown as Record<string, unknown>)
                              : null,
                          ]}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <View style={styles.tlTitleRow}>
                          <Text style={[styles.roadmapNumber, { color: current ? palette.brass : palette.ink3 }]}>
                            {String(position + 1).padStart(2, '0')}
                          </Text>
                          <Text
                            style={[
                              styles.actionLabel,
                              {
                                color: rowColor,
                                fontWeight: current ? '500' : '400',
                                fontSize: current ? 17 : 15,
                                // 设计稿 `.tl-row` 行高 24（15×1.6），当前环升到 17px → 27.2（frags/t7.html L128–L134）
                                lineHeight: current ? 27.2 : 24,
                              },
                            ]}
                          >
                            {phase.title}
                          </Text>
                          {current && !isCompactSingleGroup ? (
                            <Text style={[styles.actionDetail, { color: palette.brass }]}>当前</Text>
                          ) : null}
                        </View>
                        {current && isCompactSingleGroup ? (
                          <Text style={[styles.tlSubText, { color: palette.ink2 }]}>
                            已发材料 {ui.releasedMaterialCount} 份 · 待发 {ui.pendingMaterialCount} 份
                          </Text>
                        ) : null}
                      </View>
                      {current && isCompactSingleGroup ? (
                        <RoadmapRing
                          progress={progress}
                          brass={palette.brass}
                          track={railColor}
                          panelBg={panelCol}
                        />
                      ) : null}
                    </View>
                  );
                })}
              </View>
            </View>
          )) : (
            <Text style={[styles.hint, { color: palette.ink2 }]}>暂无环节</Text>
          ))}

          {tab === 'vote' && (vote ? (
            <View>
              <View style={styles.vstatRow}>
                <Text style={[styles.vstatLabel, { color: palette.ink3 }]}>选出你认为的关键嫌疑人</Text>
                <Text testID="vote-stat-count" style={[styles.vstatVal, { color: palette.ink }]}>
                  已投 {vote.submittedCount}/{vote.requiredCount}
                </Text>
              </View>
              <View style={styles.candsList}>
                {vote.canVote &&
                  vote.roles
                    .filter((r) => r !== '弃票')
                    .map((roleLabel, idx) => {
                      const selected = selectedVote === roleLabel;
                      const matchedRoleIdx = app.catalog.roles.findIndex(
                        (role) => role.roleId === roleLabel || role.displayName === roleLabel,
                      );
                      const matchedRole = matchedRoleIdx >= 0 ? app.catalog.roles[matchedRoleIdx] : undefined;
                      const ord = ROLE_NUMS[matchedRoleIdx >= 0 ? matchedRoleIdx : idx] ?? String(idx + 1);
                      const faded = app.hasVotedThisPhase && !selected;
                      return (
                        <Pressable
                          key={roleLabel}
                          testID={`vote-cand-${roleLabel}`}
                          accessibilityRole="radio"
                          accessibilityLabel={matchedRole?.displayName ?? roleLabel}
                          accessibilityState={{ checked: selected, disabled: submitting || app.hasVotedThisPhase }}
                          disabled={submitting || app.hasVotedThisPhase}
                          onPress={() => {
                            if (Platform.OS !== 'web') void Haptics.selectionAsync();
                            playSfx('tap');
                            setSelectedVote(roleLabel);
                          }}
                          style={[
                            styles.candRow,
                            {
                              borderColor: selected ? designAlpha(palette.brass, 0.65) : designAlpha(palette.ink, 0.10),
                              backgroundColor: selected ? designAlpha(palette.brass, 0.12) : designAlpha(palette.ink, 0.05),
                              opacity: faded ? 0.42 : 1,
                              ...(selected && Platform?.OS === 'web'
                                ? ({ boxShadow: `inset 0 0 0 1px ${designAlpha(palette.brass, 0.45)}` } as unknown as Record<string, unknown>)
                                : null),
                            },
                          ]}
                        >
                          <View
                            style={[
                              styles.candAv,
                              { backgroundColor: selected ? palette.brass : inkFaintCol },
                            ]}
                          >
                            <Text style={[styles.candAvText, { color: selected ? palette.on : palette.ink2 }]}>
                              {ord}
                            </Text>
                          </View>
                          <Text
                            style={[
                              styles.actionLabel,
                              { color: selected ? palette.ink : palette.ink2, fontWeight: selected ? '500' : '400' },
                            ]}
                          >
                            {matchedRole?.displayName ?? roleLabel}
                          </Text>
                          <View
                            style={[
                              styles.candRadio,
                              { borderColor: selected ? palette.brass : `${palette.ink3}66` },
                            ]}
                          >
                            {selected ? <View style={[styles.candRadioDot, { backgroundColor: palette.brass }]} /> : null}
                          </View>
                        </Pressable>
                      );
                    })}
              </View>
              {vote.canVote || app.hasVotedThisPhase ? (
                <View style={styles.vfoot}>
                  {vote.roles.includes('弃票') ? (
                    <Pressable
                      testID="vote-abstain-btn"
                      accessibilityRole="button"
                      accessibilityLabel="弃票"
                      accessibilityState={{ disabled: !vote.canVote || submitting || app.hasVotedThisPhase }}
                      disabled={!vote.canVote || submitting || app.hasVotedThisPhase}
                      onPress={() => {
                        playSfx('tap');
                        void handleSubmitVote('弃票');
                      }}
                      style={[
                        styles.abstainBtn,
                        { borderColor: lineCol, opacity: app.hasVotedThisPhase ? 0.35 : 1 },
                      ]}
                    >
                      <Text style={{ fontSize: 14, color: palette.ink2 }}>弃票</Text>
                    </Pressable>
                  ) : null}
                  <Text style={[styles.vtipText, { color: palette.ink3 }]}>
                    {app.hasVotedThisPhase ? '匿名票已封存' : selectedVote ? '' : '选一位后按住投出'}
                  </Text>
                  <Pressable
                    testID="vote-cast-btn"
                    accessibilityRole="button"
                    accessibilityLabel={app.hasVotedThisPhase ? '已投出' : '按住投出'}
                    accessibilityState={{ disabled: !vote.canVote || !selectedVote || submitting || app.hasVotedThisPhase }}
                    disabled={!vote.canVote || !selectedVote || submitting || app.hasVotedThisPhase}
                    onPress={undefined}
                    onPressIn={() =>
                      beginHold('vote-cast', dur('t7s1.holdCast'), () => {
                        void handleSubmitVote();
                      })
                    }
                    onPressOut={() => clearHold(true)}
                    style={[
                      styles.castBtn,
                      {
                        backgroundColor: app.hasVotedThisPhase
                          ? designAlpha(palette.brass, 0.16)
                          : palette.brass,
                        borderWidth: app.hasVotedThisPhase && Platform?.OS !== 'web' ? 1 : 0,
                        borderColor: designAlpha(palette.brass, 0.45),
                        ...(app.hasVotedThisPhase && Platform?.OS === 'web'
                          ? ({ boxShadow: `inset 0 0 0 1px ${designAlpha(palette.brass, 0.45)}` } as unknown as Record<string, unknown>)
                          : null),
                        opacity:
                          !selectedVote && !app.hasVotedThisPhase
                            ? 0
                            : !vote.canVote && !app.hasVotedThisPhase
                              ? 0.42
                              : 1,
                      },
                    ]}
                  >
                    <View
                      pointerEvents="none"
                      style={[
                        styles.inlineFillBg,
                        {
                          width: app.hasVotedThisPhase ? '100%' : `${Math.round(holdProg * 100)}%`,
                          backgroundColor: designAlpha(APP_COLORS.white, 0.32),
                        },
                      ]}
                    />
                    <Text
                      style={{
                        fontSize: 15,
                        fontWeight: '600',
                        color: app.hasVotedThisPhase ? palette.brass : palette.on,
                      }}
                    >
                      {app.hasVotedThisPhase ? '已投出' : '按住投出'}
                    </Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          ) : (
            <Text style={[styles.hint, { color: palette.ink2 }]}>当前环节未开启匿名投票。</Text>
          ))}

          {feedback ? (
            <Text style={[styles.feedback, { color: palette.brass }]}>{feedback}</Text>
          ) : null}
        </ScrollView>
        </View>
      </GlassModal>

      {/* 二次确认框（含 t7s5 三态分流） */}
      <GlassModal
        visible={pendingConfirm != null || isT7Confirm}
        variant="dialog"
        dialogMaxWidth={480}
        blurDim={false}
        dimBackground={palette.shade}
        onClose={() => {
          setPendingConfirm(null);
          setT7Mode(null);
          setT7Target(null);
          setT7Error(null);
        }}
      >
        {isT7Confirm ? (
          <MotionView testID="t7-confirm-pane" style={t7PaneStyle}>{(() => {
          const mode = t7Mode!;
          if (mode === 'next') {
            return (
              <View>
                <Text style={[styles.dlgKicker, { color: palette.brass }]}>推进环节</Text>
                <Text style={[styles.dlgTitleSerif, { color: palette.ink }]}>进入下一环</Text>
                <View style={styles.routeRow}>
                  <View style={[styles.routeBox, { backgroundColor: inkFaintCol }]}>
                    <Text style={{ fontSize: 15, color: palette.ink3 }}>{ui.phaseTitle}</Text>
                  </View>
                  <View style={[styles.routeLine, { backgroundColor: palette.brass }]} />
                  <View style={[styles.routeBox, { backgroundColor: `${palette.brass}24`, borderWidth: 1, borderColor: `${palette.brass}8C` }]}>
                    <Text style={{ fontSize: 15, color: palette.ink }}>{nextPhase?.title ?? '集中讨论'}</Text>
                  </View>
                </View>
                <Text style={[styles.dlgHint, { color: palette.ink3 }]}>所有平板将同步切换</Text>
                {t7Error ? (
                  <Text testID="t7-confirm-error" accessibilityRole="alert" style={[styles.t7ErrorText, { color: palette.warn }]}>
                    {t7Error}
                  </Text>
                ) : null}
                <View style={styles.dlgBtns}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="取消推进"
                    hitSlop={{ top: 2, bottom: 2 }}
                    onPress={() => { setT7Mode(null); setT7Error(null); }}
                    style={[styles.dlgBtn, { borderColor: lineCol, borderWidth: 1 }]}
                  >
                    <Text style={{ color: palette.ink2, fontSize: 15 }}>取消</Text>
                  </Pressable>
                  <Pressable
                    testID="t7-ok-next"
                    accessibilityRole="button"
                    accessibilityLabel={t7NextDone ? '已推进' : '确认推进'}
                    hitSlop={{ top: 2, bottom: 2 }}
                    disabled={t7NextDone || submitting}
                    onPress={() => {
                      if (!t7Target || t7NextDone || submitting) return;
                      void (async () => {
                        playSfx('tap');
                        setSubmitting(true);
                        setT7Error(null);
                        const res = await t7Target.onConfirm();
                        setSubmitting(false);
                        if (res.ok) {
                          playSfx('done');
                          setT7NextDone(true);
                          setInlineLitKey('Advance');
                        } else {
                          setT7Error(res.message || '推进失败，请重试');
                        }
                      })();
                    }}
                    style={[
                      styles.dlgBtn,
                      t7NextDone
                        ? { backgroundColor: `${palette.brass}2E`, borderWidth: 1, borderColor: `${palette.brass}80` }
                        : { backgroundColor: palette.brass, opacity: submitting ? 0.55 : 1 },
                    ]}
                  >
                    <Text style={{ color: t7NextDone ? palette.brass : palette.on, fontSize: 15, fontWeight: '600' }}>
                      {t7NextDone ? '已推进' : submitting ? '推进中…' : '确认推进'}
                    </Text>
                  </Pressable>
                </View>
              </View>
            );
          }
          if (mode === 'truth') {
            return (
              <View>
                <Text style={[styles.dlgKicker, { color: palette.warn }]}>不可逆操作</Text>
                <Text style={[styles.dlgTitleSerif, { color: palette.ink }]}>公开真相</Text>
                <View style={[styles.wbox, { backgroundColor: `${palette.warn}1A`, borderColor: `${palette.warn}59` }]}>
                  <Text style={{ color: palette.warn, fontSize: 15 }}>全桌会一起看到</Text>
                </View>
                {t7Error ? (
                  <Text testID="t7-confirm-error" accessibilityRole="alert" style={[styles.t7ErrorText, { color: palette.warn }]}>
                    {t7Error}
                  </Text>
                ) : null}
                <View style={styles.dlgBtns}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="取消公开真相"
                    hitSlop={{ top: 2, bottom: 2 }}
                    onPress={() => { setT7Mode(null); setT7Error(null); }}
                    style={[styles.dlgBtn, { borderColor: lineCol, borderWidth: 1 }]}
                  >
                    <Text style={{ color: palette.ink2, fontSize: 15 }}>取消</Text>
                  </Pressable>
                  <Pressable
                    testID="t7-ok-truth"
                    accessibilityRole="button"
                    accessibilityLabel={t7TruthDone ? '已公开' : '按住公开真相'}
                    hitSlop={{ top: 2, bottom: 2 }}
                    disabled={t7TruthDone || submitting}
                    onPressIn={() => {
                      if (!t7Target || t7TruthDone || submitting) return;
                      beginHold('t7-truth', dur('t7s5.holdTruth'), () => {
                        void (async () => {
                          setSubmitting(true);
                          setT7Error(null);
                          const res = await t7Target.onConfirm();
                          setSubmitting(false);
                          if (res.ok) {
                            setT7TruthDone(true);
                          } else {
                            setT7Error(res.message || '公开真相失败，请重试');
                          }
                        })();
                      });
                    }}
                    onPressOut={() => clearHold(true)}
                    style={[
                      styles.dlgBtn,
                      {
                        overflow: 'hidden',
                        backgroundColor: t7TruthDone ? palette.warn : `${palette.warn}38`,
                        borderWidth: 1,
                        borderColor: `${palette.warn}73`,
                        opacity: submitting ? 0.55 : 1,
                      },
                    ]}
                  >
                    {holdKey === 't7-truth' ? (
                      <View
                        pointerEvents="none"
                        style={[
                          styles.inlineFillBg,
                          { width: `${Math.round(holdProg * 100)}%`, backgroundColor: `${palette.warn}73` },
                        ]}
                      />
                    ) : null}
                    <Text style={{ color: t7TruthDone ? APP_COLORS.white : palette.warn, fontSize: 15, fontWeight: '600' }}>
                      {t7TruthDone ? '已公开' : submitting ? '公开中…' : '按住公开'}
                    </Text>
                  </Pressable>
                </View>
              </View>
            );
          }
          return (
            <View>
              <Text style={[styles.dlgKicker, { color: palette.brass }]}>场控状态</Text>
              <Text style={[styles.dlgTitleSerif, { color: palette.ink }]}>暂停与继续</Text>
              <View style={[styles.pbadge, { backgroundColor: inkFaintCol }]}>
                <AppIcon name="pause" size={16} color={palette.brass} />
                <Text style={{ color: palette.ink2, fontSize: 15 }}>
                  {t7Paused ? '已暂停 · 全桌不可操作' : '当前运行中'}
                </Text>
              </View>
              {t7Error ? (
                <Text testID="t7-confirm-error" accessibilityRole="alert" style={[styles.t7ErrorText, { color: palette.warn }]}>
                  {t7Error}
                </Text>
              ) : null}
              <View style={styles.dlgBtns}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="取消"
                  hitSlop={{ top: 2, bottom: 2 }}
                  onPress={() => { setT7Mode(null); setT7Error(null); }}
                  style={[styles.dlgBtn, { borderColor: lineCol, borderWidth: 1 }]}
                >
                  <Text style={{ color: palette.ink2, fontSize: 15 }}>取消</Text>
                </Pressable>
                <Pressable
                  testID="t7-ok-pause"
                  accessibilityRole="button"
                  accessibilityLabel={t7Paused ? '继续本局' : '暂停本局'}
                  hitSlop={{ top: 2, bottom: 2 }}
                  disabled={submitting}
                  onPress={() => {
                    if (!t7Target || submitting) return;
                    void (async () => {
                      playSfx('tap');
                      setSubmitting(true);
                      setT7Error(null);
                      const res = await t7Target.onConfirm();
                      setSubmitting(false);
                      if (res.ok) {
                        setT7Paused((v) => !v);
                      } else {
                        setT7Error(res.message || '切换暂停状态失败，请重试');
                      }
                    })();
                  }}
                  style={[
                    styles.dlgBtn,
                    t7Paused
                      ? { backgroundColor: `${palette.brass}2E`, borderWidth: 1, borderColor: `${palette.brass}80`, opacity: submitting ? 0.55 : 1 }
                      : { backgroundColor: palette.brass, opacity: submitting ? 0.55 : 1 },
                  ]}
                >
                  <Text style={{ color: t7Paused ? palette.brass : palette.on, fontSize: 15, fontWeight: '600' }}>
                    {t7Paused ? '继续本局' : '暂停本局'}
                  </Text>
                </Pressable>
              </View>
            </View>
          );
          })()}</MotionView>
        ) : (
          <>
            {pendingConfirm?.key === 'Advance' ? (
              <>
                <Text style={[styles.dlgKicker, { color: palette.brass }]}>推进环节</Text>
                <Text style={[styles.dlgTitleSerif, { color: palette.ink }]}>{pendingConfirm.confirmTitle}</Text>
                <View style={styles.routeRow}>
                  <View style={[styles.routeBox, { backgroundColor: inkFaintCol }]}>
                    <Text style={{ fontSize: 15, color: palette.ink3 }}>{ui.phaseTitle}</Text>
                  </View>
                  <View style={[styles.routeLine, { backgroundColor: palette.brass }]} />
                  <View style={[styles.routeBox, { backgroundColor: `${palette.brass}24`, borderWidth: 1, borderColor: `${palette.brass}8C` }]}>
                    <Text style={{ fontSize: 15, color: palette.ink }}>{nextPhase?.title ?? '下一环'}</Text>
                  </View>
                </View>
                <Text style={[styles.dlgHint, { color: palette.ink3 }]}>{pendingConfirm.confirmDesc}</Text>
              </>
            ) : pendingConfirm?.warn || pendingConfirm?.key === 'Reveal' || pendingConfirm?.key === 'RevertPhase' ? (
              <>
                <Text style={[styles.dlgKicker, { color: palette.warn }]}>不可逆操作</Text>
                <Text style={[styles.dlgTitleSerif, { color: palette.ink }]}>{pendingConfirm?.confirmTitle}</Text>
                <View style={[styles.wbox, { backgroundColor: `${palette.warn}1A`, borderColor: `${palette.warn}59` }]}>
                  <Text style={{ color: palette.warn, fontSize: 15 }}>{pendingConfirm?.confirmDesc}</Text>
                </View>
              </>
            ) : (
              <>
                <Text style={[styles.dlgTitle, { color: palette.ink }]}>
                  {pendingConfirm?.confirmTitle}
                </Text>
                <Text style={[styles.dlgBody, { color: palette.ink2 }]}>
                  {pendingConfirm?.confirmDesc}
                </Text>
              </>
            )}
            <View style={styles.dlgBtns}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="取消"
                hitSlop={{ top: 2, bottom: 2 }}
                onPress={() => setPendingConfirm(null)}
                style={[styles.dlgBtn, { borderColor: lineCol, borderWidth: 1 }]}
              >
                <Text style={{ color: palette.ink2, fontSize: 15 }}>取消</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={pendingConfirm?.confirmActionText ?? '确认'}
                hitSlop={{ top: 2, bottom: 2 }}
                onPress={() => void runConfirmedAdmin()}
                style={[
                  styles.dlgBtn,
                  { backgroundColor: pendingConfirm?.warn ? palette.warn : palette.brass },
                ]}
              >
                <Text
                  style={{
                    color: pendingConfirm?.warn ? APP_COLORS.white : palette.on,
                    fontSize: 15,
                    fontWeight: '600',
                  }}
                >
                  {pendingConfirm?.confirmActionText ?? '确认'}
                </Text>
              </Pressable>
            </View>
          </>
        )}
      </GlassModal>

      {/* 切换剧本列表 */}
      <GlassModal
        visible={packages != null}
        variant="dialog"
        onClose={() => setPackages(null)}
      >
        <Text style={[styles.dlgTitle, { color: palette.ink }]}>选择剧本</Text>
        <ScrollView style={{ maxHeight: 260, marginBottom: 14 }}>
          {packages && packages.length > 0 ? (
            packages.map((p) => (
              <Pressable
                key={p.id}
                accessibilityRole="button"
                accessibilityLabel={`选择剧本 ${p.title}，${p.playerCount} 人`}
                onPress={() => void handleSelectPackage(p)}
                style={[styles.pkgRow, { borderBottomColor: palette.line }]}
              >
                <Text style={{ color: palette.ink, fontSize: 15, fontWeight: '500' }}>
                  {p.title}
                </Text>
                <Text style={{ color: palette.ink3, fontSize: 13 }}>{p.playerCount} 人</Text>
              </Pressable>
            ))
          ) : (
            <Text style={{ color: palette.ink3, textAlign: 'center', paddingVertical: 20 }}>
              没有可开局的剧本
            </Text>
          )}
        </ScrollView>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="关闭剧本列表"
          hitSlop={{ top: 2, bottom: 2 }}
          onPress={() => setPackages(null)}
          style={[styles.dlgBtn, { borderColor: palette.line, borderWidth: 1, flex: 0 }]}
        >
          <Text style={{ color: palette.ink2, fontSize: 15 }}>关闭</Text>
        </Pressable>
      </GlassModal>
    </>
  );
}

const styles = StyleSheet.create({
  heading: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 12,
  },
  title: {
    flex: 1,
    fontSize: 24,
    // 设计稿 `#t7s1 .sh-top h3` 不写 line-height，接 stage 的 normal（实测 38.4 = 24×1.6）。
    // 原先写死 32，使 ellipsis 表头矮 6.4，底部定位的 sheet 因此整体下移。
    lineHeight: 38.4,
    letterSpacing: 2.88,
    fontWeight: '400',
    fontFamily: Platform.select({ ios: 'Songti SC', android: 'serif', web: '"Songti SC", Georgia, serif' }),
  },
  progressText: {
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  lead: {
    fontSize: 13,
    lineHeight: 19,
    marginTop: 4,
  },
  rail: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 16,
    marginBottom: 12,
  },
  railLabel: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 6,
    marginBottom: 5,
  },
  railTitle: {
    flexShrink: 1,
    fontSize: 12,
  },
  railCount: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  railTrack: {
    height: 2,
    borderRadius: 2,
    overflow: 'hidden',
  },
  railFill: {
    height: '100%',
    borderRadius: 2,
  },
  tabsSeg: {
    flexDirection: 'row',
    alignSelf: 'flex-start',
    padding: 3,
    borderRadius: 999,
    gap: 2,
    marginBottom: 16,
  },
  tabsSegFull: {
    alignSelf: 'stretch',
  },
  sheetFill: {
    flex: 1,
  },
  tabPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    // 设计稿 `.tseg button`：padding 6/6 + 13px 文字行高 20.8 = 32.8（frags/t7.html L23）。
    height: 32.8,
    borderRadius: 999,
  },
  tabs: {
    flexDirection: 'row',
    gap: 16,
    marginTop: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    gap: 5,
    minHeight: 44,
  },
  tabLabel: {
    fontSize: 13,
    fontWeight: '500',
  },
  tabUnderline: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 1.5,
  },
  hint: {
    fontSize: 13,
    lineHeight: 20,
    paddingHorizontal: 4,
    paddingVertical: 10,
  },
  actionGroup: {
    paddingTop: 4,
  },
  actionCardsWrap: {
    gap: 7,
  },
  actionHeroGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  actionHeroCard: {
    position: 'relative',
    flex: 1,
    minWidth: 140,
    minHeight: 62,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    overflow: 'hidden',
  },
  actionHeroTextWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  actionLabelWrap: {
    flex: 1,
    minWidth: 0,
  },
  sectionToggleRow: {
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 7,
  },
  groupTitleInline: {
    fontSize: 13,
    fontWeight: '500',
  },
  sectionToggleMeta: {
    fontSize: 12,
  },
  actionCard: {
    position: 'relative',
    height: 54,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    overflow: 'hidden',
  },
  actionIconBox: {
    width: 30,
    height: 30,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  inlineFillBg: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
  },
  dealProgLine: {
    position: 'absolute',
    left: 0,
    bottom: 0,
    height: 2,
  },
  groupTitle: {
    fontSize: 13,
    paddingHorizontal: 4,
    paddingTop: 12,
    paddingBottom: 5,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 4,
    paddingVertical: 8,
  },
  actionLabel: {
    flex: 1,
    fontSize: 15,
  },
  actionDetail: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  tlCap: {
    // 设计稿 `.tl-cap`：12px 字号，行高 19.2（12×1.6），下边距 10。
    lineHeight: 19.2,
    fontSize: 12,
    letterSpacing: 3,
    marginBottom: 10,
  },
  tlWrap: {
    position: 'relative',
    paddingTop: 12,
    paddingBottom: 30,
    paddingHorizontal: 4,
    gap: 14,
  },
  tlRail: {
    position: 'absolute',
    left: 24,
    top: 26,
    bottom: 44,
    width: 2,
    overflow: 'hidden',
  },
  tlRailFill: {
    width: '100%',
  },
  tlNodeCell: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  tlNodeDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  tlNodeCur: {
    width: 14,
    height: 14,
    borderRadius: 7,
  },
  tlTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  tlSubText: {
    // 设计稿 `.tl-sub` 行高 20.8（13×1.6）
    lineHeight: 20.8,
    marginTop: 6,
    fontSize: 13,
  },
  tlRingBox: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  tlRingHole: {
    width: 43,
    height: 43,
    borderRadius: 21.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tlRingText: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  tlHalfClip: {
    position: 'absolute',
    top: -2.5,
    bottom: -2.5,
    width: 24,
    overflow: 'hidden',
  },
  tlHalfCircle: {
    position: 'absolute',
    top: 0,
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 2.5,
    borderBottomColor: 'transparent',
    borderLeftColor: 'transparent',
  },
  roadmapGroup: {
    gap: 2,
  },
  roadmapRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 16,
    minHeight: 44,
    paddingLeft: 6,
    paddingRight: 14,
    paddingVertical: 12,
    borderRadius: 16,
  },
  roadmapRowCur: {
    paddingVertical: 16,
    paddingRight: 18,
    paddingLeft: 6,
  },
  roadmapNumber: {
    minWidth: 22,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  vstatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  vstatLabel: {
    fontSize: 13,
    // 设计稿 `.vstat` 行高 20.8（13px × 1.6），原先 19 使 sheet 再矮 1.8。
    lineHeight: 20.8,
  },
  vstatVal: {
    fontSize: 13,
    lineHeight: 20.8,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  candsList: {
    gap: 8,
    marginBottom: 18,
  },
  candRow: {
    height: 54,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  candAv: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  candAvText: {
    fontSize: 16,
    // 设计稿 `.cand .av`（frags/t7.html L38）：`font:300 16px/1 "Noto Serif SC",serif`
    lineHeight: 16,
    fontWeight: '300',
    fontFamily: FONT.serif,
  },
  candRadio: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  candRadioDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  vfoot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    height: 46,
  },
  abstainBtn: {
    height: 46,
    paddingHorizontal: 22,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  vtipText: {
    flex: 1,
    fontSize: 13,
    textAlign: 'right',
  },
  castBtn: {
    height: 46,
    paddingHorizontal: 28,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  dlgKicker: {
    fontSize: 11,
    letterSpacing: 3.8,
    marginBottom: 6,
  },
  dlgTitleSerif: {
    fontSize: 24,
    fontWeight: '400',
    letterSpacing: 2.4,
    marginBottom: 18,
    fontFamily: Platform.select({ ios: 'Songti SC', android: 'serif', web: '"Songti SC", Georgia, serif' }),
  },
  routeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 14,
  },
  routeBox: {
    flex: 1,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 10,
    alignItems: 'center',
  },
  routeLine: {
    width: 36,
    height: 1.5,
  },
  dlgHint: {
    fontSize: 13,
    textAlign: 'center',
    marginBottom: 22,
  },
  wbox: {
    borderRadius: 16,
    borderWidth: 1,
    paddingVertical: 14,
    paddingHorizontal: 16,
    alignItems: 'center',
    marginBottom: 22,
  },
  pbadge: {
    borderRadius: 16,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    marginBottom: 22,
  },
  t7ModeSegWrap: {
    position: 'absolute',
    top: 36,
    right: 36,
    zIndex: 60,
  },
  t7ModeSeg: {
    height: 38,
    borderRadius: 999,
    borderWidth: 1,
    padding: 3,
    flexDirection: 'row',
    alignItems: 'center',
  },
  t7ModePill: {
    position: 'absolute',
    top: 3,
    height: 30,
    borderRadius: 999,
  },
  t7ModeBtn: {
    height: 32,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  t7ModeLabel: {
    fontSize: 13,
    fontWeight: '400',
    lineHeight: 20.8,
  },
  voteRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
  },
  submitBtn: {
    minHeight: 44,
    alignSelf: 'flex-end',
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  feedback: {
    fontSize: 13,
    marginTop: 12,
    textAlign: 'center',
  },
  t7ErrorText: {
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
    marginBottom: 14,
  },
  dlgTitle: {
    fontSize: 21,
    fontWeight: '500',
    textAlign: 'center',
    marginBottom: 8,
  },
  dlgBody: {
    fontSize: 14,
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 22,
  },
  dlgBtns: {
    flexDirection: 'row',
    gap: 10,
  },
  dlgBtn: {
    flex: 1,
    height: 44,
    borderRadius: SHAPE.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pkgRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
});
