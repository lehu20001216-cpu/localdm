// REQ-0110（S2-13）：MinerU 就绪探测不得再向宿主发送未注册的 settings.check-mineru 命令，
// 避免把设置/缩放/音量串行通信队列阻塞 10 秒超时。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

test('REQ-0110 checkMineruReadiness 不再发送未注册的 settings.check-mineru 命令', () => {
  const source = fs.readFileSync('apps/pc-ui/src/webview2-adapter.ts', 'utf8')
  const methodStart = source.indexOf('checkMineruReadiness()')
  assert.ok(methodStart >= 0, '未找到 checkMineruReadiness 方法')

  const braceStart = source.indexOf('{', methodStart)
  let depth = 0
  let braceEnd = -1
  for (let i = braceStart; i < source.length; i++) {
    if (source[i] === '{') depth++
    else if (source[i] === '}') {
      depth--
      if (depth === 0) {
        braceEnd = i
        break
      }
    }
  }
  assert.ok(braceEnd > braceStart, 'checkMineruReadiness 方法体大括号未闭合')
  const body = source.slice(braceStart, braceEnd + 1)

  assert.doesNotMatch(
    body,
    /['"`]settings\.check-mineru['"`]/,
    'checkMineruReadiness 仍发送宿主未注册的 settings.check-mineru 命令，会阻塞设置队列 10 秒'
  )
})
