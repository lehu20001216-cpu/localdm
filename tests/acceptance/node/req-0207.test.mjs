// REQ-0207（Stitch S4-14 前端部分）：私聊轮询请求需携带 afterSeq 游标，而不是每次全量拉取 /tablet/whisper。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const filePath = 'apps/tablet-rn/src/data/appState.ts'

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
}

function extractMethod(src, signature) {
  const start = src.indexOf(signature)
  assert.ok(start >= 0, `未找到方法：${signature}`)
  const braceStart = src.indexOf('{', start)
  assert.ok(braceStart >= 0, `未找到方法体：{`)
  let depth = 0
  for (let i = braceStart; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}') {
      depth--
      if (depth === 0) return src.slice(start, i + 1)
    }
  }
  throw new Error(`方法体括号未闭合：${signature}`)
}

test('REQ-0207 refreshWhispers 请求 /tablet/whisper 时携带 afterSeq 游标', () => {
  const src = stripComments(fs.readFileSync(filePath, 'utf8'))
  const body = extractMethod(src, 'private async refreshWhispers(')
  assert.match(
    body,
    /\/tablet\/whisper\?[^'"`]*afterSeq=|afterSeq\s*=|searchParams\.set\(\s*['"]afterSeq['"]/,
    'refreshWhispers 仍无游标参数 afterSeq，每次轮询都会全量拉取私聊历史',
  )
  assert.doesNotMatch(
    body,
    /jsonConditional<[^>]*>\(\s*['"]\/tablet\/whisper['"]\s*,/,
    'refreshWhispers 仍写死无查询参数的 /tablet/whisper 请求路径',
  )
})
