// REQ-0405（Stitch S3-08）：平板聊天页留着大量旧版界面死代码。
// 要求：TalkScreen 与 WhisperScreen 的 renderChat 为必填，且移除 if (renderChat) return composer; 早返回后的旧版 v1 死代码；
// Shell.tsx 中每个 <TalkScreen> 和 <WhisperScreen> 仍传入 renderChat。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from 'typescript'

const TALK_FILE = 'apps/tablet-rn/src/screens/TalkScreen.tsx'
const WHISPER_FILE = 'apps/tablet-rn/src/screens/WhisperScreen.tsx'
const SHELL_FILE = 'apps/tablet-rn/src/screens/Shell.tsx'

function parse(file) {
  const text = fs.readFileSync(file, 'utf8')
  return { text, sf: ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX) }
}

for (const file of [TALK_FILE, WHISPER_FILE]) {
  test(`REQ-0405 ${file} 的 renderChat 为必填且无旧版 v1 早返回分支`, () => {
    const { sf } = parse(file)
    let foundProp = null
    let hasIfRenderChat = false
    const visit = (node) => {
      if (ts.isPropertySignature(node) && ts.isIdentifier(node.name) && node.name.text === 'renderChat') {
        foundProp = node
      }
      if (ts.isIfStatement(node) && ts.isIdentifier(node.expression) && node.expression.text === 'renderChat') {
        hasIfRenderChat = true
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
    assert.ok(foundProp, `${file} 中未找到 renderChat 属性签名`)
    assert.equal(foundProp.questionToken !== undefined, false, `${file} 中 renderChat 仍为可选（renderChat?），应改为必填`)
    assert.equal(hasIfRenderChat, false, `${file} 仍存在 if (renderChat) 早返回分支，旧版 v1 死代码未清理`)
  })
}

test('REQ-0405 Shell.tsx 中 TalkScreen 与 WhisperScreen 都传入 renderChat', () => {
  const { sf } = parse(SHELL_FILE)
  const seen = { TalkScreen: 0, WhisperScreen: 0 }
  const visit = (node) => {
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      if (ts.isIdentifier(node.tagName) && (node.tagName.text === 'TalkScreen' || node.tagName.text === 'WhisperScreen')) {
        seen[node.tagName.text] += 1
        const hasProp = node.attributes.properties.some(
          (p) => ts.isJsxAttribute(p) && ts.isIdentifier(p.name) && p.name.text === 'renderChat',
        )
        assert.ok(hasProp, `${SHELL_FILE} 中的 <${node.tagName.text}> 缺少 renderChat 属性`)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  assert.ok(seen.TalkScreen > 0 && seen.WhisperScreen > 0, `未在 ${SHELL_FILE} 找到 TalkScreen/WhisperScreen`)
})
