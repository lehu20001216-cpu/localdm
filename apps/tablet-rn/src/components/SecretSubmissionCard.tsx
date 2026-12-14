import { ActionPressable } from './ActionPressable';
import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import type { OverlaySecretPanelProps } from './OverlaySecretPanel';
import type { TabletSubmissionClient, TabletSubmissionContext } from '../data/api';
import type { TabletSubmissionItem, TabletSubmissionsSnapshot } from '../data/models';
import { playSfx } from '../utils/sfx';

interface Props {
  api: TabletSubmissionClient | null;
  online: boolean;
  sessionId: string | null;
  generation: number | null;
  phaseId: string;
  revision: number;
  roleId: string | null;
  demoMode?: boolean;
  onAvailabilityChange?: (available: boolean) => void;
}

function identityKey(context: TabletSubmissionContext | null): string {
  return context
    ? `${context.sessionId}:${context.generation}:${context.phaseId}:${context.revision}:${context.roleId}`
    : '';
}

export function SecretSubmissionCard({
  api,
  online,
  sessionId,
  generation,
  phaseId,
  revision,
  roleId,
  demoMode = false,
  onAvailabilityChange,
}: Props) {
  const palette = useTheme();
  const [expanded, setExpanded] = useState(false);
  const [snapshot, setSnapshot] = useState<TabletSubmissionsSnapshot | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [selections, setSelections] = useState<Record<string, string[]>>({});
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [maskedLen, setMaskedLen] = useState<Record<string, number>>({});
  const maskTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const scopeIdentity = JSON.stringify([sessionId, generation, phaseId, roleId]);
  const scopeIdentityRef = useRef(scopeIdentity);
  const requestEpochRef = useRef(0);
  const currentIdentity = identityKey(
    api && online && sessionId && generation !== null && roleId
      ? { sessionId, generation, phaseId, revision, roleId }
      : null,
  );
  const currentIdentityRef = useRef(currentIdentity);
  currentIdentityRef.current = currentIdentity;
  const snapshotMatches =
    snapshot !== null &&
    snapshot.sessionId === sessionId &&
    snapshot.generation === generation &&
    snapshot.phaseId === phaseId &&
    snapshot.revision === revision;
  const hasVisibleItems = Boolean(snapshotMatches && snapshot?.items.length);

  useEffect(() => () => {
    maskTimersRef.current.forEach(clearTimeout);
  }, []);

  useEffect(() => {
    if (scopeIdentityRef.current === scopeIdentity) return;
    scopeIdentityRef.current = scopeIdentity;
    setExpanded(false);
    setSnapshot(null);
    setDrafts({});
    setSelections({});
    setMaskedLen({});
    setSendingId(null);
    setSubmitError(null);
  }, [scopeIdentity]);

  useEffect(() => {
    onAvailabilityChange?.(hasVisibleItems);
  }, [hasVisibleItems, onAvailabilityChange]);

  useEffect(() => {
    requestEpochRef.current += 1;
    setSendingId(null);
  }, [api, online, currentIdentity]);

  useEffect(() => {
    if (!api || !online || !sessionId || generation === null || !phaseId || !roleId) return;

    let active = true;
    let reading = false;
    const refresh = async () => {
      if (reading) return;
      reading = true;
      try {
        const result = await api.readSubmissions();
        if (!active) return;
        const next = result.body;
        if (result.status !== 200 || !next) return;
        if (
          next.sessionId !== sessionId ||
          next.generation !== generation ||
          next.phaseId !== phaseId ||
          next.revision !== revision
        )
          return;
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
        // 轮询失败时保留上一次服务器状态，下一轮再同步。
      } finally {
        reading = false;
      }
    };

    void refresh();
    const timer = demoMode ? null : setInterval(() => void refresh(), 2000);
    return () => {
      active = false;
      if (timer) clearInterval(timer);
    };
  }, [api, demoMode, generation, online, phaseId, revision, roleId, sessionId]);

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

  const handlePasscodeChange = (submissionId: string, rawText: string) => {
    const clean = rawText.replace(/\s+/g, '').slice(0, 4);
    const prevLen = (drafts[submissionId] ?? '').length;
    setSubmitError(null);
    setDrafts((previous) => ({ ...previous, [submissionId]: clean }));
    if (clean.length < prevLen) {
      setMaskedLen((p) => ({ ...p, [submissionId]: Math.min(p[submissionId] ?? 0, clean.length) }));
    } else if (clean.length > prevLen) {
      playSfx('tap');
      const targetLen = clean.length;
      const t = setTimeout(() => {
        setMaskedLen((p) => ({ ...p, [submissionId]: Math.max(p[submissionId] ?? 0, targetLen) }));
      }, 500);
      maskTimersRef.current.push(t);
    }
  };

  const submit = async (item: TabletSubmissionItem, values: readonly string[]): Promise<boolean> => {
    if (!api || !sessionId || generation === null || !roleId || values.length === 0 || sendingId !== null) return false;
    const identity = currentIdentity;
    const requestEpoch = requestEpochRef.current;
    const context: TabletSubmissionContext = {
      sessionId,
      generation,
      phaseId,
      revision,
      roleId,
    };
    setSubmitError(null);
    setSendingId(item.submissionId);
    try {
      const result = await api.submitSubmission(item.submissionId, context, values);
      if (currentIdentityRef.current !== identity || requestEpochRef.current !== requestEpoch) return false;
      if (result.status === 200 && result.body?.ok) {
        playSfx('done');
        const refreshed = await api.readSubmissions();
        if (
          currentIdentityRef.current === identity &&
          requestEpochRef.current === requestEpoch &&
          refreshed.status === 200 &&
          refreshed.body &&
          refreshed.body.sessionId === sessionId &&
          refreshed.body.generation === generation &&
          refreshed.body.phaseId === phaseId &&
          refreshed.body.revision === revision
        ) {
          setSnapshot(refreshed.body);
        }
        return true;
      } else {
        const serverMsg = result.body?.message?.trim();
        const fallback =
          result.status === 409
            ? '当前环节状态已变化，请刷新后重试'
            : `提交失败（${result.status}），请稍后重试`;
        setSubmitError(serverMsg || fallback);
        return false;
      }
    } catch {
      if (currentIdentityRef.current === identity && requestEpochRef.current === requestEpoch) {
        setSubmitError('网络连接异常，草稿已保留，请稍后重试');
      }
      return false;
    } finally {
      if (currentIdentityRef.current === identity && requestEpochRef.current === requestEpoch) {
        setSendingId(null);
      }
    }
  };

  if (!hasVisibleItems || !snapshot) return null;

  // 设计稿 sM 把「选去向 + 4 位暗号」收进同一张浮层：选择项为主导，文字/暗号项为副；多道简答时依次展示。
  const choiceItem = snapshot.items.find((item) => item.kind === 'SecretChoice') ?? null;
  const textItems = snapshot.items.filter((item) => item.kind !== 'SecretChoice');
  const textItem = textItems[0] ?? null;
  const primary = choiceItem ?? textItem;
  if (!primary) return null;
  const secondary = choiceItem ? textItem : null;
  const extraShortItems = !choiceItem ? textItems.slice(1).filter((item) => item.kind === 'SecretText') : [];
  const extraDrafts: Record<string, string> = {};
  for (const item of extraShortItems) {
    extraDrafts[item.submissionId] = drafts[item.submissionId] ?? (item.mySubmission?.values[0] ?? '');
  }
  const selected = choiceItem
    ? (selections[choiceItem.submissionId] ?? choiceItem.mySubmission?.values ?? [])
    : [];
  const draftVal =
    drafts[textItem?.submissionId ?? primary.submissionId] ??
    (textItem?.mySubmission?.values[0] ?? '');
  const sent = snapshot.items.every((item) => Boolean(item.mySubmission));

  // 延时才加载聚焦浮层（内含 Reanimated / Svg），保证轻量单测模块隔离。
  const { OverlaySecretPanel } = require('./OverlaySecretPanel') as {
    OverlaySecretPanel: React.ComponentType<OverlaySecretPanelProps>;
  };

  const submitAll = async () => {
    if (choiceItem && selected.length > 0) {
      const ok = await submit(choiceItem, [...selected]);
      if (!ok) return;
    }
    for (const item of textItems) {
      const val = drafts[item.submissionId] ?? (item.mySubmission?.values[0] ?? '');
      if (val.trim().length > 0) {
        const ok = await submit(item, [val]);
        if (!ok) return;
      }
    }
  };

  const title = sent ? '已私密提交' : snapshot.items.some(item => item.kind === 'Passcode')
    ? '输入密码' : `有 ${snapshot.items.length} 道题，可以不答`;
  const toggleLabel = expanded ? '收起' : title;
  return (
    <>
      <View style={{ position: 'absolute', top: 88, alignSelf: 'center', zIndex: 32 }}>
        <ActionPressable testID="secret-toggle" accessibilityRole="button" accessibilityLabel={toggleLabel}
          accessibilityState={{ expanded }} onPress={() => setExpanded(value => !value)}
          style={{ minHeight: 48, minWidth: 88, justifyContent: 'center', alignItems: 'center',
            borderRadius: 18, backgroundColor: palette.paper, paddingHorizontal: 20 }}>
          <Text style={{ color: palette.ink, fontSize: 16 }}>{toggleLabel}</Text>
        </ActionPressable>
      </View>
      {expanded && (
    <OverlaySecretPanel
      primary={primary}
      secondary={secondary}
      extraShortItems={extraShortItems}
      extraDrafts={extraDrafts}
      selected={selected}
      draftVal={draftVal}
      maskedCount={maskedLen[textItem?.submissionId ?? primary.submissionId] ?? (sent ? 4 : 0)}
      sent={sent}
      online={online}
      sending={sendingId !== null}
      error={submitError}
      onPickOption={(opt) => {
        if (choiceItem) updateSelection(choiceItem, opt);
      }}
      onChangeCode={(txt) => handlePasscodeChange(textItem?.submissionId ?? primary.submissionId, txt)}
      onChangeShort={(txt) => {
        setSubmitError(null);
        setDrafts((p) => ({ ...p, [textItem?.submissionId ?? primary.submissionId]: txt.slice(0, 60) }));
      }}
      onChangeExtraShort={(submissionId, txt) => {
        setSubmitError(null);
        setDrafts((p) => ({ ...p, [submissionId]: txt.slice(0, 60) }));
      }}
      onSubmit={() => void submitAll()}
    />
      )}
    </>
  );
}
