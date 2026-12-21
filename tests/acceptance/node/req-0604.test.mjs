// REQ-0604：两页翻页的跟手角度和松手判定。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from 'typescript'

function load() {
  const source = fs.readFileSync('apps/tablet-rn/src/v3/pageFlip.ts', 'utf8')
  const mod = { exports: {} }
  new Function('module', 'exports', 'require', ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(
    mod, mod.exports, id => { throw Error('pageFlip.ts 应是纯函数，不该引入 ' + id) })
  return mod.exports
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} 应为 ${b}`)

test('页角跟着手指走，两端不越界', () => {
  const { dragAngle } = load()
  const w = 500
  near(dragAngle(0, 0, w), 0)
  near(dragAngle(0, -w, w), 90)
  near(dragAngle(0, -2 * w, w), 180)
  near(dragAngle(0, -9 * w, w), 180)
  near(dragAngle(0, 80, w), 0)
  near(dragAngle(180, 2 * w, w), 0)
  near(dragAngle(180, w, w), 90)
  // 页角的水平位移 = 手指的位移
  for (const dx of [-60, -250, -640, -930]) near(w * (1 - Math.cos((dragAngle(0, dx, w) * Math.PI) / 180)), -dx)
})

test('翻到一半接住，不跳，还能拖回去', () => {
  const { dragAngle } = load()
  for (const a of [25, 60, 90, 140]) near(dragAngle(a, 0, 420), a)
  assert.ok(dragAngle(60, 100, 420) < 60)
  assert.ok(dragAngle(60, -100, 420) > 60)
  near(dragAngle(60, 210, 420), 0)
})

test('松手：快甩看方向，慢放看位置', () => {
  const { settleAngle } = load()
  assert.equal(settleAngle(20, 600, 1), 180)
  assert.equal(settleAngle(150, -600, 1), 0)
  assert.equal(settleAngle(49, 0, 1), 0)
  assert.equal(settleAngle(51, 0, 1), 180)
  assert.equal(settleAngle(129, 0, -1), 0)
  assert.equal(settleAngle(131, 0, -1), 180)
  assert.equal(settleAngle(30, 200, 1), 0)
})
