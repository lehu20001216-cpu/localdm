// REQ-0210（C11）：PC 前端两处文件（ProductionShell.tsx、detail-signed-drafts.spec.ts）ESLint 必须 0 error。
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'

const targets = ['src/ProductionShell.tsx', 'e2e/detail-signed-drafts.spec.ts']

test('REQ-0210 PC 前端 ProductionShell.tsx 与 detail-signed-drafts.spec.ts ESLint 零错误', () => {
  const cmd = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
  const r = spawnSync(
    cmd,
    ['--dir', 'apps/pc-ui', 'exec', 'eslint', '--format', 'json', ...targets],
    { encoding: 'utf8', shell: process.platform === 'win32' },
  )
  assert.equal(r.error, undefined, `无法执行 ESLint：${r.error?.message}`)
  let results
  try {
    results = JSON.parse(r.stdout)
  } catch (err) {
    assert.fail(`无法解析 ESLint JSON 输出（exit=${r.status}）：${err.message}\n${r.stderr}\n${r.stdout.slice(0, 500)}`)
  }
  const errors = []
  for (const file of results) {
    for (const msg of file.messages ?? []) {
      if (msg.severity === 2) {
        errors.push(`${file.filePath}:${msg.line}:${msg.column} [${msg.ruleId}] ${msg.message}`)
      }
    }
  }
  assert.equal(
    r.status,
    0,
    `ESLint 检查失败（共 ${errors.length} 个 error）：\n${errors.join('\n')}`,
  )
  assert.equal(errors.length, 0, `仍存在 ESLint error：\n${errors.join('\n')}`)
})
