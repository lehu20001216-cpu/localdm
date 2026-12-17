import test from 'node:test'
import assert from 'node:assert/strict'
import { REQUIRED_CHECK_IDS, validateDeviceAcceptance } from './validate-device-acceptance.mjs'

function makeFixture(overrides = {}) {
  const checks = {}
  for (const id of REQUIRED_CHECK_IDS) {
    checks[id] = { result: 'pending', evidence: '' }
  }
  return {
    unsigned_ipa_sha256: '',
    signed_ipa_sha256: '',
    signed_bundle_id: '',
    tested_at: '',
    new_crashes: null,
    export_seconds: null,
    hitch_review: '',
    checks,
    ...overrides,
  }
}

test('PR mode passes on valid pending acceptance ledger', () => {
  const errors = validateDeviceAcceptance(makeFixture(), { release: false })
  assert.deepEqual(errors, [])
})

test('PR mode rejects passed check with empty evidence or missing tested_at', () => {
  const doc = makeFixture()
  doc.checks.fresh_install_brand = { result: 'passed', evidence: '' }
  const errors = validateDeviceAcceptance(doc, { release: false })
  assert.ok(errors.some(e => e.includes('empty evidence')))
  assert.ok(errors.some(e => e.includes('tested_at')))
})

test('PR mode rejects missing required check ID or invalid status', () => {
  const doc = makeFixture()
  delete doc.checks.manual_join
  doc.checks.crash_delta = { result: 'skipped', evidence: '' }
  const errors = validateDeviceAcceptance(doc, { release: false })
  assert.ok(errors.some(e => e.includes('manual_join')))
  assert.ok(errors.some(e => e.includes('invalid result')))
})

test('Release mode rejects pending checks and missing hashes/crashes', () => {
  const errors = validateDeviceAcceptance(makeFixture(), { release: true })
  assert.ok(errors.length >= REQUIRED_CHECK_IDS.length)
})

test('Release mode passes when all 13 checks are passed with non-empty evidence and metadata', () => {
  const doc = makeFixture({
    unsigned_ipa_sha256: 'a'.repeat(64),
    signed_ipa_sha256: 'b'.repeat(64),
    signed_bundle_id: 'com.localdm.tablet',
    tested_at: '2026-12-17T20:00:00Z',
    new_crashes: 0,
    export_seconds: 3.2,
    hitch_review: '0 hitches observed',
  })
  for (const id of REQUIRED_CHECK_IDS) {
    doc.checks[id] = { result: 'passed', evidence: `Verified on iPad Air: ${id}` }
  }
  const errors = validateDeviceAcceptance(doc, { release: true })
  assert.deepEqual(errors, [])
})
