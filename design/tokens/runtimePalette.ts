// Deliberately data-only. Never pass imported CSS names, arbitrary fonts or URLs through.
const keys = ['bg','deep','panel','high','ink','ink2','ink3','brass','onBrass','paper','paperInk','title','line'] as const
export type ToneMap = Record<(typeof keys)[number], string>
export type PalettePair = { dark: ToneMap; light: ToneMap }

// Recreated JSON objects from SSE and polling must not invalidate the entire
// reader/theme tree when only the host's speech status has changed.
export function samePalette(a?: PalettePair, b?: PalettePair): boolean {
  if (a === b) return true
  return !!a && !!b && keys.every(k => a.dark[k] === b.dark[k] && a.light[k] === b.light[k])
}

function luminance(color: string) {
  function linear(offset: number) {
    const s = Number.parseInt(color.slice(offset, offset + 2), 16) / 255
    return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4
  }
  return .2126 * linear(1) + .7152 * linear(3) + .0722 * linear(5)
}
function contrast(a: string, b: string) {
  const x = luminance(a), y = luminance(b)
  return (Math.max(x,y) + .05) / (Math.min(x,y) + .05)
}
export function exactObject(v:unknown, fields:readonly string[]):v is Record<string,unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
    && Object.keys(v).length === fields.length && fields.every(k => Object.prototype.hasOwnProperty.call(v,k))
}
function valid(value:unknown):value is ToneMap {
  if (!exactObject(value,keys)) return false
  if (!keys.every(k => typeof value[k] === 'string' && /^#[\da-f]{6}$/i.test(value[k] as string))) return false
  const p = value as ToneMap
  return [p.bg,p.deep,p.panel,p.high].every(surface =>
    [p.ink,p.ink2,p.ink3,p.brass].every(fg => contrast(fg,surface) >= 4.5) &&
    contrast(p.title,surface) >= 3)
    && contrast(p.onBrass,p.brass) >= 4.5 && contrast(p.paperInk,p.paper) >= 4.5
}
export function readPalette(value:unknown): PalettePair | undefined {
  if (!exactObject(value, ['dark','light']) || !valid(value.dark) || !valid(value.light)) return
  return { dark:value.dark, light:value.light }
}
