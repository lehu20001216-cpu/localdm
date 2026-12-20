import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createRequire } from 'node:module'
import {
  CORE_PC_PAGES,
  CORE_RN_PAGES,
  buildBaseProvenance,
  buildSideBySideHtml,
  isCacheComplete,
  normalizeViewport,
  resolvePagesFromFiles,
  shotFilename,
  stitchAndStampPair,
  verifyShotFile,
} from './pr-shots-lib.mjs'
import { readHtmlProvenance, stampPngProvenance } from './provenance.mjs'
import { validateRealBookPackage } from './real-book-guard.mjs'

const pcRequire = createRequire(new URL('../apps/pc-ui/package.json', import.meta.url))
const { PNG } = pcRequire('pngjs')

function makeSolidPng(width, height, rgb) {
  const png = new PNG({ width, height })
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = rgb[0]
    png.data[i + 1] = rgb[1]
    png.data[i + 2] = rgb[2]
    png.data[i + 3] = 255
  }
  return PNG.sync.write(png)
}

const BOOK_SOURCE = {
  title: '实测书本甲',
  packageHash: '0123456789abcdef0123456789abcdef',
  sourceType: 'real-book',
}

test('maps PR #148 files to rn/board and rn/timeline', () => {
  const res = resolvePagesFromFiles([
    'apps/tablet-rn/src/components/NativePencilCanvas.tsx',
    'apps/tablet-rn/src/data/personalTimelineStore.ts',
    'apps/tablet-rn/src/data/sharedBoardStore.ts',
    'apps/tablet-rn/src/screens/BoardScreen.tsx',
    'apps/tablet-rn/src/screens/TimelineScreen.tsx',
    'docs/acceptance/reports/REQ-0312.json',
  ])
  assert.deepEqual(res.rnPages.sort(), ['rn/board', 'rn/timeline'])
  assert.deepEqual(res.pcPages, [])
  assert.equal(res.fallbackUsed, false)
})

test('maps PR #149 files to rn/talk', () => {
  const res = resolvePagesFromFiles([
    'apps/tablet-rn/modules/localdm-apple-speech/ios/LocalDmAppleSpeechModule.swift',
    'apps/tablet-rn/src/data/useAndroidPcmRecorder.android.ts',
    'apps/tablet-rn/src/data/useVoiceRecorderController.ts',
    'apps/tablet-rn/src/v2-pages/ChatCore.tsx',
    'src/LocalDm.Tablet/TabletWebHost.AudioEndpoint.cs',
  ])
  assert.deepEqual(res.rnPages, ['rn/talk'])
  assert.equal(res.fallbackUsed, false)
})

test('maps PR #122 PC chat font files to pc/host', () => {
  const res = resolvePagesFromFiles([
    'apps/pc-ui/src/ProductionShell.tsx',
    'apps/pc-ui/src/styles/live-house.css',
    'apps/pc-ui/src/chat-font-size.test.ts',
    'docs/playtest-issues-status.md',
  ])
  assert.deepEqual(res.pcPages, ['pc/host', 'pc/library'])
  assert.equal(res.fallbackUsed, false)
})

test('falls back to core pages when changed UI file is unmapped', () => {
  const res = resolvePagesFromFiles(['apps/pc-ui/src/components/UnknownBrandNewPanel.tsx'])
  assert.equal(res.fallbackUsed, true)
  assert.deepEqual(res.pcPages, [...CORE_PC_PAGES])
})

test('falls back to both core sets when only unmapped docs exist', () => {
  const res = resolvePagesFromFiles(['README.md', 'docs/notes.md'])
  assert.equal(res.fallbackUsed, true)
  assert.deepEqual(res.pcPages, [...CORE_PC_PAGES])
  assert.deepEqual(res.rnPages, [...CORE_RN_PAGES])
})

test('normalizes valid viewport and rejects invalid viewport', () => {
  assert.deepEqual(normalizeViewport('1920x1032'), { width: 1920, height: 1032, tag: '1920x1032' })
  assert.throws(() => normalizeViewport('tiny'))
  assert.throws(() => normalizeViewport('100x100'))
})

test('stitches pair PNG, stamps provenance, detects color diff, and validates cache', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-shots-test-'))
  try {
    const baseSha = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    const headSha = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
    const leftFile = path.join(tmp, shotFilename('rn/board', '1180x820'))
    const rightFile = path.join(tmp, 'right.png')
    const pairFile = path.join(tmp, 'pair.png')

    const leftProv = buildBaseProvenance({ gitHead: baseSha, bookSource: BOOK_SOURCE, tool: 'pr-shots:rn', viewportTag: '1180x820', pageId: 'rn/board' })
    const rightProv = buildBaseProvenance({ gitHead: headSha, bookSource: BOOK_SOURCE, tool: 'pr-shots:rn', viewportTag: '1180x820', pageId: 'rn/board' })
    fs.writeFileSync(leftFile, stampPngProvenance(makeSolidPng(400, 300, [20, 24, 30]), leftProv))
    fs.writeFileSync(rightFile, stampPngProvenance(makeSolidPng(400, 300, [200, 40, 40]), rightProv))

    assert.equal(isCacheComplete(tmp, baseSha, [{ pageId: 'rn/board', viewportTag: '1180x820' }]), true)
    assert.equal(isCacheComplete(tmp, headSha, [{ pageId: 'rn/board', viewportTag: '1180x820' }]), false)

    const stitched = stitchAndStampPair({ leftPath: leftFile, rightPath: rightFile, outPath: pairFile, provenance: rightProv })
    assert.equal(stitched.samePixels, false)
    const pairCheck = verifyShotFile(pairFile, headSha)
    assert.equal(pairCheck.ok, true)
    assert.equal(pairCheck.dims.width, 800)
    assert.equal(pairCheck.dims.height, 300)

    const html = buildSideBySideHtml({
      pr: '148',
      baseSha,
      headSha,
      bookSource: BOOK_SOURCE,
      pairs: [{
        pageId: 'rn/board',
        viewportTag: '1180x820',
        pairFile: 'pair.png',
        samePixels: false,
        leftHash: stitched.leftHash,
        rightHash: stitched.rightHash,
      }],
      provenance: rightProv,
    })
    const parsedProv = readHtmlProvenance(html)
    assert.equal(parsedProv.gitHead, headSha)
    assert.match(html, /检测到画面变化/)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('validateRealBookPackage throws on missing or empty real-book directory', () => {
  assert.throws(() => validateRealBookPackage(path.join(os.tmpdir(), 'definitely-missing-localdm-books-xyz')))
})
