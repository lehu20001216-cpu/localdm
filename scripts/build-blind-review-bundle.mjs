#!/usr/bin/env node
// Deterministic pre-merge blind review bundle generator for localdm.
// Builds diff.patch, packet.md, and manifest.json for <base>...<head> without mutating Git history.
// Strips identifying metadata (author/committer names, emails, GitHub handles, Co-authored-by trailers,
// bot footers, and agent branch prefixes) from packet metadata and runs a leak scanner before succeeding.
//
// Usage:
//   node scripts/build-blind-review-bundle.mjs --base <ref> --head <ref> --out-dir <dir> [--pr-title <title>] [--head-branch <branch>] [--extra-handles <csv>] [--json]

import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const AGENT_BRANCH_PREFIXES = ['stitch/', 'claude/', 'antigravity/', 'cloud/']

const BOT_FOOTER_PATTERNS = [
  /^\s*\*?Automated PR from Stitch Loop\*?\s*$/gim,
  /\*?Automated PR from Stitch Loop\*?/gi,
  /^\s*(?:🤖\s*)?Generated (?:with|by)\s+(?:Claude Code|Stitch|Antigravity|Copilot|Cursor|Codex)[^\n]*$/gim,
  /^\s*Created by\s+(?:google-labs-stitch\[bot\]|stitch\[bot\]|github-actions\[bot\])[^\n]*$/gim,
]

