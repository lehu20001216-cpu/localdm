import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { safeDispatch, safeTimeout } from '../../host/safeDispatch';
import { safeHaptics } from '../../host/safeHaptics';
import { GameShellHeader } from '../../shared/GameShellHeader';
import { GestureSurface } from '../../shared/GestureSurface';
import { getMinigamePalette } from '../../shared/palette';
import type { GameProps, HostEventType } from '../../types';
import {
  createInitialDevDummyState,
  devDummyReducer,
  type DevDummyAction,
  type DevDummyState,
} from './core/devDummyCore';

/**
 * 仅 __DEV__ 可见的 Stage 0 故障演练与地基验收假游戏。
 */
export function DevDummyGame({
  theme,
  paused,
  elapsedMs,
  initialState,
  onSaveState,
  onResetSavedState,
  onResetTimer,
  onExitToLobby,
  onReturnToMain,
  onReportFatalError,
  onSimulateHostEvent,
  onWriteRawCorruptedSave,
}: GameProps<DevDummyState>) {
  const p = getMinigamePalette(theme);
  const [state, setState] = useState<DevDummyState>(
    () => initialState ?? createInitialDevDummyState(),
  );
  const [shouldCrashRender, setShouldCrashRender] = useState(false);
  const [statusNote, setStatusNote] = useState<string>('就绪：可演练 5 类隔离故障与主局提醒队列');
  const pendingTimerCleanupRef = useRef<(() => void) | null>(null);
  const simCounterRef = useRef(0);

  useEffect(() => {
    return () => {
      pendingTimerCleanupRef.current?.();
      pendingTimerCleanupRef.current = null;
    };
  }, []);

  if (shouldCrashRender) {
    throw new Error('DevDummy: intentional render-phase crash');
  }

  const dispatchAction = (action: DevDummyAction) => {
    const result = safeDispatch(() => devDummyReducer(state, action), onReportFatalError);
    if (result.ok) {
      setState(result.value);
      onSaveState(result.value);
      safeHaptics('selection');
    }
  };

  const handleReset = () => {
    const fresh = createInitialDevDummyState();
    setState(fresh);
    onResetTimer();
    void onResetSavedState();
    setStatusNote('已清空存档并重置状态');
  };

  const triggerTimerFault = () => {
    pendingTimerCleanupRef.current?.();
    setStatusNote('已安排 50ms 定时器异常…');
    pendingTimerCleanupRef.current = safeTimeout(
      () => {
        throw new Error('DevDummy: intentional timer callback exception');
      },
      50,
      onReportFatalError,
    );
  };

  const triggerCorruptSave = async () => {
    if (!onWriteRawCorruptedSave) return;
    await onWriteRawCorruptedSave();
    setStatusNote('已写入损坏存档：返回大厅再重新进入可验证自动清空并干净恢复');
  };

  const simulateEvent = (type: HostEventType) => {
    if (!onSimulateHostEvent) return;
    simCounterRef.current += 1;
    const id = `dev-sim:${type}:${simCounterRef.current}:${Date.now()}`;
    const now = Date.now();
    onSimulateHostEvent({
      id,
      type,
      receivedAt: now,
      ...(type === 'ballotOpened'
        ? { ballotId: 'dev-ballot-1', deadlineAt: now + 20_000, target: { kind: 'ballot', ballotId: 'dev-ballot-1' } }
        : type === 'ballotClosed'
          ? { ballotId: 'dev-ballot-1' }
          : {}),
    });
    setStatusNote(`已模拟派发主局事件：${type}`);
  };

  return (
    <View testID="dev-dummy-game" style={[styles.root, { backgroundColor: p.bg }]}>
      <GameShellHeader
        title="开发验收假游戏（Stage 0）"
        theme={theme}
        elapsedMs={elapsedMs}
        paused={paused}
        onExitToLobby={onExitToLobby}
        onResetGame={handleReset}
        onReturnToMain={onReturnToMain}
      />

      <ScrollView contentContainerStyle={styles.content}>
        <View style={[styles.card, { backgroundColor: p.surface, borderColor: p.cardBorder }]}>
          <Text style={[styles.cardTitle, { color: p.ink }]}>状态机与存档验收</Text>
          <Text testID="dev-dummy-stats" style={[styles.stats, { color: p.inkMuted }]}>
            计数：{state.counter} · 步数：{state.steps} · 拖动：{state.dragCount} · 长按：{state.longPressCount} · 最近手势：{state.lastGesture}
          </Text>
          <Text testID="dev-dummy-status-note" style={[styles.note, { color: p.accent }]}>
            {statusNote}
          </Text>
          <View style={styles.row}>
            <Pressable
              testID="dev-dummy-inc-btn"
              accessibilityRole="button"
              onPress={() => dispatchAction({ type: 'increment', delta: 1 })}
              style={[styles.btn, { backgroundColor: p.accent }]}
            >
              <Text style={[styles.btnText, { color: p.onAccent }]}>+1 计数（触发防抖存档）</Text>
            </Pressable>
            <Pressable
              testID="dev-dummy-dec-btn"
              accessibilityRole="button"
              onPress={() => dispatchAction({ type: 'decrement', delta: 1 })}
              style={[styles.btn, { backgroundColor: p.surfaceElevated, borderColor: p.cardBorder, borderWidth: 1 }]}
            >
              <Text style={[styles.btnText, { color: p.ink }]}>-1 计数</Text>
            </Pressable>
          </View>
        </View>

        <View style={[styles.card, { backgroundColor: p.surface, borderColor: p.cardBorder }]}>
          <Text style={[styles.cardTitle, { color: p.ink }]}>5 项故障隔离演练</Text>
          <View style={styles.row}>
            <Pressable
              testID="dev-fault-render-btn"
              accessibilityRole="button"
              onPress={() => setShouldCrashRender(true)}
              style={[styles.btn, { backgroundColor: p.dangerBg, borderColor: p.danger, borderWidth: 1 }]}
            >
              <Text style={[styles.btnText, { color: p.dangerInk }]}>1. 触发渲染期崩溃</Text>
            </Pressable>
            <Pressable
              testID="dev-fault-click-btn"
              accessibilityRole="button"
              onPress={() => dispatchAction({ type: 'illegalAction' })}
              style={[styles.btn, { backgroundColor: p.dangerBg, borderColor: p.danger, borderWidth: 1 }]}
            >
              <Text style={[styles.btnText, { color: p.dangerInk }]}>2. 触发点击回调异常</Text>
            </Pressable>
            <Pressable
              testID="dev-fault-timer-btn"
              accessibilityRole="button"
              onPress={triggerTimerFault}
              style={[styles.btn, { backgroundColor: p.dangerBg, borderColor: p.danger, borderWidth: 1 }]}
            >
              <Text style={[styles.btnText, { color: p.dangerInk }]}>3. 触发定时器异常</Text>
            </Pressable>
            <Pressable
              testID="dev-fault-corrupt-save-btn"
              accessibilityRole="button"
              onPress={() => void triggerCorruptSave()}
              style={[styles.btn, { backgroundColor: p.warningBg, borderColor: p.warning, borderWidth: 1 }]}
            >
              <Text style={[styles.btnText, { color: p.warningInk }]}>5. 写入损坏存档</Text>
            </Pressable>
          </View>
        </View>

        <View style={[styles.card, { backgroundColor: p.surface, borderColor: p.cardBorder }]}>
          <Text style={[styles.cardTitle, { color: p.ink }]}>4. 手势防串滚与 350ms 长按演练区</Text>
          <GestureSurface
            testID="dev-dummy-gesture-zone"
            longPressDelayMs={350}
            onDragEnd={(dx, dy) => {
              dispatchAction({ type: 'recordDrag', dx, dy });
              setStatusNote(`捕获拖动 (${Math.round(dx)}, ${Math.round(dy)})，未触发页面串滚`);
            }}
            onLongPress={() => {
              dispatchAction({ type: 'recordLongPress' });
              safeHaptics('medium');
              setStatusNote('捕获 350ms 长按（已抑制松手点击与系统右键菜单）');
            }}
            onTap={() => {
              dispatchAction({ type: 'increment', delta: 1 });
              setStatusNote('捕获轻点');
            }}
            onGestureError={onReportFatalError}
            style={[styles.gestureBox, { backgroundColor: p.infoBg, borderColor: p.infoBorder }]}
          >
            <Text style={[styles.gestureTitle, { color: p.ink }]}>
              在此区域拖动或长按 350ms
            </Text>
            <Text style={[styles.gestureHint, { color: p.inkMuted }]}>
              Web 端已禁用 touch-action / user-select / contextmenu / 非被动 touchmove
            </Text>
          </GestureSurface>
        </View>

        {onSimulateHostEvent ? (
          <View style={[styles.card, { backgroundColor: p.surface, borderColor: p.cardBorder }]}>
            <Text style={[styles.cardTitle, { color: p.ink }]}>模拟主局事件提醒队列（开发演练）</Text>
            <View style={styles.row}>
              {(
                [
                  ['ballotOpened', '发起密投'],
                  ['ballotClosed', '密投结束'],
                  ['roleSelect', '选角开放'],
                  ['newClue', '有新线索'],
                  ['hostWhisper', '主持人私聊'],
                  ['phaseChanged', '阶段更新'],
                  ['disconnected', '模拟断线'],
                  ['reconnected', '模拟重连'],
                ] as const
              ).map(([type, label]) => (
                <Pressable
                  key={type}
                  testID={`dev-sim-${type}-btn`}
                  accessibilityRole="button"
                  onPress={() => simulateEvent(type)}
                  style={[styles.btn, { backgroundColor: p.surfaceElevated, borderColor: p.cardBorder, borderWidth: 1 }]}
                >
                  <Text style={[styles.btnText, { color: p.ink }]}>{label}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  content: {
    padding: 20,
    gap: 16,
    maxWidth: 920,
    width: '100%',
    alignSelf: 'center',
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 18,
    gap: 12,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  stats: {
    fontSize: 14,
    lineHeight: 20,
  },
  note: {
    fontSize: 13,
    fontWeight: '600',
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  btn: {
    minHeight: 40,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  gestureBox: {
    minHeight: 112,
    borderRadius: 14,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    padding: 16,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  gestureTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  gestureHint: {
    fontSize: 12,
    textAlign: 'center',
  },
});
