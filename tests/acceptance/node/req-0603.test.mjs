// REQ-0603：平板认得清单里的正文框，缺省或不合法时按整页处理。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from 'typescript'

const source = fs.readFileSync('apps/tablet-rn/src/data/readerManifest.ts', 'utf8')
const mod = { exports: {} }
new Function('module', 'exports', ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(mod, mod.exports)
const parse = contentBox => mod.exports.parseReaderManifest({
  roleId: 'r1', items: [{ path: '/tablet/role/source/1', version: 'v1', size: 10, contentBox }],
})

test('合法的正文框原样带到平板', () => {
  const box = { x: 0.1, y: 0.05, width: 0.8, height: 0.9 }
  assert.deepEqual(parse(box).items[0].contentBox, box)
})

test('缺省、越界、为零或非数字时不裁，清单本身仍可用', () => {
  for (const bad of [undefined, null, 'x', { x: 0, y: 0, width: 0, height: 1 }, { x: 0.5, y: 0, width: 0.8, height: 1 },
    { x: -0.1, y: 0, width: 1, height: 1 }, { x: 0, y: 0, width: NaN, height: 1 }]) {
    const item = parse(bad)?.items[0]
    assert.equal(item?.version, 'v1')
    assert.ok(item.contentBox == null)
  }
})
