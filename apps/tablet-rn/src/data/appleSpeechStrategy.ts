import { Platform } from 'react-native';
import { AppleSpeechBridge, isNativeAppleSpeechAvailable } from './nativeBridge';

export interface AppleSpeechBridgeLike {
  isAvailable(): Promise<boolean>;
  prepare(locales?: string[]): Promise<string | null>;
  transcribeFile(fileUri: string, locale: string): Promise<string | null>;
  transcribeBase64?(base64Audio: string, sampleRate: number, locale: string): Promise<string | null>;
}

export interface AppleSpeechFallbackResult {
  text: string;
  serverRecordingSaved: boolean;
}

export interface AppleSpeechTranscribeParams {
  fileUri: string | null;
  wavBytes: Uint8Array;
  isCurrent: () => boolean;
  fallbackToServer: () => Promise<AppleSpeechFallbackResult | null>;
  preferredLocales?: string[];
}

export interface AppleSpeechTranscriptionResult {
  text: string;
  source: 'device' | 'server';
  serverRecordingSaved: boolean;
}

export interface AppleSpeechControllerOptions {
  now?: () => number;
  cooldownMs?: number;
  prepareTimeoutMs?: number;
  transcribeTimeoutMs?: number;
  isSupportedPlatform?: () => boolean;
}

export interface AppleSpeechController {
  warmUp(preferredLocales?: string[]): Promise<string | null>;
  transcribeWithFallback(params: AppleSpeechTranscribeParams): Promise<AppleSpeechTranscriptionResult | null>;
  resetForTest?(): void;
}

const DEFAULT_LOCALES = ['zh-CN', 'zh-Hans'];
const DEFAULT_COOLDOWN_MS = 60_000;
const DEFAULT_PREPARE_TIMEOUT_MS = 4_000;
const DEFAULT_TRANSCRIBE_TIMEOUT_MS = 15_000;

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<{ timedOut: boolean; value: T | null }> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const outcome = await Promise.race([
      promise.then(
        (value) => ({ timedOut: false as const, value }),
        () => ({ timedOut: false as const, value: null }),
      ),
      new Promise<{ timedOut: true; value: null }>((resolve) => {
        timer = setTimeout(() => resolve({ timedOut: true, value: null }), timeoutMs);
      }),
    ]);
    return outcome;
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

export function createAppleSpeechController(
  bridge: AppleSpeechBridgeLike,
  options: AppleSpeechControllerOptions = {},
): AppleSpeechController {
  const now = options.now ?? (() => Date.now());
  const cooldownMs = options.cooldownMs ?? DEFAULT_COOLDOWN_MS;
  const prepareTimeoutMs = options.prepareTimeoutMs ?? DEFAULT_PREPARE_TIMEOUT_MS;
  const transcribeTimeoutMs = options.transcribeTimeoutMs ?? DEFAULT_TRANSCRIBE_TIMEOUT_MS;
  const isSupportedPlatform = options.isSupportedPlatform ?? (() => true);

  let preparedLocale: string | null = null;
  let cooldownUntil = 0;
  let inFlightWarmUp: Promise<string | null> | null = null;

  const warmUp = (preferredLocales?: string[]): Promise<string | null> => {
    if (!isSupportedPlatform()) return Promise.resolve(null);
    if (preparedLocale) return Promise.resolve(preparedLocale);
    if (inFlightWarmUp) return inFlightWarmUp;
    if (cooldownUntil > now()) return Promise.resolve(null);

    const locales = preferredLocales && preferredLocales.length > 0 ? preferredLocales : DEFAULT_LOCALES;
    const task = (async () => {
      try {
        const available = await bridge.isAvailable();
        if (!available) {
          cooldownUntil = now() + cooldownMs;
          return null;
        }
        const selected = await bridge.prepare(locales);
        const cleaned = typeof selected === 'string' ? selected.trim() : '';
        if (cleaned) {
          preparedLocale = cleaned;
          cooldownUntil = 0;
          return cleaned;
        }
        cooldownUntil = now() + cooldownMs;
        return null;
      } catch {
        cooldownUntil = now() + cooldownMs;
        return null;
      }
    })();

    inFlightWarmUp = task;
    void task.finally(() => {
      if (inFlightWarmUp === task) {
        inFlightWarmUp = null;
      }
    });
    return task;
  };

  const tryDeviceTranscribe = async (params: AppleSpeechTranscribeParams): Promise<string | null> => {
    if (!isSupportedPlatform() || !params.fileUri) return null;

    let locale = preparedLocale;
    if (!locale) {
      const prepOutcome = await withTimeout(warmUp(params.preferredLocales), prepareTimeoutMs);
      if (!params.isCurrent()) return null;
      if (prepOutcome.timedOut || !prepOutcome.value) {
        return null;
      }
      locale = prepOutcome.value;
    }

    const transcribeOutcome = await withTimeout(
      bridge.transcribeFile(params.fileUri, locale),
      transcribeTimeoutMs,
    );
    if (!params.isCurrent()) return null;
    if (transcribeOutcome.timedOut || typeof transcribeOutcome.value !== 'string') {
      return null;
    }
    const cleaned = transcribeOutcome.value.trim();
    return cleaned.length > 0 ? cleaned : null;
  };

  const transcribeWithFallback = async (
    params: AppleSpeechTranscribeParams,
  ): Promise<AppleSpeechTranscriptionResult | null> => {
    if (!params.isCurrent()) return null;

    const deviceText = await tryDeviceTranscribe(params);
    if (!params.isCurrent()) return null;
    if (deviceText) {
      return {
        text: deviceText,
        source: 'device',
        serverRecordingSaved: false,
      };
    }

    const fallback = await params.fallbackToServer();
    if (!params.isCurrent() || !fallback) return null;
    const serverText = fallback.text.trim();
    if (!serverText) return null;
    return {
      text: serverText,
      source: 'server',
      serverRecordingSaved: fallback.serverRecordingSaved,
    };
  };

  return {
    warmUp,
    transcribeWithFallback,
    resetForTest() {
      preparedLocale = null;
      cooldownUntil = 0;
      inFlightWarmUp = null;
    },
  };
}

export const defaultAppleSpeechController = createAppleSpeechController(AppleSpeechBridge, {
  isSupportedPlatform: () => Platform.OS === 'ios' && isNativeAppleSpeechAvailable(),
});
