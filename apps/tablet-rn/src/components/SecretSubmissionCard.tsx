import { ActionPressable } from './ActionPressable';
import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import type { OverlaySecretPanelProps } from './OverlaySecretPanel';
import type { TabletSubmissionClient, TabletSubmissionContext } from '../data/api';
import type { TabletSubmissionItem, TabletSubmissionsSnapshot } from '../data/models';
import { playSfx } from '../utils/sfx';

export const PASSCODE_MAX_LENGTH = 128;
export const SECRET_TEXT_MAX_LENGTH = 500;

interface Props {
  renderQuestion?: (props: import('../v2-pages/SecretSubmissionOverlay').SecretSubmissionProps) => React.ReactElement | null;
  api: TabletSubmissionClient | null;
  readSignal?: AbortSignal;
  online: boolean;
  sessionId: string | null;
  generation: number | null;
  phaseId: string;
  revision: number;
  roleId: string | null;
  claimEpoch?: number;
  instanceId?: string;
  demoMode?: boolean;
  onAvailabilityChange?: (available: boolean) => void;
}

// 换局、换席或重新认领时连同输入、翻题位置、待完成请求一起失效；同局离线不销毁草稿。
export function SecretSubmissionCard(props: Props) {
  const { sessionId, generation, phaseId, roleId, claimEpoch, instanceId } = props;
  return <ScopedQuestions key={JSON.stringify([sessionId, generation, phaseId, roleId, claimEpoch, instanceId])} {...props} />;
}

