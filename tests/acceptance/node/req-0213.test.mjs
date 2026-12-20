// REQ-0213（Stitch S1-10 前端部分）：
// PC 书架前端契约与页面必须透出并在 JSX 界面中渲染 quarantinedCount / quarantinedPackages（被隔离的损坏剧本包提示）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
}

test('REQ-0213 pc-shell-contract.ts 包含 quarantinedCount 或 quarantinedPackages 字段', () => {
  const contract = stripComments(fs.readFileSync('apps/pc-ui/src/pc-shell-contract.ts', 'utf8'))
  assert.match(
    contract,
    /\bquarantined(?:Count|Packages)\??\s*:/,
    'pc-shell-contract.ts 尚未在接口类型中定义 quarantinedCount / quarantinedPackages 字段',
  )
})

test('REQ-0213 ProductionLibraryScreen.tsx 在界面渲染中消费 quarantined 字段', () => {
  const screen = stripComments(fs.readFileSync('apps/pc-ui/src/ProductionLibraryScreen.tsx', 'utf8'))
  // 不能只是 `void list.quarantinedCount`，必须在条件渲染/JSX 花括号中实际参与 UI 展示
  const rendersInUi = /\{[^{}]*\bquarantined(?:Count|Packages)\b[\s\S]{0,200}<|\bquarantined(?:Count|Packages)\b[\s\S]{0,120}(?:>\s*0|\.length\s*>\s*0)[\s\S]{0,200}(?:\?|&&)[\s\S]{0,200}</.test(screen)
  assert.ok(
    rendersInUi,
    'ProductionLibraryScreen.tsx 尚未在 JSX 渲染中读取并展示被隔离损坏剧本包的提示',
  )
})
