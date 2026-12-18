import { Platform } from 'react-native';

export type SafeHapticKind = 'selection' | 'light' | 'medium' | 'success' | 'warning' | 'error';

interface ExpoHapticsLike {
  selectionAsync?: () => Promise<void>;
  impactAsync?: (style: unknown) => Promise<void>;
  notificationAsync?: (type: unknown) => Promise<void>;
  ImpactFeedbackStyle?: { Light?: unknown; Medium?: unknown };
  NotificationFeedbackType?: { Success?: unknown; Warning?: unknown; Error?: unknown };
}

let cachedHaptics: ExpoHapticsLike | null | undefined;

function getHapticsModule(): ExpoHapticsLike | null {
  if (Platform.OS === 'web') return null;
  if (cachedHaptics !== undefined) return cachedHaptics;
  try {
    const mod = require('expo-haptics') as ExpoHapticsLike | undefined;
    cachedHaptics = mod ?? null;
  } catch {
    cachedHaptics = null;
  }
  return cachedHaptics;
}

/**
 * 静音触觉反馈封装：
 * - 不发任何音频，不触碰音频会话。
 * - Web 端或不支持硬件的设备（如 iPad）静默忽略，永不抛错。
 */
export function safeHaptics(kind: SafeHapticKind = 'light'): void {
  if (Platform.OS === 'web') return;
  const mod = getHapticsModule();
  if (!mod) return;
  try {
    let task: Promise<void> | undefined;
    switch (kind) {
      case 'selection':
        task = mod.selectionAsync?.();
        break;
      case 'light':
        task = mod.impactAsync?.(mod.ImpactFeedbackStyle?.Light ?? 'light');
        break;
      case 'medium':
        task = mod.impactAsync?.(mod.ImpactFeedbackStyle?.Medium ?? 'medium');
        break;
      case 'success':
        task = mod.notificationAsync?.(mod.NotificationFeedbackType?.Success ?? 'success');
        break;
      case 'warning':
        task = mod.notificationAsync?.(mod.NotificationFeedbackType?.Warning ?? 'warning');
        break;
      case 'error':
        task = mod.notificationAsync?.(mod.NotificationFeedbackType?.Error ?? 'error');
        break;
    }
    void task?.catch(() => {});
  } catch {
    // 静默忽略，确保不中断游戏交互
  }
}
