// REQ-0201（Stitch S2-08 后半）：真机验收 validate-device-acceptance.mjs --release 严格门
// 按已定结论，只在发 ipa 的工作流（.github/workflows/tablet-ipa.yml）中接入 --release 严格门。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { parse } from 'yaml'

const wfPath = '.github/workflows/tablet-ipa.yml'
const validatorPath = 'scripts/validate-device-acceptance.mjs'

function activeRunLines(step) {
  if (typeof step?.run !== 'string') return []
  return step.run
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line.length > 0 && !line.startsWith('#'))
}

test('REQ-0201 tablet-ipa.yml 存在且校验脚本存在', () => {
  assert.ok(fs.existsSync(wfPath), `缺少 ${wfPath}`)
  assert.ok(fs.existsSync(validatorPath), `缺少 ${validatorPath}`)
})

test('REQ-0201 tablet-ipa.yml 接入 validate-device-acceptance.mjs --release 严格门', () => {
  const wf = parse(fs.readFileSync(wfPath, 'utf8'))
  const jobs = Object.entries(wf.jobs ?? {})
  assert.ok(jobs.length > 0, 'tablet-ipa.yml 没有任何 job')

  let matchedStep = null
  for (const [jobId, job] of jobs) {
    for (const step of job.steps ?? []) {
      const lines = activeRunLines(step)
      const hit = lines.some(line =>
        /validate-device-acceptance\.mjs\b/.test(line) && /(?:^|\s)--release(?:\s|$)/.test(line),
      )
      if (hit) {
        matchedStep = { jobId, step }
        break
      }
    }
    if (matchedStep) break
  }

  assert.ok(
    matchedStep,
    'tablet-ipa.yml 未找到调用 validate-device-acceptance.mjs --release 的非注释步骤',
  )
  assert.notEqual(
    matchedStep.step['continue-on-error'],
    true,
    `strict gate 步骤不应设置 continue-on-error: true（job: ${matchedStep.jobId}）`,
  )
})
