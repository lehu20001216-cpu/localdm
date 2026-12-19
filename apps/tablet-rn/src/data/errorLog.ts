import { getPref, setPref } from './storage';

const ERROR_LOG_KEY = 'localdm.errorlog.v1';
const MAX_ERROR_LOG_ENTRIES = 30;
const MAX_MESSAGE_LEN = 400;
const MAX_STACK_LEN = 2000;

export interface ErrorLogEntry {
  scope: string;
  message: string;
  name?: string;
  stack?: string;
  componentStack?: string;
  at: number;
}

function truncate(text: unknown, max: number): string | undefined {
  if (typeof text !== 'string' || !text.length) return undefined;
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function parseEntries(raw: string | null): ErrorLogEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ErrorLogEntry =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof item.scope === 'string' &&
        typeof item.message === 'string' &&
        typeof item.at === 'number',
    );
  } catch {
    return [];
  }
}

/**
 * 记录前端渲染异常到平板本地存储（localdm.errorlog.v1）并输出到 console.error。
 * 说明：当前 PC 端（src/LocalDm.Tablet）暂无错误日志上报 HTTP 接口，按约定不新造协议，先落本地日志。
 */
export function recordErrorLog(
  scope: string,
  error: unknown,
  componentStack?: string | null,
): ErrorLogEntry {
  const errObj = error instanceof Error ? error : null;
  const entry: ErrorLogEntry = {
    scope: truncate(scope, 80) ?? 'unknown',
    name: errObj?.name ? truncate(errObj.name, 80) : undefined,
    message:
      truncate(errObj ? errObj.message : String(error ?? '未知错误'), MAX_MESSAGE_LEN) ??
      '未知错误',
    stack: truncate(errObj?.stack, MAX_STACK_LEN),
    componentStack: truncate(componentStack, MAX_STACK_LEN),
    at: Date.now(),
  };

  try {
    console.error(
      `[PageErrorBoundary:${entry.scope}] ${entry.name ? `${entry.name}: ` : ''}${entry.message}`,
      entry.componentStack ?? entry.stack ?? '',
    );
  } catch {
    // 日志输出本身不能再抛错
  }

  void (async () => {
    try {
      const existing = parseEntries(await getPref(ERROR_LOG_KEY));
      const next = [...existing, entry].slice(-MAX_ERROR_LOG_ENTRIES);
      await setPref(ERROR_LOG_KEY, JSON.stringify(next));
    } catch {
      // 存储写入失败不得中断兜底界面
    }
  })();

  return entry;
}

export async function readErrorLog(): Promise<ErrorLogEntry[]> {
  try {
    return parseEntries(await getPref(ERROR_LOG_KEY));
  } catch {
    return [];
  }
}

export async function clearErrorLog(): Promise<void> {
  try {
    await setPref(ERROR_LOG_KEY, '[]');
  } catch {
    // 忽略清理失败
  }
}
