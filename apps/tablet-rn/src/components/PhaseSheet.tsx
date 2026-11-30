import * as Haptics from 'expo-haptics';
import React, { useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AppIcon, type IconName } from './AppIcon';
import { GlassModal } from './GlassModal';
import { GlassSurface } from './GlassSurface';
import { useAppState } from '../data/AppStateContext';
import type { AdminActionContext, PackageSummary, UiControl } from '../data/models';
import { useTheme } from '../theme/ThemeContext';
import { SHAPE } from '../theme/tokens';

interface AdminActionItem {
  key: string;
  icon: IconName;
  label: string;
  primary?: boolean;
  warn?: boolean;
  enabled: boolean;
  confirmTitle: string;
  confirmDesc: string;
  confirmActionText: string;
  onConfirm: () => Promise<{ ok: boolean; message: string }>;
}

/**
 * 环节面板（对照 a-glass/14.png、15.png）：
 * 进度条、已发材料计数、匿名投票（3 列角色网格 + 弃票）、管理员 8 个按钮全部带二次确认弹窗。
 */
export function PhaseSheet({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const ui = app.ui;

  const [selectedVote, setSelectedVote] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<AdminActionItem | null>(null);
  const [packages, setPackages] = useState<PackageSummary[] | null>(null);
  const [packageContext, setPackageContext] = useState<AdminActionContext | null>(null);
  const adminContext = app.adminActionContext();

  const vote = ui.voteProgress;
  const totalSteps = Math.max(ui.phaseCount, ui.phases.length, 1);

  const findCtl = (kind: string): UiControl | undefined =>
    ui.controls.find((c) => c.kind === kind);

  const buildFlowItem = (
    kind: string,
    icon: IconName,
    defaultLabel: string,
    opts?: { primary?: boolean; warn?: boolean; confirmDesc?: string },
  ): AdminActionItem => {
    const ctl = findCtl(kind);
    const label = ctl?.label || defaultLabel;
    const captured = {
      sessionId: ui.sessionId,
      contentGeneration: ui.contentGeneration,
      phaseId: ui.phaseId,
      expectedRevision: ui.revision,
    };
    return {
      key: kind,
      icon,
      label,
      primary: opts?.primary,
      warn: opts?.warn,
      enabled: ctl ? ctl.enabled : false,
      confirmTitle: `${label}？`,
      confirmDesc:
        opts?.confirmDesc ?? `确认执行「${label}」？所有平板会同步更新当前状态。`,
      confirmActionText: '确认',
      onConfirm: () => app.executeFlow(kind, captured),
    };
  };

  const admin8: AdminActionItem[] = app.isAdmin
    ? [
        ...(findCtl('Start')?.visible ? [buildFlowItem('Start', 'next', '开始这一局', {
          primary: true,
          confirmDesc: '确认所有玩家已准备好，开始这一局。',
        })] : []),
        buildFlowItem('Advance', 'next', '下一环节', {
          primary: true,
          confirmDesc: '进入下一环节后，所有平板会同时切换过去。',
        }),
        buildFlowItem('ReleaseMaterials', 'cards', '发材料', {
          confirmDesc: '将本环节待发材料与线索卡发放给全体平板。',
        }),
        buildFlowItem('Reveal', 'reveal', '公开真相', {
          confirmDesc: '确认公开全部真相？全桌将立即看到结局与复盘页。',
        }),
        buildFlowItem('RevertPhase', 'back', '退回上一环节', {
          confirmDesc: `确认退回到上一环节「${ui.previousPhaseTitle ?? '上一环'}」？`,
        }),
        buildFlowItem('Complete', 'vote', '结束推进 · 复盘', {
          confirmDesc: '确认结束推进并进入复盘？',
        }),
        buildFlowItem('PauseResume', 'pause', '暂停 / 继续', {
          confirmDesc: '确认切换本局暂停/继续状态？',
        }),
        ...(app.catalog.devices ?? []).filter(d => !d.isSelf && d.online !== false).map((d): AdminActionItem => ({
          key: (d.isAdmin ? 'revoke-' : 'grant-') + d.id,
          icon: 'swap',
          label: (d.isAdmin ? '撤销管理员 · ' : '设为管理员 · ') + d.label,
          enabled: app.api != null && app.online,
          confirmTitle: d.isAdmin ? '撤销管理员？' : '设为管理员？',
          confirmDesc: d.isAdmin ? `${d.label} 将不再能控场。` : `${d.label} 将一起拥有控场权限。`,
          confirmActionText: d.isAdmin ? '确认撤销' : '确认授权',
          onConfirm: () => app.adminAction(d.isAdmin ? 'revoke-admin' : 'grant-admin', d.id, adminContext),
        })),
        ...([
          ['opening', '开场白'],
          ['ask-status', '问进度'],
          ['ask-rules', '问规则'],
          ['replay', '重播上一句'],
          ['confirm-correction', '确认 AI 纠错'],
          ['dismiss-correction', '忽略 AI 纠错'],
        ] as const).map(([action, label]): AdminActionItem => ({
          key: action,
          icon: 'next',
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
        {
          key: 'end',
          icon: 'back',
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
          icon: 'restart',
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
          icon: 'swap',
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
      ]
    : [];

  const handleSubmitVote = async () => {
    if (!selectedVote || submitting || app.hasVotedThisPhase) return;
    setSubmitting(true);
    const res = await app.submitVote(selectedVote);
    setSubmitting(false);
    if (res.ok && Platform.OS !== 'web') {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
    setFeedback(res.message);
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

  return (
    <>
      <GlassModal visible={visible} onClose={onClose} variant="sheet">
        <ScrollView style={{ maxHeight: 480 }}>
        <Text style={[styles.title, { color: palette.ink }]}>{ui.phaseTitle}</Text>
        <Text style={[styles.lead, { color: palette.ink3 }]}>
          {ui.phaseIndex} / {ui.phaseCount} · 已发材料 {ui.releasedMaterialCount} 份
          {ui.pendingMaterialCount > 0 ? ` · 待发 ${ui.pendingMaterialCount} 份` : ''}
          {app.isAdmin ? ' · 你是管理员' : ''}
        </Text>

        {/* 进度段条 */}
        <View style={styles.steps}>
          {Array.from({ length: totalSteps }, (_, i) => {
            const item = ui.phases[i];
            const isDone = item ? item.status === 'Done' : i + 1 < ui.phaseIndex;
            const isCur = item ? item.status === 'Current' : i + 1 === ui.phaseIndex;
            return (
              <View
                key={i}
                style={[
                  styles.stepBar,
                  {
                    backgroundColor: isCur || isDone ? palette.brass : palette.line,
                    opacity: isDone ? 0.45 : 1,
                  },
                ]}
              />
            );
          })}
        </View>

        {ui.hint ? (
          <View style={[styles.hintBox, { backgroundColor: palette.glow, borderColor: palette.line }]}>
            <Text style={{ color: palette.ink2, fontSize: 13, lineHeight: 20 }}>{ui.hint}</Text>
          </View>
        ) : null}

        {/* 匿名投票 */}
        {vote && vote.canVote ? (
          <View style={styles.voteSection}>
            <Text style={[styles.voteHead, { color: palette.ink }]}>匿名投票</Text>
            <Text style={[styles.voteSub, { color: palette.ink3 }]}>
              已投 {vote.submittedCount} / {vote.requiredCount} · 结果全部投完才公开
            </Text>

            <View style={styles.voteGrid}>
              {vote.roles.map((roleLabel, idx) => {
                const selected = selectedVote === roleLabel;
                const isAbstain = roleLabel.includes('弃');
                const matchedRole = app.catalog.roles.find(
                  (r) => r.roleId === roleLabel || r.displayName === roleLabel,
                );
                const label = matchedRole?.displayName ?? roleLabel;
                return (
                  <Pressable
                    key={roleLabel}
                    disabled={submitting || app.hasVotedThisPhase}
                    onPress={() => {
                      if (Platform.OS !== 'web') void Haptics.selectionAsync();
                      setSelectedVote(roleLabel);
                    }}
                    style={[
                      styles.voteCard,
                      {
                        borderColor: selected ? palette.brass : palette.line,
                        borderWidth: selected ? 2 : 1,
                        backgroundColor: selected ? palette.glow : 'transparent',
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.voteBadge,
                        { backgroundColor: selected ? palette.brass : palette.high },
                      ]}
                    >
                      <Text
                        style={{
                          color: selected ? palette.on : palette.ink2,
                          fontSize: 12,
                          fontWeight: '600',
                        }}
                      >
                        {isAbstain ? '—' : String(idx + 1)}
                      </Text>
                    </View>
                    <Text style={{ color: palette.ink, fontSize: 14 }} numberOfLines={1}>
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.voteFooter}>
              <Pressable
                disabled={!selectedVote || submitting || app.hasVotedThisPhase}
                onPress={() => void handleSubmitVote()}
                style={[
                  styles.submitBtn,
                  {
                    backgroundColor:
                      !selectedVote || app.hasVotedThisPhase ? palette.high : palette.brass,
                  },
                ]}
              >
                <Text
                  style={{
                    color:
                      !selectedVote || app.hasVotedThisPhase ? palette.ink3 : palette.on,
                    fontSize: 14,
                    fontWeight: '600',
                  }}
                >
                  {app.hasVotedThisPhase ? '已完成匿名投票（等待他人）' : '提交'}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* 管理员 8 个按钮 */}
        {app.isAdmin ? (
          <View style={styles.admGrid}>
            {admin8.map((item) => (
              <Pressable
                key={item.key}
                disabled={!item.enabled || submitting}
                onPress={() => {
                  if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setPendingConfirm(item);
                }}
                style={[
                  styles.admBtn,
                  {
                    backgroundColor: item.primary ? palette.brass : palette.high,
                    borderColor: item.warn ? 'rgba(201, 80, 63, 0.45)' : palette.glassBorder,
                    opacity: item.enabled ? 1 : 0.42,
                  },
                ]}
              >
                <AppIcon
                  name={item.icon}
                  size={18}
                  color={item.primary ? palette.on : item.warn ? palette.warn : palette.ink}
                />
                <Text
                  style={{
                    color: item.primary ? palette.on : item.warn ? palette.warn : palette.ink,
                    fontSize: 12,
                    fontWeight: item.primary ? '600' : '500',
                  }}
                  numberOfLines={1}
                >
                  {item.label}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {feedback ? (
          <Text style={[styles.feedback, { color: palette.brass }]}>{feedback}</Text>
        ) : null}
        </ScrollView>
      </GlassModal>

      {/* 二次确认框 */}
      <GlassModal
        visible={pendingConfirm != null}
        variant="dialog"
        onClose={() => setPendingConfirm(null)}
      >
        <Text style={[styles.dlgTitle, { color: palette.ink }]}>
          {pendingConfirm?.confirmTitle}
        </Text>
        <Text style={[styles.dlgBody, { color: palette.ink2 }]}>
          {pendingConfirm?.confirmDesc}
        </Text>
        <View style={styles.dlgBtns}>
          <Pressable
            onPress={() => setPendingConfirm(null)}
            style={[styles.dlgBtn, { borderColor: palette.line, borderWidth: 1 }]}
          >
            <Text style={{ color: palette.ink2, fontSize: 15 }}>取消</Text>
          </Pressable>
          <Pressable
            onPress={() => void runConfirmedAdmin()}
            style={[
              styles.dlgBtn,
              { backgroundColor: pendingConfirm?.warn ? palette.warn : palette.brass },
            ]}
          >
            <Text
              style={{
                color: pendingConfirm?.warn ? '#FFF' : palette.on,
                fontSize: 15,
                fontWeight: '600',
              }}
            >
              {pendingConfirm?.confirmActionText ?? '确认'}
            </Text>
          </Pressable>
        </View>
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
  title: {
    fontSize: 24,
    fontWeight: '400',
    letterSpacing: 2,
    marginBottom: 4,
  },
  lead: {
    fontSize: 13,
    marginBottom: 12,
  },
  steps: {
    flexDirection: 'row',
    gap: 5,
    marginBottom: 16,
  },
  stepBar: {
    flex: 1,
    height: 6,
    borderRadius: 3,
  },
  hintBox: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 14,
  },
  voteSection: {
    marginTop: 4,
  },
  voteHead: {
    fontSize: 15,
    fontWeight: '500',
  },
  voteSub: {
    fontSize: 12,
    marginTop: 2,
    marginBottom: 10,
  },
  voteGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  voteCard: {
    width: '31.8%',
    height: 54,
    borderRadius: 14,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  voteBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  voteFooter: {
    alignItems: 'flex-end',
    marginTop: 14,
  },
  submitBtn: {
    height: 42,
    paddingHorizontal: 22,
    borderRadius: SHAPE.pill,
    justifyContent: 'center',
    alignItems: 'center',
  },
  admGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 8,
  },
  admBtn: {
    width: '23.4%',
    height: 64,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 6,
  },
  feedback: {
    fontSize: 13,
    marginTop: 12,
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
