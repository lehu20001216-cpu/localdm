// REQ-0302（Stitch S3-22）：PC 剧本库 shelf-book-* 按钮的播报名称与可见文字不一致（Label in Name）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const LIB_PATH = path.resolve('apps/pc-ui/src/ProductionLibraryScreen.tsx')

function extractShelfBookButton(source) {
  const marker = 'data-testid={`shelf-book-${index + 1}`}'
  const idx = source.indexOf(marker)
  assert.ok(idx >= 0, '未找到 shelf-book-* 按钮')
  const openStart = source.lastIndexOf('<button', idx)
  const closeEnd = source.indexOf('</button>', idx)
  assert.ok(openStart >= 0 && closeEnd > openStart, '未找到 shelf-book-* 完整 button 节点')
  return source.slice(openStart, closeEnd + '</button>'.length)
}

test('REQ-0302 shelf-book-* 按钮的 aria-label 以可见书名开头', () => {
  const source = fs.readFileSync(LIB_PATH, 'utf8')
  const btn = extractShelfBookButton(source)
  const ariaMatch = btn.match(/aria-label=\{\s*`\$\{row\.title\}/)
  assert.ok(ariaMatch, 'shelf-book-* 按钮的 aria-label 必须以 ${row.title} 开头')
})

test('REQ-0302 shelf-book-* 内部的装饰封面 renderCover(row) 不得重复进入无障碍名称', () => {
  const source = fs.readFileSync(LIB_PATH, 'utf8')
  const btn = extractShelfBookButton(source)

  // 按钮里同时渲染 {renderCover(row)} 和 <em>{row.title}</em>，
  // 装饰封面标题必须标 aria-hidden="true"（包裹在 aria-hidden 元素内，或在 renderCover 内标记）
  const wrappedHidden = /aria-hidden=(?:"true"|\{true\})[^>]*>\s*\{renderCover\(row\)\}/.test(btn)

  let coverFnHidden = false
  const renderCoverStart = source.indexOf('function renderCover(')
  if (renderCoverStart >= 0) {
    const nextFn = source.indexOf('\n  function ', renderCoverStart + 10)
    const nextConst = source.indexOf('\n  const ', renderCoverStart + 10)
    const endCandidates = [nextFn, nextConst].filter(n => n > renderCoverStart)
    const renderCoverEnd = endCandidates.length > 0 ? Math.min(...endCandidates) : renderCoverStart + 2000
    const coverBody = source.slice(renderCoverStart, renderCoverEnd)
    coverFnHidden = coverBody.includes('aria-hidden="true"') || coverBody.includes('aria-hidden={true}')
  } else {
    const constStart = source.indexOf('const renderCover =')
    if (constStart >= 0) {
      const coverBody = source.slice(constStart, constStart + 2000)
      coverFnHidden = coverBody.includes('aria-hidden="true"') || coverBody.includes('aria-hidden={true}')
    }
  }

  assert.ok(
    wrappedHidden || coverFnHidden,
    'renderCover(row) 渲染的装饰性重复书名必须标记 aria-hidden="true"，避免播报名称与可见文字重复',
  )
})
