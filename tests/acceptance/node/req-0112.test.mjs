// REQ-0112（S2-17 前端部分）：所有会弹出原生系统文件/目录选择框的命令都必须使用长超时（>= 180000ms），
// 不能沿用默认的 10000ms，否则用户选文件超过 10 秒即被中断。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const DIALOG_COMMANDS = [
  'settings.pick-mineru',
  'settings.pick-ocr',
  'settings.export-logs',
  'settings.export-experience',
  'wizard.choose-folder',
]

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
}

test('REQ-0112 webview2-adapter 为全部原生系统弹窗命令使用 >= 180000ms 超时', () => {
  const source = stripComments(fs.readFileSync('apps/pc-ui/src/webview2-adapter.ts', 'utf8'))

  // 确认存在 >= 180000 的超时数字常量（支持 180_000 或 180000）
  const nums = [...source.matchAll(/\b(\d[\d_]*)\b/g)]
    .map(m => Number(m[1].replaceAll('_', '')))
    .filter(n => Number.isFinite(n) && n >= 180000)
  assert.ok(nums.length > 0, 'webview2-adapter.ts 中未找到 >= 180000ms 的长超时配置')

  // 5 条弹窗命令必须在去注释后的真实代码中出现（作为命令列表或 timeout 判断分支）
  for (const cmd of DIALOG_COMMANDS) {
    assert.ok(
      source.includes(`'${cmd}'`) || source.includes(`"${cmd}"`),
      `原生弹窗命令 ${cmd} 未在 webview2-adapter.ts 中配置长超时`,
    )
  }

  // 确认 timeout 计算表达式不是写死单条命令，而是引用了长超时集合或包含全部命令
  const timeoutBlockMatch = source.match(/const\s+timeout\s*=[\s\S]{0,600}?setTimeout\(/)
  assert.ok(timeoutBlockMatch, '未在 webview2-adapter.ts 找到请求 timeout 定义')
  const snippet = timeoutBlockMatch[0]
  const usesSetOrAll =
    /\.has\s*\(\s*command\s*\)|includes\s*\(\s*command\s*\)/.test(snippet)
    || DIALOG_COMMANDS.every(cmd => snippet.includes(cmd))
  assert.ok(usesSetOrAll, 'timeout 计算未通过命令集合或逐条判断覆盖全部原生弹窗命令')
})
