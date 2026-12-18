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

  it('stage 模式 .hist 使用随 data-size 4 档变化的 --host-chat-fs，覆盖历史消息、玩家气泡与系统事件', () => {
    expect(liveHouseCss).toMatch(/#dm-v2 \.sc\[data-live-scene="host"\]\s*\{[^}]*--host-chat-fs\s*:/)
    expect(liveHouseCss).toMatch(/#dm-v2 \.sc\[data-live-scene="host"\]\[data-size="compact"\]\s*\{[^}]*--host-chat-fs\s*:/)
    expect(liveHouseCss).toMatch(/#dm-v2 \.sc\[data-live-scene="host"\]\[data-size="comfort"\]\s*\{[^}]*--host-chat-fs\s*:/)
    expect(liveHouseCss).toMatch(/#dm-v2 \.sc\[data-live-scene="host"\]\[data-size="theater"\]\s*\{[^}]*--host-chat-fs\s*:/)
    expect(liveHouseCss).toMatch(/#dm-v2 \.sc\[data-live-scene="host"\]\s*>\s*\.hist\s*\{[^}]*font-size\s*:\s*var\(--host-chat-fs\)/)
    expect(liveHouseCss).toMatch(/#dm-v2 \.sc\[data-live-scene="host"\]\s*>\s*\.hist \.say\s*\{[^}]*font-size\s*:\s*var\(--host-say-fs\)/)
  })

  it('非 stage 模式的历史主持消息、玩家气泡、角色名与系统事件均随 --narration-fs 缩放，不再写死 --fs-16/--fs-12', () => {
    expect(liveHouseCss).toMatch(/\.dg-host\[data-live-scene\] \.fy-stage-scroll \.dm-row\.past \.dm-text\.old\s*\{[^}]*font-size\s*:\s*calc\(var\(--narration-fs/)
    expect(liveHouseCss).toMatch(/\.dg-host\[data-live-scene\] \.fy-stage-scroll \.plr-bubble\s*\{[^}]*font-size\s*:\s*calc\(var\(--narration-fs/)
    expect(liveHouseCss).toMatch(/\.dg-host\[data-live-scene\] \.fy-stage-scroll \.plr-role\.who\s*\{[^}]*font-size\s*:\s*calc\(var\(--narration-fs/)
    expect(liveHouseCss).toMatch(/\.dg-host\[data-live-scene\] \.fy-stage-scroll \.chapter-sep\s*\{[^}]*font-size\s*:\s*calc\(var\(--narration-fs/)
  })

  it('本局记录抽屉 .fy-log 也随 --host-chat-fs 缩放', () => {
    expect(liveHouseCss).toMatch(/#dm-v2 \.sc\[data-live-scene="host"\] \.fy-log \.log-item\s*\{[^}]*font-size\s*:\s*var\(--host-chat-fs\)/)
  })
})
