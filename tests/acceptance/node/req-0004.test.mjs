// REQ-0004（Stitch S2-10）：hotfix / emergency-override 标签能跳过盲审，
// 但只有仓库所有者打的才算；任何能加标签的人（包括执行者）都不能自己给自己放行。
// 静态检查：两个工作流里决定「是否放行」的代码必须拿触发者和仓库所有者比对。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { parse } from 'yaml'

function bypassStepText(file) {
  const wf = parse(fs.readFileSync(file, 'utf8'))
  const texts = []
  for (const job of Object.values(wf.jobs ?? {})) {
    for (const step of job.steps ?? []) {
      const body = JSON.stringify(step)
      if (/hotfix|emergency-override/.test(body)) texts.push(body)
    }
  }
  return texts
}

for (const file of ['.github/workflows/blind-review-bundle.yml', '.github/workflows/blind-review-override.yml']) {
  test(`REQ-0004 ${file} 的放行判断核对仓库所有者`, () => {
    const steps = bypassStepText(file)
    assert.ok(steps.length > 0, '找不到处理 hotfix / emergency-override 的步骤')
    const decides = steps.filter(t => /bypass|overrid/i.test(t))
    assert.ok(decides.length > 0, '找不到决定是否放行的步骤')
    for (const t of decides) {
      assert.match(t, /repository_owner/, '放行判断没有和仓库所有者（github.repository_owner）比对')
      assert.match(t, /github\.actor|sender|triggering_actor/, '放行判断没有取触发者（github.actor / sender）')
    }
  })
}
