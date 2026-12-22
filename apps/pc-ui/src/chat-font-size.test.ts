import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC_ROOT = path.resolve(import.meta.dirname)

function readSrc(rel: string): string {
  return readFileSync(path.join(SRC_ROOT, rel), 'utf8')
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

describe('PC 端聊天字号 4 档统一缩放守卫 (#74)', () => {
  const liveHouseCss = stripComments(readSrc('styles/live-house.css'))
  const productionShellTsx = readSrc('ProductionShell.tsx')

  it('stage 模式（含 host 与 truth）使用随 data-size 4 档变化的 --host-chat-fs / --host-chat-meta-fs / --host-say-fs', () => {
    expect(liveHouseCss).toMatch(/#dm-v2 \.sc\[data-live-scene="host"\],\s*#dm-v2 \.sc\[data-live-scene="truth"\]\s*\{[^}]*--host-chat-fs\s*:/)
    expect(liveHouseCss).toMatch(/#dm-v2 \.sc\[data-live-scene="host"\]\[data-size="compact"\],\s*#dm-v2 \.sc\[data-live-scene="truth"\]\[data-size="compact"\]\s*\{[^}]*--host-chat-fs\s*:/)
    expect(liveHouseCss).toMatch(/#dm-v2 \.sc\[data-live-scene="host"\]\[data-size="comfort"\],\s*#dm-v2 \.sc\[data-live-scene="truth"\]\[data-size="comfort"\]\s*\{[^}]*--host-chat-fs\s*:/)
    expect(liveHouseCss).toMatch(/#dm-v2 \.sc\[data-live-scene="host"\]\[data-size="theater"\],\s*#dm-v2 \.sc\[data-live-scene="truth"\]\[data-size="theater"\]\s*\{[^}]*--host-chat-fs\s*:/)
    expect(liveHouseCss).toMatch(/#dm-v2 \.sc\[data-live-scene="host"\]\s*>\s*\.hist\s*\{[^}]*font-size\s*:\s*var\(--host-chat-fs\)/)
    expect(liveHouseCss).toMatch(/#dm-v2 \.sc\[data-live-scene="host"\]\s*>\s*\.hist \.say\s*\{[^}]*font-size\s*:\s*var\(--host-say-fs\)/)
  })

  it('键盘展开态（data-keyboard-open="true"）统一按 4 档收紧三层令牌，不硬封顶 .hist/.say 导致坍缩或层级倒挂', () => {
    expect(liveHouseCss).toMatch(/#dm-v2\[data-keyboard-open="true"\] \.sc\[data-live-scene="host"\],\s*#dm-v2\[data-keyboard-open="true"\] \.sc\[data-live-scene="truth"\]\s*\{[^}]*--host-chat-meta-fs\s*:[^}]*--host-chat-fs\s*:[^}]*--host-say-fs\s*:/)
    expect(liveHouseCss).toMatch(/#dm-v2\[data-keyboard-open="true"\] \.sc\[data-live-scene="host"\]\[data-size="compact"\]/)
    expect(liveHouseCss).toMatch(/#dm-v2\[data-keyboard-open="true"\] \.sc\[data-live-scene="host"\]\[data-size="comfort"\]/)
    expect(liveHouseCss).toMatch(/#dm-v2\[data-keyboard-open="true"\] \.sc\[data-live-scene="host"\]\[data-size="theater"\]/)
    expect(liveHouseCss).not.toMatch(/font-size\s*:\s*min\(var\(--host-chat-fs\)/)
    expect(liveHouseCss).not.toMatch(/font-size\s*:\s*min\(var\(--host-say-fs\)/)
  })

  it('舞台「更多菜单」接入 4 档字号选项且旧舞台样式仍保留严格递增字号定义', () => {
    expect(productionShellTsx).toContain('NARRATION_SIZE_OPTIONS.map')
    expect(liveHouseCss).toMatch(/#dm-v2 \.more0 \.ln \.gz\.gz-16\s*\{[^}]*font-size\s*:/)
    expect(liveHouseCss).toMatch(/#dm-v2 \.more0 \.ln \.gz\.gz-20\s*\{[^}]*font-size\s*:/)
    expect(liveHouseCss).toMatch(/#dm-v2 \.more0 \.ln \.gz\.gz-24\s*\{[^}]*font-size\s*:/)
    expect(liveHouseCss).toMatch(/#dm-v2 \.more0 \.ln \.gz\.gz-30\s*\{[^}]*font-size\s*:/)
  })

  it('非 stage 模式（含空开场 .dm-text.now 与本局记录抽屉 .fy-log）均随 --narration-fs 缩放', () => {
    expect(liveHouseCss).toMatch(/\.dg-host\[data-live-scene\] \.fy-stage-scroll \.dm-text\.now\s*\{[^}]*font-size\s*:\s*calc\(var\(--narration-fs/)
    expect(liveHouseCss).toMatch(/\.dg-host\[data-live-scene\] \.fy-stage-scroll \.dm-row\.past \.dm-text\.old\s*\{[^}]*font-size\s*:\s*calc\(var\(--narration-fs/)
    expect(liveHouseCss).toMatch(/\.dg-host\[data-live-scene\] \.fy-stage-scroll \.plr-bubble\s*\{[^}]*font-size\s*:\s*calc\(var\(--narration-fs/)
    expect(liveHouseCss).toMatch(/\.dg-host\[data-live-scene\] \.fy-stage-scroll \.plr-role\.who\s*\{[^}]*font-size\s*:\s*calc\(var\(--narration-fs/)
    expect(liveHouseCss).toMatch(/\.dg-host\[data-live-scene\] \.fy-stage-scroll \.chapter-sep\s*\{[^}]*font-size\s*:\s*calc\(var\(--narration-fs/)
    expect(liveHouseCss).toMatch(/\.dg-host\[data-live-scene\] \.fy-log \.log-item,\s*\.dg-host\[data-live-scene\] \.fy-log-empty\s*\{[^}]*font-size\s*:\s*calc\(var\(--narration-fs/)
    expect(liveHouseCss).toMatch(/\.dg-host\[data-live-scene\] \.fy-log \.log-who,\s*\.dg-host\[data-live-scene\] \.fy-log \.log-sep,\s*\.dg-host\[data-live-scene\] \.fy-log \.fy-history-more\s*\{[^}]*font-size\s*:\s*calc\(var\(--narration-fs/)
  })

  it('本局记录抽屉 .fy-log 在 host 与 truth 态均随 --host-chat-fs / --host-chat-meta-fs 缩放', () => {
    expect(liveHouseCss).toMatch(/#dm-v2 \.sc\[data-live-scene="host"\] \.fy-log \.log-item,\s*#dm-v2 \.sc\[data-live-scene="truth"\] \.fy-log \.log-item\s*\{[^}]*font-size\s*:\s*var\(--host-chat-fs\)/)
    expect(liveHouseCss).toMatch(/#dm-v2 \.sc\[data-live-scene="truth"\] \.fy-log \.log-who[\s\S]*?font-size\s*:\s*var\(--host-chat-meta-fs\)/)
    expect(liveHouseCss).toMatch(/#dm-v2 \.sc\[data-live-scene="host"\] \.fy-log-empty,\s*#dm-v2 \.sc\[data-live-scene="truth"\] \.fy-log-empty\s*\{[^}]*font-size\s*:\s*var\(--host-chat-fs\)/)
  })
})
