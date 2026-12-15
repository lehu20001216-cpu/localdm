import { ActionPressable } from './ActionPressable';
import * as Haptics from 'expo-haptics';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { useAppState } from '../data/AppStateContext';
import type { PhaseDrawerProps } from '../v2-pages/PhaseDrawer';
import { adminCaption, type AdminActionContext, type PackageSummary, type PhaseItem, type UiControl } from '../data/models';
import { APP_COLORS } from '../theme/appColors';
import { targetFor } from '../theme/touch';
import { LEADING, SPACE, TYPE_SCALE, alpha as designAlpha } from '../theme/design';
import { designGlowFromRule } from '../theme/designEquivalents';
import { timing } from '../theme/designEasing';
import { useAppReducedMotion } from '../theme/motion';
import { useTheme } from '../theme/ThemeContext';
import { FONT, MOTION, SHAPE } from '../theme/tokens';
import { playSfx } from '../utils/sfx';
import { useAndroidBack } from './androidSystemUi';
import { DesignGlowLayer } from './DesignOverlayLayers';
import { GlassModal } from './GlassModal';
import { usePhaseHold, HOLD_ACTION_MS, PhaseHoldFill } from './usePhaseHold';

type SheetView = 'main' | 'more';

const FADE_FAST_TIMING = timing('common.fadeFast');
const PAN_SPRING_CONFIG = MOTION.springConfig;
const PANEL_WIDTH = 472;
const PANEL_EDGE = SPACE[4];
const PANEL_RADIUS = SHAPE.drawer;
const SWIPE_DISMISS_X = 84;
const SWIPE_DISMISS_VX = 500;

interface ConfirmItem {
  key: 'swap' | 'restart' | 'end';
  confirmTitle: string;
  confirmDesc: string;
  confirmActionText: string;
  warn: boolean;
  onConfirm: () => Promise<{ ok: boolean; message: string }>;
}

interface PrimaryButtonSpec {
  key: string;
  label: string;
  mode: 'hold' | 'tap' | 'disabled';
  tone: 'brass' | 'warn' | 'off';
  disabled: boolean;
  lightLineOnHold: boolean;
  onExecute: () => Promise<{ ok: boolean; message: string }>;
  closeOnSuccess?: boolean;
}

function ToolIcon({
  kind,
  color,
}: {
  kind: 'pause' | 'replay' | 'dev' | 'more';
  color: string;
}) {
  const strokeProps = {
    stroke: color,
    strokeWidth: 1.6,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    fill: 'none' as const,
  };
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24">
      {kind === 'pause' ? (
        <Path d="M9 6v12M15 6v12" {...strokeProps} />
      ) : kind === 'replay' ? (
        <Path d="M5 12a7 7 0 1 0 2.4-5.3M5 4.5V8h3.5" {...strokeProps} />
      ) : kind === 'dev' ? (
        <>
          <Rect x={5} y={3.5} width={14} height={17} rx={2.5} {...strokeProps} />
          <Path d="M10.5 17.5h3" {...strokeProps} />
        </>
      ) : (
        <>
          <Circle cx={6} cy={12} r={1.3} fill={color} />
          <Circle cx={12} cy={12} r={1.3} fill={color} />
          <Circle cx={18} cy={12} r={1.3} fill={color} />
        </>
      )}
    </Svg>
  );
}

