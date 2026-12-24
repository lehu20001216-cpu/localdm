import React, { useEffect, useRef, useState } from 'react';
import { useAppState } from '../data/AppStateContext';
import type { AdminActionContext, PackageSummary, PhaseItem, UiControl } from '../data/models';
import { HOLD_ACTION_MS } from '../components/usePhaseHold';
import { playSfx } from '../utils/sfx';
import { publicCoverRoute } from '../data/publicStoryCover';
import { Phase, type PhaseCommand } from '../v3/Phase';
import { Takeover } from '../v3/Takeover';
import { usePublicStoryCovers } from './usePublicStoryCovers';
import { useDevices } from './useDevices';
import { V2Screen } from './V2Screen';

interface PrimarySpec {
  key: string;
  hint: string;
  label: string;
  disabled: boolean;
  onExecute: () => Promise<{ ok: boolean; message: string }>;
  closeOnSuccess?: boolean;
}

/**
 * 带本面板的数据：真实会话状态、权限、一次只跑一件事、局面变了就不执行。
 */
export function PhasePort({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const app = useAppState();
  const ui = app.ui;

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [packages, setPackages] = useState<PackageSummary[] | null>(null);
  const [packageContext, setPackageContext] = useState<AdminActionContext | null>(null);
  const [takeoverOpen, setTakeoverOpen] = useState(false);

  const mountedRef = useRef(true);
  const submittingRef = useRef(false);
  const actionSeqRef = useRef(0);
  const openEpochRef = useRef(0);
  const sessionScopeRef = useRef('');
  const roundScopeRef = useRef('');
  const isAdminRef = useRef(app.isAdmin);
  isAdminRef.current = app.isAdmin;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const sessionScopeKey = `${ui.sessionId ?? ''}::${ui.contentGeneration ?? 0}`;
  const roundScopeKey = `${ui.phaseId ?? ''}::${ui.revision ?? 0}`;
  sessionScopeRef.current = sessionScopeKey;
  roundScopeRef.current = roundScopeKey;

  useEffect(() => {
    openEpochRef.current += 1;
    if (!visible) {
      actionSeqRef.current += 1;
      submittingRef.current = false;
      setSubmitting(false);
      setFeedback(null);
      setPackages(null);
      setPackageContext(null);
      setTakeoverOpen(false);
    }
  }, [visible]);

  useEffect(() => {
    actionSeqRef.current += 1;
    submittingRef.current = false;
    setSubmitting(false);
    setFeedback(null);
    setPackages(null);
    setPackageContext(null);
  }, [ui.sessionId, ui.contentGeneration]);

  useEffect(() => {
    if (!app.isAdmin) {
      setPackages(null);
      setPackageContext(null);
    } else {
      setTakeoverOpen(false);
    }
  }, [app.isAdmin]);

  const devices = useDevices();
  const generation = app.catalog.generation;
  const covers = usePublicStoryCovers(app.online && packages ? app.api : null, generation, 'swap:' + sessionScopeKey,
    (packages ?? []).map((pkg) => ({ route: pkg.publicCoverUrl, packageId: pkg.id })));
  const closeSwap = () => { setPackages(null); setPackageContext(null); };

  if (!visible) return null;

  const adminContext: AdminActionContext = app.adminActionContext?.() ?? {
    sessionId: ui.sessionId ?? '',
    contentGeneration: ui.contentGeneration ?? 0,
    phaseId: ui.phaseId ?? '',
    expectedRevision: ui.revision ?? 0,
  };

  const phases = ui.phases ?? [];
  const controls = ui.controls ?? [];
  const displayPhases: PhaseItem[] = phases.length > 0
    ? phases
    : [{ title: ui.phaseTitle || '等待开局', status: 'Current' }];
  const foundCurrent = displayPhases.findIndex((p) => p.status === 'Current');
  const currentPhaseIndex = foundCurrent >= 0
    ? foundCurrent
    : Math.max(0, Math.min(displayPhases.length - 1, (ui.phaseIndex ?? 1) - 1));
  const nextPhase = currentPhaseIndex >= 0 && currentPhaseIndex + 1 < displayPhases.length
    ? displayPhases[currentPhaseIndex + 1]
    : undefined;
  const isLastPhase = phases.length > 0 && currentPhaseIndex >= displayPhases.length - 1;

  const findCtl = (kind: string): UiControl | undefined => controls.find((c) => c.kind === kind);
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

  const runAsyncAction = async <T extends { ok: boolean; message: string }>(
    action: () => Promise<T>,
    opts?: {
      closeOnSuccess?: boolean;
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
    try {
      const res = await action();
      if (!isStillCurrent()) return;
      if (res.ok) {
        if (res.message) setFeedback(res.message);
        opts?.onSuccessData?.(res);
        if (opts?.closeOnSuccess) onCloseRef.current();
      } else {
        setFeedback(res.message || '操作失败，请重试');
      }
    } catch (err) {
      if (!isStillCurrent()) return;
      setFeedback(err instanceof Error && err.message ? err.message : '操作失败，请重试');
    } finally {
      if (mountedRef.current && actionSeqRef.current === seq) {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  };

  const getPrimarySpec = (): PrimarySpec | null => {
    if (!app.isAdmin) return null;
    const ctx = capturedFlowContext();
    if (isPaused) {
      return {
        key: 'PauseResume',
        hint: '按住',
        label: '接着玩',
        disabled: !pauseCtl?.enabled || submitting,
        onExecute: () => app.executeFlow('PauseResume', ctx),
      };
    }
    if (startCtl?.visible) {
      return {
        key: 'Start',
        hint: '按住',
        label: '开始这一局',
        disabled: !startCtl.enabled || submitting,
        onExecute: () => app.executeFlow('Start', ctx),
      };
    }
    if (advanceCtl?.visible) {
      if ((ui.remainingCheckpoints ?? 0) > 0) {
        const eligible = !!ui.canOverrideCheckpointGate && app.online && !app.hostBusy;
        return {
          key: 'OverrideCheckpoint',
          hint: '先不等，按住进入',
          label: nextPhase?.title ?? '下一环节',
          disabled: !eligible || submitting,
          onExecute: () => app.executeFlow('Advance', { ...ctx, overrideCheckpointGate: true }),
        };
      }
      if (nextPhase) {
        return {
          key: 'Advance',
          hint: '按住进入',
          label: nextPhase.title,
          disabled: !advanceCtl.enabled || !app.online || app.hostBusy || submitting,
          onExecute: () => app.executeFlow('Advance', ctx),
        };
      }
      return {
        key: 'EndGame',
        hint: '按住',
        label: '结束这一局',
        disabled: !advanceCtl.enabled || app.api == null || submitting,
        onExecute: () => app.adminAction('end', undefined, adminContext),
        closeOnSuccess: true,
      };
    }
    if (revealCtl?.visible) {
      return {
        key: 'Reveal',
        hint: '按住',
        label: '公开真相',
        disabled: !revealCtl.enabled || submitting,
        onExecute: () => app.executeFlow('Reveal', ctx),
      };
    }
    if (completeCtl?.visible) {
      return {
        key: 'Complete',
        hint: '按住',
        label: '进入复盘',
        disabled: !completeCtl.enabled || submitting,
        onExecute: () => app.executeFlow('Complete', ctx),
      };
    }
    if (isLastPhase) {
      return {
        key: 'EndGame',
        hint: '按住',
        label: '结束这一局',
        disabled: app.api == null || submitting,
        onExecute: () => app.adminAction('end', undefined, adminContext),
        closeOnSuccess: true,
      };
    }
    return null;
  };

  const primarySpec = getPrimarySpec();
  const scope = [
    sessionScopeKey,
    roundScopeKey,
    app.myRoleId,
    app.taskIdentityEpoch,
    app.isAdmin,
    primarySpec?.key,
    ui.hostActions?.correctionId,
  ].join('|');
  const allowed = app.isAdmin && app.online && !!app.api;
  const valid = () =>
    allowed &&
    app.online &&
    app.isAdmin &&
    !submittingRef.current &&
    sessionScopeRef.current === sessionScopeKey &&
    roundScopeRef.current === roundScopeKey &&
    app.phaseSheetOpen &&
    app.ui.revision === ui.revision;

  const dispatch = (
    enabled: boolean,
    action: PrimarySpec['onExecute'],
    closeOnSuccess = false,
  ) => {
    if (submittingRef.current) return;
    if (!app.online || !app.api) {
      setFeedback('当前离线，无法执行控场操作');
      return;
    }
    if (!app.isAdmin) {
      setFeedback('当前已非管理员，无法执行控场操作');
      return;
    }
    if (!enabled || !valid()) {
      setFeedback('局面已更新，请重新确认');
      return;
    }
    void runAsyncAction(action, { requireAdmin: true, closeOnSuccess });
  };

  const locked = !allowed || submitting;
  const primary = primarySpec?.key;
  const prepared = app.catalog.sessionStarted === false ||
    (app.catalog.sessionStarted === undefined && Boolean(startCtl?.visible));
  const host = ui.hostActions;
  const flow = (kind: 'PauseResume' | 'RevertPhase' | 'Reveal') => () => app.executeFlow(kind, capturedFlowContext());
  const admin = (action: 'replay' | 'opening' | 'ask-status' | 'ask-rules' | 'restart' | 'end') => () => app.adminAction(action, undefined, adminContext);
  /** 每个动作：现在能不能做、怎么做、做完要不要收起 */
  const commands: Record<Exclude<PhaseCommand, 'swap'>, { can: boolean; run: PrimarySpec['onExecute']; close?: boolean }> = {
    pause: { can: !!pauseCtl?.visible && pauseCtl.enabled, run: flow('PauseResume') },
    revert: { can: !!revertCtl?.visible && revertCtl.enabled, run: flow('RevertPhase') },
    reveal: { can: !!revealCtl?.visible && revealCtl.enabled, run: flow('Reveal') },
    replay: { can: host?.replay === true, run: admin('replay') },
    opening: { can: host?.opening === true, run: admin('opening') },
    'ask-status': { can: host?.askStatus === true, run: admin('ask-status') },
    'ask-rules': { can: host?.askRules === true, run: admin('ask-rules') },
    restart: { can: true, run: admin('restart'), close: true },
    end: { can: true, run: admin('end'), close: true },
  };
  const correct = (action: 'confirm-correction' | 'dismiss-correction') => () => dispatch(true, () => app.adminAction(action, undefined, adminContext));
  const admins = ui.adminRoleNames?.length
    ? ui.adminRoleNames.join('、')
    : (app.catalog.devices ?? []).filter((d) => d.isAdmin).map((d) => d.label).join('、');

  const swapTo = (id: string) => {
    const pkg = packages?.find((row) => row.id === id);
    const ctx = packageContext;
    if (!pkg || !ctx || !valid() || ctx.expectedRevision !== app.ui.revision) {
      setFeedback('局面已更新，请重新确认');
      return;
    }
    closeSwap();
    void runAsyncAction(() => app.adminAction('open', pkg.id, ctx), {
      closeOnSuccess: true,
      requireAdmin: true,
    });
  };
  const askSwap = () => {
    if (!app.online || !app.api) { setFeedback('没连上电脑，暂时不能换剧本'); return; }
    if (!app.isAdmin) { setFeedback('当前不是管理员，无法换剧本'); return; }
    if (!valid()) { setFeedback('局面已更新，请重新确认'); return; }
    void runAsyncAction(
      async () => {
        const list = await app.fetchPackages(true);
        return { ok: list.length > 0, message: list.length ? '' : '当前没有可选的剧本', list };
      },
      {
        requireAdmin: true,
        onSuccessData: (res) => {
          if (roundScopeRef.current !== roundScopeKey) return;
          setPackageContext(adminContext);
          setPackages(res.list);
        },
      },
    );
  };

  return (
    <V2Screen>
      <Phase
        visible
        onClose={onClose}
        scope={scope}
        isAdmin={app.isAdmin}
        admins={admins}
        phases={displayPhases.map((row) => row.title)}
        current={prepared ? -1 : currentPhaseIndex}
        hint={ui.hint ?? undefined}
        paused={isPaused}
        checkpoints={ui.remainingCheckpoints ?? 0}
        checkpointLabels={ui.remainingCheckpointLabels}
        correction={hasPendingCorrection ? {
          text: host?.correctionText ?? '主持人想调整一下现在的进度。',
          onConfirm: !locked && host?.confirmCorrection ? correct('confirm-correction') : undefined,
          onDismiss: !locked && host?.dismissCorrection ? correct('dismiss-correction') : undefined,
        } : null}
        feedback={feedback}
        busy={submitting}
        devices={devices}
        primary={primarySpec && {
          hint: primarySpec.hint, label: primarySpec.label, disabled: locked || primarySpec.disabled, end: primary === 'EndGame',
          onDone: () => dispatch(!primarySpec.disabled, primarySpec.onExecute),
        }}
        holdMs={HOLD_ACTION_MS}
        speech={app.hostSpeaking || app.hostPaused ? { paused: app.hostPaused, onToggle: () => void runAsyncAction(async () => {
          const res = await (app.hostPaused ? app.resumeSpeaking() : app.pauseSpeaking());
          return { ok: res.ok, message: res.message ?? '' };
        }) } : null}
        off={(key) => locked || (key !== 'swap' && !commands[key].can)}
        onCommand={(key) => dispatch(commands[key].can, commands[key].run, commands[key].close)}
        onAskSwap={askSwap}
        books={packages && packages.map((pkg) => {
          const route = publicCoverRoute(pkg.publicCoverUrl, generation, pkg.id);
          return { id: pkg.id, title: pkg.title, players: pkg.playerCount, cover: (route && covers.get(route)) || null };
        })}
        onSwap={swapTo}
        onCloseSwap={closeSwap}
        onHoldSound={playSfx}
        onTakeover={!app.isAdmin ? () => {
          playSfx('tap');
          setTakeoverOpen(true);
        } : undefined}
      />
      <Takeover
        visible={takeoverOpen}
        onClose={() => setTakeoverOpen(false)}
        onSubmit={async (pin) => {
          const result = await app.takeoverAdmin(pin);
          if (result.ok) {
            playSfx('done');
          }
          return result;
        }}
      />
    </V2Screen>
  );
}
