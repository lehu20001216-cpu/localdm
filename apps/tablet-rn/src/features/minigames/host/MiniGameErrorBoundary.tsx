import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { getMinigamePalette } from '../shared/palette';
import type { GameId, MinigameThemeMode } from '../types';

export const CRASH_WINDOW_MS = 60_000;
export const CRASH_TRIP_THRESHOLD = 2;

/**
 * 60 秒内连续崩溃 2 次熔断器：本局内禁用该游戏，避免崩溃循环拖垮体验。
 */
export class CrashCircuitBreaker {
  private readonly timestamps = new Map<GameId, number[]>();
  private readonly trippedGames = new Set<GameId>();
  private readonly windowMs: number;
  private readonly threshold: number;

  constructor(windowMs = CRASH_WINDOW_MS, threshold = CRASH_TRIP_THRESHOLD) {
    this.windowMs = windowMs;
    this.threshold = threshold;
  }

  recordCrash(gameId: GameId, now = Date.now()): { tripped: boolean; countInWindow: number } {
    const prev = this.timestamps.get(gameId) ?? [];
    const recent = prev.filter((ts) => now - ts <= this.windowMs);
    recent.push(now);
    this.timestamps.set(gameId, recent);
    if (recent.length >= this.threshold) {
      this.trippedGames.add(gameId);
    }
    return {
      tripped: this.trippedGames.has(gameId),
      countInWindow: recent.length,
    };
  }

  isTripped(gameId: GameId): boolean {
    return this.trippedGames.has(gameId);
  }

  reset(gameId?: GameId): void {
    if (gameId) {
      this.timestamps.delete(gameId);
      this.trippedGames.delete(gameId);
      return;
    }
    this.timestamps.clear();
    this.trippedGames.clear();
  }
}

export interface MiniGameErrorBoundaryProps {
  level: 'host' | 'game';
  theme: MinigameThemeMode;
  gameId?: GameId;
  externalError?: Error | null;
  breaker?: CrashCircuitBreaker;
  onCrashRecorded?: (gameId: GameId, tripped: boolean, error: Error) => void;
  onResetGame?: () => Promise<void> | void;
  onReturnToLobby?: () => void;
  onReturnToMain: () => void;
  children: React.ReactNode;
}

interface MiniGameErrorBoundaryState {
  caughtError: Error | null;
  tripped: boolean;
  resetting: boolean;
}

export class MiniGameErrorBoundary extends React.Component<
  MiniGameErrorBoundaryProps,
  MiniGameErrorBoundaryState
> {
  state: MiniGameErrorBoundaryState = {
    caughtError: null,
    tripped: false,
    resetting: false,
  };

  private lastReportedExternal: Error | null = null;

  static getDerivedStateFromError(error: Error): Partial<MiniGameErrorBoundaryState> {
    return { caughtError: error };
  }

  componentDidCatch(error: Error): void {
    this.recordFailure(error);
  }

  componentDidUpdate(prevProps: MiniGameErrorBoundaryProps): void {
    if (prevProps.gameId !== this.props.gameId) {
      this.lastReportedExternal = null;
      this.setState({
        caughtError: null,
        tripped: this.props.gameId ? Boolean(this.props.breaker?.isTripped(this.props.gameId)) : false,
        resetting: false,
      });
      return;
    }
    if (this.props.externalError && this.props.externalError !== this.lastReportedExternal) {
      this.lastReportedExternal = this.props.externalError;
      this.recordFailure(this.props.externalError);
    }
  }

  private recordFailure(error: Error): void {
    if (this.props.level === 'game' && this.props.gameId) {
      const res = this.props.breaker?.recordCrash(this.props.gameId);
      const tripped = res?.tripped ?? false;
      if (tripped !== this.state.tripped) {
        this.setState({ tripped });
      }
      this.props.onCrashRecorded?.(this.props.gameId, tripped, error);
    }
  }

  private handleReset = async () => {
    if (this.state.resetting || this.state.tripped) return;
    this.setState({ resetting: true });
    try {
      await this.props.onResetGame?.();
    } catch {
      // 清档失败也允许重建
    } finally {
      this.lastReportedExternal = null;
      this.setState({ caughtError: null, resetting: false });
    }
  };

  render(): React.ReactNode {
    const activeError = this.state.caughtError ?? this.props.externalError ?? null;
    if (!activeError) {
      return this.props.children;
    }

    const p = getMinigamePalette(this.props.theme);
    const isGame = this.props.level === 'game';
    const isTripped =
      isGame &&
      (this.state.tripped || (this.props.gameId ? Boolean(this.props.breaker?.isTripped(this.props.gameId)) : false));

    return (
      <View
        testID={isGame ? 'minigame-game-error-fallback' : 'minigame-host-error-fallback'}
        style={[styles.container, { backgroundColor: p.bg }]}
      >
        <View style={[styles.card, { backgroundColor: p.surface, borderColor: p.danger }]}>
          <Text style={[styles.title, { color: p.danger }]}>
            {isGame
              ? isTripped
                ? '该小游戏连续异常，本局已暂停开放'
                : '小游戏遇到异常，已自动隔离'
              : '小游戏角遇到异常，主局未受影响'}
          </Text>
          <Text style={[styles.desc, { color: p.inkMuted }]}>
            {isGame
              ? isTripped
                ? '为避免反复异常，本局暂不重新启动该游戏。您的主局剧本与聊天进度完好无损。'
                : '您的主局阅读、批注与聊天均未受影响。您可以先清除本局坏存档再重开，或返回大厅。'
              : '您可以直接返回主局继续游玩，所有剧本进度与连接均保持正常。'}
          </Text>
          <View style={styles.actions}>
            {isGame && !isTripped && this.props.onResetGame ? (
              <Pressable
                testID="minigame-error-restart-btn"
                accessibilityRole="button"
                accessibilityLabel="重开本局"
                onPress={() => void this.handleReset()}
                style={[styles.btn, { backgroundColor: p.accent }]}
              >
                <Text style={[styles.btnText, { color: p.onAccent }]}>
                  {this.state.resetting ? '正在重置…' : '重开本局'}
                </Text>
              </Pressable>
            ) : null}
            {isGame && this.props.onReturnToLobby ? (
              <Pressable
                testID="minigame-error-lobby-btn"
                accessibilityRole="button"
                accessibilityLabel="返回大厅"
                onPress={this.props.onReturnToLobby}
                style={[styles.btn, { backgroundColor: p.surfaceElevated, borderColor: p.cardBorder, borderWidth: 1 }]}
              >
                <Text style={[styles.btnText, { color: p.ink }]}>返回大厅</Text>
              </Pressable>
            ) : null}
            <Pressable
              testID="minigame-error-main-btn"
              accessibilityRole="button"
              accessibilityLabel="返回主局"
              onPress={this.props.onReturnToMain}
              style={[styles.btn, { backgroundColor: p.surfaceElevated, borderColor: p.cardBorder, borderWidth: 1 }]}
            >
              <Text style={[styles.btnText, { color: p.ink }]}>返回主局</Text>
            </Pressable>
          </View>
        </View>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 460,
    borderRadius: 18,
    borderWidth: 1.5,
    padding: 24,
    gap: 14,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
  },
  desc: {
    fontSize: 14,
    lineHeight: 22,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 8,
  },
  btn: {
    minHeight: 42,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
