// REQ-0103（B7 前端部分）：PC 换头像失败时不能再用空 catch 静默吞错，必须更新错误提示状态。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const filePath = 'apps/pc-ui/src/ProductionLibraryScreen.tsx'

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
}

test('REQ-0103 replaceRoleAvatar 调用链不得静默吞错且必须给出可见失败提示', () => {
  const source = stripComments(fs.readFileSync(filePath, 'utf8'))
  const occurrences = [...source.matchAll(/replaceRoleAvatar\s*\(/g)]
  assert.ok(occurrences.length > 0, `未在 ${filePath} 找到 replaceRoleAvatar 定义或调用点`)

  // 不允许空 catch / 返回 undefined|null 的静默吞错（兼容 () => {} 和 err => {}）
  const silentCatch = source.match(
    /replaceRoleAvatar\s*\([^)]*\)\s*\.catch\s*\(\s*(?:\([^)]*\)|[\w$]+)\s*=>\s*(?:\{\s*\}|undefined|null)\s*\)/,
  )
  assert.equal(silentCatch, null, `${filePath} 仍静默吞掉 replaceRoleAvatar 失败异常`)

  // 遍历所有出现位置（兼容函数体内 try/catch 或调用点 .catch(...) 两种修法），任一窗口有真实错误提示更新即通过
  const handlesError = occurrences.some((m) => {
    const idx = m.index ?? 0
    const win = source.slice(Math.max(0, idx - 150), idx + 650)
    return (
      /\.catch\s*\([\s\S]{0,250}(?:set\w*(?:Error|Notice|Status|Message)|toast|alert)/i.test(win) ||
      /catch\s*\([^)]*\)\s*\{[\s\S]{0,250}(?:set\w*(?:Error|Notice|Status|Message)|toast|alert)/i.test(win)
    )
  })
  assert.ok(handlesError, `${filePath} 的 replaceRoleAvatar 失败分支缺少可见错误提示更新`)
})
