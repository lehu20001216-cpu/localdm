// REQ-0407（Stitch S3-12）：CardsScreen.tsx 一处无用重导出让旧版 CardStage.tsx 仍可达。
// 要求：CardsScreen.tsx 不再从 CardStage 重导出 RollingCount 或引用 CardStage。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from 'typescript'

const CARDS_FILE = 'apps/tablet-rn/src/screens/CardsScreen.tsx'
const source = fs.readFileSync(CARDS_FILE, 'utf8')
const sf = ts.createSourceFile(CARDS_FILE, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

test('REQ-0407 CardsScreen.tsx 不再从 CardStage 导入或重导出', () => {
  const refs = []
  const visit = (node) => {
    if (
      (ts.isExportDeclaration(node) || ts.isImportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      /CardStage\b/.test(node.moduleSpecifier.text)
    ) {
      refs.push(node.getText(sf))
    }
    if (
      ts.isExportSpecifier(node) &&
      node.name.text === 'RollingCount'
    ) {
      refs.push(node.getText(sf))
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  assert.deepEqual(refs, [], `${CARDS_FILE} 仍存在 CardStage / RollingCount 引用：${refs.join(' | ')}`)
})