const TRAILER_LINE_RE = /^\s*(?:Co-authored-by|Signed-off-by|Reviewed-by|Author|Committer)\s*:.*$/gim
const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi
const ANGLE_EMAIL_RE = /<\s*[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\s*>/gi
const GITHUB_HANDLE_RE = /(?<![A-Za-z0-9_/@-])@([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?)(?![A-Za-z0-9_/-])/g
const GENERIC_COMMITTER_NAMES = new Set(['github', 'github actions', 'github-actions', 'github-actions[bot]', 'unknown'])
const AGENT_BRANCH_RE = /\b(?:stitch|claude|antigravity|cloud)\/[A-Za-z0-9._/-]+/gi
const DIFF_COMMIT_HEADER_RE = /^(?:From [0-9a-f]{40}\b|From:\s+.+<[^>]+@[^>]+>|Author:\s+.+|Committer:\s+.+)/m
const DIFF_RAW_TRAILER_RE = /^\+\s*Co-authored-by\s*:\s*[^'"\n]+<[^>\s]+@[^>\s]+>/im
const DIFF_RAW_BOT_FOOTER_RE = /^\+\s*\*Automated PR from Stitch Loop\*\s*$/im

const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function buildAuthorNameRegExp(name, flags = 'gi') {
  const cleanName = String(name || '').trim()
  if (!cleanName) return null
  if (CJK_RE.test(cleanName)) {
    if (cleanName.length < 2) return null
    return new RegExp(escapeRegExp(cleanName), `${flags}u`)
  }
  if (cleanName.length < 3) return null
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(cleanName)}(?![\\p{L}\\p{N}_])`, `${flags}u`)
}

function buildHandleRegExp(handle, withAt = false, flags = 'gi') {
  const cleanHandle = String(handle || '').replace(/^@/, '').trim()
  if (cleanHandle.length < 2) return null
  const prefix = withAt ? '@' : ''
  return new RegExp(`(?<![A-Za-z0-9_/-])${prefix}${escapeRegExp(cleanHandle)}(?![A-Za-z0-9_/-])`, flags)
}

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex')
}

function normalizeLf(text) {
  return String(text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

function runGit(repoRoot, args) {
  return execFileSync('git', ['-C', repoRoot, ...args], {
    encoding: 'utf8',
    maxBuffer: 64 << 20,
  })
}

export function collectCommitIdentifiers(repoRoot, baseSha, headSha) {
  const names = new Set()
  const emails = new Set()
  const raw = runGit(repoRoot, [
    'log',
    '--format=%an%x1f%ae%x1f%cn%x1f%ce%x1e',
    `${baseSha}..${headSha}`,
  ])
  for (const record of raw.split('\x1e')) {
    const trimmed = record.trim()
    if (!trimmed) continue
    const [an, ae, cn, ce] = trimmed.split('\x1f')
    for (const n of [an, cn]) {
      const v = (n || '').trim()
      if (v.length >= 2 && !GENERIC_COMMITTER_NAMES.has(v.toLowerCase())) names.add(v)
    }
    for (const e of [ae, ce]) {
      const v = (e || '').trim().toLowerCase()
      if (v.includes('@')) emails.add(v)
    }
  }
  return {
    names: [...names].sort(),
    emails: [...emails].sort(),
  }
}

export function stripIdentifyingMetadata(text, options = {}) {
  let out = normalizeLf(text)
  const {
    authorNames = [],
    emails = [],
    handles = [],
    branchNames = [],
  } = options

  for (const pattern of BOT_FOOTER_PATTERNS) {
    out = out.replace(pattern, '')
  }

  out = out.replace(TRAILER_LINE_RE, '')
  out = out.replace(ANGLE_EMAIL_RE, '')
  out = out.replace(EMAIL_RE, '[redacted-email]')
  out = out.replace(AGENT_BRANCH_RE, '[redacted-branch]')

  for (const branch of branchNames) {
    const cleanBranch = String(branch || '').trim()
    if (cleanBranch.length >= 3) {
      out = out.replace(new RegExp(escapeRegExp(cleanBranch), 'gi'), '[redacted-branch]')
    }
  }

  for (const email of emails) {
    const cleanEmail = String(email || '').trim()
    if (cleanEmail.length >= 3) {
      out = out.replace(new RegExp(escapeRegExp(cleanEmail), 'gi'), '[redacted-email]')
    }
  }

  out = out.replace(GITHUB_HANDLE_RE, '[redacted-handle]')

  for (const handle of handles) {
    const atRe = buildHandleRegExp(handle, true, 'gi')
    if (atRe) out = out.replace(atRe, '[redacted-handle]')
    const bareRe = buildHandleRegExp(handle, false, 'gi')
    if (bareRe) out = out.replace(bareRe, '[redacted-handle]')
  }

  for (const name of authorNames) {
    const nameRe = buildAuthorNameRegExp(name, 'gi')
    if (nameRe) {
      out = out.replace(nameRe, '[redacted-author]')
    }
  }

  out = out.replace(/\n{3,}/g, '\n\n').trim()
  return out
}

export function scanForMetadataLeaks(artifacts, options = {}) {
  const {
    authorNames = [],
    emails = [],
    handles = [],
    branchNames = [],
  } = options
  const findings = []

  const addFinding = (file, kind, detail) => {
    findings.push({ file, kind, detail })
  }

  const packetText = normalizeLf(artifacts.packetMd || '')
  const diffText = normalizeLf(artifacts.diffPatch || '')

  // 1. Strict scan on packet.md (neutral metadata/summary surface)
  if (packetText) {
    if (/\*?Automated PR from Stitch Loop\*?/i.test(packetText)) {
      addFinding('packet.md', 'bot-footer', 'Contains automated Stitch Loop PR footer')
    }
    if (/^\s*Co-authored-by\s*:/im.test(packetText)) {
      addFinding('packet.md', 'co-authored-by', 'Contains Co-authored-by trailer')
    }
    if (EMAIL_RE.test(packetText)) {
      EMAIL_RE.lastIndex = 0
      addFinding('packet.md', 'email', 'Contains an email address')
    }
    EMAIL_RE.lastIndex = 0
    if (GITHUB_HANDLE_RE.test(packetText)) {
      GITHUB_HANDLE_RE.lastIndex = 0
      addFinding('packet.md', 'github-handle', 'Contains a @handle mention')
    }
    GITHUB_HANDLE_RE.lastIndex = 0
    if (AGENT_BRANCH_RE.test(packetText)) {
      AGENT_BRANCH_RE.lastIndex = 0
      addFinding('packet.md', 'agent-branch', 'Contains an identifying agent branch prefix')
    }
    AGENT_BRANCH_RE.lastIndex = 0

    for (const email of emails) {
      const clean = String(email || '').trim()
      if (clean && packetText.toLowerCase().includes(clean.toLowerCase())) {
        addFinding('packet.md', 'commit-email', 'Contains a commit author/committer email')
      }
    }
    for (const name of authorNames) {
      const nameRe = buildAuthorNameRegExp(name, 'i')
      if (nameRe && nameRe.test(packetText)) {
        addFinding('packet.md', 'author-name', 'Contains a commit author/committer name')
      }
    }
    for (const handle of handles) {
      const bareRe = buildHandleRegExp(handle, false, 'i')
      if (bareRe && bareRe.test(packetText)) {
        addFinding('packet.md', 'author-handle', 'Contains a contributor handle')
      }
    }
    for (const branch of branchNames) {
      const clean = String(branch || '').trim()
      if (clean.length >= 3 && packetText.toLowerCase().includes(clean.toLowerCase())) {
        addFinding('packet.md', 'head-branch', 'Contains the source branch name')
      }
    }
  }

  // 2. Diff-safe scan on diff.patch (preserves source code identifiers & license headers,
  //    flags leaked commit headers, raw trailers, raw bot footers, and commit-range emails)
  if (diffText) {
    if (DIFF_COMMIT_HEADER_RE.test(diffText)) {
      addFinding('diff.patch', 'commit-header', 'Contains raw Git patch commit header metadata')
    }
    if (DIFF_RAW_TRAILER_RE.test(diffText)) {
      addFinding('diff.patch', 'co-authored-by', 'Contains an added Co-authored-by trailer line')
    }
    if (DIFF_RAW_BOT_FOOTER_RE.test(diffText)) {
      addFinding('diff.patch', 'bot-footer', 'Contains an added automated PR bot footer line')
    }
    for (const email of emails) {
      const clean = String(email || '').trim()
      if (clean && diffText.toLowerCase().includes(clean.toLowerCase())) {
        addFinding('diff.patch', 'commit-email', 'Contains a commit author/committer email from this PR range')
      }
    }
  }

  return {
    ok: findings.length === 0,
    findings,
  }
}

export function classifyTestScope(files) {
  const scopes = new Set()
  for (const file of files) {
    const p = file.path
    if (/^(src\/|tests\/|tools\/LocalDm\.Probe\/|LocalDm\.slnx|Directory\.|global\.json|packaging\/windows\/)/.test(p)) {
      scopes.add('dotnet')
    } else if (/^(apps\/pc-ui\/|design\/tokens\/)/.test(p)) {
      scopes.add('pc-ui')
    } else if (/^apps\/tablet-rn\//.test(p)) {
      scopes.add('tablet-rn')
    } else if (/^scripts\//.test(p)) {
      scopes.add('scripts')
    } else if (/^\.github\//.test(p)) {
      scopes.add('ci-workflows')
    } else if (/^\.githooks\//.test(p)) {
      scopes.add('githooks')
    } else if (/^docs\//.test(p) || /\.md$/i.test(p)) {
      scopes.add('docs')
    } else {
      scopes.add('other')
    }
  }
  return [...scopes].sort()
}

function parseChangedFiles(repoRoot, baseSha, headSha) {
  const statusRaw = runGit(repoRoot, [
    '-c',
    'core.quotepath=false',
    'diff',
    '--name-status',
    '--no-renames',
    `${baseSha}...${headSha}`,
  ])
  const numstatRaw = runGit(repoRoot, [
    '-c',
    'core.quotepath=false',
    'diff',
    '--numstat',
    '--no-renames',
    `${baseSha}...${headSha}`,
  ])

  const statusByPath = new Map()
  for (const line of normalizeLf(statusRaw).split('\n')) {
    if (!line.trim()) continue
    const [status, ...rest] = line.split('\t')
    const filePath = rest.join('\t').trim()
    if (filePath) statusByPath.set(filePath, status.trim())
  }

  const files = []
  let totalAdditions = 0
  let totalDeletions = 0

  for (const line of normalizeLf(numstatRaw).split('\n')) {
    if (!line.trim()) continue
    const parts = line.split('\t')
    if (parts.length < 3) continue
    const [addRaw, delRaw, ...pathParts] = parts
    const filePath = pathParts.join('\t').trim()
    const binary = addRaw === '-' || delRaw === '-'
    const additions = binary ? 0 : Number.parseInt(addRaw, 10) || 0
    const deletions = binary ? 0 : Number.parseInt(delRaw, 10) || 0
    totalAdditions += additions
    totalDeletions += deletions
    files.push({
      path: filePath,
      status: statusByPath.get(filePath) || 'M',
      additions,
      deletions,
      binary,
    })
  }

  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return { files, totalAdditions, totalDeletions }
}

export function buildPacketMarkdown({ baseSha, headSha, files, totalAdditions, totalDeletions, testScope, neutralTitle }) {
  const shortBase = baseSha.slice(0, 12)
  const shortHead = headSha.slice(0, 12)

  const lines = [
    '# Clean-Room Blind Code Review Packet',
    '',
    'You are an independent code reviewer evaluating this change strictly on technical merit.',
    'Author identity, branch naming, and self-assessment prose have been omitted.',
    '',
    '## Change Metadata',
    `- Base commit: \`${shortBase}\``,
    `- Head commit: \`${shortHead}\``,
    `- Changed files: ${files.length} (+${totalAdditions} / -${totalDeletions})`,
    `- Inferred test scope: ${testScope.length ? testScope.map(s => `\`${s}\``).join(', ') : 'none'}`,
  ]

  if (neutralTitle) {
    lines.push(`- Neutral summary: ${neutralTitle}`)
  }

  lines.push(
    '',
    '## Changed Files',
  )

  if (files.length === 0) {
    lines.push('_No file changes detected in this range._')
  } else {
    lines.push('| Status | File | Additions | Deletions |')
    lines.push('| --- | --- | ---: | ---: |')
    for (const f of files) {
      const addCell = f.binary ? 'bin' : `+${f.additions}`
      const delCell = f.binary ? 'bin' : `-${f.deletions}`
      lines.push(`| \`${f.status}\` | \`${f.path}\` | ${addCell} | ${delCell} |`)
    }
  }

  lines.push(
    '',
    '## Artifacts in This Bundle',
    '- `diff.patch` — Stripped unified diff (`base...head`) with no commit author/committer headers.',
    '- `manifest.json` — Deterministic checksums, file inventory, and metadata leak-check status.',
    '',
    '## Independent Reviewer Checklist',
    '1. Inspect `diff.patch` for correctness, edge cases, security boundaries, and unintended side effects.',
    '2. Confirm the inferred test scope matches the modified surfaces and that regression tests cover failure paths.',
    '3. Verify no secrets, sensitive data, or regressions are introduced.',
    '4. Submit an independent GitHub review (`APPROVE` or `REQUEST_CHANGES`) on the current head commit.',
    '',
  )

  return lines.join('\n')
}

