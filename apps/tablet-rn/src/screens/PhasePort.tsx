import React, { useEffect, useRef, useState } from 'react';
import { useAppState } from '../data/AppStateContext';
import type { AdminActionContext, PackageSummary, PhaseItem, UiControl } from '../data/models';
import { HOLD_ACTION_MS } from '../components/usePhaseHold';
import { playSfx } from '../utils/sfx';
import { AdminTakeoverModal } from '../v2-pages/AdminTakeoverModal';
import { PhaseDrawer } from '../v2-pages/PhaseDrawer';
import { V2Screen } from './V2Screen';

interface PrimarySpec {
  key: string;
  label: string;
  disabled: boolean;
  onExecute: () => Promise<{ ok: boolean; message: string }>;
  closeOnSuccess?: boolean;
}

/**
 * 控场抽屉 V2 业务容器：直接把真实会话状态、权限、并发锁与防过期校对接到 PhaseDrawer，
 * 不再依赖遗留 V1 PhaseSheet。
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
        label: '继续本局',
        disabled: !pauseCtl?.enabled || submitting,
        onExecute: () => app.executeFlow('PauseResume', ctx),
      };
    }
    if (startCtl?.visible) {
      return {
        key: 'Start',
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
          label: '仍然进入\n' + (nextPhase?.title ?? '下一环节'),
          disabled: !eligible || submitting,
          onExecute: () => app.executeFlow('Advance', { ...ctx, overrideCheckpointGate: true }),
        };
      }
      if (nextPhase) {
        return {
          key: 'Advance',
          label: nextPhase.title,
          disabled: !advanceCtl.enabled || !app.online || app.hostBusy || submitting,
          onExecute: () => app.executeFlow('Advance', ctx),
        };
      }
      return {
        key: 'EndGame',
        label: '结束本局',
        disabled: !advanceCtl.enabled || app.api == null || submitting,
        onExecute: () => app.adminAction('end', undefined, adminContext),
        closeOnSuccess: true,
      };
    }
    if (revealCtl?.visible) {
      return {
        key: 'Reveal',
        label: '公开真相',
        disabled: !revealCtl.enabled || submitting,
        onExecute: () => app.executeFlow('Reveal', ctx),
      };
    }
    if (completeCtl?.visible) {
      return {
        key: 'Complete',
        label: '进入复盘',
        disabled: !completeCtl.enabled || submitting,
        onExecute: () => app.executeFlow('Complete', ctx),
      };
    }
    if (isLastPhase) {
      return {
        key: 'EndGame',
        label: '结束本局',
        disabled: app.api == null || submitting,
        onExecute: () => app.adminAction('end', undefined, adminContext),
        closeOnSuccess: true,
      };
    }
    return null;
  };

  const primarySpec = getPrimarySpec();
  const replayEnabled = app.api != null && app.online && ui.hostActions?.replay === true && !submitting;
  const pauseBtnDisabled = !pauseCtl?.visible || !pauseCtl.enabled || submitting;
  const revertHoldEnabled = Boolean(revertCtl?.visible && revertCtl.enabled) && !submitting;
  const revealHoldEnabled = Boolean(revealCtl?.visible && revealCtl.enabled) && !submitting;

  const hostMoreEnabled: Record<'opening' | 'ask-status' | 'ask-rules', boolean> = {
    opening: app.api != null && app.online && ui.hostActions?.opening === true,
    'ask-status': app.api != null && app.online && ui.hostActions?.askStatus === true,
    'ask-rules': app.api != null && app.online && ui.hostActions?.askRules === true,
  };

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
  const executePrimary = () => {
    if (primarySpec && primary !== 'EndGame') dispatch(!primarySpec.disabled, primarySpec.onExecute);
  };
  const handleCorrection = (confirm: boolean) =>
    dispatch(
      Boolean(confirm ? ui.hostActions?.confirmCorrection : ui.hostActions?.dismissCorrection),
      () => app.adminAction(confirm ? 'confirm-correction' : 'dismiss-correction', undefined, adminContext),
    );
  const admins = ui.adminRoleNames?.length
    ? ui.adminRoleNames.join('、')
    : (app.catalog.devices ?? []).filter((d) => d.isAdmin).map((d) => d.label).join('、');

  const handleSelectStory = (id: string) => {
    const pkg = packages?.find((row) => row.id === id);
    const ctx = packageContext;
    if (!pkg || !ctx || !valid() || ctx.expectedRevision !== app.ui.revision) {
      setFeedback('局面已更新，请重新确认');
      return;
    }
    setPackages(null);
    setPackageContext(null);
    void runAsyncAction(() => app.adminAction('open', pkg.id, ctx), {
      closeOnSuccess: true,
      requireAdmin: true,
    });
  };

  return (
    <V2Screen>
      <PhaseDrawer
        key={scope}
        visible={visible}
        onClose={onClose}
        scope={scope}
        submitting={submitting}
        feedback={feedback}
        isAdmin={app.isAdmin}
        holdMs={HOLD_ACTION_MS}
        phases={displayPhases.map((row, index) => ({
          title: row.title,
          description: index === currentPhaseIndex ? ui.hint ?? undefined : undefined,
        }))}
        currentPhaseIndex={currentPhaseIndex}
        mode={
          prepared
            ? 'pre'
            : (ui.remainingCheckpoints ?? 0) > 0
              ? 'checkpoint'
              : hasPendingCorrection
                ? 'correction'
                : isLastPhase
                  ? 'last'
                  : 'mid'
        }
        remainingCheckpoints={ui.remainingCheckpoints ?? 0}
        showCorrection={hasPendingCorrection}
        correctionText={ui.hostActions?.correctionText ?? '主持人提议调整当前进度或状态。'}
        adminName={admins}
        adminAvatar={{ kind: 'initials', name: admins || '未定' }}
        paused={isPaused}
        devices={(app.catalog.devices ?? []).map((d) => ({
          id: d.id,
          name: d.label,
          isAdmin: d.isAdmin,
          isSelf: d.isSelf,
          online: d.online !== false,
          avatar: { kind: 'initials', name: d.label },
        }))}
        primaryAction={{
          label: primarySpec?.label ?? '等待主持',
          disabled: locked || !primarySpec || primarySpec.disabled,
          end: primary === 'EndGame',
          onExecute: executePrimary,
        }}
        disabled={{
          pause: locked || pauseBtnDisabled,
          replay: locked || !replayEnabled,
          revert: locked || !revertHoldEnabled,
          reveal: locked || !revealHoldEnabled,
          opening: locked || !ui.hostActions?.opening,
          'ask-status': locked || !ui.hostActions?.askStatus,
          'ask-rules': locked || !ui.hostActions?.askRules,
          manage: locked,
          confirm: locked || !ui.hostActions?.confirmCorrection,
          ignore: locked || !ui.hostActions?.dismissCorrection,
        }}
        onStartGame={executePrimary}
        onAdvancePhase={executePrimary}
        onOverrideCheckpoint={executePrimary}
        onTogglePause={() => dispatch(!pauseBtnDisabled, () => app.executeFlow('PauseResume', capturedFlowContext()))}
        onReplay={() => dispatch(replayEnabled, () => app.adminAction('replay', undefined, adminContext))}
        onConfirmCorrection={() => handleCorrection(true)}
        onDismissCorrection={() => handleCorrection(false)}
        onHostCommand={(action) =>
          dispatch(hostMoreEnabled[action], () => app.adminAction(action, undefined, adminContext))
        }
        onRevertPhase={() => dispatch(revertHoldEnabled, () => app.executeFlow('RevertPhase', capturedFlowContext()))}
        onRevealTruth={() => dispatch(revealHoldEnabled, () => app.executeFlow('Reveal', capturedFlowContext()))}
        onRestartGame={() => dispatch(true, () => app.adminAction('restart', undefined, adminContext), true)}
        onEndGame={() => dispatch(true, () => app.adminAction('end', undefined, adminContext), true)}
        onHoldSound={playSfx}
        stories={(packages ?? []).map((p, index) => ({
          id: p.id,
          title: p.title,
          playerCount: p.playerCount,
          cover: null,
          paletteIndex: index,
        }))}
        onRequestStories={async () => {
          if (!app.online || !app.api) {
            setFeedback('没连上电脑，暂时不能换剧本');
            return false;
          }
          if (!app.isAdmin) {
            setFeedback('当前不是管理员，无法换剧本');
            return false;
          }
          if (!valid()) {
            setFeedback('局面已更新，请重新确认');
            return false;
          }
          let ready = false;
          await runAsyncAction(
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
                ready = true;
              },
            },
          );
          return ready;
        }}
        onSelectStory={handleSelectStory}
        onRequestTakeover={!app.isAdmin ? () => {
          playSfx('tap');
          setTakeoverOpen(true);
        } : undefined}
      />
      <AdminTakeoverModal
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
