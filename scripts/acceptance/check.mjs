#!/usr/bin/env node
// 验收机制总入口：按顺序执行 guard → verify-report → fail-to-pass → mutate。
// --stage <名> 只跑单个阶段；guard 失败立即停止。

import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { emitResult, parseArgs } from './lib.mjs'
import { runGuard } from './guard.mjs'
import { runVerifyReport } from './verify-report.mjs'
import { runFailToPass } from './fail-to-pass.mjs'
import { runMutate } from './mutate.mjs'

const STAGES = ['guard', 'verify-report', 'fail-to-pass', 'mutate']

async function runStage(name, opts) {
  if (name === 'guard') return runGuard(opts)
  if (name === 'verify-report') return runVerifyReport(opts)
  if (name === 'fail-to-pass') return runFailToPass(opts)
  if (name === 'mutate') return runMutate(opts)
  throw new Error(`未知阶段：${name}（允许：${STAGES.join(' | ')}）`)
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isMain) {
  try {
    const opts = parseArgs()
    const targets = opts.stage ? [opts.stage] : STAGES
    const allLines = []
    const allWarnings = []
    let ok = true
    const stageData = {}

    for (const stage of targets) {
      if (!opts.json) console.log(`== 阶段：${stage} ==`)
      const res = await runStage(stage, opts)
      stageData[stage] = res.data || {}
      for (const w of res.warnings || []) allWarnings.push(`[${stage}] ${w}`)
      for (const l of res.lines || []) allLines.push(`[${stage}] ${l}`)
      if (!res.ok) {
        ok = false
        if (stage === 'guard') break
      }
    }

    process.exit(emitResult({ ok, lines: allLines, warnings: allWarnings, data: { stages: stageData }, json: opts.json }))
  } catch (err) {
    console.error(`失败：${err.message}`)
    console.log('结果：失败')
    process.exit(1)
  }
}
