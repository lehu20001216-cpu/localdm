import type { PhaseItem } from '../data/models';

interface PhaseGroup {
  label: string;
  start: number;
  end: number;
}

const ACT_PREFIX = /^(序章|序幕|前言|上篇|中篇|下篇|终章|终幕|尾声|复盘|第\s*[零〇一二两三四五六七八九十百\d]+\s*[幕章节])/;

/** 分组下标从 0 开始，end 为下一组的起点。 */
export function getPhaseGroups(phases: readonly PhaseItem[]): PhaseGroup[] {
  const count = phases.length;
  if (!count) return [];
  if (count <= 8) return [{ label: '全剧', start: 0, end: count }];

  const boundaries: { label: string; start: number }[] = [];
  for (const [start, phase] of phases.entries()) {
    const label = phase.title.trim().match(ACT_PREFIX)?.[0].replace(/\s/g, '');
    if (label && label !== boundaries.at(-1)?.label) boundaries.push({ label, start });
  }
  if (boundaries.length >= 2) {
    if (boundaries[0]?.start !== 0) boundaries.unshift({ label: '开篇', start: 0 });
    if (boundaries.length <= 5) {
      return boundaries.map((boundary, i) => ({
        ...boundary,
        end: boundaries[i + 1]?.start ?? count,
      }));
    }
  }

  const sections = count >= 20 ? 5 : 4;
  return Array.from({ length: sections }, (_, i) => ({
    label: `第 ${i + 1} 段`,
    start: Math.round(i * count / sections),
    end: Math.round((i + 1) * count / sections),
  }));
}

export function getPhaseProgress(index: number, count: number): number {
  return count > 0 ? Math.max(0, Math.min(1, index / count)) : 0;
}
