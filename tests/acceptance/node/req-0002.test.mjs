// REQ-0002（Stitch S2-06）：手动触发 full-check 时传入的 ref，每个执行任务都要检出它。
// 漏写 ref 的任务会编译默认分支，手动验证的结果和要验的分支对不上。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { parse } from 'yaml'

const wf = parse(fs.readFileSync('.github/workflows/full-check.yml', 'utf8'))

test('REQ-0002 full-check 每个 checkout 步骤都检出 inputs.ref', () => {
  const missing = []
  let checkouts = 0
  for (const [jobId, job] of Object.entries(wf.jobs ?? {})) {
    // scope 在手动触发时直接选「全部任务」，只用默认分支的脚本，不编译要验的分支。
    if (jobId === 'scope') continue
    for (const step of job.steps ?? []) {
      if (typeof step.uses !== 'string' || !step.uses.startsWith('actions/checkout@')) continue
      checkouts++
      const ref = String(step.with?.ref ?? '')
      if (!ref.includes('inputs.ref')) missing.push(jobId)
    }
  }
  assert.ok(checkouts >= 7, `full-check 里的 checkout 步骤数异常：${checkouts}`)
  assert.deepEqual(missing, [], `这些任务的 checkout 没有使用 inputs.ref：${missing.join('、')}`)
})
