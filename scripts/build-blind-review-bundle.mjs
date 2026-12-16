#!/usr/bin/env node
// Deterministic anonymized blind-review bundle generator for CI and local pre-push checks.
// Computes exact `base...head` unified diff without mutating Git history, strips identifying
// metadata, runs automated leak scanning, and writes diff.patch, packet.md, and manifest.json.
//
// Usage:
//   node scripts/build-blind-review-bundle.mjs --base <ref> --head <ref> --out-dir <dir>
//     [--pr-title "<title>"] [--pr-body-file <path>] [--head-branch <branch>] [--pr-author <login>] [--repo-root <dir>]

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  collectCommitIdentities,
  redactMetadataText,
  sanitizeUnifiedDiff,
  scanForMetadataLeaks,
} from './blind-review-lib.mjs'

function gitRun(repoRoot, args) {
  return spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 << 20 })
}

function resolveCommit(repoRoot, ref) {
  const res = gitRun(repoRoot, ['rev-parse', '--verify', `${ref}^{commit}`])
  if (res.status !== 0) {
    throw new Error(`Unable to resolve Git ref: ${ref}`)
  }
  return res.stdout.trim()
}

export function buildBlindReviewBundle({
  repoRoot,
  baseRef = 'origin/main',
  headRef = 'HEAD',
  outDir,
  prTitle = '',
  prBody = '',
  headBranch = '',
  prAuthor = '',
  userRequest = '',
} = {}) {
  if (!repoRoot) throw new Error('repoRoot is required')
  if (!outDir) throw new Error('outDir is required')

  const baseSha = resolveCommit(repoRoot, baseRef)
  const headSha = resolveCommit(repoRoot, headRef)

  const diffRes = gitRun(repoRoot, ['diff', '--no-ext-diff', '--binary', `${baseSha}...${headSha}`])
  if (diffRes.status !== 0) {
    throw new Error(`git diff failed: ${diffRes.stderr || diffRes.stdout}`)
  }

  const filesRes = gitRun(repoRoot, ['diff', '--name-status', `${baseSha}...${headSha}`])
  const changedFiles = (filesRes.stdout || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean)

  const identities = collectCommitIdentities(repoRoot, baseSha, headSha)
  const handles = prAuthor ? [prAuthor] : []
  const worktreePaths = [repoRoot]

  const diffPatch = sanitizeUnifiedDiff(diffRes.stdout || '', { worktreePaths })

  const redactOpts = {
    names: identities.names,
    emails: identities.emails,
    handles,
    headBranch,
    worktreePaths,
  }

  const safeTitle = redactMetadataText(prTitle, redactOpts)
  const safeRequest = redactMetadataText(userRequest || prBody, redactOpts)

  const packetLines = [
    '# Blind Code Review Packet (Clean-Room IV&V)',
    '',
    'You are a read-only Clean-Room IV&V reviewer. Evaluate this change strictly on technical correctness, safety invariants, and maintainability. Do not seek or infer author identity.',
    '',
    '## Change Scope',
    ...(safeTitle ? [`- Title: ${safeTitle}`] : []),
    `- Changed files: ${changedFiles.length}`,
    '',
    '### File List',
    ...(changedFiles.length ? changedFiles.map(f => `- \`${f}\``) : ['- (no file changes)']),
    '',
    ...(safeRequest ? ['## Sanitized Scope Notes', '', safeRequest, ''] : []),
    '## Reviewer Checklist (Clean-Room IV&V)',
    '1. Inspect `diff.patch` line-by-line for logic errors, edge cases, regressions, and security issues.',
    '2. Verify behavioral safety against `docs/INVARIANTS.md` and `CODING_STANDARDS.md`.',
    '3. Verify test coverage and confirm no existing checks or guardrails were weakened.',
    '4. Record verdict (`APPROVE` or `REQUEST_CHANGES`) based solely on technical evidence.',
    '',
  ]
  const packetMd = packetLines.join('\n')

  const diffLeaks = scanForMetadataLeaks(diffPatch, {
    kind: 'diff',
    emails: identities.emails,
    handles,
    headBranch,
    worktreePaths,
  })
  const packetLeaks = scanForMetadataLeaks(packetMd, {
    kind: 'packet',
    names: identities.names,
    emails: identities.emails,
    handles,
    headBranch,
    worktreePaths,
  })
  const leaks = [
    ...diffLeaks.map(l => ({ file: 'diff.patch', ...l })),
    ...packetLeaks.map(l => ({ file: 'packet.md', ...l })),
  ]

  const manifest = {
    schemaVersion: 1,
    baseSha,
    headSha,
    fileCount: changedFiles.length,
    leakCheckPassed: leaks.length === 0,
    leakCount: leaks.length,
    leaks,
  }

  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, 'diff.patch'), diffPatch, 'utf8')
  fs.writeFileSync(path.join(outDir, 'packet.md'), packetMd, 'utf8')
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8')

  return {
    outDir,
    diffPatch,
    packetMd,
    manifest,
    leaks,
  }
}

function runCli() {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const defaultRepoRoot = path.resolve(here, '..')
  const argv = process.argv.slice(2)
  const argValue = (name, fallback = '') => {
    const idx = argv.indexOf(`--${name}`)
    return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : fallback
  }

  const repoRoot = path.resolve(argValue('repo-root', defaultRepoRoot))
  const baseRef = argValue('base', 'origin/main')
  const headRef = argValue('head', 'HEAD')
  const outDir = path.resolve(argValue('out-dir', path.join(repoRoot, '.dev-data', 'blind-review-bundle')))
  const prTitle = argValue('pr-title', '')
  const prBodyFile = argValue('pr-body-file', '')
  const prBody = prBodyFile && fs.existsSync(prBodyFile) ? fs.readFileSync(prBodyFile, 'utf8') : argValue('pr-body', '')
  const headBranch = argValue('head-branch', '')
  const prAuthor = argValue('pr-author', '')
  const userRequest = argValue('request', '')

  const result = buildBlindReviewBundle({
    repoRoot,
    baseRef,
    headRef,
    outDir,
    prTitle,
    prBody,
    headBranch,
    prAuthor,
    userRequest,
  })

  if (!result.manifest.leakCheckPassed) {
    console.error(`Metadata leak scanner failed (${result.leaks.length} finding(s)):`)
    for (const leak of result.leaks) {
      console.error(`  - ${leak.file}:${leak.line} [${leak.rule}] ${leak.detail}`)
    }
    process.exit(1)
  }

  console.log(`Blind review bundle written to ${result.outDir} (${result.manifest.fileCount} files, leakCheckPassed=true)`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    runCli()
  } catch (err) {
    console.error(`build-blind-review-bundle failed: ${err.message}`)
    process.exit(2)
  }
}
