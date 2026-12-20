// REQ-0308（试玩 F3）：两个「一键拆封本阶段」按钮必须由单击 onPress 改为长按 onLongPress。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const READER_VIEW_PATH = path.resolve('apps/tablet-rn/src/v2-pages/ReaderView.tsx')

function extractButtonOpeningTag(source, testId) {
  const marker = `testID="${testId}"`
  const idx = source.indexOf(marker)
  assert.ok(idx >= 0, `未找到按钮 ${testId}`)
  const openStart = source.lastIndexOf('<V2Pressable', idx)
  const openEnd = source.indexOf('>', idx)
  assert.ok(openStart >= 0 && openEnd > openStart, `未找到 ${testId} 完整开标签`)
  return source.slice(openStart, openEnd + 1)
}

for (const testId of ['jump-stage-unseal-btn', 'reader-stage-unseal-btn']) {
  test(`REQ-0308 ${testId} 必须使用 onLongPress 而不是 onPress 触发整阶段拆封`, () => {
    const src = fs.readFileSync(READER_VIEW_PATH, 'utf8')
    const tag = extractButtonOpeningTag(src, testId)

    assert.ok(
      !/\bonPress\s*=\s*\{\s*p\.stageUnseal\.onUnsealStage\s*\}/.test(tag),
      `${testId} 仍绑定单击 onPress={p.stageUnseal.onUnsealStage}，容易误触`,
    )
    assert.ok(
      /\bonLongPress\s*=\s*\{[^}]*onUnsealStage[^}]*\}/.test(tag),
      `${testId} 必须绑定 onLongPress 触发整阶段拆封`,
    )
  })
}
