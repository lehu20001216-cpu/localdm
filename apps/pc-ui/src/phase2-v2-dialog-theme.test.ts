import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC_ROOT = path.resolve(import.meta.dirname)

function readCss(rel: string): string {
  return readFileSync(path.join(SRC_ROOT, rel), 'utf8')
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

describe('Phase 2 PC 端弹窗与品牌徽标 V2 视觉母版统一守卫', () => {
  const stylesCss = stripComments(readCss('styles.css'))
  const p5Css = stripComments(readCss('styles/p5.css'))

  it('在 :root (暗色默认) 与 :root[data-theme=light] 定义 --pop 与 --pop-b 纸面浮层令牌', () => {
    expect(stylesCss).toMatch(/:root,\s*:root\[data-theme=dark\]\s*\{[^}]*--pop:\s*#131816;[^}]*--pop-b:/)
    expect(stylesCss).toMatch(/:root\[data-theme=light\]\s*\{[^}]*--pop:\s*#faf8f3;[^}]*--pop-b:\s*var\(--line\)/)
  })

  it('.fy-mark 品牌徽标使用 var(--brass) 令牌渐变，无硬编码十六进制色值', () => {
    expect(stylesCss).toMatch(/\.fy-mark\s*\{[^}]*var\(--brass\)/)
    expect(stylesCss).not.toMatch(/\.fy-mark\s*\{[^}]*#f2d59b/i)
    expect(stylesCss).not.toMatch(/\.fy-mark\s*\{[^}]*#a6702c/i)
  })

  it('配对二维码弹窗与退回确认弹窗采用 --pop/--pop-b 纸面浮层并放开高度防裁切', () => {
    expect(stylesCss).toMatch(/\[data-slot=dialog-content\]\.fy-qr-dialog\s*\{[^}]*height:\s*auto;[^}]*max-height:\s*calc\(100vh - 32px\);[^}]*overflow-y:\s*auto;[^}]*background:\s*var\(--pop\);[^}]*border:\s*1px solid var\(--pop-b\)/)
    expect(stylesCss).not.toMatch(/\[data-slot=dialog-content\]\.fy-qr-dialog\s*\{[^}]*height:\s*min\(520px/)
    expect(stylesCss).toMatch(/\.fy-qr-dialog-body\s*\{[^}]*height:\s*auto;[^}]*overflow:\s*visible/)
    expect(stylesCss).toMatch(/\[data-slot=dialog-content\]\.fy-qr-dialog\.is-seats\s*\{[^}]*height:\s*auto;[^}]*max-height:\s*calc\(100vh - 108px\);[^}]*overflow-y:\s*auto/)
    expect(stylesCss).toMatch(/\[data-slot=dialog-content\]\.fy-qr-dialog\.is-address\s*\{[^}]*height:\s*auto;[^}]*max-height:\s*calc\(100vh - 120px\);[^}]*overflow-y:\s*auto/)
    expect(p5Css).toMatch(/\[data-slot=dialog-content\]\.fy-qr-dialog\s*\{[^}]*height:\s*auto;[^}]*max-height:\s*calc\(100vh - 32px\);[^}]*overflow-y:\s*auto/)
    expect(p5Css).not.toMatch(/\[data-slot=dialog-content\]\.fy-qr-dialog\s*\{[^}]*height:\s*min\(540px/)
    expect(stylesCss).toMatch(/\.fy-revert-dialog\s*\{[^}]*max-height:\s*calc\(100vh - 32px\);[^}]*overflow-y:\s*auto;[^}]*border:\s*1px solid var\(--pop-b\);[^}]*background:\s*var\(--pop\)/)
  })

  it('.error-text 允许长错误文案折行，避免溢出裁切', () => {
    expect(stylesCss).toMatch(/\.error-text\s*\{[^}]*color:\s*var\(--warn\);[^}]*overflow-wrap:\s*anywhere/)
  })
})
