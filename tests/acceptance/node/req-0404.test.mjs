// REQ-0404（Stitch S3-03）：平板阅读器留着大量已不可达的旧版界面代码。
// 要求：ReaderScreen 的 renderFrame 为必填（无可选问号），且早返回后不再残留旧版 v1 界面死代码；
// Shell.tsx 中每个 <ReaderScreen> 仍传入 renderFrame。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from 'typescript'

const READER_FILE = 'apps/tablet-rn/src/screens/ReaderScreen.tsx'
const SHELL_FILE = 'apps/tablet-rn/src/screens/Shell.tsx'

function parse(file) {
  const text = fs.readFileSync(file, 'utf8')
  return { text, sf: ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX) }
}

test('REQ-0404 ReaderScreen 的 renderFrame 属性为必填', () => {
  const { sf } = parse(READER_FILE)
  let foundProp = null
  const visit = (node) => {
    if (ts.isPropertySignature(node) && ts.isIdentifier(node.name) && node.name.text === 'renderFrame') {
      foundProp = node
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  assert.ok(foundProp, `${READER_FILE} 中未找到 renderFrame 属性签名`)
  assert.equal(foundProp.questionToken !== undefined, false, `${READER_FILE} 中 renderFrame 仍为可选（renderFrame?），应改为必填`)
})

test('REQ-0404 ReaderScreen 不再保留 if (renderFrame) 早返回后的旧版 v1 分支', () => {
  const { sf, text } = parse(READER_FILE)
  let hasIfRenderFrame = false
  const visit = (node) => {
    if (ts.isIfStatement(node) && ts.isIdentifier(node.expression) && node.expression.text === 'renderFrame') {
      hasIfRenderFrame = true
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  assert.equal(hasIfRenderFrame, false, `${READER_FILE} 仍存在 if (renderFrame) 早返回分支，旧版 v1 死代码未清理`)
  assert.ok(text.includes('return renderFrame('), `${READER_FILE} 应直接返回 renderFrame(...)`)
})

test('REQ-0404 Shell.tsx 每个 ReaderScreen 都传入 renderFrame', () => {
  const { sf } = parse(SHELL_FILE)
  let count = 0
  const visit = (node) => {
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      if (ts.isIdentifier(node.tagName) && node.tagName.text === 'ReaderScreen') {
        count += 1
        const hasProp = node.attributes.properties.some(
          (p) => ts.isJsxAttribute(p) && ts.isIdentifier(p.name) && p.name.text === 'renderFrame',
        )
        assert.ok(hasProp, `${SHELL_FILE} 中的 <ReaderScreen> 缺少 renderFrame 属性`)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  assert.ok(count > 0, `${SHELL_FILE} 中未找到 <ReaderScreen>`)
})
