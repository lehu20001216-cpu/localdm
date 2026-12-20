// REQ-0002（Stitch S2-06）：手动触发 full-check 时传入的 ref，每个执行任务都要检出它。
// 漏写 ref 的任务会编译默认分支，手动验证的结果和要验的分支对不上。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { parse } from 'yaml'

const wf = parse(fs.readFileSync('.github/workflows/full-check.yml', 'utf8'))
// 和其余任务同一写法：有传入的 ref 用它，没有就用触发提交。
// 允许在 inputs.ref 与 github.sha 之间加兼容回退 github.event.inputs.ref。
const REF = /^\$\{\{\s*inputs\.ref\s*(\|\|\s*github\.event\.inputs\.ref\s*)?\|\|\s*github\.sha\s*\}\}$/

test('REQ-0002 full-check 每个 checkout 步骤都检出 inputs.ref', () => {
  assert.equal(wf.on?.workflow_dispatch?.inputs?.ref?.type ?? 'string', 'string', '手动触发的 ref 输入被改掉了')
  assert.ok(wf.on?.workflow_dispatch?.inputs?.ref, '手动触发缺少 ref 输入')
  const wrong = []
  let checkouts = 0
  for (const [jobId, job] of Object.entries(wf.jobs ?? {})) {
    // scope 在手动触发时直接选「全部任务」，只用默认分支的脚本，不编译要验的分支。
    if (jobId === 'scope') continue
    for (const step of job.steps ?? []) {
      if (typeof step.uses !== 'string' || !step.uses.startsWith('actions/checkout@')) continue
      checkouts++
      const ref = String(step.with?.ref ?? '').trim()
      if (!REF.test(ref)) wrong.push(`${jobId}（${ref || '未写'}）`)
    }
  }
  assert.ok(checkouts >= 7, `full-check 里的 checkout 步骤数异常：${checkouts}`)
  assert.ok(wf.jobs?.['ios-native-build'], 'ios-native-build 任务不见了')
  assert.deepEqual(wrong, [], `这些任务的 checkout 没有检出 inputs.ref：${wrong.join('、')}`)
})
