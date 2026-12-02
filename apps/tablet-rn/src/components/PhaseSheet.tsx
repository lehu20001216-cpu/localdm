import * as Haptics from 'expo-haptics';
import React, { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { AppIcon } from './AppIcon';
import { GlassModal } from './GlassModal';
import { useAppState } from '../data/AppStateContext';
import type { AdminActionContext, PackageSummary, UiControl } from '../data/models';
import { useTheme } from '../theme/ThemeContext';
import { SHAPE } from '../theme/tokens';
import { getPhaseGroups, getPhaseProgress } from '../utils/phaseGroups';

type PhaseTab = 'control' | 'roadmap' | 'vote';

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
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const { height } = useWindowDimensions();
  const ui = app.ui;

  const [selectedTab, setSelectedTab] = useState<PhaseTab | null>(null);
  const scrollView = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const scrollOffsets = useRef<Partial<Record<PhaseTab, number>>>({});
  const [selectedVote, setSelectedVote] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<AdminActionItem | null>(null);
  const [packages, setPackages] = useState<PackageSummary[] | null>(null);
  const [packageContext, setPackageContext] = useState<AdminActionContext | null>(null);
  const adminContext = app.adminActionContext();

  const vote = ui.voteProgress;
  const tab = selectedTab && (selectedTab !== 'control' || app.isAdmin)
    ? selectedTab
    : app.isAdmin ? 'control' : vote ? 'vote' : 'roadmap';
  const tabs: { key: PhaseTab; label: string }[] = [
    ...(app.isAdmin ? [{ key: 'control' as const, label: '控场' }] : []),
    { key: 'roadmap', label: `全剧路线图 (${ui.phases.length})` },
    { key: 'vote', label: '匿名投票' },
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
  const currentTint = palette.isDark ? 'rgba(223, 193, 138, 0.12)' : 'rgba(143, 46, 55, 0.09)';
  const railColor = palette.isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(26, 24, 23, 0.15)';

  useEffect(() => {
    if (!visible) setSelectedTab(null);
  }, [visible]);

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

  const adminSections: { title: string | null; items: AdminActionItem[] }[] = app.isAdmin
    ? [{ title: null, items: [
        buildFlowItem('Advance', '进入下一环', {
          primary: true,
          detail: '同步全桌 →',
          confirmDesc: '进入下一环节后，所有平板会同时切换过去。',
        }),
        ...(findCtl('Start')?.visible ? [buildFlowItem('Start', '开始这一局', {
          primary: true,
          confirmDesc: '确认所有玩家已准备好，开始这一局。',
        })] : []),
        buildFlowItem('ReleaseMaterials', '发材料', {
          detail: ui.pendingMaterialCount > 0 ? `${ui.pendingMaterialCount} 份待发` : undefined,
          confirmDesc: '将本环节待发材料与线索卡发放给全体平板。',
        }),
        buildFlowItem('RevertPhase', '退回上一环节', {
          detail: '需二次确认',
          confirmDesc: `确认退回到上一环节「${ui.previousPhaseTitle ?? '上一环'}」？`,
        }),
        buildFlowItem('Reveal', '公开真相', {
          confirmDesc: '确认公开全部真相？全桌将立即看到结局与复盘页。',
        }),
        buildFlowItem('Complete', '结束推进 · 复盘', {
          confirmDesc: '确认结束推进并进入复盘？',
        }),
        buildFlowItem('PauseResume', '暂停 / 继续', {
          confirmDesc: '确认切换本局暂停/继续状态？',
        }),
      ] }, { title: '管理员授权', items:
        (app.catalog.devices ?? []).filter(d => !d.isSelf && d.online !== false).map((d): AdminActionItem => ({
          key: (d.isAdmin ? 'revoke-' : 'grant-') + d.id,
          label: (d.isAdmin ? '撤销管理员 · ' : '设为管理员 · ') + d.label,
          enabled: app.api != null && app.online,
          confirmTitle: d.isAdmin ? '撤销管理员？' : '设为管理员？',
          confirmDesc: d.isAdmin ? `${d.label} 将不再能控场。` : `${d.label} 将一起拥有控场权限。`,
          confirmActionText: d.isAdmin ? '确认撤销' : '确认授权',
          onConfirm: () => app.adminAction(d.isAdmin ? 'revoke-admin' : 'grant-admin', d.id, adminContext),
        })),
      }, { title: '主持快捷指令', items:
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
      }, { title: '危险操作', items: [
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

  const handleSubmitVote = async () => {
    if (!vote?.canVote || !selectedVote || submitting || app.hasVotedThisPhase) return;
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
      <GlassModal visible={visible} onClose={onClose} variant="panel">
        <View style={styles.heading}>
          <Text style={[styles.title, { color: palette.ink }]}>{ui.phaseTitle}</Text>
          <Text style={[styles.progressText, { color: palette.brass }]}>{progress}%</Text>
        </View>
        <Text style={[styles.lead, { color: palette.ink3 }]}>
          {currentGroup && groups.length > 1 ? `${currentGroup.label} · ` : ''}
          第 {ui.phaseIndex} / {ui.phaseCount} 环 · 已发材料 {ui.releasedMaterialCount} 份
          {ui.pendingMaterialCount > 0 ? ` · 待发 ${ui.pendingMaterialCount} 份` : ''}
          {app.isAdmin ? ' · 你是管理员' : ''}
        </Text>

        <View
          accessibilityRole="progressbar"
          accessibilityLabel="全剧进度"
          accessibilityValue={{ min: 0, max: 100, now: progress }}
          style={styles.rail}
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

        <View accessibilityRole="tablist" style={[styles.tabs, { borderBottomColor: palette.line }]}>
          {tabs.map(({ key, label }) => (
            <Pressable
              key={key}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === key }}
              onPress={() => setSelectedTab(key)}
              style={styles.tab}
            >
              <Text style={[styles.tabLabel, { color: tab === key ? palette.ink : palette.ink3 }]}>
                {label}
              </Text>
              {key === 'vote' && vote?.canVote && !app.hasVotedThisPhase ? (
                <View style={[styles.dot, { backgroundColor: palette.warn }]} />
              ) : null}
              {tab === key ? <View style={[styles.tabUnderline, { backgroundColor: palette.brass }]} /> : null}
            </Pressable>
          ))}
        </View>

        <ScrollView
          key={tab}
          ref={scrollView}
          style={{ maxHeight: Math.min(tab === 'roadmap' ? 224 : 360, height * 0.48) }}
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
          {tab === 'control' && adminSections.map(({ title, items }) => items.length > 0 && (
            <View key={title ?? 'flow'} style={styles.actionGroup}>
              {title ? <Text style={[styles.groupTitle, { color: palette.ink3 }]}>{title}</Text> : null}
              {items.map((item, index) => {
                const color = item.primary ? palette.brass : item.warn ? palette.warn : palette.ink;
                return (
                  <Pressable
                    key={item.key}
                    accessibilityRole="button"
                    disabled={!item.enabled || submitting}
                    onPress={() => {
                      if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                      setPendingConfirm(item);
                    }}
                    style={({ pressed }) => [
                      styles.actionRow,
                      {
                        borderTopColor: palette.line,
                        borderTopWidth: index > 0 ? StyleSheet.hairlineWidth : 0,
                        backgroundColor: pressed ? currentTint : 'transparent',
                        opacity: item.enabled && !submitting ? 1 : 0.42,
                      },
                    ]}
                  >
                    <Text style={[styles.actionLabel, { color, fontWeight: item.primary ? '600' : '400' }]}>
                      {item.label}
                    </Text>
                    {item.detail ? (
                      <Text style={[styles.actionDetail, { color: palette.ink3 }]}>{item.detail}</Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          ))}

          {tab === 'roadmap' && (groups.length ? groups.map(({ label, start, end }) => (
            <View key={start} style={styles.roadmapGroup}>
              <Text style={[styles.groupTitle, { color: palette.ink3 }]}>{label} · {end - start} 环</Text>
              {ui.phases.slice(start, end).map((phase, index) => {
                const position = start + index;
                const current = position === currentPhaseIndex;
                const done = position < currentPhaseIndex;
                const rowColor = current ? palette.brass : done ? palette.ink3 : palette.ink2;
                return (
                  <View
                    key={position}
                    style={[styles.roadmapRow, current && { backgroundColor: currentTint }]}
                  >
                    <View style={[
                      styles.dot,
                      { backgroundColor: current || done ? palette.brass : railColor, opacity: done ? 0.4 : 1 },
                    ]} />
                    <Text style={[styles.roadmapNumber, { color: rowColor }]}>
                      {String(position + 1).padStart(2, '0')}
                    </Text>
                    <Text style={[styles.actionLabel, { color: rowColor, fontWeight: current ? '500' : '400' }]}>
                      {phase.title}
                    </Text>
                    {current ? <Text style={[styles.actionDetail, { color: rowColor }]}>当前</Text> : null}
                  </View>
                );
              })}
            </View>
          )) : (
            <Text style={[styles.hint, { color: palette.ink2 }]}>暂无环节</Text>
          ))}

          {tab === 'vote' && (vote ? (
            <View>
              <Text style={[styles.hint, { color: palette.ink2 }]}>
                已投 {vote.submittedCount} / {vote.requiredCount} · 结果全部投完才公开
              </Text>
              {vote.canVote && vote.roles.map((roleLabel) => {
                const selected = selectedVote === roleLabel;
                const matchedRole = app.catalog.roles.find(
                  (role) => role.roleId === roleLabel || role.displayName === roleLabel,
                );
                return (
                  <Pressable
                    key={roleLabel}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    disabled={submitting || app.hasVotedThisPhase}
                    onPress={() => {
                      if (Platform.OS !== 'web') void Haptics.selectionAsync();
                      setSelectedVote(roleLabel);
                    }}
                    style={[
                      styles.actionRow,
                      styles.voteRow,
                      { borderTopColor: palette.line, backgroundColor: selected ? currentTint : 'transparent' },
                    ]}
                  >
                    <Text style={[styles.actionLabel, { color: selected ? palette.brass : palette.ink }]}>
                      {matchedRole?.displayName ?? roleLabel}
                    </Text>
                    {selected ? <AppIcon name="check" size={16} color={palette.brass} /> : null}
                  </Pressable>
                );
              })}
              {vote.canVote || app.hasVotedThisPhase ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={!vote.canVote || !selectedVote || submitting || app.hasVotedThisPhase}
                  onPress={() => void handleSubmitVote()}
                  style={styles.submitBtn}
                >
                  <Text style={[
                    styles.actionLabel,
                    { color: vote.canVote && selectedVote && !app.hasVotedThisPhase ? palette.brass : palette.ink3 },
                  ]}>
                    {app.hasVotedThisPhase ? '已完成匿名投票（等待他人）' : '提交'}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : (
            <Text style={[styles.hint, { color: palette.ink2 }]}>当前环节未开启匿名投票。</Text>
          ))}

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
  heading: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 12,
  },
  title: {
    flex: 1,
    fontSize: 22,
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
    gap: 6,
    marginTop: 16,
  },
  railLabel: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 3,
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
    flexShrink: 1,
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
    fontSize: 14,
  },
  actionDetail: {
    fontSize: 13,
  },
  roadmapGroup: {
    gap: 2,
  },
  roadmapRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 34,
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderRadius: 8,
  },
  roadmapNumber: {
    minWidth: 22,
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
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
