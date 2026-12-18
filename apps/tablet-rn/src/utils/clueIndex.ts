import type { ClueCard, ClueGroupMeta } from '../data/models';

export type ReadFilter = 'all' | 'new' | 'opened';
export interface ClueFacets {
  rounds: string[];
  persons: string[];
}
export type ClueGroupLike = { groupName: string } | { group: string };
export interface ClueFilterCriteria {
  read?: ReadFilter;
  bookmarkedOnly?: boolean;
  round?: string | null;
  person?: string | null;
  query?: string;
}
const digits = '零一二三四五六七八九';
const roundPrefix = /^(第?[零〇一二两三四五六七八九十百\d]+[轮幕回场])(?:[\s:：/／_·－—-]+)?(.*)$/u;
const separator = /\s*[-－—/／:：·]\s*/u;

const LEADING_NUMBER_PREFIX = /^(?:[(（【[]?\s*\d+\s*[)）】\]]?[.\-_、:：\s]+|\d+[.\-_、]+|[一二三四五六七八九十]+[、.]\s*)/u;
const TRAILING_COUNT_SUFFIX = /(?:\s*[(（【[]\s*\d+\s*[张页份个件条]?\s*[)）】\]]|\s+\d+\s*[张页份个件条]?$|\s*\d+\s*[张页份个件条]$)/u;
const ROUND_ONE_TOKEN = /^(?:第?[一1]轮|一搜|第?[一1]幕|上半场|上半|上\s*\d*|前半|初搜|一轮搜证|第一轮搜证)$/u;
const ROUND_TWO_TOKEN = /^(?:第?[二两2]轮|二搜|第?[二两2]幕|下半场|下半|下\s*\d*|后半|复搜|二轮搜证|第二轮搜证)$/u;
const ROUND_THREE_TOKEN = /^(?:第?[三3]轮|三搜|第?[三3]幕|终搜|三轮搜证|第三轮搜证)$/u;
const GENERIC_CONTAINER = /^(?:线索|线索卡|线索卡牌|材料|搜证|搜证线索|卡牌|道具卡|公共线索|全部线索|附件|资料)$/u;

const SHORT_NAME_MAP: Readonly<Record<string, string>> = {
  图: '现场图片',
  图片: '现场图片',
  照片: '现场照片',
  现场图: '现场图片',
  卡: '现场线索',
  线索: '现场线索',
  手机: '手机记录',
  日记: '角色日记',
  日志: '实验日志',
  信: '往来信件',
  信件: '往来信件',
  表: '记录表格',
  书: '相关书籍',
  药: '药品线索',
  物: '现场物品',
  人: '人物线索',
};

function stripSegmentNoise(segment: string): string {
  let s = segment.trim();
  for (let i = 0; i < 3; i++) {
    const next = s.replace(LEADING_NUMBER_PREFIX, '').trim();
    if (next === s) break;
    s = next;
  }
  s = s.replace(TRAILING_COUNT_SUFFIX, '').trim();
  s = s.replace(/[\\/]+/gu, '').replace(/\s+/gu, '');
  return s;
}

export function isDirtyGroupLabel(raw: string): boolean {
  const s = raw.trim();
  if (!s) return true;
  if (/[\\/／]/u.test(s)) return true;
  if (LEADING_NUMBER_PREFIX.test(s)) return true;
  if (TRAILING_COUNT_SUFFIX.test(s)) return true;
  if (s.length === 1 && s in SHORT_NAME_MAP) return true;
  return false;
}

/**
 * 确定性清洗线索分组展示名称：
 * 去除路径斜杠、数字前缀、张数后缀，映射过短模糊名（如“图”->“现场图片”），
 * 保证界面绝不渲染原始带路径斜杠或数字前缀的杂乱标签。
 */
