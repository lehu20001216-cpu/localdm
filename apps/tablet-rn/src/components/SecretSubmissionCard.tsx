import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type LayoutChangeEvent } from 'react-native';
import { GlassSurface } from './GlassSurface';
import type { TabletSubmissionClient, TabletSubmissionContext } from '../data/api';
import type { TabletSubmissionItem, TabletSubmissionsSnapshot } from '../data/models';
import { useTheme } from '../theme/ThemeContext';

interface Props {
  api: TabletSubmissionClient | null;
  online: boolean;
  sessionId: string | null;
  generation: number | null;
  phaseId: string;
  revision: number;
  roleId: string | null;
  onAvailabilityChange?: (available: boolean) => void;
  onLayout?: (y: number) => void;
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
  onAvailabilityChange,
  onLayout,
}: Props) {
  const palette = useTheme();
  const [snapshot, setSnapshot] = useState<TabletSubmissionsSnapshot | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [selections, setSelections] = useState<Record<string, string[]>>({});
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const scopeIdentity = JSON.stringify([sessionId, generation, phaseId, roleId]);
  const scopeIdentityRef = useRef(scopeIdentity);
  const requestEpochRef = useRef(0);
  const currentIdentity = identityKey(api && online && sessionId && generation !== null && roleId
    ? { sessionId, generation, phaseId, revision, roleId }
    : null);
  const currentIdentityRef = useRef(currentIdentity);
  currentIdentityRef.current = currentIdentity;
  const snapshotMatches = snapshot !== null && snapshot.sessionId === sessionId && snapshot.generation === generation
    && snapshot.phaseId === phaseId && snapshot.revision === revision;
  const hasVisibleItems = Boolean(snapshotMatches && snapshot?.items.length);

  useEffect(() => {
    if (scopeIdentityRef.current === scopeIdentity) return;
    scopeIdentityRef.current = scopeIdentity;
    setSnapshot(null);
    setDrafts({});
    setSelections({});
    setSendingId(null);
    setMessage(null);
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
        if (next.sessionId !== sessionId || next.generation !== generation
          || next.phaseId !== phaseId || next.revision !== revision) return;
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
    const timer = setInterval(() => void refresh(), 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [api, online, sessionId, generation, phaseId, revision, roleId]);

  const updateSelection = (item: Extract<TabletSubmissionItem, { kind: 'SecretChoice' }>, option: string) => {
    setSelections((previous) => {
      const current = previous[item.submissionId] ?? item.mySubmission?.values ?? [];
      const next = item.allowMultiple
        ? current.includes(option) ? current.filter((value) => value !== option) : [...current, option]
        : [option];
      return { ...previous, [item.submissionId]: next };
    });
  };

  const submit = async (item: TabletSubmissionItem, values: readonly string[]) => {
    if (!api || !sessionId || generation === null || !roleId || values.length === 0 || sendingId !== null) return;
    const identity = currentIdentity;
    const requestEpoch = requestEpochRef.current;
    const context: TabletSubmissionContext = {
      sessionId,
      generation,
      phaseId,
      revision,
      roleId,
    };
    setSendingId(item.submissionId);
    setMessage(null);
    try {
      const result = await api.submitSubmission(item.submissionId, context, values);
      if (currentIdentityRef.current !== identity || requestEpochRef.current !== requestEpoch) return;
      setMessage(result.body?.message ?? '提交没有完成，请重新同步后再试。');
      if (result.status === 200 && result.body?.ok) {
        const refreshed = await api.readSubmissions();
        if (currentIdentityRef.current === identity && requestEpochRef.current === requestEpoch
          && refreshed.status === 200 && refreshed.body
          && refreshed.body.sessionId === sessionId && refreshed.body.generation === generation
          && refreshed.body.phaseId === phaseId && refreshed.body.revision === revision) {
          setSnapshot(refreshed.body);
        }
      }
    } catch {
      if (currentIdentityRef.current === identity && requestEpochRef.current === requestEpoch) {
        setMessage('连接中断，提交状态正在重新同步。');
      }
    } finally {
      if (currentIdentityRef.current === identity && requestEpochRef.current === requestEpoch) {
        setSendingId(null);
      }
    }
  };

  if (!hasVisibleItems || !snapshot) return null;

  return (
    <View
      style={styles.wrap}
      onLayout={(event: LayoutChangeEvent) => onLayout?.(event.nativeEvent.layout.y)}
    >
      <GlassSurface borderRadius={20} style={[styles.surface, { backgroundColor: palette.panel }]}>
        <Text style={[styles.sectionTitle, { color: palette.ink }]}>私密提交</Text>
        {!online ? (
          <Text accessibilityRole="status" style={[styles.message, { color: palette.ink2 }]}>
            离线草稿会保留，连接恢复后可提交。
          </Text>
        ) : null}
        {snapshot.items.map((item) => {
          const selected = selections[item.submissionId] ?? item.mySubmission?.values ?? [];
          const value = drafts[item.submissionId] ?? item.mySubmission?.values[0] ?? '';
          const isSending = sendingId === item.submissionId;
          const canSubmit = !item.revealed && !isSending && online
            && (item.kind === 'SecretChoice' ? selected.length > 0 : value.trim().length > 0);
          return (
            <View key={item.submissionId} style={[styles.item, { borderTopColor: palette.line }]}>
              <View style={styles.itemHeader}>
                <Text style={[styles.title, { color: palette.ink }]}>{item.title}</Text>
                <Text style={[styles.progress, { color: palette.ink2 }]}>
                  已提交 {item.submittedCount}/{item.requiredCount} 人
                </Text>
              </View>
              {item.kind === 'SecretChoice' ? (
                <View style={styles.options}>
                  {item.options.map((option) => {
                    const checked = selected.includes(option);
                    return (
                      <Pressable
                        key={option}
                        accessibilityRole={item.allowMultiple ? 'checkbox' : 'radio'}
                        accessibilityState={{ checked }}
                        onPress={() => updateSelection(item, option)}
                        disabled={item.revealed}
                        style={[
                          styles.option,
                          { borderColor: checked ? palette.brass : palette.ink3 },
                          checked && { backgroundColor: palette.brass },
                        ]}
                      >
                        <Text style={{ color: checked ? palette.on : palette.ink }}>{option}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : (
                <TextInput
                  accessibilityLabel={item.kind === 'Passcode' ? '输入密码' : '秘密回答'}
                  value={value}
                  onChangeText={(text) => setDrafts((previous) => ({ ...previous, [item.submissionId]: text }))}
                  editable={!item.revealed && !isSending}
                  secureTextEntry={item.kind === 'Passcode'}
                  maxLength={item.kind === 'Passcode' ? 128 : 500}
                  placeholder={item.kind === 'Passcode' ? '输入密码或暗号' : '输入简短回答'}
                  placeholderTextColor={palette.ink3}
                  style={[styles.input, { color: palette.ink, borderColor: palette.ink3 }]}
                />
              )}
              {item.mySubmission && (
                <Text style={[styles.waiting, { color: palette.ink2 }]}>
                  {item.revealed
                    ? '主持人已揭晓'
                    : item.allCollected ? '已提交，等待主持人揭晓' : '已私密提交，等待其他玩家'}
                </Text>
              )}
              {!item.revealed && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="提交私密答案"
                  disabled={!canSubmit}
                  onPress={() => void submit(item, item.kind === 'SecretChoice' ? selected : [value])}
                  style={[styles.submit, { backgroundColor: palette.brass }, !canSubmit && styles.disabled]}
                >
                  <Text style={{ color: palette.on, fontWeight: '600' }}>{isSending ? '正在提交…' : '私密提交'}</Text>
                </Pressable>
              )}
            </View>
          );
        })}
        {message && <Text accessibilityRole="status" style={[styles.message, { color: palette.ink2 }]}>{message}</Text>}
      </GlassSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: 14 },
  surface: { paddingHorizontal: 18, paddingVertical: 16, gap: 12 },
  sectionTitle: { fontSize: 15, fontWeight: '700' },
  item: { gap: 10, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
  itemHeader: { gap: 4 },
  title: { fontSize: 15, fontWeight: '600' },
  progress: { fontSize: 13 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  option: { minHeight: 40, borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 9, justifyContent: 'center' },
  input: { minHeight: 44, borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10, fontSize: 15 },
  waiting: { fontSize: 13 },
  submit: { minHeight: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.45 },
  message: { fontSize: 13 },
});
