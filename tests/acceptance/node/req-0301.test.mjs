// REQ-0301（Stitch S3-11）：ProductionShell.tsx 的 ProductionHost 在穷尽的早返回后仍留着旧主持界面死代码。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const SHELL_PATH = path.resolve('apps/pc-ui/src/ProductionShell.tsx')

function extractProductionHostBody(source) {
  const start = source.indexOf('function ProductionHost(')
  assert.ok(start >= 0, '未找到 function ProductionHost(')
  // 找到下一个顶层函数或组件声明前的闭合花括号
  const braceStart = source.indexOf(') {', start)
  assert.ok(braceStart >= 0, '未找到 ProductionHost 函数体起始 ')
  let depth = 0
  let i = braceStart + 2
  let inSingle = false
  let inDouble = false
  let inTemplate = false
  let inLineComment = false
  let inBlockComment = false
  for (; i < source.length; i++) {
    const ch = source[i]
    const next = source[i + 1]
    if (inLineComment) {
      if (ch === '\n') inLineComment = false
      continue
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false
        i++
      }
      continue
    }
    if (inSingle) {
      if (ch === '\\') { i++; continue }
      if (ch === "'") inSingle = false
      continue
    }
    if (inDouble) {
      if (ch === '\\') { i++; continue }
      if (ch === '"') inDouble = false
      continue
    }
    if (inTemplate) {
      if (ch === '\\') { i++; continue }
      if (ch === '`') inTemplate = false
      continue
    }
    if (ch === '/' && next === '/') { inLineComment = true; i++; continue }
    if (ch === '/' && next === '*') { inBlockComment = true; i++; continue }
    if (ch === "'") { inSingle = true; continue }
    if (ch === '"') { inDouble = true; continue }
    if (ch === '`') { inTemplate = true; continue }
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return source.slice(braceStart + 3, i)
    }
  }
  assert.fail('ProductionHost 函数体花括号未闭合')
}

test('REQ-0301 ProductionHost 不再保留穷尽早返回之后的旧主持界面死代码', () => {
  const source = fs.readFileSync(SHELL_PATH, 'utf8')
  const body = extractProductionHostBody(source)

  const hasEmptyBranch = /if\s*\(\s*showLaunch\s*&&\s*!session\.hasSession\s*\)/.test(body)
  const hasPrepBranch = /if\s*\(\s*showLaunch\s*&&\s*session\.hasSession\s*\)/.test(body)
  const hasLiveBranch = /\n  if\s*\(\s*!showLaunch\s*\)\s*\{/.test(body)

  if (hasEmptyBranch && hasPrepBranch && hasLiveBranch) {
    // 三个分支已穷尽 showLaunch && session.hasSession 的全部组合，尾部不得再有旧版 fy-host 兜底 return
    const liveIdx = body.lastIndexOf('\n  if (!showLaunch) {')
    const tail = body.slice(liveIdx)
    assert.ok(
      !tail.includes("className={'fy-host dg dg-local dg-host'"),
      'ProductionHost 在穷尽早返回之后仍残留旧版 fy-host dg dg-local dg-host 不可达渲染树',
    )
  } else {
    assert.ok(
      !body.includes("className={'fy-host dg dg-local dg-host'"),
      'ProductionHost 仍残留旧版 fy-host dg dg-local dg-host 渲染树',
    )
  }
})

test('REQ-0301 ProductionHost 函数体尾部不存在不可达的旧抽屉回退 JSX', () => {
  const source = fs.readFileSync(SHELL_PATH, 'utf8')
  const body = extractProductionHostBody(source)
  assert.ok(
    !body.includes("className={'fy-host dg dg-local dg-host'"),
    '旧主持界面顶层容器 fy-host dg dg-local dg-host 仍然存在',
  )
  assert.ok(
    !body.includes('fy-stage-scroll p3-ready-state'),
    '旧主持准备态容器 fy-stage-scroll p3-ready-state 仍然存在',
  )
})