export function sanitizeClueGroupLabel(raw: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '其他线索';

  const segments = trimmed
    .split(/[\\/／]+/u)
    .map(stripSegmentNoise)
    .filter(Boolean);

  if (segments.length === 0) return '其他线索';

  let roundLabel = '';
  const meaningful: string[] = [];
  for (const seg of segments) {
    if (ROUND_ONE_TOKEN.test(seg)) {
      roundLabel = '第一轮';
      continue;
    }
    if (ROUND_TWO_TOKEN.test(seg)) {
      roundLabel = '第二轮';
      continue;
    }
    if (ROUND_THREE_TOKEN.test(seg)) {
      roundLabel = '第三轮';
      continue;
    }
    if (GENERIC_CONTAINER.test(seg)) {
      continue;
    }
    meaningful.push(seg);
  }

  let topic = meaningful.length > 0 ? meaningful[meaningful.length - 1]! : '';
  if (topic && topic in SHORT_NAME_MAP) {
    topic = SHORT_NAME_MAP[topic]!;
  }

  let candidate: string;
  if (roundLabel && topic) {
    const shortTopic = topic.endsWith('线索') && topic.length > 2 ? topic.slice(0, -2) : topic;
    candidate = shortTopic.startsWith(roundLabel) ? shortTopic : `${roundLabel}${shortTopic}`;
  } else if (topic) {
    candidate = topic;
  } else if (roundLabel) {
    candidate = `${roundLabel}搜证`;
  } else {
    const last = segments[segments.length - 1]!;
    candidate = SHORT_NAME_MAP[last] ?? last;
  }

  candidate = candidate.replace(/[\\/／]+/gu, '').trim();
  if (candidate.length > 6 && candidate.endsWith('线索')) {
    candidate = candidate.slice(0, -2);
  }
  if (candidate.length > 8) {
    candidate = candidate.slice(0, 6);
  }
  return candidate || '其他线索';
}

/** 按游戏推进流程计算确定性分组排序权重（兜底排序）。 */
export function clueGroupFlowRank(raw: string): number {
  const s = (raw ?? '').trim();
  if (!s) return 900;
  if (/第?[一1]轮|一搜|第?[一1]幕|上半场|(?<![上下])上\s*\d+|初搜|前半/u.test(s)) return 100;
  if (/第?[二两2]轮|二搜|第?[二两2]幕|下半场|(?<![上下])下\s*\d+|复搜|后半/u.test(s)) return 200;
  if (/第?[三3]轮|三搜|第?[三3]幕|深入|终搜/u.test(s)) return 300;
  if (/手机|聊天|微信|短信|通话|解锁/u.test(s)) return 400;
  if (/日记|日志|笔记|信件|信|手记|档案|卷宗|报告|记录/u.test(s)) return 500;
  if (/图|照片|合照|影像|现场照/u.test(s)) return 600;
  return 700;
}

/** 格式化无卡背图片线索卡的组内唯一序号：1-99 补零为两位数（01、02…99），超过 99 按实际数字展示。 */
export function formatClueCoverNumber(order: number): string {
  const safe = Number.isFinite(order) && order > 0 ? Math.floor(order) : 1;
  return safe < 100 ? String(safe).padStart(2, '0') : String(safe);
}

/** 解析线索分组的最终展示名称：优先使用服务端 AI/规则清洗名，缺失或含脏字符时前端安全兜底。 */
export function resolveClueGroupLabel(
  rawKey: string,
  groupMeta?: ReadonlyMap<string, ClueGroupMeta> | readonly ClueGroupMeta[],
  cardDisplayName?: string | null,
): string {
  const fromCard = typeof cardDisplayName === 'string' ? cardDisplayName.trim() : '';
  if (fromCard && !isDirtyGroupLabel(fromCard)) return fromCard;

  let fromMeta = '';
  if (groupMeta) {
    if (groupMeta instanceof Map) {
      fromMeta = groupMeta.get(rawKey)?.displayName?.trim() ?? '';
    } else if (Array.isArray(groupMeta)) {
      fromMeta = groupMeta.find(g => g.rawKey === rawKey)?.displayName?.trim() ?? '';
    }
  }
  if (fromMeta && !isDirtyGroupLabel(fromMeta)) return fromMeta;

  if (isDirtyGroupLabel(rawKey)) {
    return sanitizeClueGroupLabel(rawKey);
  }
  return groupLabel(rawKey);
}

