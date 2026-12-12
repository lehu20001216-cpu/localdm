import type { PublicMessage } from '../data/models';

/** 一环连发几份材料时，连续的「已发放：」合成一行；沿用第一条的序号，列表 key 不跳。 */
export function mergeReleaseEvents(messages: readonly PublicMessage[]): PublicMessage[] {
  const out: PublicMessage[] = [];
  for (const m of messages) {
    const prev = out[out.length - 1];
    if (
      prev?.kind === 'FlowEvent' && m.kind === 'FlowEvent' &&
      prev.text.startsWith('已发放：') && m.text.startsWith('已发放：')
    ) {
      out[out.length - 1] = { ...prev, text: `${prev.text}、${m.text.slice(4)}` };
    } else {
      out.push(m);
    }
  }
  return out;
}