export function buildBlindReviewBundle(options = {}) {
  const repoRoot = path.resolve(options.repoRoot || process.cwd())
  const baseRef = options.base || 'origin/main'
  const headRef = options.head || 'HEAD'
  const outDir = options.outDir ? path.resolve(options.outDir) : ''
  const prTitle = options.prTitle ?? ''
  const headBranch = options.headBranch ?? ''
  const extraHandles = Array.isArray(options.extraHandles) ? options.extraHandles : []

  const baseSha = runGit(repoRoot, ['rev-parse', '--verify', `${baseRef}^{commit}`]).trim()
  const headSha = runGit(repoRoot, ['rev-parse', '--verify', `${headRef}^{commit}`]).trim()

  let mergeBaseSha = baseSha
  try {
    mergeBaseSha = runGit(repoRoot, ['merge-base', baseSha, headSha]).trim()
  } catch {
    mergeBaseSha = baseSha
  }

  const identifiers = collectCommitIdentifiers(repoRoot, baseSha, headSha)
  const branchNames = [headBranch].filter(Boolean)

  const diffPatch = normalizeLf(
    runGit(repoRoot, [
      '-c',
      'core.quotepath=false',
      'diff',
      '--no-color',
      '--no-ext-diff',
      `${baseSha}...${headSha}`,
    ]),
  )

  const { files, totalAdditions, totalDeletions } = parseChangedFiles(repoRoot, baseSha, headSha)
  const testScope = classifyTestScope(files)

  const neutralTitle = prTitle
    ? stripIdentifyingMetadata(prTitle, {
        authorNames: identifiers.names,
        emails: identifiers.emails,
        handles: extraHandles,
        branchNames,
      })
    : ''

  const packetMd = buildPacketMarkdown({
    baseSha,
    headSha,
    files,
    totalAdditions,
    totalDeletions,
    testScope,
    neutralTitle,
  })

  const leakScan = scanForMetadataLeaks(
    { diffPatch, packetMd },
    {
      authorNames: identifiers.names,
      emails: identifiers.emails,
      handles: extraHandles,
      branchNames,
    },
  )

  const manifest = {
    schemaVersion: 1,
    baseSha,
    headSha,
    mergeBaseSha,
    fileCount: files.length,
    additions: totalAdditions,
    deletions: totalDeletions,
    testScope,
    diffSha256: sha256(diffPatch),
    packetSha256: sha256(packetMd),
    leakCheck: {
      passed: leakScan.ok,
      findingCount: leakScan.findings.length,
      findings: leakScan.findings,
    },
    files,
  }

  if (!leakScan.ok) {
    const summary = leakScan.findings.map(f => `${f.file} [${f.kind}]: ${f.detail}`).join('; ')
    const err = new Error(`Metadata leak scanner failed (${leakScan.findings.length} finding(s)): ${summary}`)
    err.findings = leakScan.findings
    err.manifest = manifest
    throw err
  }

  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true })
    fs.writeFileSync(path.join(outDir, 'diff.patch'), diffPatch, 'utf8')
    fs.writeFileSync(path.join(outDir, 'packet.md'), packetMd, 'utf8')
    fs.writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  }

  return { diffPatch, packetMd, manifest }
}

