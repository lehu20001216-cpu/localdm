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

// 每条不变量必须有一条探针落在它自己的代码上，并且规则能认出那段代码：
// A6 要禁止平板端重新出现「调和电脑状态」的代码（5217f80a 删掉的 reconcileActiveStory）；
// P4 要钉住导入时保留全部原件清单的调用（ImportInventoryBuilder 的 BuildAsync / PreserveEntries）。
const ANCHORS = {
  A6: { files: ['apps/tablet-rn/src/data/appState.ts'], kind: 'mustNotMatch', idents: ['reconcile'], samples: ['private async reconcileActiveStory(', 'this.reconcileActiveStory('] },
  P4: {
    files: ['src/LocalDm.Infrastructure/Import/ScriptImportService.Extract.cs', 'src/LocalDm.Infrastructure/Import/ImportInventoryBuilder.cs'],
    kind: 'mustMatch',
    idents: ['PreserveEntries', 'BuildAsync'],
    samples: ['ImportInventoryBuilder.PreserveEntries(', 'ImportInventoryBuilder.BuildAsync(', 'public static ImportInventory PreserveEntries(', 'public static async Task<ImportInventory> BuildAsync('],
  },
}

test('REQ-0005 A6、P4 的探针对准各自的代码，规则不是空壳', () => {
  const manifest = JSON.parse(fs.readFileSync('scripts/invariants/manifest.json', 'utf8'))
  for (const [id, anchor] of Object.entries(ANCHORS)) {
    const inv = manifest.invariants.find(i => i.id === id)
    assert.ok(inv, `manifest 里没有 ${id}`)
    assert.ok(inv.probes?.length > 0, `${id} 没有探针`)
    for (const p of inv.probes) {
      assert.ok(fs.existsSync(p.file), `${id} 的探针文件不存在：${p.file}`)
      for (const pat of [...(p.mustMatch ?? []), ...(p.mustNotMatch ?? [])]) {
        assert.ok(!new RegExp(pat).test(''), `${id} 的规则能匹配空字符串，等于没写：/${pat}/`)
      }
    }
    const hit = inv.probes.some(p => anchor.files.includes(p.file)
      && (p[anchor.kind] ?? []).some(pat => anchor.idents.some(w => pat.includes(w)) && anchor.samples.some(x => new RegExp(pat).test(x))))
    assert.ok(hit, `${id} 需要一条落在 ${anchor.files.join(' 或 ')} 的探针，其 ${anchor.kind} 要写出 ${anchor.idents.join(' 或 ')} 并能认出：${anchor.samples.join(' / ')}`)
  }
})
