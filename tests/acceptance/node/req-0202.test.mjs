// REQ-0202（Stitch S2-21）：文档断链检查脚本与单测必须接入 CI 工作流（full-check.yml 的 provenance-gate）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { parse } from 'yaml'

const wfPath = '.github/workflows/full-check.yml'

function activeRunLines(job) {
  const lines = []
  for (const step of job?.steps ?? []) {
    if (typeof step?.run !== 'string') continue
    for (const raw of step.run.split(/\r?\n/)) {
      const line = raw.trim()
      if (line.length > 0 && !line.startsWith('#')) lines.push({ line, continueOnError: step['continue-on-error'] === true })
    }
  }
  return lines
}

test('REQ-0202 provenance-gate 调用文档断链检查单测', () => {
  const wf = parse(fs.readFileSync(wfPath, 'utf8'))
  const gate = wf.jobs?.['provenance-gate']
  assert.ok(gate, 'full-check.yml 缺少 provenance-gate 任务')
  const runs = activeRunLines(gate)
  const hit = runs.find(r => /\bnode\s+--test\b/.test(r.line) && r.line.includes('scripts/check-doc-links.test.mjs'))
  assert.ok(hit, 'provenance-gate 缺少 node --test scripts/check-doc-links.test.mjs')
  assert.equal(hit.continueOnError, false, '文档断链单测步骤不得 continue-on-error')
})

test('REQ-0202 provenance-gate 调用文档断链检查脚本', () => {
  const wf = parse(fs.readFileSync(wfPath, 'utf8'))
  const gate = wf.jobs?.['provenance-gate']
  assert.ok(gate, 'full-check.yml 缺少 provenance-gate 任务')
  const runs = activeRunLines(gate)
  const hit = runs.find(r => /\bnode\s+(?:\.\/)?scripts\/check-doc-links\.mjs\b/.test(r.line))
  assert.ok(hit, 'provenance-gate 缺少 node scripts/check-doc-links.mjs')
  assert.equal(hit.continueOnError, false, '文档断链检查步骤不得 continue-on-error')
})
