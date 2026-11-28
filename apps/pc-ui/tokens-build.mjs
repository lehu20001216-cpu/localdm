import StyleDictionary from 'style-dictionary'
import { readFile, mkdtemp, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import process from 'node:process'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const source = join(root, 'design/tokens/paletale.tokens.json')
const destinations = ['apps/pc-ui/src/generated/tokens.css', 'apps/tablet/lib/generated/design_tokens.dart']
const check = process.argv.includes('--check')
const out = check ? await mkdtemp(join(tmpdir(), 'localdm-tokens-')) : root

StyleDictionary.registerFormat({ name: 'localdm/css', format: ({ dictionary }) => {
  const tokens = dictionary.allTokens
  const block = (group, selector) => `${selector} {\n${tokens.filter(t => t.path[0] === group).map(t => {
    const v = t.$value
    const value = t.$type === 'color' ? v.hex : t.$type === 'dimension' ? `${v.value}${v.unit}` : t.$type === 'fontFamily' ? v.map(x => x.includes(' ') ? `"${x}"` : x).join(', ') : v
    const name = t.path[1].startsWith('font-') ? `token-${t.path[1]}` : t.path[1]
    return `  --${name}: ${value};`
  }).join('\n')}\n}`
  return `/* Generated from design/tokens/paletale.tokens.json. */\n${block('dark', ':root,\n:root[data-theme=dark]')}\n${block('light', ':root[data-theme=light]')}\n${block('shared', ':root')}\n`
} })
StyleDictionary.registerTransform({ name: 'localdm/dart-values', type: 'value', filter: t => ['dimension','fontFamily'].includes(t.$type), transform: t => t.$type === 'dimension' ? t.$value.value : JSON.stringify(t.$value[0]) })
const sd = new StyleDictionary({ source: [source], platforms: {
  css: { transforms: ['name/camel'], buildPath: out + '/', files: [{ destination: destinations[0], format: 'localdm/css' }] },
  dart: { transforms: ['attribute/cti', 'name/camel', 'color/hex8flutter', 'localdm/dart-values'], buildPath: out + '/', files: [{ destination: destinations[1], format: 'flutter/class.dart', options: { className: 'DesignTokens', showFileHeader: false } }] }
} })
try {
  for (const path of destinations) await mkdir(dirname(join(out, path)), { recursive: true })
  await sd.buildAllPlatforms()
  if (check) for (const path of destinations) {
    const [actual, expected] = await Promise.all([readFile(join(root, path)), readFile(join(out, path))])
    const normalize = buffer => buffer.toString('utf8').replace(/\r\n/g, '\n')
    if (normalize(actual) !== normalize(expected)) throw new Error(`${path} 与令牌源不一致，请运行 npm run tokens:build`)
  }
} finally { if (check) await rm(out, { recursive: true, force: true }) }


