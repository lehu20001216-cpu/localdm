type PhaseGroup = { label: string; start: number; end: number }

function actLabel(title: string): string | undefined {
  const text = title.trim()
  if (/^(序章|开场)/.test(text)) return '序章'
  if (/^(上篇|第[一1]幕)/.test(text)) return '上篇'
  if (/^(下篇|第[二2]幕)/.test(text)) return '下篇'
  if (/^终局/.test(text)) return '终局'
  if (/^(终章|终幕|结局)/.test(text)) return '终章'
  if (/^(复盘|尾声)|(复盘|尾声)$/.test(text)) return '复盘'
  return text.match(/^第[零一二三四五六七八九十百\d]+幕/)?.[0]
}

/** Group contiguous phases without changing their order. The end index is exclusive. */
export function groupPhases(phases: readonly { title: string }[]): PhaseGroup[] {
  const count = phases.length
  if (count === 0) return []
  if (count <= 8) return [{ label: '流程', start: 0, end: count }]

  const groups: PhaseGroup[] = []
  for (const [index, phase] of phases.entries()) {
    const label = actLabel(phase.title)
    const previous = groups.at(-1)
    if (!label || previous?.label === label) continue
    // 明确进入终局后，段内的复盘环节仍属本段；无终局标题的旧包不变。
    if (label === '复盘' && /复盘$/.test(phase.title.trim()) &&
      (previous?.label === '终局' || (previous?.label === '终章' && groups.at(-2)?.label === '终局'))) continue
    if (previous) previous.end = index
    else if (index > 0) groups.push({ label: '第 1 段', start: 0, end: index })
    groups.push({ label, start: index, end: count })
  }
  if (groups.length > 1) return groups

  const sections = count < 20 ? 4 : 5
  return Array.from({ length: sections }, (_, index) => {
    const start = Math.round(index * count / sections)
    const end = Math.round((index + 1) * count / sections)
    return { label: index === 0 ? groups[0]?.label ?? '第 1 段' : `第 ${index + 1} 段`, start, end }
  })
}