function ScopedQuestions({
  api,
  readSignal,
  online,
  sessionId,
  generation,
  phaseId,
  revision,
  roleId,
  demoMode = false,
  onAvailabilityChange,
  renderQuestion,
}: Props) {
  const palette = useTheme();
  const [expanded, setExpanded] = useState(false);
  const [snapshot, setSnapshot] = useState<TabletSubmissionsSnapshot | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [selections, setSelections] = useState<Record<string, string[]>>({});
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [showLastFor, setShowLastFor] = useState<string | null>(null);
  const maskTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const batch = useRef<object | null>(null);
  const readEpoch = useRef({ value: 0 });
  const mountedRead = useRef<AbortSignal | null>(null);

  const snapshotMatches =
    snapshot !== null &&
    snapshot.sessionId === sessionId &&
    snapshot.generation === generation &&
    snapshot.phaseId === phaseId &&
    snapshot.revision === revision;
  const hasVisibleItems = Boolean(snapshotMatches && snapshot?.items.length);

  const hideCode = () => {
    if (maskTimer.current !== null) clearTimeout(maskTimer.current);
    maskTimer.current = null;
    setShowLastFor(null);
  };
  useEffect(() => {
    onAvailabilityChange?.(hasVisibleItems);
  }, [hasVisibleItems, onAvailabilityChange]);

  React.useLayoutEffect(() => {
    const epochState = readEpoch.current;
    setSendingId(null);
    hideCode();
    return () => {
      if (maskTimer.current !== null) clearTimeout(maskTimer.current);
      batch.current = null;
      epochState.value++;
    };
  }, [api, online, revision]);

  React.useLayoutEffect(() => {
    if (!api || !online || !sessionId || generation === null || !phaseId || !roleId || readSignal?.aborted) return;

    // 页面解绑和状态切换都能立即撤销轮询、提交后的只读核对。写入不挂这个信号。
    const poll = new AbortController();
    mountedRead.current = poll.signal;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const BASE_POLL_MS = 2000;
    const MAX_POLL_MS = 30000;
    let delayMs = BASE_POLL_MS;
    const abort = () => {
      poll.abort();
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      mountedRead.current = null;
    };
    readSignal?.addEventListener('abort', abort, { once: true });
    let reading = false;
    const refresh = async () => {
      if (poll.signal.aborted || reading || batch.current) return;
      const epoch = readEpoch.current.value;
      reading = true;
      let shouldContinue = !demoMode;
      try {
        const result = await api.readSubmissions(poll.signal);
        if (poll.signal.aborted || epoch !== readEpoch.current.value) return;
        const next = result.body;
        if (result.status !== 200 || !next) {
          delayMs = Math.min(MAX_POLL_MS, delayMs * 2);
          return;
        }
        if (
          next.sessionId !== sessionId ||
          next.generation !== generation ||
          next.phaseId !== phaseId ||
          next.revision !== revision
        ) {
          delayMs = Math.min(MAX_POLL_MS, delayMs * 2);
          return;
        }
        delayMs = BASE_POLL_MS;
        // 同一冻结包、席位、环节和修订号没有题目就不会凭空新增；切换后立即重新读取。
        if (!next.items.length) shouldContinue = false;
        setSnapshot(next);
        setDrafts((previous) => {
          const updated = { ...previous };
          for (const item of next.items) {
            if (!Object.prototype.hasOwnProperty.call(updated, item.submissionId)) {
              updated[item.submissionId] = item.mySubmission?.values[0] ?? '';
            }
          }
          return updated;
        });
        setSelections((previous) => {
          const updated = { ...previous };
          for (const item of next.items) {
            if (!Object.prototype.hasOwnProperty.call(updated, item.submissionId)) {
              updated[item.submissionId] = item.mySubmission?.values ?? [];
            }
          }
          return updated;
        });
      } catch {
        // 轮询失败时保留上一次服务器状态，按指数退避拉长间隔再同步。
        delayMs = Math.min(MAX_POLL_MS, delayMs * 2);
      } finally {
        reading = false;
        if (shouldContinue && !poll.signal.aborted && epoch === readEpoch.current.value) {
          if (timer !== null) clearTimeout(timer);
          timer = setTimeout(() => {
            timer = null;
            void refresh();
          }, delayMs);
        }
      }
    };

    void refresh();
    return () => {
      readSignal?.removeEventListener('abort', abort);
      abort();
    };
  }, [api, demoMode, generation, online, phaseId, revision, roleId, sessionId, readSignal]);

  const updateSelection = (item: Extract<TabletSubmissionItem, { kind: 'SecretChoice' }>, option: string) => {
    playSfx('tap');
    setSubmitError(null);
    setSelections((previous) => {
      const current = previous[item.submissionId] ?? item.mySubmission?.values ?? [];
      const next = item.allowMultiple
        ? current.includes(option)
          ? current.filter((value) => value !== option)
          : [...current, option]
        : [option];
      return { ...previous, [item.submissionId]: next };
    });
  };

  const allRevealed = Boolean(hasVisibleItems && snapshot?.items.every(item => item.revealed));
  useEffect(() => {
    if (allRevealed && editing) setEditing(false);
  }, [allRevealed, editing]);

  if (!hasVisibleItems || !snapshot) return null;
  const items = snapshot.items;
  const index = Math.max(0, items.findIndex(item => item.submissionId === activeId));
  const primary = items[index];
  if (!primary) return null;
  const id = primary.submissionId;
  const selectedFor = (item: TabletSubmissionItem) =>
    selections[item.submissionId] ?? item.mySubmission?.values ?? [];
  const textFor = (item: TabletSubmissionItem) =>
    drafts[item.submissionId] ?? item.mySubmission?.values[0] ?? '';
  const valuesFor = (item: TabletSubmissionItem) =>
    item.kind === 'SecretChoice' ? selectedFor(item) : [textFor(item)];
  const ready = items.every(item => {
    if (item.kind === 'SecretChoice') return selectedFor(item).length > 0;
    const value = textFor(item).trim();
    const maxLen = item.kind === 'Passcode' ? PASSCODE_MAX_LENGTH : SECRET_TEXT_MAX_LENGTH;
    return value.length > 0 && value.length <= maxLen;
  });
  const sent = items.every(item => Boolean(item.mySubmission));
  const canEdit = items.some(item => !item.revealed);
  const sealed = sent && (!editing || !canEdit);
  const selectIndex = (nextIndex: number) => {
    const target = items[nextIndex];
    if (!target || sealed || batch.current) return;
    hideCode();
    setActiveId(target.submissionId);
  };
  const changePage = (delta: number) => {
    selectIndex(index + delta);
  };
  const changeText = (text: string) => {
    if (batch.current || primary.revealed || sealed) return;
    setSubmitError(null);
    if (primary.kind === 'Passcode') {
      text = text.replace(/\s+/g, '').slice(0, PASSCODE_MAX_LENGTH);
      hideCode();
      if (text.length > textFor(primary).length) {
        playSfx('tap');
        setShowLastFor(id);
        maskTimer.current = setTimeout(hideCode, 500);
      }
      setDrafts(previous => ({ ...previous, [id]: text }));
      return;
    }
    setDrafts(previous => ({ ...previous, [id]: text.slice(0, SECRET_TEXT_MAX_LENGTH) }));
  };

  // 保留原先选项优先的顺序。请求过程中换身份或掉线，整个批次到此为止。
  const submitAll = async () => {
    if (!ready || sealed || !online || !api || !sessionId || generation === null || !roleId || batch.current) return;
    const signal = mountedRead.current;
    if (!signal || signal.aborted) return;
    const token = {};
    batch.current = token;
    readEpoch.current.value++;
    hideCode();
    setSubmitError(null);
    const context: TabletSubmissionContext = { sessionId, generation, phaseId, revision, roleId };
    const ordered = [...items.filter(item => item.kind === 'SecretChoice'),
      ...items.filter(item => item.kind !== 'SecretChoice')];
    let pending = id;
    try {
      for (const item of ordered) {
        if (item.revealed) continue;
        const values = valuesFor(item);
        // 已接收且未经编辑的答案在重试时不重发。
        const saved = item.mySubmission?.values;
        if (saved && saved.length === values.length && saved.every((value, i) => value === values[i])) continue;
        pending = item.submissionId;
        setSendingId(pending);
        const result = await api.submitSubmission(pending, context, values);
        if (signal.aborted || batch.current !== token) return;
        if (result.status !== 200 || !result.body?.ok) {
          setActiveId(pending);
          setSubmitError(result.body?.message?.trim() || (result.status === 409
            ? '当前环节状态已变化，请刷新后重试'
            : `提交失败（${result.status}），请稍后重试`));
          return;
        }
        playSfx('done');
        const refreshed = await api.readSubmissions(signal);
        if (signal.aborted || batch.current !== token) return;
        const next = refreshed.body;
        if (refreshed.status !== 200 || !next || next.sessionId !== sessionId ||
            next.generation !== generation || next.phaseId !== phaseId || next.revision !== revision ||
            next.items.length !== items.length || next.items.some((entry, i) => entry.submissionId !== items[i]?.submissionId)) {
          setActiveId(pending);
          setSubmitError('当前环节状态已变化，请刷新后重试');
          return;
        }
        setSnapshot(next);
      }
      setEditing(false);
    } catch {
      if (!signal.aborted && batch.current === token) {
        setActiveId(pending);
        setSubmitError('网络连接异常，草稿已保留，请稍后重试');
      }
    } finally {
      if (batch.current === token) {
        batch.current = null;
        setSendingId(null);
      }
    }
  };

  if (renderQuestion) {
    return renderQuestion({
      items: items.map(item => ({ ...item, id: item.submissionId })),
      drafts: Object.fromEntries(items.map(item => [item.submissionId, textFor(item)])),
      selections: Object.fromEntries(items.map(item => [item.submissionId, selectedFor(item)])),
      activeIndex: index,
      onChangeIndex: selectIndex,
      expanded, online, submitted: sent, editing: editing && canEdit, canEdit,
      sending: sendingId !== null, error: submitError,
      submittedCount: primary.submittedCount, requiredCount: primary.requiredCount,
      onToggleExpanded: open => { hideCode(); setExpanded(open); },
      onStartEdit: canEdit ? () => { setSubmitError(null); setEditing(true); } : undefined,
      onCancelEdit: () => { setSubmitError(null); setEditing(false); },
      onChangeDraft: (key, text) => {
        const item = items.find(row => row.submissionId === key);
        if (!item || item.kind === 'SecretChoice' || item.revealed || batch.current || sealed) return;
        setSubmitError(null);
        const value = item.kind === 'Passcode'
          ? text.replace(/\s+/g, '').slice(0, PASSCODE_MAX_LENGTH)
          : text.slice(0, SECRET_TEXT_MAX_LENGTH);
        setDrafts(previous => ({ ...previous, [key]: value }));
      },
      onToggleOption: (key, option) => {
        const item = items.find(row => row.submissionId === key);
        if (!batch.current && !sealed && !item?.revealed && item?.kind === 'SecretChoice' && item.options.includes(option))
          updateSelection(item, option);
      },
      onSubmit: () => void submitAll(),
    });
  }

  // 延时才加载聚焦浮层（内含 Reanimated / Svg），保证轻量单测模块隔离。
  const { OverlaySecretPanel } = require('./OverlaySecretPanel') as {
    OverlaySecretPanel: React.ComponentType<OverlaySecretPanelProps>;
  };

  const title = sent ? '已私密提交' : snapshot.items.some(item => item.kind === 'Passcode')
    ? '输入密码' : `有 ${snapshot.items.length} 道题，可以不答`;
  const toggleLabel = expanded ? '收起' : title;
  return (
    <>
      <View style={{ position: 'absolute', top: 88, alignSelf: 'center', zIndex: 32 }}>
        <ActionPressable testID="secret-toggle" accessibilityRole="button" accessibilityLabel={toggleLabel}
          accessibilityState={{ expanded }} onPress={() => { hideCode(); setExpanded(value => !value); }}
          style={{ minHeight: 48, minWidth: 88, justifyContent: 'center', alignItems: 'center',
            borderRadius: 18, backgroundColor: palette.paper, paddingHorizontal: 20 }}>
          <Text style={{ color: palette.ink, fontSize: 16 }}>{toggleLabel}</Text>
        </ActionPressable>
      </View>
      {expanded && (
        <OverlaySecretPanel
          primary={primary}
          secondary={null}
          pager={{ index, total: items.length, changePage, ready }}
          selected={selectedFor(primary)}
          draftVal={textFor(primary)}
          maskedCount={Math.max(0, textFor(primary).length - (showLastFor === id ? 1 : 0))}
          sent={sealed}
          canEdit={canEdit}
          onStartEdit={canEdit ? () => { setSubmitError(null); setEditing(true); } : undefined}
          online={online}
          sending={sendingId !== null}
          error={submitError}
          onPickOption={opt => {
            if (!batch.current && !sealed && !primary.revealed && primary.kind === 'SecretChoice') updateSelection(primary, opt);
          }}
          onChangeCode={changeText}
          onChangeShort={changeText}
          onSubmit={() => void submitAll()}
        />
      )}
    </>
  );
}
