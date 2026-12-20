// REQ-0211（D12）：倒计时 500ms setInterval 不得挂在顶层 ProductionHost 中，应下沉到独立叶子组件。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const filePath = 'apps/pc-ui/src/ProductionShell.tsx'

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
}

function extractProductionHostHeader(src) {
  const start = src.indexOf('function ProductionHost(')
  assert.ok(start >= 0, '未找到 ProductionHost 组件')
  // Skip parameter list `(...)` (which contains destructuring and type-annotation braces).
  let parenDepth = 0
  let parenEnd = -1
  for (let i = src.indexOf('(', start); i < src.length; i++) {
    const ch = src[i]
    if (ch === '(') parenDepth++
    else if (ch === ')') {
      parenDepth--
      if (parenDepth === 0) {
        parenEnd = i
        break
      }
    }
  }
  assert.ok(parenEnd >= 0, '未找到 ProductionHost 参数列表结束位置')
  const braceStart = src.indexOf('{', parenEnd + 1)
  assert.ok(braceStart >= 0, '未找到 ProductionHost 函数体')
  let depth = 0
  for (let i = braceStart; i < src.length; i++) {
    const ch = src[i]
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return src.slice(braceStart, i + 1)
    }
  }
  throw new Error('ProductionHost 函数体括号未闭合')
}

test('REQ-0211 ProductionHost 顶层不再每 500ms 调用 setCountdownNowMs', () => {
  const src = stripComments(fs.readFileSync(filePath, 'utf8'))
  const hostBody = extractProductionHostHeader(src)

  assert.doesNotMatch(
    hostBody,
    /const\s*\[\s*countdownNowMs\s*,\s*setCountdownNowMs\s*\]\s*=\s*useState/,
    'ProductionHost 顶层仍直接持有 countdownNowMs 状态，每次 tick 都会触发整个主持台重绘',
  )
  assert.doesNotMatch(
    hostBody,
    /setInterval\s*\([^)]*setCountdownNowMs[\s\S]{0,80}?,\s*500\s*\)/,
    'ProductionHost 顶层仍运行 500ms setInterval 更新 countdownNowMs',
  )
})
