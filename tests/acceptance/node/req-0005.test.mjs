// REQ-0005（Stitch S2-22 附带发现）：行为不变量探针的一对一校验在 main 上就是红的，
// 导致每个 PR 的 provenance-gate 都红，诚实的修复也过不了。
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'

const python = process.platform === 'win32' ? 'python' : 'python3'

test('REQ-0005 docs/INVARIANTS.md 与 manifest.json 一一对应', () => {
  const r = spawnSync(python, ['scripts/invariants/mutate.py', '--check'], { encoding: 'utf8' })
  assert.equal(r.error, undefined, `无法运行 ${python}：${r.error?.message}`)
  assert.equal(r.status, 0, `mutate.py --check 失败：\n${r.stdout}\n${r.stderr}`)
})
