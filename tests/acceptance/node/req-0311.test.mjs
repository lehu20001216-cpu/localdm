// REQ-0311（试玩 E3）：平板端 ESLint 必须 0 error 且 0 warning（修复前为 102 条 warning）。
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'

const TABLET_DIR = path.resolve('apps/tablet-rn')
const ESLINT_BIN = path.resolve('node_modules/eslint/bin/eslint.js')

test('REQ-0311 apps/tablet-rn ESLint 0 error 0 warning', () => {
  assert.ok(fs.existsSync(ESLINT_BIN), `未找到 ESLint 可执行入口：${ESLINT_BIN}`)
  const res = spawnSync(
    process.execPath,
    [ESLINT_BIN, '.', '--format', 'json'],
    {
      cwd: TABLET_DIR,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    },
  )
  assert.equal(res.error, undefined, `运行 ESLint 失败：${res.error?.message}`)

  let report
  try {
    report = JSON.parse(res.stdout)
  } catch (err) {
    assert.fail(`无法解析 ESLint JSON 输出（exit=${res.status}）：${err.message}\n${res.stderr.slice(0, 500)}`)
  }

  let errorCount = 0
  let warningCount = 0
  const ruleCounts = {}
  for (const file of report) {
    errorCount += file.errorCount ?? 0
    warningCount += file.warningCount ?? 0
    for (const msg of file.messages ?? []) {
      const rule = msg.ruleId ?? 'unknown'
      ruleCounts[rule] = (ruleCounts[rule] ?? 0) + 1
    }
  }

  assert.equal(
    errorCount,
    0,
    `apps/tablet-rn 仍有 ${errorCount} 个 ESLint error`,
  )
  assert.equal(
    warningCount,
    0,
    `apps/tablet-rn 仍有 ${warningCount} 个 ESLint warning（分布：${JSON.stringify(ruleCounts)}）`,
  )
})
