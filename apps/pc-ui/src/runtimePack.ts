import { exactObject, readPalette, type PalettePair } from '../../../design/tokens/runtimePalette'

export type Experience = {
  name: string
  themes: PalettePair & {font:'song'|'sans'; motion:'quiet'|'normal'}
  personas: {tone:'calm'|'warm'|'plain'; detail:'brief'|'standard'|'detailed'; speed:number}
  soundscapes: {volume:number; mentionOnly:boolean; feedback:boolean}
}

export function readPack(json?:string|null): Experience|null {
  if (!json || json.length > 8192) return null
  let value: unknown
  try { value = JSON.parse(json) } catch { return null }
  if (!exactObject(value,['name','themes','personas','soundscapes'])) return null
  const {name,themes:t,personas:p,soundscapes:s} = value
  if (typeof name !== 'string' || !name.trim() || !/^[\u4e00-\u9fffA-Za-z0-9 ]{1,16}$/.test(name) ||
      !exactObject(t,['dark','light','font','motion']) || !exactObject(p,['tone','detail','speed']) ||
      !exactObject(s,['volume','feedback','mentionOnly'])) return null
  const palette = readPalette({dark:t.dark, light:t.light})
  if (!palette || (t.font !== 'song' && t.font !== 'sans') || (t.motion !== 'quiet' && t.motion !== 'normal') ||
      (p.tone !== 'calm' && p.tone !== 'warm' && p.tone !== 'plain') ||
      (p.detail !== 'brief' && p.detail !== 'standard' && p.detail !== 'detailed') ||
      typeof p.speed !== 'number' || p.speed < 0.8 || p.speed > 1.5 ||
      typeof s.volume !== 'number' || !Number.isInteger(s.volume) || s.volume < 0 || s.volume > 100 ||
      typeof s.mentionOnly !== 'boolean' || typeof s.feedback !== 'boolean') return null
  return {name, themes:{ ...palette, font:t.font, motion:t.motion },
    personas:{tone:p.tone,detail:p.detail,speed:p.speed},
    soundscapes:{volume:s.volume,mentionOnly:s.mentionOnly,feedback:s.feedback}}
}

export function paletteVariables(p:PalettePair['dark']):Record<string,string> {
  return {
    '--bg':p.bg, '--deep':p.deep, '--panel':p.panel, '--high':p.high,
    '--ink':p.ink, '--ink2':p.ink2, '--ink3':p.ink3, '--brass':p.brass,
    '--on-brass':p.onBrass, '--paper':p.paper, '--paper-ink':p.paperInk,
    '--experience-title':p.title, '--line':p.line, '--glow':p.high,
  }
}

export function applyPack(root:HTMLElement, json:string|null|undefined, light:boolean, publicPalette?: unknown) {
  // A deliberately selected pack wins. A cover changes only the validated color slots.
  const pack = readPack(json)
  const t = pack?.themes ?? readPalette(publicPalette)
  if (!t) return
  const vars = paletteVariables(light ? t.light : t.dark)
  if (pack?.themes.font === 'sans') vars['--token-font-display'] = 'var(--token-font-sans)'
  if (pack?.themes.motion === 'quiet') {
    for (const ms of [220,240,250,260,280,300,320,350,380,400,420,450,480,500,520,560])
      vars['--dur-'+ms] = 'var(--dur-120)'
  }
  const original = Object.keys(vars).map(key => [key,root.style.getPropertyValue(key),root.style.getPropertyPriority(key)])
  for (const [k,v] of Object.entries(vars)) root.style.setProperty(k,v)
  return () => {
    for (const [key,v,priority] of original) {
      if (v) root.style.setProperty(key,v,priority)
      else root.style.removeProperty(key)
    }
  }
}
