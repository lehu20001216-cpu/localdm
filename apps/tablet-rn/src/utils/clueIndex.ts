import type { ClueCard } from '../data/models';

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
  const names = [c.groupName, c.displayName, round, category, person].map(compact);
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

// Match explicit group/number references in host prose. Ambiguous short forms
// must stay plain text; a numeric card title alone is not a reference.
export function clueMentions(text: string, cards: readonly ClueCard[]) {
  const references: { from: number; to: number; card: ClueCard }[] = [];
  if (!/\d/u.test(text)) return references;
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
  for (const [key, card] of aliases) {
    if (!card) continue;
    const label = key.split('\0')[0]!.replace(/[.*+?^$()|[\]{}\\]/gu, '\\$&');
    const pattern = new RegExp(label + '[\\s·#：:-]*(?:的)?(?:第)?\\s*0*' + card.sourceOrder +
      '(?!\\d)(?:\\s*[号张])?', 'gu');
    let hit;
    while ((hit = pattern.exec(text))) references.push({ from: hit.index, to: pattern.lastIndex, card });
  }
  references.sort((a, b) => a.from - b.from || b.to - a.to);
  let end = 0;
  return references.filter(hit => {
    if (hit.from < end) return false;
    end = hit.to;
    return true;
  });
}
