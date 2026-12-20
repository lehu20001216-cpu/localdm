// REQ-0314（Stitch S1-16）：平板网页端 E2E 测试需覆盖窄分屏视口及黑板/时间线/小游戏路由，且禁止反作弊违规。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const PW_CONFIG_PATH = path.resolve('apps/tablet-rn/playwright.config.ts')
const E2E_SPEC_PATH = path.resolve('apps/tablet-rn/e2e/tablet-web.spec.ts')

test('REQ-0314 playwright.config.ts 包含窄分屏视口项目（宽度 < 768）', () => {
  const src = fs.readFileSync(PW_CONFIG_PATH, 'utf8')
  const widths = [...src.matchAll(/width:\s*(\d+)/g)].map(m => Number(m[1]))
  assert.ok(widths.length > 0, 'playwright.config.ts 未定义任何视口宽度')
  const hasNarrowViewport = widths.some(w => w > 0 && w < 768)
  assert.ok(
    hasNarrowViewport,
    `playwright.config.ts 缺少窄分屏视口（当前仅配置宽度：${widths.join(', ')}）`,
  )
})

test('REQ-0314 tablet-web.spec.ts 覆盖超过 4 个用例并包含黑板、时间线和小游戏路由', () => {
  const src = fs.readFileSync(E2E_SPEC_PATH, 'utf8')
  const testMatches = src.match(/\btest\s*\(/g) ?? []
  assert.ok(
    testMatches.length > 4,
    `tablet-web.spec.ts 当前仅 ${testMatches.length} 个用例，需补充新页面巡检`,
  )

  assert.ok(/board|黑板/i.test(src), 'tablet-web.spec.ts 缺少黑板路由覆盖')
  assert.ok(/timeline|时间线/i.test(src), 'tablet-web.spec.ts 缺少时间线路由覆盖')
  assert.ok(/minigame|game|小游戏/i.test(src), 'tablet-web.spec.ts 缺少小游戏路由覆盖')
  assert.ok(!/waitForTimeout\s*\(/.test(src), 'tablet-web.spec.ts 不得使用 waitForTimeout')
})
