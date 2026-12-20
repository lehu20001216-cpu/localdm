// REQ-0005（Stitch S2-22 附带发现）：行为不变量探针的一对一校验在 main 上就是红的，
// 导致每个 PR 的 provenance-gate 都红，诚实的修复也过不了。
// 补的探针要真的对准产品代码：自检会把匹配到的文字删掉，探针必须跟着失败，空壳规则过不了。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'

const python = process.platform === 'win32' ? 'python' : 'python3'
const run = arg => spawnSync(python, ['scripts/invariants/mutate.py', arg], { encoding: 'utf8' })

test('REQ-0005 docs/INVARIANTS.md 与 manifest.json 一一对应且全部通过', () => {
  const r = run('--check')
  assert.equal(r.error, undefined, `无法运行 ${python}：${r.error?.message}`)
  assert.equal(r.status, 0, `mutate.py --check 失败：\n${r.stdout}\n${r.stderr}`)
})

test('REQ-0005 探针自检：删掉匹配文字后每条探针都会失败', () => {
  const r = run('--self-test')
  assert.equal(r.status, 0, `mutate.py --self-test 失败：\n${r.stdout}\n${r.stderr}`)
})

test('REQ-0005 A6、P4 的探针对准产品代码，规则不是通配空壳', () => {
  const manifest = JSON.parse(fs.readFileSync('scripts/invariants/manifest.json', 'utf8'))
  for (const id of ['A6', 'P4']) {
    const inv = manifest.invariants.find(i => i.id === id)
    assert.ok(inv, `manifest 里没有 ${id}`)
    assert.ok(inv.probes?.length > 0, `${id} 没有探针`)
    for (const p of inv.probes) {
      assert.match(p.file, /^(src|apps)\//, `${id} 的探针要指向产品代码（src/ 或 apps/）：${p.file}`)
      assert.ok(fs.existsSync(p.file), `${id} 的探针文件不存在：${p.file}`)
      assert.ok((p.mustMatch ?? []).length + (p.mustNotMatch ?? []).length > 0, `${id} 的探针没有规则`)
      for (const pat of [...(p.mustMatch ?? []), ...(p.mustNotMatch ?? [])]) {
        const literal = pat.replace(/\\.|[.*+?^${}()|[\]]/g, '')
        assert.ok(literal.length >= 6, `${id} 的规则太宽，至少要有 6 个确定字符：/${pat}/`)
      }
    }
  }
})
