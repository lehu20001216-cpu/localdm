export function normalizeError(err: unknown): Error {
  if (err instanceof Error) return err;
  if (typeof err === 'string') return new Error(err);
  try {
    return new Error(JSON.stringify(err));
  } catch {
    return new Error(String(err));
  }
}

/**
 * 统一捕获游戏引擎 action / 手势回调 / 异步回调异常，
 * 避免未捕获错误逃逸 ErrorBoundary 拖垮主应用。
 */
export function safeDispatch<T>(
  fn: () => T,
  onError?: (error: Error) => void,
): { ok: true; value: T } | { ok: false; error: Error } {
  try {
    return { ok: true, value: fn() };
  } catch (raw) {
    const error = normalizeError(raw);
    try {
      onError?.(error);
    } catch {
      // 兜底上报本身禁止二次抛出
    }
    return { ok: false, error };
  }
}

/**
 * 受隔离的延时定时器：回调抛错时自动捕获并转发给边界，同时保证可清理。
 */
export function safeTimeout(
  fn: () => void,
  delayMs: number,
  onError?: (error: Error) => void,
): () => void {
  let cleared = false;
  const id = setTimeout(() => {
    if (cleared) return;
    cleared = true;
    safeDispatch(fn, onError);
  }, delayMs);
  return () => {
    if (cleared) return;
    cleared = true;
    clearTimeout(id);
  };
}

/**
 * 受隔离的循环定时器：单次抛错后立即停止循环并上报给边界，避免异常风暴。
 */
export function safeInterval(
  fn: () => void,
  intervalMs: number,
  onError?: (error: Error) => void,
): () => void {
  let cleared = false;
  const id = setInterval(() => {
    if (cleared) return;
    const res = safeDispatch(fn, onError);
    if (!res.ok) {
      cleared = true;
      clearInterval(id);
    }
  }, intervalMs);
  return () => {
    if (cleared) return;
    cleared = true;
    clearInterval(id);
  };
}
