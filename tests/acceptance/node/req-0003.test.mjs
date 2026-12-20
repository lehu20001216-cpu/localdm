// REQ-0003（Stitch S2-08 前半）：E2E 反作弊检查要认出各种写法的 { force: true }，
// 不能只认 `{ force: true }` 这一种字面量。
import test from 'node:test'
import assert from 'node:assert/strict'
import { checkSource } from '../../../scripts/check-e2e-antigaming.mjs'

const forceRules = code => checkSource(code, 'sample.spec.ts').filter(v => v.rule === 'no-force-true')

const bypasses = {
  '取反写法 !0': `await page.getByRole('button').click({ force: !0 })`,
  '括号包裹': `await page.getByRole('button').click({ force: (true) })`,
  '类型断言': `await page.getByRole('button').click({ force: true as any })`,
  '展开对象': `await page.getByRole('button').click({ ...{ force: true } })`,
  '先存进常量再传': `const opts = { force: true }\nawait page.getByRole('button').click(opts)`,
  '属性简写': `const force = true\nawait page.getByRole('button').click({ force })`,
}

for (const [name, code] of Object.entries(bypasses)) {
  test(`REQ-0003 认出绕过写法：${name}`, () => {
    assert.equal(forceRules(`async function run(page) {\n${code}\n}`).length, 1, `没有拦下：${code}`)
  })
}

test('REQ-0003 不误伤：force: false 和非 Playwright 调用', () => {
  assert.equal(forceRules(`async function run(page) { await page.getByRole('button').click({ force: false }) }`).length, 0)
  assert.equal(forceRules(`fs.rmSync('/tmp/out', { recursive: true, force: true })`).length, 0)
})

test('REQ-0003 原有字面量写法仍然拦下', () => {
  assert.equal(forceRules(`async function run(page) { await page.getByRole('button').click({ force: true }) }`).length, 1)
})