export function PhaseSheet({
  visible,
  onClose,
  onOpenDevices,
  renderDrawer,
}: {
  visible: boolean;
  onClose: () => void;
  onOpenDevices?: () => void;
  renderDrawer?: (props: PhaseDrawerProps) => React.ReactNode;
}) {
  const app = useAppState();
  const palette = useTheme();
  const { width: winW, height: winH } = useWindowDimensions();
  const prefersReducedMotion = useAppReducedMotion();
  const ui = app.ui;

  const [view, setView] = useState<SheetView>('main');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [feedbackIsError, setFeedbackIsError] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<ConfirmItem | null>(null);
  const [packages, setPackages] = useState<PackageSummary[] | null>(null);
  const [packageContext, setPackageContext] = useState<AdminActionContext | null>(null);

  const {holdKey, holdProg, holdModeRef, activeHoldKeyRef, activeHoldSignatureRef,
    holdCallbackRef, isHoldValidRef, mountedRef, submittingRef, clearHold, cancelHoldImmediate,
    beginHold} = usePhaseHold(prefersReducedMotion);
  const actionSeqRef = useRef(0);
  const openEpochRef = useRef(0);
  const sessionScopeRef = useRef('');
  const roundScopeRef = useRef('');
  const isAdminRef = useRef(app.isAdmin);
  isAdminRef.current = app.isAdmin;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const routeScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const routeHeightRef = useRef(0);
  const rowOffsetsRef = useRef<Record<number, number>>({});
  const autoScrolledKeyRef = useRef<string | null>(null);

  const slideX = useSharedValue(PANEL_WIDTH + PANEL_EDGE * 2);
  const swipeX = useSharedValue(0);

  const isDark = palette.isDark !== false;
  const hairCol = designAlpha(palette.ink, isDark ? 0.11 : 0.12);
  const washCol = designAlpha(palette.ink, isDark ? 0.07 : 0.055);
  const shadeCol = palette.shade ?? designAlpha(APP_COLORS.black, isDark ? 0.5 : 0.2);
  const lineCol = palette.line ?? hairCol;
  const holdFillCol = isDark ? designAlpha(APP_COLORS.white, 0.34) : designAlpha(APP_COLORS.black, 0.26);
  const panelWidth = Math.min(PANEL_WIDTH, Math.max(280, winW - PANEL_EDGE * 2));
  const roadmapPulse = designGlowFromRule('t7pulse', 0.24, { reducedMotion: prefersReducedMotion });

  const adminContext = app.adminActionContext();
  const sessionScopeKey = `${ui.sessionId}::${ui.contentGeneration}`;
  const roundScopeKey = ui.phaseId + '::' + ui.revision;
  sessionScopeRef.current = sessionScopeKey;
  roundScopeRef.current = roundScopeKey;

  const displayPhases: PhaseItem[] = ui.phases.length > 0
    ? ui.phases
    : [{ title: ui.phaseTitle || '等待开局', status: 'Current' }];
  const foundCurrent = displayPhases.findIndex((p) => p.status === 'Current');
  const currentPhaseIndex = foundCurrent >= 0
    ? foundCurrent
    : Math.max(0, Math.min(displayPhases.length - 1, ui.phaseIndex - 1));
  const nextPhase = currentPhaseIndex >= 0 && currentPhaseIndex + 1 < displayPhases.length
    ? displayPhases[currentPhaseIndex + 1]
    : undefined;
  const isLastPhase = ui.phases.length > 0 && currentPhaseIndex >= displayPhases.length - 1;

  const findCtl = (kind: string): UiControl | undefined =>
    ui.controls.find((c) => c.kind === kind);

  const startCtl = findCtl('Start');
  const advanceCtl = findCtl('Advance');
  const revealCtl = findCtl('Reveal');
  const completeCtl = findCtl('Complete');
  const pauseCtl = findCtl('PauseResume');
  const revertCtl = findCtl('RevertPhase');

  const isPaused = Boolean(pauseCtl?.visible && pauseCtl.label === '继续本局');
  const hasPendingCorrection = Boolean(
    app.isAdmin &&
      ui.hostActions &&
      (ui.hostActions.confirmCorrection ||
        ui.hostActions.dismissCorrection ||
        (ui.hostActions.correctionId && ui.hostActions.correctionText)),
  );

  const capturedFlowContext = () => ({
    sessionId: ui.sessionId,
    contentGeneration: ui.contentGeneration,
    phaseId: ui.phaseId,
    expectedRevision: ui.revision,
  });


  useEffect(() => {
    if (visible) {
      swipeX.value = 0;
      slideX.value = prefersReducedMotion ? 0 : withTiming(0, timing('common.sheetRise'));
    } else {
      slideX.value = prefersReducedMotion
        ? PANEL_WIDTH + PANEL_EDGE * 2
        : withTiming(PANEL_WIDTH + PANEL_EDGE * 2, timing('common.stackOut'));
    }
  }, [visible, prefersReducedMotion, slideX, swipeX]);

  useEffect(() => {
    openEpochRef.current += 1;
    if (!visible) {
      actionSeqRef.current += 1;
      submittingRef.current = false;
      setSubmitting(false);
      setView('main');
      setFeedback(null);
      setFeedbackIsError(false);
      setPendingConfirm(null);
      setPackages(null);
      setPackageContext(null);
      clearHold(false);
      rowOffsetsRef.current = {};
      autoScrolledKeyRef.current = null;
    }
  }, [visible, clearHold]);

  useEffect(() => {
    actionSeqRef.current += 1;
    submittingRef.current = false;
    setSubmitting(false);
    setFeedback(null);
    setFeedbackIsError(false);
    setPendingConfirm(null);
    setPackages(null);
    setPackageContext(null);
    setView('main');
    clearHold(false);
    rowOffsetsRef.current = {};
    autoScrolledKeyRef.current = null;
  }, [ui.sessionId, ui.contentGeneration, clearHold]);

  useEffect(() => {
    clearHold(false);
  }, [ui.phaseId, ui.revision, clearHold]);

  useEffect(() => {
    clearHold(false);
  }, [view, clearHold]);

  useEffect(() => {
    if (!app.isAdmin) {
      setPendingConfirm(null);
      setPackages(null);
      setPackageContext(null);
      if (view === 'more') {
        setView('main');
      }
      if (activeHoldKeyRef.current) {
        clearHold(false);
      }
    }
  }, [app.isAdmin, view, clearHold]);

  useEffect(() => {
    if (!visible || view !== 'main') {
      autoScrolledKeyRef.current = null;
    }
  }, [visible, view]);

  useEffect(() => {
    rowOffsetsRef.current = {};
    autoScrolledKeyRef.current = null;
  }, [displayPhases.length]);

  const scrollToCurrentPhase = useCallback(
    (force = false) => {
      if (!visible || view !== 'main') return;
      const y = rowOffsetsRef.current[currentPhaseIndex];
      if (typeof y !== 'number') return;
      const viewH = routeHeightRef.current || Math.max(320, winH - 240);
      const scrollKey = `${ui.sessionId}:${ui.contentGeneration}:${currentPhaseIndex}:${displayPhases.length}:${routeHeightRef.current > 0 ? 'measured' : 'fallback'}`;
      if (!force && autoScrolledKeyRef.current === scrollKey) return;
      autoScrolledKeyRef.current = scrollKey;
      const targetY = Math.max(0, y - viewH * 0.3);
      routeScrollRef.current?.scrollTo({
        y: targetY,
        animated: !prefersReducedMotion,
      });
    },
    [visible, view, ui.sessionId, ui.contentGeneration, currentPhaseIndex, displayPhases.length, winH, prefersReducedMotion],
  );

  useEffect(() => {
    if (!visible || view !== 'main') return;
    const timer = setTimeout(() => {
      scrollToCurrentPhase(false);
    }, 60);
    return () => clearTimeout(timer);
  }, [visible, view, currentPhaseIndex, scrollToCurrentPhase]);

  const handleRequestClose = useCallback(() => {
    clearHold(false);
    if (packages !== null) {
      setPackages(null);
      setPackageContext(null);
      return;
    }
    if (pendingConfirm !== null) {
      setPendingConfirm(null);
      return;
    }
    onCloseRef.current();
  }, [packages, pendingConfirm, clearHold]);

  const handleBackdropPress = useCallback(() => {
    if (activeHoldKeyRef.current !== null) return;
    handleRequestClose();
  }, [handleRequestClose]);

  const triggerSwipeClose = useCallback(() => {
    clearHold(false);
    onCloseRef.current();
  }, [clearHold]);

  useAndroidBack(100, visible && !renderDrawer, () => {
    handleRequestClose();
    return true;
  });

  useEffect(() => {
    if (renderDrawer || !visible || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        handleRequestClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible, renderDrawer, handleRequestClose]);

  const closePan = Gesture.Pan()
    .maxPointers(1)
    .activeOffsetX(18)
    .failOffsetY([-14, 14])
    .onStart(() => {
      'worklet';
      runOnJS(cancelHoldImmediate)();
    })
    .onUpdate((e) => {
      'worklet';
      swipeX.value = Math.max(0, e.translationX);
    })
    .onEnd((e) => {
      'worklet';
      if (e.translationX > SWIPE_DISMISS_X || e.velocityX > SWIPE_DISMISS_VX) {
        if (prefersReducedMotion) {
          swipeX.value = 0;
          runOnJS(triggerSwipeClose)();
        } else {
          swipeX.value = withTiming(panelWidth + PANEL_EDGE * 2, FADE_FAST_TIMING, (finished) => {
            if (finished) runOnJS(triggerSwipeClose)();
          });
        }
      } else {
        swipeX.value = prefersReducedMotion ? 0 : withSpring(0, PAN_SPRING_CONFIG);
      }
    })
    .onFinalize((_e, success) => {
      'worklet';
      if (!success) {
        swipeX.value = prefersReducedMotion ? 0 : withSpring(0, PAN_SPRING_CONFIG);
      }
    });

  const panelAnimStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: slideX.value + swipeX.value }],
  }));

  const runAsyncAction = async <T extends { ok: boolean; message: string }>(
    action: () => Promise<T>,
    opts?: {
      closeOnSuccess?: boolean;
      returnMainOnSuccess?: boolean;
      requireAdmin?: boolean;
      onSuccessData?: (res: T) => void;
    },
  ) => {
    if (submittingRef.current) return;
    const seq = ++actionSeqRef.current;
    const openEpoch = openEpochRef.current;
    const scope = sessionScopeRef.current;
    const isStillCurrent = () =>
      mountedRef.current &&
      openEpochRef.current === openEpoch &&
      sessionScopeRef.current === scope &&
      actionSeqRef.current === seq &&
      (!opts?.requireAdmin || isAdminRef.current);

    submittingRef.current = true;
    setSubmitting(true);
    setFeedback(null);
    setFeedbackIsError(false);
    try {
      const res = await action();
      if (!isStillCurrent()) return;
      if (res.ok) {
        if (res.message) {
          setFeedbackIsError(false);
          setFeedback(res.message);
        }
        opts?.onSuccessData?.(res);
        if (opts?.closeOnSuccess) {
          onCloseRef.current();
        } else if (opts?.returnMainOnSuccess) {
          setView('main');
        }
      } else {
        setFeedbackIsError(true);
        setFeedback(res.message || '操作失败，请重试');
      }
    } catch (err) {
      if (!isStillCurrent()) return;
      setFeedbackIsError(true);
      setFeedback(err instanceof Error && err.message ? err.message : '操作失败，请重试');
    } finally {
      if (mountedRef.current && actionSeqRef.current === seq) {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  };

  const getPrimaryButtonSpec = (): PrimaryButtonSpec | null => {
    if (!app.isAdmin) return null;
    const ctx = capturedFlowContext();

    if (isPaused) {
      return {
        key: 'PauseResume',
        label: '继续本局',
        mode: 'tap',
        tone: pauseCtl?.enabled ? 'brass' : 'off',
        disabled: !pauseCtl?.enabled || submitting,
        lightLineOnHold: false,
        onExecute: () => app.executeFlow('PauseResume', ctx),
      };
    }

    if (startCtl?.visible) {
      return {
        key: 'Start',
        label: '按住开始这一局',
        mode: 'hold',
        tone: startCtl.enabled ? 'brass' : 'off',
        disabled: !startCtl.enabled || submitting,
        lightLineOnHold: false,
        onExecute: () => app.executeFlow('Start', ctx),
      };
    }

    if (advanceCtl?.visible) {
      if ((ui.remainingCheckpoints ?? 0) > 0) {
        const eligible = !!ui.canOverrideCheckpointGate && app.online && !app.hostBusy;
        return {
          key: 'OverrideCheckpoint',
          label: '仍然进入下一环节',
          mode: 'hold',
          tone: eligible ? 'warn' : 'off',
          disabled: !eligible || submitting,
          lightLineOnHold: true,
          onExecute: () => app.executeFlow('Advance', {...ctx, overrideCheckpointGate: true}),
        };
      }
      if (nextPhase) {
        return {
          key: 'Advance',
          label: `按住进入${nextPhase.title}`,
          mode: 'hold',
          tone: advanceCtl.enabled ? 'brass' : 'off',
          disabled: !advanceCtl.enabled || !app.online || app.hostBusy || submitting,
          lightLineOnHold: true,
          onExecute: () => app.executeFlow('Advance', ctx),
        };
      }
      return {
        key: 'EndGame',
        label: '按住结束本局',
        mode: 'hold',
        tone: 'off',
        disabled: !advanceCtl.enabled || app.api == null || submitting,
        lightLineOnHold: false,
        onExecute: () => app.adminAction('end', undefined, adminContext),
        closeOnSuccess: true,
      };
    }

    if (revealCtl?.visible) {
      return {
        key: 'Reveal',
        label: '按住公开真相',
        mode: 'hold',
        tone: revealCtl.enabled ? 'warn' : 'off',
        disabled: !revealCtl.enabled || submitting,
        lightLineOnHold: false,
        onExecute: () => app.executeFlow('Reveal', ctx),
      };
    }

    if (completeCtl?.visible) {
      return {
        key: 'Complete',
        label: '按住进入复盘',
        mode: 'hold',
        tone: completeCtl.enabled ? 'brass' : 'off',
        disabled: !completeCtl.enabled || submitting,
        lightLineOnHold: !isLastPhase,
        onExecute: () => app.executeFlow('Complete', ctx),
      };
    }

    if (isLastPhase) {
      return {
        key: 'EndGame',
        label: '按住结束本局',
        mode: 'hold',
        tone: 'off',
        disabled: app.api == null || submitting,
        lightLineOnHold: false,
        onExecute: () => app.adminAction('end', undefined, adminContext),
        closeOnSuccess: true,
      };
    }

    return null;
  };

  const primarySpec = getPrimaryButtonSpec();

  const runConfirmedAdmin = async () => {
    if (!pendingConfirm || submittingRef.current || activeHoldKeyRef.current !== null) return;
    const item = pendingConfirm;
    setPendingConfirm(null);
    if (item.key === 'swap') {
      const captured = adminContext;
      await runAsyncAction(
        async () => {
          const list = await app.fetchPackages();
          return { ok: true, message: '', list };
        },
        {
          requireAdmin: true,
          onSuccessData: (res) => {
            setPackageContext(captured);
            setPackages(res.list);
          },
        },
      );
      return;
    }
    await runAsyncAction(item.onConfirm, {
      closeOnSuccess: true,
      requireAdmin: true,
    });
  };

  const handleSelectPackage = async (pkg: PackageSummary) => {
    if (submittingRef.current || activeHoldKeyRef.current !== null) return;
    const ctx = packageContext;
    setPackages(null);
    setPackageContext(null);
    if (!ctx) return;
    await runAsyncAction(() => app.adminAction('open', pkg.id, ctx), {
      closeOnSuccess: true,
      requireAdmin: true,
    });
  };

  const replayEnabled = app.api != null && app.online && ui.hostActions?.replay === true && !submitting;
  const pauseBtnDisabled = !pauseCtl?.visible || !pauseCtl.enabled || submitting;
  const revertHoldEnabled = Boolean(revertCtl?.visible && revertCtl.enabled) && !submitting;
  const revealHoldEnabled = Boolean(revealCtl?.visible && revealCtl.enabled) && !submitting;

  const holdSignatureFor = (key: string): string => {
    return `${sessionScopeKey}::${roundScopeKey}::${view}::${key}`;
  };

  const checkHoldSignature = (key: string | null): string | null => {
    if (!visible || !key) return null;
    if (pendingConfirm !== null || packages !== null || submitting || submittingRef.current) return null;
    if (key.startsWith('primary-')) {
      if (view !== 'main' || !app.isAdmin || !primarySpec || primarySpec.mode !== 'hold' || primarySpec.disabled) {
        return null;
      }
      if (key !== `primary-${primarySpec.key}`) return null;
      return holdSignatureFor(key);
    }
    if (key === 'more-RevertPhase') {
      if (view !== 'more' || !app.isAdmin || !revertHoldEnabled) return null;
      return holdSignatureFor(key);
    }
    if (key === 'more-Reveal') {
      if (view !== 'more' || !app.isAdmin || !revealHoldEnabled) return null;
      return holdSignatureFor(key);
    }
    return null;
  };

  const currentHoldTargetSignature = checkHoldSignature(holdKey);

  const isCurrentHoldValid =
    currentHoldTargetSignature !== null &&
    activeHoldSignatureRef.current === currentHoldTargetSignature;

  isHoldValidRef.current = () => {
    const sig = checkHoldSignature(activeHoldKeyRef.current);
    return sig !== null && activeHoldSignatureRef.current === sig;
  };

  if (holdModeRef.current === 'hold' && isCurrentHoldValid && holdKey) {
    if (holdKey.startsWith('primary-') && primarySpec) {
      holdCallbackRef.current = () => {
        void runAsyncAction(primarySpec.onExecute, {
          closeOnSuccess: primarySpec.closeOnSuccess,
          requireAdmin: true,
        });
      };
    } else if (holdKey === 'more-RevertPhase') {
      const ctx = capturedFlowContext();
      holdCallbackRef.current = () => {
        void runAsyncAction(() => app.executeFlow('RevertPhase', ctx), {
          returnMainOnSuccess: true,
          requireAdmin: true,
        });
      };
    } else if (holdKey === 'more-Reveal') {
      const ctx = capturedFlowContext();
      holdCallbackRef.current = () => {
        void runAsyncAction(() => app.executeFlow('Reveal', ctx), {
          returnMainOnSuccess: true,
          requireAdmin: true,
        });
      };
    }
  }

  useEffect(() => {
    if (holdModeRef.current === 'hold' && !isCurrentHoldValid) {
      clearHold(false);
    }
  }, [isCurrentHoldValid, clearHold]);

  if (!visible) return null;

  const isActionBlocked = () => submittingRef.current || activeHoldKeyRef.current !== null;

  const confirmEntries: Record<'swap' | 'restart' | 'end', ConfirmItem> = {
    swap: {
      key: 'swap',
      confirmTitle: '切换剧本？',
      confirmDesc: '选择新剧本后将重开本局，所有平板需要重新认领角色。',
      confirmActionText: '选择剧本',
      warn: false,
      onConfirm: async () => ({ ok: true, message: '' }),
    },
    restart: {
      key: 'restart',
      confirmTitle: '重新开始本局？',
      confirmDesc: '操作后所有平板需要重新认领角色，管理员权限会保留在当前平板。',
      confirmActionText: '重新开始',
      warn: true,
      onConfirm: () => app.adminAction('restart', undefined, adminContext),
    },
    end: {
      key: 'end',
      confirmTitle: '结束本局？',
      confirmDesc: '本局归档后清除当前进度，所有平板返回大厅。管理员身份保留。',
      confirmActionText: '结束本局',
      warn: true,
      onConfirm: () => app.adminAction('end', undefined, adminContext),
    },
  };

  const hostMoreCommands: {
    action: 'opening' | 'ask-status' | 'ask-rules';
    label: string;
    enabled: boolean;
  }[] = [
    {
      action: 'opening',
      label: '念开场白',
      enabled: app.api != null && app.online && ui.hostActions?.opening === true,
    },
    {
      action: 'ask-status',
      label: '问进度',
      enabled: app.api != null && app.online && ui.hostActions?.askStatus === true,
    },
    {
      action: 'ask-rules',
      label: '问规则',
      enabled: app.api != null && app.online && ui.hostActions?.askRules === true,
    },
  ];

  if (renderDrawer) {
    // 权限、动作选择和提交沿用现有控场。稿子上的最后一环不能代替真实的揭秘或复盘。
    const scope = [sessionScopeKey, roundScopeKey, app.myRoleId, app.taskIdentityEpoch, app.isAdmin,
      primarySpec?.key, ui.hostActions?.correctionId].join('|');
    const allowed = app.isAdmin && app.online && !!app.api;
    const valid = () => allowed && app.online && app.isAdmin && !isActionBlocked()
      && sessionScopeRef.current === sessionScopeKey && roundScopeRef.current === roundScopeKey
      && app.phaseSheetOpen && app.ui.revision === ui.revision;
    const dispatch = (enabled: boolean, action: PrimaryButtonSpec['onExecute'], closeOnSuccess = false) => {
      if (enabled && valid()) void runAsyncAction(action, { requireAdmin: true, closeOnSuccess });
    };
    const locked = !allowed || submitting;
    const primary = primarySpec?.key;
    // 普通玩家收不到管理员的开始按钮；两边一律先看主机目录的开局标记。
    const prepared = app.catalog.sessionStarted === false ||
      (app.catalog.sessionStarted === undefined && startCtl?.visible);
    const executePrimary = () => {
      if (primarySpec && primary !== 'EndGame') dispatch(!primarySpec.disabled, primarySpec.onExecute);
    };
    const correction = (confirm: boolean) => dispatch(Boolean(confirm ? ui.hostActions?.confirmCorrection : ui.hostActions?.dismissCorrection),
      () => app.adminAction(confirm ? 'confirm-correction' : 'dismiss-correction', undefined, adminContext));
    const admins = ui.adminRoleNames?.length ? ui.adminRoleNames.join('、') :
      (app.catalog.devices ?? []).filter(device => device.isAdmin).map(device => device.label).join('、');
    return renderDrawer({
      visible, onClose, scope, submitting, feedback, isAdmin: app.isAdmin, holdMs: HOLD_ACTION_MS,
      phases: displayPhases.map((row, index) => ({
        title: row.title, description: index === currentPhaseIndex ? ui.hint ?? undefined : undefined,
      })),
      currentPhaseIndex,
      mode: prepared ? 'pre' : (ui.remainingCheckpoints ?? 0) > 0 ? 'checkpoint' :
        hasPendingCorrection ? 'correction' : isLastPhase ? 'last' : 'mid',
      remainingCheckpoints: ui.remainingCheckpoints ?? 0,
      showCorrection: hasPendingCorrection,
      correctionText: ui.hostActions?.correctionText ?? '主持人提议调整当前进度或状态。',
      adminName: admins, adminAvatar: { kind: 'initials', name: admins || '未定' }, paused: isPaused,
      devices: (app.catalog.devices ?? []).map(d => ({
        id: d.id, name: d.label, isAdmin: d.isAdmin, isSelf: d.isSelf, online: d.online !== false,
        avatar: { kind: 'initials', name: d.label },
      })),
      primaryAction: {
        label: primary === 'Advance' ? nextPhase?.title ?? '进入下一环节'
          : primary === 'OverrideCheckpoint' ? '仍然进入\n' + (nextPhase?.title ?? '下一环节')
          : primarySpec?.label.replace(/^按住/, '') ?? '等待主持',
        disabled: locked || !primarySpec || primarySpec.disabled,
        end: primary === 'EndGame', onExecute: executePrimary,
      },
      disabled: {
        pause: locked || pauseBtnDisabled, replay: locked || !replayEnabled,
        revert: locked || !revertHoldEnabled, reveal: locked || !revealHoldEnabled,
        opening: locked || !ui.hostActions?.opening, 'ask-status': locked || !ui.hostActions?.askStatus,
        'ask-rules': locked || !ui.hostActions?.askRules, manage: locked,
        confirm: locked || !ui.hostActions?.confirmCorrection, ignore: locked || !ui.hostActions?.dismissCorrection,
      },
      onStartGame: executePrimary, onAdvancePhase: executePrimary, onOverrideCheckpoint: executePrimary,
      onTogglePause: () => dispatch(!pauseBtnDisabled, () => app.executeFlow('PauseResume', capturedFlowContext())),
      onReplay: () => dispatch(replayEnabled, () => app.adminAction('replay', undefined, adminContext)),
      onConfirmCorrection: () => correction(true), onDismissCorrection: () => correction(false),
      onHostCommand: action => dispatch(hostMoreCommands.some(cmd => cmd.action === action && cmd.enabled),
        () => app.adminAction(action, undefined, adminContext)),
      onRevertPhase: () => dispatch(revertHoldEnabled, () => app.executeFlow('RevertPhase', capturedFlowContext())),
      onRevealTruth: () => dispatch(revealHoldEnabled, () => app.executeFlow('Reveal', capturedFlowContext())),
      onRestartGame: () => dispatch(true, confirmEntries.restart.onConfirm, true),
      onEndGame: () => dispatch(true, confirmEntries.end.onConfirm, true),
      onHoldSound: playSfx,
      stories: (packages ?? []).map((p, index) => ({ id: p.id, title: p.title, playerCount: p.playerCount, cover: null, paletteIndex: index })),
      onRequestStories: async () => {
        if (!valid()) return false;
        let ready = false;
        await runAsyncAction(async () => {
          const list = await app.fetchPackages(true);
          return { ok: list.length > 0, message: list.length ? '' : '当前没有可选的剧本', list };
        }, {
          requireAdmin: true,
          onSuccessData: res => {
            if (roundScopeRef.current !== roundScopeKey) return;
            setPackageContext(adminContext);
            setPackages(res.list);
            ready = true;
          },
        });
        return ready;
      },
      onSelectStory: id => {
        const pkg = packages?.find(row => row.id === id);
        if (pkg && valid() && packageContext?.expectedRevision === app.ui.revision) void handleSelectPackage(pkg);
      },
    });
  }

  const isPrimaryHolding = primarySpec !== null && holdKey === `primary-${primarySpec.key}`;
  const lineHoldFraction = isPrimaryHolding && primarySpec?.lightLineOnHold ? holdProg : 0;

  return (
    <View style={styles.overlay} pointerEvents="box-none">
      <Pressable
        testID="phase-sheet-backdrop"
        accessibilityRole="button"
        accessibilityLabel="关闭控场面板"
        style={[styles.dim, { backgroundColor: shadeCol }]}
        onPress={handleBackdropPress}
      />

      <GestureDetector gesture={closePan}>
        <Animated.View
          testID="phase-sheet-panel"
          accessibilityLabel="控场"
          onAccessibilityEscape={handleRequestClose}
          style={[
            styles.panel,
            {
              width: panelWidth,
              backgroundColor: palette.panel,
              borderColor: hairCol,
              shadowColor: APP_COLORS.black,
              ...(Platform.OS === 'web'
                ? ({
                    boxShadow: `0 0 0 1px ${hairCol}, 0 30px 70px -20px ${designAlpha(APP_COLORS.black, 0.55)}`,
                  } as unknown as Record<string, unknown>)
                : null),
            },
            panelAnimStyle,
          ]}
        >
          {view === 'main' ? (
            <View style={styles.view}>
              <Text testID="phase-admin-names" accessibilityLiveRegion="polite"
                style={[styles.adminNames, { color: palette.ink2, borderBottomColor: hairCol }]}>
                {adminCaption(ui)}
              </Text>
              <ScrollView
                ref={routeScrollRef}
                testID="phase-route-scroll"
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.routeContent}
                onLayout={(e) => {
                  routeHeightRef.current = e.nativeEvent.layout.height;
                  scrollToCurrentPhase(false);
                }}
                style={[
                  styles.route,
                  isPaused ? styles.routePaused : null,
                  Platform.OS === 'web'
                    ? ({
                        WebkitMaskImage: `linear-gradient(transparent, ${APP_COLORS.black} 26px, ${APP_COLORS.black} calc(100% - 26px), transparent)`,
                        maskImage: `linear-gradient(transparent, ${APP_COLORS.black} 26px, ${APP_COLORS.black} calc(100% - 26px), transparent)`,
                      } as unknown as Record<string, unknown>)
                    : null,
                ]}
              >
                {displayPhases.map((phase, index) => {
                  const isFirst = index === 0;
                  const isLast = index === displayPhases.length - 1;
                  const isCurrent = index === currentPhaseIndex;
                  const isDone = index < currentPhaseIndex;

                  const titleColor = isCurrent ? palette.brass : isDone ? palette.ink3 : palette.ink2;

                  return (
                    <View
                      key={`${index}-${phase.title}`}
                      testID={`phase-row-${index}`}
                      onLayout={(e) => {
                        rowOffsetsRef.current[index] = e.nativeEvent.layout.y;
                        if (isCurrent) {
                          scrollToCurrentPhase(false);
                        }
                      }}
                      style={styles.row}
                    >
                      {/* 贯穿全剧的单条竖线：走过与按住推进时点亮 */}
                      {isCurrent ? (
                        <>
                          {!isFirst ? (
                            <View
                              pointerEvents="none"
                              style={[
                                styles.lineSeg,
                                { top: 0, height: 32, backgroundColor: palette.brass },
                              ]}
                            />
                          ) : null}
                          {!isLast ? (
                            <View
                              pointerEvents="none"
                              style={[
                                styles.lineSeg,
                                { top: 31, bottom: 0, backgroundColor: hairCol, overflow: 'hidden' },
                              ]}
                            >
                              {lineHoldFraction > 0 ? (
                                <View
                                  testID="phase-line-hold-fill"
                                  style={{
                                    width: '100%',
                                    height: `${Math.round(lineHoldFraction * 100)}%`,
                                    backgroundColor: palette.brass,
                                  }}
                                />
                              ) : null}
                            </View>
                          ) : null}
                        </>
                      ) : !(isFirst && isLast) ? (
                        <View
                          pointerEvents="none"
                          style={[
                            styles.lineSeg,
                            isFirst
                              ? { top: 20, bottom: 0 }
                              : isLast
                                ? { top: 0, height: 20 }
                                : { top: 0, bottom: 0 },
                            { backgroundColor: isDone ? palette.brass : hairCol },
                          ]}
                        />
                      ) : null}

                      {/* 节点圆点 */}
                      {isCurrent ? (
                        <View pointerEvents="none" style={styles.nodeCurWrap}>
                          {roadmapPulse ? (
                            <DesignGlowLayer
                              testID="phase-roadmap-pulse"
                              animation={roadmapPulse}
                              color={palette.brass}
                              borderRadius={7}
                              spread={6}
                            />
                          ) : (
                            <View
                              style={[
                                styles.nodeCurHalo,
                                { backgroundColor: designAlpha(palette.brass, 0.2) },
                              ]}
                            />
                          )}
                          <View style={[styles.nodeCur, { backgroundColor: palette.brass }]} />
                        </View>
                      ) : (
                        <View
                          pointerEvents="none"
                          style={[
                            styles.nodeDot,
                            isDone
                              ? { backgroundColor: palette.brass }
                              : {
                                  backgroundColor: palette.panel,
                                  borderWidth: 1.5,
                                  borderColor: palette.ink3,
                                },
                          ]}
                        />
                      )}

                      <Text
                        style={[
                          isCurrent ? styles.rowTitleCur : styles.rowTitle,
                          { color: titleColor },
                        ]}
                      >
                        {phase.title}
                      </Text>

                      {isCurrent ? (
                        <View style={styles.moreCur}>
                          {(ui.remainingCheckpoints ?? 0) > 0 && (
                            <Text testID="checkpoint-remaining" style={[styles.say, {color:palette.ink}]}>
                              还有 {ui.remainingCheckpoints} 个卡点没过
                            </Text>
                          )}
                          {ui.hint ? (
                            <Text style={[styles.say, { color: palette.ink2 }]}>{ui.hint}</Text>
                          ) : null}

                          {hasPendingCorrection ? (
                            <View
                              testID="phase-correction-card"
                              style={[styles.correctionCard, { backgroundColor: washCol }]}
                            >
                              <Text style={[styles.correctionTitle, { color: palette.brass }]}>
                                待确认 AI 纠错
                              </Text>
                              <Text style={[styles.correctionBody, { color: palette.ink2 }]}>
                                {ui.hostActions?.correctionText ?? '主持人提议调整当前进度或状态。'}
                              </Text>
                              <View style={styles.correctionBtns}>
                                <ActionPressable
                                  testID="phase-ctrl-confirm-correction"
                                  accessibilityRole="button"
                                  accessibilityLabel="确认 AI 纠错"
                                  accessibilityState={{
                                    disabled: !ui.hostActions?.confirmCorrection || !app.online || submitting,
                                  }}
                                  disabled={!ui.hostActions?.confirmCorrection || !app.online || submitting}
                                  onPress={() => {
                                    if (isActionBlocked()) return;
                                    playSfx('tap');
                                    void runAsyncAction(
                                      () => app.adminAction('confirm-correction', undefined, adminContext),
                                      { requireAdmin: true },
                                    );
                                  }}
                                  style={[
                                    styles.correctionBtn,
                                    {
                                      backgroundColor: palette.brass,
                                      opacity: ui.hostActions?.confirmCorrection && app.online && !submitting ? 1 : 0.45,
                                    },
                                  ]}
                                >
                                  <Text style={[styles.correctionBtnText, { color: palette.on }]}>确认</Text>
                                </ActionPressable>
                                <ActionPressable
                                  testID="phase-ctrl-dismiss-correction"
                                  accessibilityRole="button"
                                  accessibilityLabel="忽略 AI 纠错"
                                  accessibilityState={{
                                    disabled: !ui.hostActions?.dismissCorrection || !app.online || submitting,
                                  }}
                                  disabled={!ui.hostActions?.dismissCorrection || !app.online || submitting}
                                  onPress={() => {
                                    if (isActionBlocked()) return;
                                    playSfx('tap');
                                    void runAsyncAction(
                                      () => app.adminAction('dismiss-correction', undefined, adminContext),
                                      { requireAdmin: true },
                                    );
                                  }}
                                  style={[
                                    styles.correctionBtn,
                                    {
                                      borderWidth: 1,
                                      borderColor: hairCol,
                                      opacity: ui.hostActions?.dismissCorrection && app.online && !submitting ? 1 : 0.45,
                                    },
                                  ]}
                                >
                                  <Text style={[styles.correctionBtnText, { color: palette.ink2 }]}>忽略</Text>
                                </ActionPressable>
                              </View>
                            </View>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </ScrollView>

              {feedback ? (
                <Text
                  testID="phase-sheet-feedback"
                  accessibilityRole="alert"
                  style={[styles.feedback, { color: palette.warn }]}
                >
                  {feedback}
                </Text>
              ) : null}

              {app.isAdmin ? (
                <View style={styles.foot}>
                  {primarySpec ? (
                    <Pressable
                      testID="phase-primary-btn"
                      accessibilityRole="button"
                      accessibilityLabel={primarySpec.label}
                      accessibilityState={{ disabled: primarySpec.disabled }}
                      disabled={primarySpec.disabled}
                      onPress={
                        primarySpec.mode === 'tap'
                          ? () => {
                              if (isActionBlocked()) return;
                              playSfx('tap');
                              void runAsyncAction(primarySpec.onExecute, {
                                closeOnSuccess: primarySpec.closeOnSuccess,
                                requireAdmin: true,
                              });
                            }
                          : undefined
                      }
                      onPressIn={
                        primarySpec.mode === 'hold'
                          ? () => {
                              const key = `primary-${primarySpec.key}`;
                              beginHold(key, holdSignatureFor(key), HOLD_ACTION_MS, () => {
                                void runAsyncAction(primarySpec.onExecute, {
                                  closeOnSuccess: primarySpec.closeOnSuccess,
                                  requireAdmin: true,
                                });
                              });
                            }
                          : undefined
                      }
                      onPressOut={
                        primarySpec.mode === 'hold'
                          ? () => {
                              if (activeHoldKeyRef.current === `primary-${primarySpec.key}`) {
                                clearHold(true);
                              }
                            }
                          : undefined
                      }
                      style={[
                        styles.goBtn,
                        primarySpec.tone === 'warn'
                          ? { backgroundColor: palette.warn }
                          : primarySpec.tone === 'off'
                            ? { backgroundColor: washCol }
                            : { backgroundColor: palette.brass },
                        primarySpec.disabled && primarySpec.tone !== 'off' ? { opacity: 0.48 } : null,
                      ]}
                    >
                      {isPrimaryHolding && <PhaseHoldFill progress={holdProg} color={holdFillCol} testID="phase-primary-fill" />}
                      <Text
                        style={[
                          styles.goBtnText,
                          primarySpec.tone === 'off'
                            ? { color: palette.ink2, fontWeight: '500' }
                            : { color: palette.on, fontWeight: '600' },
                        ]}
                      >
                        {primarySpec.label}
                      </Text>
                    </Pressable>
                  ) : null}

                  <View style={[styles.tools, { borderTopColor: hairCol }]}>
                    <ActionPressable
                      testID="phase-tool-pause"
                      accessibilityRole="button"
                      accessibilityLabel={isPaused ? '已暂停，点击继续' : '暂停本局'}
                      accessibilityState={{ disabled: pauseBtnDisabled, selected: isPaused }}
                      disabled={pauseBtnDisabled}
                      onPress={() => {
                        if (isActionBlocked()) return;
                        playSfx('tap');
                        void runAsyncAction(
                          () => app.executeFlow('PauseResume', capturedFlowContext()),
                          { requireAdmin: true },
                        );
                      }}
                      style={[styles.toolBtn, pauseBtnDisabled ? { opacity: 0.42 } : null]}
                    >
                      <ToolIcon kind="pause" color={isPaused ? palette.brass : palette.ink2} />
                      <Text style={[styles.toolLabel, { color: isPaused ? palette.brass : palette.ink2 }]}>
                        {isPaused ? '已暂停' : '暂停'}
                      </Text>
                    </ActionPressable>

                    <ActionPressable
                      testID="phase-tool-replay"
                      accessibilityRole="button"
                      accessibilityLabel="重播"
                      accessibilityState={{ disabled: !replayEnabled }}
                      disabled={!replayEnabled}
                      onPress={() => {
                        if (isActionBlocked()) return;
                        playSfx('tap');
                        void runAsyncAction(
                          () => app.adminAction('replay', undefined, adminContext),
                          { requireAdmin: true },
                        );
                      }}
                      style={[styles.toolBtn, !replayEnabled ? { opacity: 0.42 } : null]}
                    >
                      <ToolIcon kind="replay" color={palette.ink2} />
                      <Text style={[styles.toolLabel, { color: palette.ink2 }]}>重播</Text>
                    </ActionPressable>

                    <ActionPressable
                      testID="phase-tool-devices"
                      accessibilityRole="button"
                      accessibilityLabel="设备"
                      onPress={() => {
                        if (isActionBlocked()) return;
                        playSfx('tap');
                        onOpenDevices?.();
                      }}
                      style={styles.toolBtn}
                    >
                      <ToolIcon kind="dev" color={palette.ink2} />
                      <Text style={[styles.toolLabel, { color: palette.ink2 }]}>设备</Text>
                    </ActionPressable>

                    <ActionPressable
                      testID="phase-tool-more"
                      accessibilityRole="button"
                      accessibilityLabel="更多"
                      onPress={() => {
                        if (isActionBlocked()) return;
                        playSfx('tap');
                        setFeedback(null);
                        setFeedbackIsError(false);
                        setView('more');
                      }}
                      style={styles.toolBtn}
                    >
                      <ToolIcon kind="more" color={palette.ink2} />
                      <Text style={[styles.toolLabel, { color: palette.ink2 }]}>更多</Text>
                    </ActionPressable>
                  </View>
                </View>
              ) : null}
            </View>
          ) : (
            <View testID="phase-more-view" style={styles.view}>
              <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.moreList}
              >
                {hostMoreCommands.map((cmd) => {
                  const disabled = !cmd.enabled || submitting;
                  return (
                    <ActionPressable
                      key={cmd.action}
                      testID={`phase-more-${cmd.action}`}
                      accessibilityRole="button"
                      accessibilityLabel={cmd.label}
                      accessibilityState={{ disabled }}
                      disabled={disabled}
                      onPress={() => {
                        if (isActionBlocked()) return;
                        playSfx('tap');
                        void runAsyncAction(
                          () => app.adminAction(cmd.action, undefined, adminContext),
                          { requireAdmin: true },
                        );
                      }}
                      style={[styles.moreRow, disabled ? styles.moreRowDisabled : null]}
                    >
                      <Text style={[styles.moreRowText, { color: disabled ? palette.ink3 : palette.ink }]}>
                        {cmd.label}
                      </Text>
                    </ActionPressable>
                  );
                })}

                <View style={[styles.hr, { backgroundColor: hairCol }]} />

                <Pressable
                  testID="phase-more-RevertPhase"
                  accessibilityRole="button"
                  accessibilityLabel="按住退回上一环"
                  accessibilityState={{ disabled: !revertHoldEnabled }}
                  disabled={!revertHoldEnabled}
                  onPressIn={() =>
                    beginHold(
                      'more-RevertPhase',
                      holdSignatureFor('more-RevertPhase'),
                      HOLD_ACTION_MS,
                      () => {
                        void runAsyncAction(
                          () => app.executeFlow('RevertPhase', capturedFlowContext()),
                          { returnMainOnSuccess: true, requireAdmin: true },
                        );
                      },
                    )
                  }
                  onPressOut={() => {
                    if (activeHoldKeyRef.current === 'more-RevertPhase') {
                      clearHold(true);
                    }
                  }}
                  style={[styles.moreRow, !revertHoldEnabled ? styles.moreRowDisabled : null]}
                >
                  {holdKey === 'more-RevertPhase' && holdProg > 0 ? (
                    <View
                      pointerEvents="none"
                      style={[
                        styles.moreHoldFill,
                        {
                          width: `${Math.round(holdProg * 100)}%`,
                          backgroundColor: designAlpha(palette.warn, 0.26),
                        },
                      ]}
                    />
                  ) : null}
                  <Text
                    style={[
                      styles.moreRowText,
                      { color: !revertHoldEnabled ? palette.ink3 : palette.ink },
                    ]}
                  >
                    按住退回上一环
                  </Text>
                </Pressable>

                <Pressable
                  testID="phase-more-Reveal"
                  accessibilityRole="button"
                  accessibilityLabel="按住公开真相"
                  accessibilityState={{ disabled: !revealHoldEnabled }}
                  disabled={!revealHoldEnabled}
                  onPressIn={() =>
                    beginHold(
                      'more-Reveal',
                      holdSignatureFor('more-Reveal'),
                      HOLD_ACTION_MS,
                      () => {
                        void runAsyncAction(
                          () => app.executeFlow('Reveal', capturedFlowContext()),
                          { returnMainOnSuccess: true, requireAdmin: true },
                        );
                      },
                    )
                  }
                  onPressOut={() => {
                    if (activeHoldKeyRef.current === 'more-Reveal') {
                      clearHold(true);
                    }
                  }}
                  style={[styles.moreRow, !revealHoldEnabled ? styles.moreRowDisabled : null]}
                >
                  {holdKey === 'more-Reveal' && holdProg > 0 ? (
                    <View
                      pointerEvents="none"
                      style={[
                        styles.moreHoldFill,
                        {
                          width: `${Math.round(holdProg * 100)}%`,
                          backgroundColor: designAlpha(palette.warn, 0.26),
                        },
                      ]}
                    />
                  ) : null}
                  <Text
                    style={[
                      styles.moreRowText,
                      { color: !revealHoldEnabled ? palette.ink3 : palette.ink },
                    ]}
                  >
                    按住公开真相
                  </Text>
                </Pressable>

                <View style={[styles.hr, { backgroundColor: hairCol }]} />

                <ActionPressable
                  testID="phase-more-swap"
                  accessibilityRole="button"
                  accessibilityLabel="切换剧本"
                  accessibilityState={{ disabled: app.api == null || submitting }}
                  disabled={app.api == null || submitting}
                  onPress={() => {
                    if (isActionBlocked()) return;
                    playSfx('tap');
                    setPendingConfirm(confirmEntries.swap);
                  }}
                  style={[styles.moreRow, app.api == null || submitting ? styles.moreRowDisabled : null]}
                >
                  <Text style={[styles.moreRowText, { color: app.api == null ? palette.ink3 : palette.ink }]}>
                    切换剧本
                  </Text>
                </ActionPressable>

                <ActionPressable
                  testID="phase-more-restart"
                  accessibilityRole="button"
                  accessibilityLabel="重新开始"
                  accessibilityState={{ disabled: app.api == null || submitting }}
                  disabled={app.api == null || submitting}
                  onPress={() => {
                    if (isActionBlocked()) return;
                    playSfx('tap');
                    setPendingConfirm(confirmEntries.restart);
                  }}
                  style={[styles.moreRow, app.api == null || submitting ? styles.moreRowDisabled : null]}
                >
                  <Text style={[styles.moreRowText, { color: app.api == null ? palette.ink3 : palette.warn }]}>
                    重新开始
                  </Text>
                </ActionPressable>

                <ActionPressable
                  testID="phase-more-end"
                  accessibilityRole="button"
                  accessibilityLabel="结束本局"
                  accessibilityState={{ disabled: app.api == null || submitting }}
                  disabled={app.api == null || submitting}
                  onPress={() => {
                    if (isActionBlocked()) return;
                    playSfx('tap');
                    setPendingConfirm(confirmEntries.end);
                  }}
                  style={[styles.moreRow, app.api == null || submitting ? styles.moreRowDisabled : null]}
                >
                  <Text style={[styles.moreRowText, { color: app.api == null ? palette.ink3 : palette.warn }]}>
                    结束本局
                  </Text>
                </ActionPressable>
              </ScrollView>

              {feedback ? (
                <Text
                  testID="phase-sheet-feedback"
                  accessibilityRole="alert"
                  style={[styles.feedback, { color: palette.warn }]}
                >
                  {feedback}
                </Text>
              ) : null}

              <View style={styles.foot}>
                <ActionPressable
                  testID="phase-more-back"
                  accessibilityRole="button"
                  accessibilityLabel="返回"
                  onPress={() => {
                    if (isActionBlocked()) return;
                    playSfx('tap');
                    setFeedback(null);
                    setFeedbackIsError(false);
                    setView('main');
                  }}
                  style={[styles.goBtn, { backgroundColor: washCol }]}
                >
                  <Text style={[styles.goBtnText, { color: palette.ink, fontWeight: '600' }]}>返回</Text>
                </ActionPressable>
              </View>
            </View>
          )}
        </Animated.View>
      </GestureDetector>

      {/* 切换剧本 / 重新开始 / 结束本局 二次确认 */}
      <GlassModal
        visible={pendingConfirm != null}
        variant="dialog"
        dialogMaxWidth={440}
        blurDim={false}
        dimBackground={shadeCol}
        onClose={() => setPendingConfirm(null)}
      >
        <Text style={[styles.dlgTitle, { color: palette.ink }]}>
          {pendingConfirm?.confirmTitle}
        </Text>
        <Text style={[styles.dlgBody, { color: palette.ink2 }]}>
          {pendingConfirm?.confirmDesc}
        </Text>
        <View style={styles.dlgBtns}>
          <ActionPressable
            testID="phase-confirm-cancel"
            accessibilityRole="button"
            accessibilityLabel="取消"
            hitSlop={{ top: 2, bottom: 2 }}
            onPress={() => setPendingConfirm(null)}
            style={[styles.dlgBtn, { borderColor: lineCol, borderWidth: 1 }]}
          >
            <Text style={[styles.dlgBtnText, { color: palette.ink2 }]}>取消</Text>
          </ActionPressable>
          <ActionPressable
            testID="phase-confirm-ok"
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
              style={[
                styles.dlgBtnText,
                { color: pendingConfirm?.warn ? APP_COLORS.white : palette.on, fontWeight: '600' },
              ]}
            >
              {pendingConfirm?.confirmActionText ?? '确认'}
            </Text>
          </ActionPressable>
        </View>
      </GlassModal>

      {/* 切换剧本列表 */}
      <GlassModal
        visible={packages != null}
        variant="dialog"
        blurDim={false}
        dimBackground={shadeCol}
        onClose={() => {
          setPackages(null);
          setPackageContext(null);
        }}
      >
        <Text style={[styles.dlgTitle, { color: palette.ink }]}>选择剧本</Text>
        <ScrollView style={styles.pkgScroll}>
          {packages && packages.length > 0 ? (
            packages.map((p) => (
              <ActionPressable
                key={p.id}
                accessibilityRole="button"
                accessibilityLabel={`选择剧本 ${p.title}，${p.playerCount} 人`}
                onPress={() => void handleSelectPackage(p)}
                style={[styles.pkgRow, { borderBottomColor: lineCol }]}
              >
                <Text style={[styles.pkgTitle, { color: palette.ink }]}>{p.title}</Text>
                <Text style={[styles.pkgMeta, { color: palette.ink3 }]}>{p.playerCount} 人</Text>
              </ActionPressable>
            ))
          ) : (
            <Text style={[styles.pkgEmpty, { color: palette.ink3 }]}>没有可开局的剧本</Text>
          )}
        </ScrollView>
        <ActionPressable
          testID="phase-packages-close"
          accessibilityRole="button"
          accessibilityLabel="关闭剧本列表"
          hitSlop={{ top: 2, bottom: 2 }}
          onPress={() => {
            setPackages(null);
            setPackageContext(null);
          }}
          style={[styles.dlgBtn, { borderColor: lineCol, borderWidth: 1, flex: 0 }]}
        >
          <Text style={[styles.dlgBtnText, { color: palette.ink2 }]}>关闭</Text>
        </ActionPressable>
      </GlassModal>
    </View>
  );
}

const ABS_FILL = {
  position: 'absolute' as const,
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
};

const styles = StyleSheet.create({
  overlay: {
    ...ABS_FILL,
    zIndex: 80,
  },
  dim: {
    ...ABS_FILL,
  },
  panel: {
    position: 'absolute',
    right: PANEL_EDGE,
    top: PANEL_EDGE,
    bottom: PANEL_EDGE,
    borderRadius: PANEL_RADIUS,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    shadowOpacity: 0.55,
    shadowRadius: 35,
    shadowOffset: { width: 0, height: 15 },
    elevation: 20,
  },
  view: {
    flex: 1,
    minHeight: 0,
  },
  adminNames: {
    fontFamily: FONT.serif,
    fontSize: TYPE_SCALE.prose,
    lineHeight: LEADING.body,
    marginHorizontal: SPACE[6],
    paddingVertical: SPACE[4],
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  route: {
    flex: 1,
    minHeight: 0,
  },
  routePaused: {
    opacity: 0.38,
  },
  routeContent: {
    paddingTop: SPACE[8],
    paddingHorizontal: SPACE[8],
    paddingBottom: SPACE[6],
  },
  row: {
    position: 'relative',
    paddingLeft: SPACE[8],
    paddingBottom: SPACE[2],
  },
  lineSeg: {
    position: 'absolute',
    left: 6,
    width: SHAPE.rim,
  },
  nodeDot: {
    position: 'absolute',
    left: 3,
    top: 16,
    width: 8,
    height: 8,
    borderRadius: 4,
    zIndex: 1,
  },
  nodeCurWrap: {
    position: 'absolute',
    left: 0,
    top: 24,
    width: 14,
    height: 14,
    zIndex: 1,
  },
  nodeCur: {
    width: 14,
    height: 14,
    borderRadius: 7,
  },
  nodeCurHalo: {
    position: 'absolute',
    top: -6,
    left: -6,
    right: -6,
    bottom: -6,
    borderRadius: 13,
  },
  rowTitle: {
    textAlign: 'left',
    fontVariant: ['tabular-nums'],
    fontFamily: FONT.serif,
    fontSize: TYPE_SCALE.section,
    lineHeight: TYPE_SCALE.display,
  },
  rowTitleCur: {
    textAlign: 'left',
    fontVariant: ['tabular-nums'],
    fontFamily: FONT.serif,
    fontWeight: '600',
    fontSize: TYPE_SCALE.title,
    lineHeight: TYPE_SCALE.display + SPACE[1],
    paddingTop: SPACE[2],
  },
  moreCur: {
    paddingTop: 0,
  },
  say: {
    fontSize: TYPE_SCALE.prose,
    lineHeight: LEADING.body,
    paddingTop: SPACE[2],
    paddingBottom: SPACE[4],
  },
  correctionCard: {
    borderRadius: SHAPE.inset,
    paddingHorizontal: SPACE[4],
    paddingVertical: SPACE[4],
    marginBottom: SPACE[4],
    gap: SPACE[2],
  },
  correctionTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  correctionBody: {
    fontSize: 15,
    lineHeight: LEADING.body,
  },
  correctionBtns: {
    flexDirection: 'row',
    gap: SPACE[2],
  },
  correctionBtn: {
    flex: 1,
    minHeight: targetFor(Platform.OS),
    borderRadius: SHAPE.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  correctionBtnText: {
    lineHeight: LEADING.control,
    fontSize: 15,
    fontWeight: '500',
  },
  foot: {
    paddingTop: 4,
    paddingHorizontal: SPACE[6],
    paddingBottom: SPACE[4],
  },
  goBtn: {
    position: 'relative',
    width: '100%',
    minHeight: 64,
    borderRadius: SHAPE.capsule,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    paddingHorizontal: SPACE[4],
    paddingVertical: SPACE[2],
  },
  goBtnText: {
    fontFamily: FONT.serif,
    fontSize: TYPE_SCALE.section,
    lineHeight: LEADING.prose,
    textAlign: 'center',
  },
  tools: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: SPACE[2],
    marginTop: SPACE[4],
  },
  toolBtn: {
    flex: 1,
    minHeight: 64,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACE[2],
  },
  toolLabel: {
    fontFamily: FONT.serif,
    fontSize: TYPE_SCALE.body,
    textAlign: 'center',
  },
  moreList: {
    paddingVertical: SPACE[6],
    paddingHorizontal: SPACE[8],
  },
  moreRow: {
    position: 'relative',
    minHeight: 52,
    paddingHorizontal: 12,
    marginHorizontal: -12,
    borderRadius: 12,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  moreRowDisabled: {
    opacity: 0.55,
  },
  moreRowText: {
    fontFamily: FONT.serif,
    fontSize: TYPE_SCALE.section,
  },
  moreHoldFill: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 0,
    borderRadius: 12,
  },
  hr: {
    height: 1,
    marginVertical: SPACE[4],
  },
  feedback: {
    fontSize: 13,
    lineHeight: 19,
    paddingHorizontal: 24,
    paddingBottom: 8,
    textAlign: 'center',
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
    marginBottom: SPACE[6],
  },
  dlgBtns: {
    flexDirection: 'row',
    gap: SPACE[2],
  },
  dlgBtn: {
    flex: 1,
    minHeight: SHAPE.androidTouch,
    borderRadius: SHAPE.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dlgBtnText: {
    fontSize: 15,
  },
  pkgScroll: {
    maxHeight: 260,
    marginBottom: SPACE[4],
  },
  pkgRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: SPACE[4],
    borderBottomWidth: 1,
  },
  pkgTitle: {
    flexShrink: 1,
    fontSize: TYPE_SCALE.prose,
    fontWeight: '500',
  },
  pkgMeta: {
    fontSize: 13,
  },
  pkgEmpty: {
    textAlign: 'center',
    paddingVertical: 20,
  },
});