export function groupPath(raw: string) {
  const name = raw.trim();
  const round = roundPrefix.exec(name);
  const parts = (round?.[2] || name).split(separator);
  const category = parts[0] ?? '';
  // Preserve arbitrary names (including file paths and numerical ranges) rather
  // than guessing a character from every hyphen or slash.
  if (parts.length === 2 && category && parts[1] && (round || /物品|随身|人物|个人|角色|线索/u.test(category)) &&
      !/^[\d\s]+$/u.test(parts[1])) {
    return { round: round?.[1] ?? '', category, person: parts[1] };
  }
  if (round?.[2] && parts.length === 1) return { round: round[1]!, category, person: '' };
  return { round: '', category: name, person: '' };
}

export function groupLabel(raw: string) {
  if (isDirtyGroupLabel(raw)) {
    return sanitizeClueGroupLabel(raw);
  }
  const { round, category, person } = groupPath(raw);
  return [round, category, person].filter(Boolean).join(' · ');
}

function clueGroupOf(item: ClueGroupLike): string {
  return 'groupName' in item ? item.groupName : item.group;
}

export function extractClueFacets(items: readonly ClueGroupLike[]): ClueFacets {
  const rounds: string[] = [];
  const persons: string[] = [];
  const seenRounds = new Set<string>();
  const seenPersons = new Set<string>();
  for (const item of items) {
    const { round, person } = groupPath(clueGroupOf(item));
    if (round && !seenRounds.has(round)) {
      seenRounds.add(round);
      rounds.push(round);
    }
    if (person && !seenPersons.has(person)) {
      seenPersons.add(person);
      persons.push(person);
    }
  }
  return { rounds, persons };
}

export function matchesClueFacets(
  item: ClueGroupLike & { opened: boolean; bookmarked?: boolean },
  criteria: ClueFilterCriteria,
  matchQuery?: (query: string) => boolean,
): boolean {
  const read = criteria.read ?? 'all';
  if (read !== 'all' && item.opened !== (read === 'opened')) return false;
  if (criteria.bookmarkedOnly && !item.bookmarked) return false;
  const { round, person } = groupPath(clueGroupOf(item));
  if (criteria.round && round !== criteria.round) return false;
  if (criteria.person && person !== criteria.person) return false;
  if (criteria.query?.trim()) {
    return matchQuery ? matchQuery(criteria.query) : false;
  }
  return true;
}

export function matchesClueFilters(
  clue: ClueCard,
  criteria: ClueFilterCriteria,
  state: { opened: boolean; bookmarked?: boolean },
): boolean {
  return matchesClueFacets(
    { groupName: clue.groupName, opened: state.opened, bookmarked: state.bookmarked },
    criteria,
    query => matchesClue(clue, query, state.opened),
  );
}

function compact(s: string) {
  return s.normalize('NFKC').toLowerCase().replace(/[\s·_：:、/／－—-]/gu, '')
    .replace(/第?(零|〇|[一二两三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九]|\d+)(?=[轮回幕场张号]|$)/gu,
      (_, n: string) => {
        if (/^\d+$/.test(n)) return String(Number(n));
        const num = (c: string) => c === '两' ? 2 : c === '〇' ? 0 : digits.indexOf(c);
        const [t, u] = n.split('十');
        return String(u === undefined ? num(n) : (t ? num(t) : 1) * 10 + (u ? num(u) : 0));
      });
}

export function matchesClue(c: ClueCard, term: string, opened: boolean): boolean {
  if (!term.trim()) return true;
  const query = compact(term);
  if (!query) return false;
  const order = String(c.sourceOrder);
  const { round, category, person } = groupPath(c.groupName);
  const cleanedGroup = sanitizeClueGroupLabel(c.groupName);
  const preferredGroup = c.groupDisplayName?.trim() || '';
  const names = [c.groupName, preferredGroup, cleanedGroup, c.displayName, round, category, person]
    .filter(Boolean)
    .map(compact);
  if (query === order || (/^\d+$/u.test(query)
    ? compact(c.displayName) === query
    : names.some(name => name.includes(query)))) return true;
  const numbered = /^(.*?)(\d+)(?:张|号)?$/u.exec(query);
  if (numbered && numbered[2] === order) {
    const target = numbered[1]!.replace(/的$/u, '');
    if (!target || names.some(name => name.includes(target))) return true;
  }
  // Never even read the body of an unopened card, including for ranking.
  return opened && !!c.inspected && !!c.inspectedText && compact(c.inspectedText).includes(query);
}

