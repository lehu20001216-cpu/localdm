import { splitMentions } from '../data/mentions';
import type { ClueCard } from '../data/models';
import { clueMentions, groupPath, resolveClueGroupLabel } from '../utils/clueIndex';

/** 一句话拆成几截：加粗的、点到名的、说到某张线索的。 */
export interface Bit { text: string; bold?: boolean; mention?: boolean; cardId?: string }

export function bitsOf(text: string, names: readonly string[], cards: readonly ClueCard[] = []): Bit[] {
  const out: Bit[] = [];
  const prose = (part: string, bold: boolean) => {
    if (part) for (const { text: t, isMention } of splitMentions(part, names)) if (t) out.push({ text: t, bold, mention: isMention });
  };
  // 主持人写的 [[卡号|名字]] 直接是链接，其余的字里再找说到了哪张线索
  for (const link of text.split(/(\[\[[^\]|]+\|[^\]]+\]\])/g)) {
    const at = link.startsWith('[[') && link.endsWith(']]') ? link.indexOf('|') : -1;
    if (at > 0) { out.push({ text: link.slice(at + 1, -2), cardId: link.slice(2, at) }); continue; }
    for (const part of link.split(/(\*\*[^*]+\*\*)/g)) {
      const bold = part.length > 4 && part.startsWith('**') && part.endsWith('**');
      const inner = bold ? part.slice(2, -2) : part;
      let from = 0;
      for (const hit of cards.length ? clueMentions(inner, cards) : []) {
        prose(inner.slice(from, hit.from), bold);
        out.push({ text: inner.slice(hit.from, hit.to), bold, cardId: hit.card.cardId });
        from = hit.to;
      }
      prose(inner.slice(from), bold);
    }
  }
  return out;
}

/** 主持人刚说的话按长短定字号：一句话放到最大，长的缩小，免得一屏装不下。还在往外说的不用最大号，说完再定。 */
export function voiceSize(length: number, speaking: boolean, narrow: boolean): number {
  if (length <= 44 && !speaking) return narrow ? 30 : 42;
  if (length <= 130) return narrow ? 25 : 32;
  return narrow ? 20 : 24;
}

/** 「这一环看」：环节那句话里说到的线索组，按卡的次序。 */
export function phaseGroups(flow: string | undefined, cards: readonly ClueCard[]): { group: string; ids: string[] }[] {
  const text = flow?.trim();
  if (!text) return [];
  const groups = new Map<string, string[]>();
  for (const card of [...cards].sort((a, b) => a.sourceOrder - b.sourceOrder)) {
    if (!card.isAvailable) continue;
    const phase = card.phaseTitle?.trim(), { round } = groupPath(card.groupName);
    const label = card.groupDisplayName?.trim() || resolveClueGroupLabel(card.groupName);
    if (!((phase && (text.includes(phase) || phase.includes(text))) || (round && text.includes(round)) || (label && text.includes(label)))) continue;
    groups.set(card.groupName, [...(groups.get(card.groupName) ?? []), card.cardId]);
  }
  return [...groups].map(([group, ids]) => ({ group, ids }));
}
