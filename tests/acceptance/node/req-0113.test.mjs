// REQ-0113（S2-18）：封面选择器 isCoverResult 必须放行 1280px 高清 JPEG 封面（如 300,000 字符），
// 同时继续拒绝超过上限（如 2,100,000 字符）或非 JPEG 前缀的非法 Data URI。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

function loadIsCoverResult() {
  const source = fs.readFileSync('apps/pc-ui/src/webview2-adapter.ts', 'utf8')
  const limitMatch = source.match(/const\s+([A-Z_]*COVER[A-Z_]*)\s*=\s*([0-9_]+)\s*;?/)
  const fnMatch = source.match(/function\s+isCoverResult\s*\(\s*o\s*:\s*unknown\s*\)\s*:\s*o\s+is\s+PcCoverResult\s*\{([\s\S]*?)\n\}/)
  assert.ok(fnMatch, '未在 apps/pc-ui/src/webview2-adapter.ts 找到 isCoverResult 函数')

  const jsBody = fnMatch[1].replace(/\(\s*v\s*:\s*unknown\s*\)/g, '(v)')
  const helpers = `
    const text = v => typeof v === 'string';
    const integer = v => typeof v === 'number' && Number.isInteger(v) && v >= 0;
    const own = (o, keys) => typeof o === 'object' && o !== null && !Array.isArray(o) && keys.length === Object.keys(o).length && keys.every(k => Object.hasOwn(o, k));
    const isKey = k => own(k, ['packageId', 'packageVersion', 'identity']) && text(k.packageId) && text(k.packageVersion) && text(k.identity);
    ${limitMatch ? `const ${limitMatch[1]} = ${limitMatch[2]};` : ''}
    function isCoverResult(o) {${jsBody}\n}
    return isCoverResult;
  `
  return new Function(helpers)()
}

function makeCoverPayload(dataUrl) {
  return {
    key: { packageId: 'pkg-cover', packageVersion: '1.0.0', identity: 'id-cover' },
    external: true,
    coverUrl: dataUrl,
    accentColor: '#123456',
    preview: null,
    ticket: null,
    index: 0,
    count: 1,
  }
}

test('REQ-0113 isCoverResult 放行 300KB 合法 JPEG 封面并拒绝超限或非 JPEG', () => {
  const isCoverResult = loadIsCoverResult()
  const prefix = 'data:image/jpeg;base64,'
  const valid300k = prefix + 'A'.repeat(300_000 - prefix.length)
  assert.equal(valid300k.length, 300_000)
  assert.equal(isCoverResult(makeCoverPayload(valid300k)), true, '300,000 字符的合法 JPEG 封面应被放行')

  const oversized = prefix + 'A'.repeat(2_100_000 - prefix.length)
  assert.equal(isCoverResult(makeCoverPayload(oversized)), false, '超过 2,000,000 字符的封面仍应拒绝')

  const png = 'data:image/png;base64,' + 'A'.repeat(100)
  assert.equal(isCoverResult(makeCoverPayload(png)), false, '非 JPEG 前缀仍应拒绝')
})
