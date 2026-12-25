export const HOST_MENTION = '主持人';
/** 一条消息最多几个字，和电脑端 TabletSpeechService.MaxLength 一致 */
export const MAX_MESSAGE_LENGTH = 1000;
export const MAX_MENTION_QUERY_LENGTH = 12;

export interface MentionQuery {
  readonly start: number;
  readonly query: string;
}

export interface MentionEditResult {
  readonly text: string;
  readonly cursor: number;
}

export interface MentionSegment {
  readonly text: string;
  readonly isMention: boolean;
  readonly name?: string;
}

function isEmailPrefixChar(ch: string | undefined): boolean {
  if (!ch) return false;
  return /[A-Za-z0-9]/.test(ch);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sortNamesLongestFirst(names: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const raw of names) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    unique.push(trimmed);
  }
  unique.sort((a, b) => b.length - a.length);
  return unique;
}

export function mentionsHost(text: string): boolean {
  return /[@＠]主持人/.test(text);
}

export function findMentionQuery(text: string, cursor: number): MentionQuery | null {
  if (cursor <= 0 || cursor > text.length) return null;
  let atIndex = -1;
  for (let i = cursor - 1; i >= 0; i--) {
    const ch = text[i] ?? '';
    if (ch === '@' || ch === '＠') {
      atIndex = i;
      break;
    }
    if (/\s/.test(ch)) {
      return null;
    }
  }
  if (atIndex < 0) return null;
  if (atIndex > 0 && isEmailPrefixChar(text[atIndex - 1])) {
    return null;
  }
  const query = text.slice(atIndex + 1, cursor);
  if (query.length > MAX_MENTION_QUERY_LENGTH || /\s/.test(query)) {
    return null;
  }
  return { start: atIndex, query };
}

export function insertMention(
  text: string,
  range: { start: number; end: number } | MentionQuery,
  name: string,
): MentionEditResult | null {
  const end = 'end' in range ? range.end : range.start + 1 + range.query.length;
  const start = Math.max(0, Math.min(range.start, text.length));
  const clampedEnd = Math.max(start, Math.min(end, text.length));
  const inserted = `@${name} `;
  const nextText = text.slice(0, start) + inserted + text.slice(clampedEnd);
  if (nextText.length > MAX_MESSAGE_LENGTH) {
    return null;
  }
  return {
    text: nextText,
    cursor: start + inserted.length,
  };
}

export function appendMentionAt(
  text: string,
  cursor: number,
  name: string,
): MentionEditResult | null {
  const clampedCursor = Math.max(0, Math.min(cursor, text.length));
  const before = text.slice(0, clampedCursor);
  const after = text.slice(clampedCursor);

  const escaped = escapeRegExp(name);
  const alreadyAtCursor = new RegExp(`[@＠]${escaped}\\s?$`);
  if (alreadyAtCursor.test(before)) {
    return { text, cursor: clampedCursor };
  }

  const needsLeadingSpace = before.length > 0 && !/\s$/.test(before);
  const inserted = `${needsLeadingSpace ? ' ' : ''}@${name} `;
  const nextText = before + inserted + after;
  if (nextText.length > MAX_MESSAGE_LENGTH) {
    return null;
  }
  return {
    text: nextText,
    cursor: before.length + inserted.length,
  };
}

export function deleteMentionWhole(
  prev: string,
  next: string,
  names: readonly string[],
): MentionEditResult | null {
  if (prev.length - next.length !== 1) return null;
  let diffIndex = next.length;
  for (let i = 0; i < next.length; i++) {
    if (prev[i] !== next[i]) {
      diffIndex = i;
      break;
    }
  }
  if (prev.slice(diffIndex + 1) !== next.slice(diffIndex)) {
    return null;
  }

  const sorted = sortNamesLongestFirst(names);
  if (sorted.length === 0) return null;
  const pattern = new RegExp(`[@＠](${sorted.map(escapeRegExp).join('|')})`, 'g');

  let match: RegExpExecArray | null;
  while ((match = pattern.exec(prev)) !== null) {
    const mStart = match.index;
    const mEnd = mStart + match[0].length;
    const hasTrailingSpace = prev[mEnd] === ' ';
    // 退格删到了 @名字 的最后一个字，或紧跟在它后面的那个空格
    if (diffIndex === mEnd - 1) {
      const removeEnd = hasTrailingSpace ? mEnd + 1 : mEnd;
      return {
        text: prev.slice(0, mStart) + prev.slice(removeEnd),
        cursor: mStart,
      };
    }
    if (hasTrailingSpace && diffIndex === mEnd) {
      return {
        text: prev.slice(0, mStart) + prev.slice(mEnd + 1),
        cursor: mStart,
      };
    }
  }
  return null;
}

const mentionPatternWeakCache = new WeakMap<readonly string[], RegExp | null>();
const mentionPatternFallbackCache = new Map<string, RegExp | null>();
const MENTION_FALLBACK_CACHE_LIMIT = 128;

function getSplitMentionsPattern(names: readonly string[]): RegExp | null {
  if (mentionPatternWeakCache.has(names)) {
    return mentionPatternWeakCache.get(names) ?? null;
  }

  const fallbackKey = names.length <= 8 ? names.join('\0') : null;
  if (fallbackKey !== null && mentionPatternFallbackCache.has(fallbackKey)) {
    const cached = mentionPatternFallbackCache.get(fallbackKey) ?? null;
    mentionPatternWeakCache.set(names, cached);
    return cached;
  }

  const sorted = sortNamesLongestFirst(names);
  const pattern =
    sorted.length === 0
      ? null
      : new RegExp(`([@＠](?:${sorted.map(escapeRegExp).join('|')}))`, 'g');

  mentionPatternWeakCache.set(names, pattern);
  if (fallbackKey !== null) {
    if (mentionPatternFallbackCache.size >= MENTION_FALLBACK_CACHE_LIMIT) {
      const oldestKey = mentionPatternFallbackCache.keys().next().value;
      if (oldestKey !== undefined) {
        mentionPatternFallbackCache.delete(oldestKey);
      }
    }
    mentionPatternFallbackCache.set(fallbackKey, pattern);
  }
  return pattern;
}

export function splitMentions(text: string, names: readonly string[]): MentionSegment[] {
  if (!text) return [];
  if (!text.includes('@') && !text.includes('＠')) {
    return [{ text, isMention: false }];
  }
  const pattern = getSplitMentionsPattern(names);
  if (!pattern) {
    return [{ text, isMention: false }];
  }

  pattern.lastIndex = 0;
  const segments: MentionSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: text.slice(lastIndex, match.index), isMention: false });
    }
    const token = match[1] ?? '';
    segments.push({ text: token, isMention: true, name: token.slice(1) });
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), isMention: false });
  }

  return segments;
}
