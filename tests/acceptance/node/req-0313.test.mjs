// REQ-0313（Stitch S1-06）：共享黑板选线索弹窗必须过滤不可用卡片，且副标题不得直接显示内部 cardId。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const BOARD_SCREEN_PATH = path.resolve('apps/tablet-rn/src/screens/BoardScreen.tsx')

function extractCluePickerModal(source) {
  const marker = '选一张线索卡贴到黑板'
  const idx = source.indexOf(marker)
  assert.ok(idx >= 0, '未找到选线索卡弹窗标题「选一张线索卡贴到黑板」')
  const start = source.lastIndexOf('<Modal', idx)
  const end = source.indexOf('</Modal>', idx)
  assert.ok(start >= 0 && end > start, '未找到选线索卡完整 Modal 节点')
  return source.slice(start, end + '</Modal>'.length)
}

test('REQ-0313 共享黑板选线索弹窗过滤掉 isAvailable === false 的卡片', () => {
  const src = fs.readFileSync(BOARD_SCREEN_PATH, 'utf8')
  const modal = extractCluePickerModal(src)

  // 要么弹窗里直接用 .filter(...isAvailable !== false)，要么复用已过滤的集合（不能直接遍历裸 app.catalog.cards）
  const iteratesRawCards = /app\.catalog\.cards\.map\(/.test(modal)
  assert.ok(
    !iteratesRawCards,
    '选线索弹窗直接遍历未过滤的 app.catalog.cards，会把已收回/不可用卡片也列出来',
  )
})

test('REQ-0313 共享黑板选线索弹窗副标题不得直接渲染内部 card.cardId', () => {
  const src = fs.readFileSync(BOARD_SCREEN_PATH, 'utf8')
  const modal = extractCluePickerModal(src)

  assert.ok(
    !/\{card\.cardId\}/.test(modal),
    '选线索弹窗副标题直接显示内部编号 {card.cardId}，应改为分组名或通用标签',
  )
})