interface CompiledClueMatcher {
  readonly pattern: RegExp;
  readonly card: ClueCard;
}

interface CompiledClueIndex {
  readonly byOrder: ReadonlyMap<number, readonly CompiledClueMatcher[]>;
  readonly digitSuffixMatchers: readonly CompiledClueMatcher[];
}

const clueMatcherCache = new WeakMap<readonly ClueCard[], CompiledClueIndex>();

function getCompiledClueIndex(cards: readonly ClueCard[]): CompiledClueIndex {
  const cached = clueMatcherCache.get(cards);
  if (cached) return cached;

  const aliases = new Map<string, ClueCard | null>();
  for (const card of cards) {
    if (!card.isAvailable || card.sourceOrder <= 0) continue;
    const { round, category, person } = groupPath(card.groupName);
    for (const label of new Set([card.groupName, round + category + person, person, category,
      (round + category).replace(/^第/, ''), category.replace(/线索$/u, ''),
      round.replace(/^第/, '') + category.replace(/线索$/u, '')])) {
      if (label.length < 2) continue;
      const key = label + '\0' + card.sourceOrder;
      aliases.set(key, aliases.has(key) ? null : card);
    }
  }

  const byOrder = new Map<number, CompiledClueMatcher[]>();
  const digitSuffixMatchers: CompiledClueMatcher[] = [];
  for (const [key, card] of aliases) {
    if (!card) continue;
    const rawLabel = key.split('\0')[0]!;
    const label = rawLabel.replace(/[.*+?^$()|[\]{}\\]/gu, '\\$&');
    const pattern = new RegExp(label + '[\\s·#：:-]*(?:的)?(?:第)?\\s*0*' + card.sourceOrder +
      '(?!\\d)(?:\\s*[号张])?', 'gu');
    const entry: CompiledClueMatcher = { pattern, card };
    if (/\d$/u.test(rawLabel)) {
      digitSuffixMatchers.push(entry);
    } else {
      let bucket = byOrder.get(card.sourceOrder);
      if (!bucket) {
        bucket = [];
        byOrder.set(card.sourceOrder, bucket);
      }
      bucket.push(entry);
    }
  }

  const compiled: CompiledClueIndex = { byOrder, digitSuffixMatchers };
  clueMatcherCache.set(cards, compiled);
  return compiled;
}

const TEXT_DIGITS_RE = /\d+/gu;

// Match explicit group/number references in host prose. Ambiguous short forms
// must stay plain text; a numeric card title alone is not a reference.
export function clueMentions(text: string, cards: readonly ClueCard[]) {
  const references: { from: number; to: number; card: ClueCard }[] = [];
  if (!cards.length) return references;

  TEXT_DIGITS_RE.lastIndex = 0;
  let numMatch: RegExpExecArray | null;
  let orders: Set<number> | null = null;
  while ((numMatch = TEXT_DIGITS_RE.exec(text)) !== null) {
    const num = Number(numMatch[0]);
    if (Number.isSafeInteger(num) && num > 0) {
      if (!orders) orders = new Set<number>();
      orders.add(num);
    }
  }
  if (!orders) return references;

  const { byOrder, digitSuffixMatchers } = getCompiledClueIndex(cards);
  for (const order of orders) {
    const bucket = byOrder.get(order);
    if (!bucket) continue;
    for (const { pattern, card } of bucket) {
      pattern.lastIndex = 0;
      let hit: RegExpExecArray | null;
      while ((hit = pattern.exec(text))) references.push({ from: hit.index, to: pattern.lastIndex, card });
    }
  }
  for (const { pattern, card } of digitSuffixMatchers) {
    pattern.lastIndex = 0;
    let hit: RegExpExecArray | null;
    while ((hit = pattern.exec(text))) references.push({ from: hit.index, to: pattern.lastIndex, card });
  }

  if (references.length <= 1) return references;
  references.sort((a, b) => a.from - b.from || b.to - a.to);
  let end = 0;
  return references.filter(hit => {
    if (hit.from < end) return false;
    end = hit.to;
    return true;
  });
}
