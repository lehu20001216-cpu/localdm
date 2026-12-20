// REQ-0304（试玩 D1）：线索组内必须按 sourceOrder 升序排列，不能只把「秘密」卡挪到组尾而保留乱序。
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import esbuild from 'esbuild'

const ENTRY = path.resolve('apps/tablet-rn/src/screens/utils/clueBindings.ts')

async function loadOrderCards() {
  const result = await esbuild.build({
    entryPoints: [ENTRY],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    logLevel: 'silent',
  })
  const encoded = Buffer.from(result.outputFiles[0].text, 'utf8').toString('base64')
  const mod = await import(`data:text/javascript;base64,${encoded}`)
  assert.equal(typeof mod.orderCards, 'function', '未导出 orderCards')
  return mod.orderCards
}

function makeCard(id, displayName, groupName, sourceOrder, groupSortOrder) {
  return {
    cardId: id,
    displayName,
    groupName,
    sourceOrder,
    groupSortOrder,
    hasBack: false,
    isAvailable: true,
  }
}

test('REQ-0304 orderCards 同一组内按 sourceOrder 升序排列', async () => {
  const orderCards = await loadOrderCards()
  const cards = [
    makeCard('c3', '第三条线索', '书房', 30, 1),
    makeCard('c1', '第一条线索', '书房', 10, 1),
    makeCard('c2', '第二条线索', '书房', 20, 1),
  ]

  const result = orderCards(cards)
  assert.deepEqual(
    result.map(c => c.cardId),
    ['c1', 'c2', 'c3'],
    '同一组内线索必须按 sourceOrder 升序排列',
  )
})

test('REQ-0304 orderCards 多组并存时每组内都按 sourceOrder 升序', async () => {
  const orderCards = await loadOrderCards()
  const cards = [
    makeCard('b2', 'B组二', 'B组', 25, 2),
    makeCard('a3', 'A组三', 'A组', 3, 1),
    makeCard('b1', 'B组一', 'B组', 5, 2),
    makeCard('a1', 'A组一', 'A组', 1, 1),
    makeCard('a2', 'A组二', 'A组', 2, 1),
  ]

  const result = orderCards(cards)
  assert.deepEqual(
    result.map(c => c.cardId),
    ['a1', 'a2', 'a3', 'b1', 'b2'],
  )
})

test('REQ-0304 orderCards 组内普通卡与秘密卡各自按 sourceOrder 升序', async () => {
  const orderCards = await loadOrderCards()
  const cards = [
    makeCard('s2', '秘密二', '卧房', 40, 1),
    makeCard('n2', '普通二', '卧房', 20, 1),
    makeCard('s1', '秘密一', '卧房', 30, 1),
    makeCard('n1', '普通一', '卧房', 10, 1),
  ]

  const result = orderCards(cards)
  assert.deepEqual(
    result.map(c => c.cardId),
    ['n1', 'n2', 's1', 's2'],
  )
})
