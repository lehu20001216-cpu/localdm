// REQ-0212（Stitch S1-09 前端部分）：
// 1) ProductionWizardP2.tsx 两处 BGM 识别文本 textarea 必须是受控组件（value= 而非 defaultValue=）
// 2) 海报列表（wizard-role-posters）必须渲染 <img> 预览缩略图
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const filePath = 'apps/pc-ui/src/ProductionWizardP2.tsx'

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
}

function sliceSection(src, marker, endMarker) {
  const start = src.indexOf(marker)
  assert.ok(start >= 0, `未找到区块：${marker}`)
  const end = endMarker ? src.indexOf(endMarker, start + marker.length) : src.length
  return src.slice(start, end >= 0 ? end : src.length)
}

test('REQ-0212 两处 BGM OCR textarea 改为受控 value', () => {
  const src = stripComments(fs.readFileSync(filePath, 'utf8'))
  const bgmSection = sliceSection(src, 'data-testid="wizard-bgm-review"', '</div>\n              )}')
  const textareas = [...bgmSection.matchAll(/<textarea\b([\s\S]*?)\/>/g)]
  assert.equal(textareas.length, 2, `期望找到 2 个 BGM OCR textarea，实际 ${textareas.length}`)

  for (const [idx, match] of textareas.entries()) {
    const attrs = match[1]
    assert.doesNotMatch(attrs, /\bdefaultValue\s*=/, `第 ${idx + 1} 个 BGM OCR textarea 仍使用非受控 defaultValue`)
    assert.match(attrs, /\bvalue\s*=/, `第 ${idx + 1} 个 BGM OCR textarea 缺少受控 value`)
  }
})

test('REQ-0212 角色海报归属列表渲染预览图 <img>', () => {
  const src = stripComments(fs.readFileSync(filePath, 'utf8'))
  const posterSection = sliceSection(src, 'data-testid="wizard-role-posters"', 'wizard.bgmReview')
  assert.match(
    posterSection,
    /<img\b[^>]*\bsrc\s*=/,
    'wizard-role-posters 区块未渲染任何带 src 的 <img> 缩略图',
  )
})
