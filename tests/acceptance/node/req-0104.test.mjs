// REQ-0104（D2 平板模型部分）：ClueCard 必须声明可选的 recipientRoleId 字段以透传专属线索归属。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

test('REQ-0104 ClueCard 模型声明可选 recipientRoleId 字段', () => {
  const source = fs.readFileSync('apps/tablet-rn/src/data/models.ts', 'utf8')
  const match = source.match(/export\s+interface\s+ClueCard\s*\{([\s\S]*?)\}/)
  assert.ok(match, '未在 apps/tablet-rn/src/data/models.ts 找到 ClueCard 接口')
  const body = match[1]
  assert.match(
    body,
    /\brecipientRoleId\s*\?\s*:\s*string\s*(\|\s*null)?\s*;/,
    'ClueCard 接口缺少可选字段 recipientRoleId?: string | null;'
  )
})
