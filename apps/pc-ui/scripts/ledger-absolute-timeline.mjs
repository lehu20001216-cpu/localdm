#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const REPO = path.resolve(import.meta.dirname, '../../..')
const DEFAULT_PARITY = path.resolve(REPO, 'docs/ui-redesign/parity')
const SOURCE_FILE = 'LocalDM-PC-界面改造.html'

const SCENES = {
  p3s2: [
    { entry: 0, expectedMs: 1920, ledgerCode: 'setClock(sec)', code: 'i === 16', sourceState: 'seatData[2].cur = 15; seatData[0].cur = 13', state: '01:51; seatData[2].cur=15; seatData[0].cur=13' },
    { entry: 0, expectedMs: 3630, ledgerCode: 'setClock(sec)', code: 'i === 34', sourceState: 'seatData[0].cur = 15; seatData[1].cur = 13; seatData[3].cur = 12', state: '01:01; seatData[0].cur=15; seatData[1].cur=13; seatData[3].cur=12' },
    { entry: 0, expectedMs: 4960, ledgerCode: 'setClock(sec)', code: 'i === 48', sourceState: 'seatData[1].cur = 15; seatData[4].cur = 14', state: '00:22; seatData[1].cur=15; seatData[4].cur=14' },
    { entry: 0, expectedMs: 5720, ledgerCode: 'setClock(sec)', code: 'i === steps', sourceState: 'seatData[3].cur = 14; seatData[4].cur = 15', state: '00:00; seatData[3].cur=14; seatData[4].cur=15' }
  ],
  p4s6: [{ entry: 4, expectedMs: 4460, nestedAt: 160, code: "dg.classList.add('flip')", state: 'first reveal digit has class flip' }],
  sC: [{ entry: 1, expectedMs: 800, nestedAt: 350, code: "t.textContent = '阅读剧本'", state: 'title becomes 阅读剧本' }],
  sD: [{ entry: 0, expectedMs: 700, nestedAt: 700, code: "$('.qr', r).classList.add('full')", sourceState: "$('.go', r).classList.add('ready')", state: 'QR fills and start button is ready' }],
  p5s1: [{ entry: 0, expectedMs: 150, nestedAt: 150, code: "el.classList.toggle('on', want)", sourceState: "el.classList.remove('flip')", state: 'selected card has class on and flip is removed' }],
  p5s3: [
    { entry: 1, expectedMs: 800, code: 'setMic(true)', state: 'microphone is on' },
    { entry: 0, expectedMs: 900, code: 'under.remove()', state: 'theme transition underlay is removed' },
    { entry: 3, expectedMs: 3000, code: 'spreadTo(other', state: 'opposite theme is active' },
    { entry: 4, expectedMs: 5500, code: 'spreadTo(base', state: 'initial theme is restored' }
  ]
}

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'))
const fail = message => { throw new Error(message) }

function timelineAbsoluteMs(scene, check, ledger) {
  const entry = ledger.trigger?.timeline?.[check.entry]
  if (!entry) fail(`${scene}: ledger timeline entry ${check.entry} is missing`)
  if (!entry.code.includes(check.ledgerCode || check.code)) fail(`${scene}: ledger state source missing ${JSON.stringify(check.ledgerCode || check.code)}`)
  if (check.nestedAt != null && !entry.code.includes(`at(${check.nestedAt}`)) {
    fail(`${scene}: ledger nested offset at(${check.nestedAt}) is missing`)
  }

  if (scene === 'p3s2') return 400 + Number(check.code.match(/16|34|48|steps/)[0] === 'steps' ? 56 : check.code.match(/16|34|48/)[0]) * 95

  if (check.nestedAt == null) return entry.ms
  const parentMs = entry.ms ?? 0
  return parentMs + check.nestedAt
}

function validateScene(scene, check, ledger, source) {
  const absoluteMs = timelineAbsoluteMs(scene, check, ledger)
  if (scene === 'p3s2') {
    const startSec = Number(source.match(/const startSec = (\d+)/)?.[1])
    const steps = Number(source.match(/const steps = (\d+)/)?.[1])
    const timing = source.match(/at\((\d+) \+ i \* (\d+),/)
    if (startSec !== 155 || steps !== 56 || !timing || Number(timing[1]) !== 400 || Number(timing[2]) !== 95) {
      fail('p3s2: source countdown constants or absolute timing formula changed')
    }
    const i = Number(check.code.match(/\d+/)?.[0] || steps)
    const seconds = Math.round(startSec * (1 - i / steps))
    const display = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
    if (!check.state.startsWith(display)) fail(`p3s2: ${check.code} expected display ${display}, manifest says ${check.state}`)
  }
  if (absoluteMs !== check.expectedMs) {
    fail(`${scene}: ${check.state} expected at ${check.expectedMs}ms, calculated ${absoluteMs}ms`)
  }
  if (!source.includes(check.code)) fail(`${scene}: design source is missing ${JSON.stringify(check.code)}`)
  if (check.sourceState && !source.includes(check.sourceState)) fail(`${scene}: design source is missing expected state ${JSON.stringify(check.sourceState)}`)
  return { scene, atMs: absoluteMs, state: check.state }
}

function runSelfTest() {
  const fixture = { trigger: { timeline: [{ ms: 4300, code: "at(160, () => dg.classList.add('flip'))" }] } }
  const check = { entry: 0, expectedMs: 4460, nestedAt: 160, code: "dg.classList.add('flip')", state: 'digit flips' }
  if (timelineAbsoluteMs('p4s6', check, fixture) !== check.expectedMs) fail('self-test baseline did not calculate 4460ms')
  try {
    validateScene('p4s6', { ...check, expectedMs: check.expectedMs + 1 }, fixture, fixture.trigger.timeline[0].code)
    fail('self-test accepted a deliberately shifted expected time')
  } catch (error) {
    if (!String(error.message).includes('calculated 4460ms')) throw error
  }
  console.log('absolute timeline self-test passed; +1ms offset rejected')
}

function designSceneSource(source, scene) {
  const start = source.indexOf(`scene('${scene}'`)
  if (start < 0) fail(`${scene}: scene source is missing`)
  const next = source.indexOf('\nscene(', start + 1)
  return source.slice(start, next < 0 ? undefined : next)
}

async function main() {
  if (process.argv.includes('--self-test')) return runSelfTest()

  const rootArg = process.argv.find(arg => arg.startsWith('--parity-root='))?.slice('--parity-root='.length)
  const parityRoot = path.resolve(rootArg || DEFAULT_PARITY)
  const driversPath = path.join(parityRoot, 'tools', 'spec', 'drivers.mjs')
  const { DRIVERS } = await import(pathToFileURL(driversPath).href)
  const sourcePath = path.resolve(parityRoot, '..', SOURCE_FILE)
  const source = fs.readFileSync(sourcePath, 'utf8')
  const rows = []

  for (const [scene, checks] of Object.entries(SCENES)) {
    const ledger = readJson(path.join(parityRoot, 'ledger', `${scene}.json`))
    if (!DRIVERS[scene]) fail(`${scene}: driver declaration is missing`)
    const sourceBlock = designSceneSource(source, scene)
    for (const check of checks) rows.push(validateScene(scene, check, ledger, sourceBlock))
  }

  for (const row of rows) console.log(`${row.scene.padEnd(5)} ${String(row.atMs).padStart(4)}ms  ${row.state}`)
  console.log(`absolute design times validated: ${rows.length}`)
}

main().catch(error => { console.error(error.message); process.exitCode = 1 })
