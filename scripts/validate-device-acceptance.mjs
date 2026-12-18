#!/usr/bin/env node
// CI schema & evidence validator for apps/tablet-rn/device-acceptance.json.
// Default (PR mode): validates JSON schema, required check IDs, valid statuses,
// and ensures any check marked "passed" has non-empty evidence and top-level tested_at.
// --release mode: requires ALL checks to be "passed" with non-empty evidence,
// non-empty build hashes/bundle ID/tested_at, and new_crashes === 0.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

export const REQUIRED_CHECK_IDS = [
  'fresh_install_brand',
  'scan_join_empty_lobby',
  'manual_join',
  'force_quit_reopen',
  'host_offline_start',
  'upgrade_from_faulty_build',
  'open_every_modal',
  'reader_rotation_and_spread',
  'second_finger_rollback',
  'rite_unaided',
  'offline_takeover',
  'experience_export',
  'crash_delta',
]

const VALID_RESULTS = new Set(['pending', 'passed', 'failed'])
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i

export function validateDeviceAcceptance(data, { release = false } = {}) {
  const errors = []
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return ['Root value must be a JSON object.']
  }

  for (const field of ['unsigned_ipa_sha256', 'signed_ipa_sha256', 'signed_bundle_id', 'tested_at', 'hitch_review']) {
    if (typeof data[field] !== 'string') {
      errors.push(`Field "${field}" must be a string.`)
    }
  }
  if (data.new_crashes !== null && typeof data.new_crashes !== 'number') {
    errors.push('Field "new_crashes" must be null or a number.')
  }
  if (data.export_seconds !== null && typeof data.export_seconds !== 'number') {
    errors.push('Field "export_seconds" must be null or a number.')
  }

  if (!data.checks || typeof data.checks !== 'object' || Array.isArray(data.checks)) {
    errors.push('Field "checks" must be an object.')
    return errors
  }

  let hasAnyPassed = false
  for (const checkId of REQUIRED_CHECK_IDS) {
    const entry = data.checks[checkId]
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push(`Missing required check "${checkId}".`)
      continue
    }
    if (!VALID_RESULTS.has(entry.result)) {
      errors.push(`Check "${checkId}" has invalid result "${entry.result}" (expected pending|passed|failed).`)
    }
    if (typeof entry.evidence !== 'string') {
      errors.push(`Check "${checkId}" must have string "evidence".`)
    }
    if (entry.result === 'passed') {
      hasAnyPassed = true
      if (typeof entry.evidence !== 'string' || entry.evidence.trim().length === 0) {
        errors.push(`Check "${checkId}" is marked "passed" but has empty evidence.`)
      }
    }
    if (release) {
      if (entry.result !== 'passed') {
        errors.push(`Release sign-off requires check "${checkId}" to be "passed" (currently "${entry.result}").`)
      }
    }
  }

  if (hasAnyPassed && (!data.tested_at || data.tested_at.trim().length === 0)) {
    errors.push('Top-level "tested_at" must be non-empty when any check is marked "passed".')
  }

  if (release) {
    for (const field of ['unsigned_ipa_sha256', 'signed_ipa_sha256']) {
      if (typeof data[field] !== 'string' || !SHA256_HEX_RE.test(data[field].trim())) {
        errors.push(`Release sign-off requires "${field}" to be a valid 64-char hex SHA-256 hash.`)
      }
    }
    for (const field of ['signed_bundle_id', 'tested_at', 'hitch_review']) {
      if (typeof data[field] !== 'string' || data[field].trim().length === 0) {
        errors.push(`Release sign-off requires non-empty "${field}".`)
      }
    }
    if (data.new_crashes !== 0) {
      errors.push(`Release sign-off requires "new_crashes" === 0 (got ${data.new_crashes}).`)
    }
    if (typeof data.export_seconds !== 'number' || !Number.isFinite(data.export_seconds) || data.export_seconds < 0) {
      errors.push(`Release sign-off requires finite non-negative "export_seconds" (got ${data.export_seconds}).`)
    }
  }

  return errors
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (isMain) {
  const args = process.argv.slice(2)
  const release = args.includes('--release')
  const fileIdx = args.indexOf('--file')
  const filePath = fileIdx >= 0 && args[fileIdx + 1]
    ? path.resolve(args[fileIdx + 1])
    : path.resolve(here, '..', 'apps/tablet-rn/device-acceptance.json')

  if (!fs.existsSync(filePath)) {
    console.error(`Device acceptance file not found: ${filePath}`)
    process.exit(1)
  }

  let parsed
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch (err) {
    console.error(`Invalid JSON in ${filePath}: ${err.message}`)
    process.exit(1)
  }

  const errors = validateDeviceAcceptance(parsed, { release })
  if (errors.length > 0) {
    console.error(`device-acceptance.json validation failed (${release ? 'release' : 'PR'} mode):`)
    for (const e of errors) console.error(`  - ${e}`)
    process.exit(1)
  }
  console.log(`device-acceptance.json validation passed (${release ? 'release' : 'PR'} mode, ${REQUIRED_CHECK_IDS.length} checks verified).`)
}