function runCli() {
  const argv = process.argv.slice(2)
  const argValue = (name, fallback = '') => {
    const idx = argv.indexOf(`--${name}`)
    return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : fallback
  }

  const here = path.dirname(fileURLToPath(import.meta.url))
  const defaultRepoRoot = path.resolve(here, '..')

  const repoRoot = argValue('repo', defaultRepoRoot)
  const base = argValue('base', process.env.BASE_SHA || 'origin/main')
  const head = argValue('head', process.env.HEAD_SHA || 'HEAD')
  const outDir = argValue('out-dir', path.join(repoRoot, '.dev-data', 'blind-review-bundle'))
  const prTitle = argValue('pr-title', process.env.PR_TITLE || '')
  const headBranch = argValue('head-branch', process.env.PR_HEAD_REF || '')
  const extraHandlesRaw = [
    argValue('extra-handles', ''),
    process.env.PR_EXTRA_HANDLES || '',
    process.env.PR_AUTHOR_LOGIN || '',
  ].join(',')
  const extraHandles = [...new Set(extraHandlesRaw.split(',').map(h => h.trim()).filter(Boolean))]
  const asJson = argv.includes('--json')

  const { manifest } = buildBlindReviewBundle({
    repoRoot,
    base,
    head,
    outDir,
    prTitle,
    headBranch,
    extraHandles,
  })

  if (asJson) {
    process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`)
  } else {
    console.log(
      `Blind review bundle built in ${outDir} (${manifest.fileCount} files, +${manifest.additions}/-${manifest.deletions}, leakCheck=passed).`,
    )
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    runCli()
  } catch (err) {
    console.error(`ERROR: ${err.message}`)
    process.exit(1)
  }
}
