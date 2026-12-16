// Shared pure helpers for blind PR review controls:
// - Unified override label & Override-Reason: parsing
// - Metadata redaction & leak scanning (packet & unified diff)
// - PR metadata lint (branch prefix, title/body, commit trailers/emails)
// - Portable review sign-off evaluation
// - GitHub remote slug parsing

import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'

export const CANONICAL_OVERRIDE_LABELS = ['hotfix', 'emergency-override']
export const OVERRIDE_LABEL_ALIASES = ['emergency-hotfix', 'hotfix-override']
export const ALL_OVERRIDE_LABELS = [...CANONICAL_OVERRIDE_LABELS, ...OVERRIDE_LABEL_ALIASES]

export const ALLOWED_BRANCH_PREFIXES = ['feat/', 'fix/', 'chore/', 'refactor/', 'docs/', 'perf/', 'test/']
export const FORBIDDEN_BRANCH_PREFIXES = ['stitch/', 'claude/', 'antigravity/', 'cloud/']

const PLACEHOLDER_REASON_RE = /^(?:<[^>]+>|todo|tbd|none|n\/a|na|\.\.\.|待定|暂定|无|-+)$/i
const EMAIL_RE = /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g
const NOREPLY_EMAIL_RE = /@users\.noreply\.github\.com$/i
const HANDLE_RE = /(?:^|[\s([{"'])@([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38}))(?=$|[\s.,;:!?)\]}"'])/g
const CO_AUTHORED_RE = /^\s*Co-authored-by\s*:/im
const TRAILER_LINE_RE = /^\s*(?:Co-authored-by|Signed-off-by|Reviewed-by|Acked-by|Author|Committer)\s*:.*$/gim
const BOT_FOOTER_RES = [
  /\*?Automated PR from \[?Stitch Loop\]?(?:\([^)]*\))?\.?\*?/gi,
  /\*?Generated with \[?Claude Code\]?(?:\([^)]*\))?\.?\*?/gi,
  /🤖\s*Generated with[^\n]*/gi,
]
const SELF_ID_SIGNATURE_RES = [
  /^\s*(?:Author|Authored\s+by|Written\s+by|Submitted\s+by|Signed-off-by)\s*:\s*.+$/im,
  /^\s*(?:作者|提交人|署名)\s*[:：]\s*.+$/im,
]

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function stripMarkdownCode(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, '\n')
    .replace(/`[^`\n]*`/g, '')
}

function stripHtmlComments(text) {
  return String(text || '').replace(/<!--[\s\S]*?-->/g, '')
}

export function normalizeLabelNames(labels) {
  if (!Array.isArray(labels)) return []
  return labels
    .map(item => (typeof item === 'string' ? item : item?.name || ''))
    .map(name => name.trim())
    .filter(Boolean)
}

export function findOverrideLabel(labels) {
  const names = normalizeLabelNames(labels)
  for (const name of names) {
    const lower = name.toLowerCase()
    if (ALL_OVERRIDE_LABELS.includes(lower)) return name
  }
  return null
}

export function extractOverrideReason(body) {
  const cleaned = stripHtmlComments(body || '')
  const lines = cleaned.split(/\r?\n/)
  for (const line of lines) {
    const match = line.match(/^\s*(?:[-*]\s*)?(?:\*\*)?Override-Reason(?:\*\*)?\s*:\s*(.*)$/i)
    if (!match) continue
    const candidate = match[1].trim().replace(/^\*\*|\*\*$/g, '').trim()
    if (candidate && !PLACEHOLDER_REASON_RE.test(candidate)) {
      return candidate
    }
  }
  return ''
}

export function evaluateOverride(labels, body) {
  const label = findOverrideLabel(labels)
  if (!label) {
    return {
      hasOverrideLabel: false,
      label: null,
      reason: '',
      valid: false,
      error: null,
    }
  }
  const reason = extractOverrideReason(body)
  if (!reason) {
    return {
      hasOverrideLabel: true,
      label,
      reason: '',
      valid: false,
      error: `Pull request has override label "${label}" but is missing a non-empty "Override-Reason: <justification>" line in the PR description.`,
    }
  }
  return {
    hasOverrideLabel: true,
    label,
    reason,
    valid: true,
    error: null,
  }
}

export function makeOverrideAuditKey(label, headSha, reason) {
  const digest = crypto
    .createHash('sha256')
    .update(`${String(label || '').toLowerCase()}|${String(headSha || '')}|${String(reason || '').trim()}`)
    .digest('hex')
    .slice(0, 16)
  return `<!-- blind-review-override-audit:${digest} -->`
}

export function collectCommitIdentities(repoRoot, baseRef, headRef) {
  const res = spawnSync(
    'git',
    ['log', '--format=%an%x1f%ae%x1f%cn%x1f%ce', `${baseRef}..${headRef}`],
    { cwd: repoRoot, encoding: 'utf8', maxBuffer: 16 << 20 },
  )
  const names = new Set()
  const emails = new Set()
  if (res.status === 0 && res.stdout) {
    for (const line of res.stdout.split(/\r?\n/).filter(Boolean)) {
      const [an, ae, cn, ce] = line.split('\x1f')
      for (const n of [an, cn]) {
        const trimmed = (n || '').trim()
        if (trimmed && trimmed.length >= 2) names.add(trimmed)
      }
      for (const e of [ae, ce]) {
        const trimmed = (e || '').trim()
        if (trimmed) emails.add(trimmed)
      }
    }
  }
  return { names: [...names], emails: [...emails] }
}

export function redactMetadataText(text, options = {}) {
  let out = String(text || '')

  // Strip bot attribution footers
  for (const re of BOT_FOOTER_RES) {
    out = out.replace(re, '')
  }

  // Strip trailer lines (Co-authored-by, Signed-off-by, Author, Committer, etc.)
  out = out.replace(TRAILER_LINE_RE, '')

  // Strip explicit dynamic tokens (emails, handles, names, branch names, worktree paths)
  const tokens = new Set()
  for (const list of [
    options.emails || [],
    options.handles || [],
    options.names || [],
    options.worktreePaths || [],
    options.headBranch ? [options.headBranch] : [],
  ]) {
    for (const item of list) {
      const s = String(item || '').trim()
      if (s.length >= 2) tokens.add(s)
    }
  }

  // Sort longest first to avoid partial replacements
  const sortedTokens = [...tokens].sort((a, b) => b.length - a.length)
  for (const token of sortedTokens) {
    const isShortWord = /^[a-zA-Z0-9_-]{2,4}$/.test(token)
    const pattern = isShortWord
      ? new RegExp(`\\b${escapeRegex(token)}\\b`, 'gi')
      : new RegExp(escapeRegex(token), 'gi')
    out = out.replace(pattern, '[REDACTED]')
  }

  // Strip forbidden branch prefixes with branch suffix (e.g., stitch/foo-bar)
  for (const prefix of FORBIDDEN_BRANCH_PREFIXES) {
    out = out.replace(new RegExp(`\\b${escapeRegex(prefix)}[A-Za-z0-9._/-]+`, 'gi'), '[REDACTED_BRANCH]')
  }

  // Strip remaining emails and @handles in metadata prose
  out = out.replace(EMAIL_RE, '[REDACTED_EMAIL]')
  out = out.replace(HANDLE_RE, (full, handle) => full.replace(`@${handle}`, '[REDACTED_HANDLE]'))

  // Collapse excessive blank lines
  out = out.replace(/\n{3,}/g, '\n\n').trim()
  return out
}

export function sanitizeUnifiedDiff(rawDiff, options = {}) {
  const input = String(rawDiff || '').replace(/\r\n/g, '\n')
  if (!input.trim()) return ''

  const lines = input.split('\n')
  const out = []
  let seenDiffHeader = false
  const worktreePaths = (options.worktreePaths || [])
    .map(p => String(p || '').trim())
    .filter(Boolean)
    .flatMap(p => [p, p.replaceAll('\\', '/')])
    .sort((a, b) => b.length - a.length)

  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      seenDiffHeader = true
    }

    // Before the first `diff --git`, drop any git format-patch / mbox / commit metadata lines
    if (!seenDiffHeader) {
      if (/^(?:From |From:|Date:|Subject:|Author:|Commit:|Committer:|Co-authored-by:|Signed-off-by:|---$)/i.test(line)) {
        continue
      }
      // Drop standalone preamble lines before first diff header
      continue
    }

    // Only normalize local worktree paths on diff header lines, never touch code lines
    if (
      line.startsWith('diff --git ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ') ||
      line.startsWith('rename from ') ||
      line.startsWith('rename to ') ||
      line.startsWith('copy from ') ||
      line.startsWith('copy to ')
    ) {
      let cleanHeader = line
      for (const wp of worktreePaths) {
        if (wp.length >= 2) {
          cleanHeader = cleanHeader.split(wp).join('<REPO>')
        }
      }
      out.push(cleanHeader)
      continue
    }

    out.push(line)
  }

  return out.join('\n').replace(/\n*$/, '\n')
}

export function scanForMetadataLeaks(text, options = {}) {
  const kind = options.kind || 'packet' // 'packet' | 'diff'
  const content = String(text || '').replace(/\r\n/g, '\n')
  const leaks = []

  const exactTokens = []
  for (const email of options.emails || []) {
    const s = String(email || '').trim()
    if (s) exactTokens.push({ type: 'author-email', value: s })
  }
  for (const handle of options.handles || []) {
    const s = String(handle || '').trim().replace(/^@/, '')
    if (s) exactTokens.push({ type: 'author-handle', value: `@${s}` })
  }
  if (options.headBranch) {
    const b = String(options.headBranch).trim()
    if (b && b !== 'main' && b !== 'HEAD') {
      exactTokens.push({ type: 'head-branch', value: b })
    }
  }
  for (const wp of options.worktreePaths || []) {
    const p = String(wp || '').trim()
    if (p && p.length >= 4) {
      exactTokens.push({ type: 'worktree-path', value: p })
    }
  }

  const lines = content.split('\n')

  if (kind === 'packet') {
    for (const name of options.names || []) {
      const s = String(name || '').trim()
      if (s && s.length >= 3) {
        exactTokens.push({ type: 'author-name', value: s })
      }
    }

    lines.forEach((line, idx) => {
      const lineNo = idx + 1
      if (CO_AUTHORED_RE.test(line)) {
        leaks.push({ line: lineNo, rule: 'co-authored-by', detail: 'Co-authored-by trailer found in packet' })
      }
      for (const re of BOT_FOOTER_RES) {
        re.lastIndex = 0
        if (re.test(line)) {
          leaks.push({ line: lineNo, rule: 'bot-footer', detail: 'Bot attribution footer found in packet' })
        }
      }
      EMAIL_RE.lastIndex = 0
      if (EMAIL_RE.test(line)) {
        leaks.push({ line: lineNo, rule: 'email', detail: 'Email address found in packet' })
      }
      HANDLE_RE.lastIndex = 0
      if (HANDLE_RE.test(line)) {
        leaks.push({ line: lineNo, rule: 'handle', detail: 'GitHub @handle found in packet' })
      }
      for (const prefix of FORBIDDEN_BRANCH_PREFIXES) {
        if (new RegExp(`\\b${escapeRegex(prefix)}[A-Za-z0-9._/-]+`, 'i').test(line)) {
          leaks.push({ line: lineNo, rule: 'forbidden-branch-prefix', detail: `Identifying branch prefix "${prefix}" found in packet` })
        }
      }
      for (const tok of exactTokens) {
        if (line.toLowerCase().includes(tok.value.toLowerCase())) {
          leaks.push({ line: lineNo, rule: tok.type, detail: `Leaked ${tok.type} detected in packet` })
        }
      }
    })
    return leaks
  }

  // kind === 'diff':
  // Strict scan on non-hunk/header lines; dynamic identity token scan across all lines
  let inHunk = false
  lines.forEach((line, idx) => {
    const lineNo = idx + 1
    if (line.startsWith('diff --git ')) {
      inHunk = false
    } else if (line.startsWith('@@ ')) {
      inHunk = true
    }

    const isHeaderLine =
      line.startsWith('diff --git ') ||
      line.startsWith('index ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ') ||
      line.startsWith('old mode ') ||
      line.startsWith('new mode ') ||
      line.startsWith('deleted file mode ') ||
      line.startsWith('new file mode ') ||
      line.startsWith('similarity index ') ||
      line.startsWith('dissimilarity index ') ||
      line.startsWith('rename from ') ||
      line.startsWith('rename to ') ||
      line.startsWith('copy from ') ||
      line.startsWith('copy to ') ||
      line.startsWith('Binary files ') ||
      line.startsWith('GIT binary patch')

    if (!inHunk && !isHeaderLine && line.trim() !== '') {
      if (/^(?:From |From:|Date:|Subject:|Author:|Commit:|Committer:|Co-authored-by:)/i.test(line)) {
        leaks.push({ line: lineNo, rule: 'commit-header', detail: 'Unstripped commit/mbox header found in diff' })
      }
      EMAIL_RE.lastIndex = 0
      if (EMAIL_RE.test(line)) {
        leaks.push({ line: lineNo, rule: 'email', detail: 'Email address found outside diff hunk' })
      }
      for (const re of BOT_FOOTER_RES) {
        re.lastIndex = 0
        if (re.test(line)) {
          leaks.push({ line: lineNo, rule: 'bot-footer', detail: 'Bot attribution footer found outside diff hunk' })
        }
      }
    }

    if (isHeaderLine) {
      for (const prefix of FORBIDDEN_BRANCH_PREFIXES) {
        if (line.toLowerCase().includes(prefix)) {
          leaks.push({ line: lineNo, rule: 'forbidden-branch-prefix', detail: `Identifying branch prefix "${prefix}" found in diff header` })
        }
      }
    }

    for (const tok of exactTokens) {
      if (line.toLowerCase().includes(tok.value.toLowerCase())) {
        leaks.push({ line: lineNo, rule: tok.type, detail: `Leaked ${tok.type} detected in diff` })
      }
    }
  })

  return leaks
}

export function lintPrMetadata({ headBranch = '', title = '', body = '', commits = [], labels = [] } = {}) {
  const override = evaluateOverride(labels, body)
  if (override.hasOverrideLabel) {
    if (override.valid) {
      return { passed: true, bypassed: true, override, findings: [] }
    }
    return {
      passed: false,
      bypassed: false,
      override,
      findings: [
        {
          field: 'pr.body',
          rule: 'override-reason',
          message: override.error,
        },
      ],
    }
  }

  const findings = []

  // 1. Validate PR head branch name
  const branch = String(headBranch || '').trim()
  const lowerBranch = branch.toLowerCase()
  const matchedForbidden = FORBIDDEN_BRANCH_PREFIXES.find(p => lowerBranch.startsWith(p))
  if (matchedForbidden) {
    findings.push({
      field: 'pr.head.ref',
      rule: 'forbidden-branch-prefix',
      message: `Head branch uses identifying prefix "${matchedForbidden}". Rename branch to use a neutral prefix: ${ALLOWED_BRANCH_PREFIXES.join(', ')}.`,
    })
  } else if (!branch || !ALLOWED_BRANCH_PREFIXES.some(p => lowerBranch.startsWith(p))) {
    findings.push({
      field: 'pr.head.ref',
      rule: 'branch-prefix-allowlist',
      message: `Head branch must start with an allowed neutral prefix (${ALLOWED_BRANCH_PREFIXES.join(', ')}).`,
    })
  }

  // 2. Scan PR title and body (strip HTML comments and fenced/inline code blocks first)
  const fieldsToScan = [
    { name: 'pr.title', value: String(title || '') },
    { name: 'pr.body', value: stripMarkdownCode(stripHtmlComments(body || '')) },
  ]

  for (const { name, value } of fieldsToScan) {
    for (const re of BOT_FOOTER_RES) {
      re.lastIndex = 0
      if (re.test(value)) {
        findings.push({
          field: name,
          rule: 'bot-footer',
          message: `${name} contains a bot attribution footer. Remove automated tool attribution lines before review.`,
        })
        break
      }
    }

    for (const re of SELF_ID_SIGNATURE_RES) {
      if (re.test(value)) {
        findings.push({
          field: name,
          rule: 'author-signature',
          message: `${name} contains a self-identifying author signature. Omit contributor names and signatures.`,
        })
        break
      }
    }

    if (CO_AUTHORED_RE.test(value)) {
      findings.push({
        field: name,
        rule: 'co-authored-by',
        message: `${name} contains a Co-Authored-By trailer. Remove attribution trailers from PR metadata.`,
      })
    }

    // Check emails first, then mask emails before checking @handles
    const emails = value.match(EMAIL_RE) || []
    if (emails.length > 0) {
      findings.push({
        field: name,
        rule: 'personal-email',
        message: `${name} contains an email address. Remove email addresses from PR title/description.`,
      })
    }

    const withoutEmails = value.replace(EMAIL_RE, '')
    HANDLE_RE.lastIndex = 0
    if (HANDLE_RE.test(withoutEmails)) {
      findings.push({
        field: name,
        rule: 'github-handle',
        message: `${name} contains a @handle attribution. Omit GitHub handles from PR title/description.`,
      })
    }
  }

  // 3. Inspect commit messages in base..head (never alters Git commit author fields)
  for (const commit of commits || []) {
    const shaShort = String(commit.sha || '').slice(0, 7) || 'commit'
    const message = String(commit.message || '')
    if (CO_AUTHORED_RE.test(message)) {
      findings.push({
        field: `commit:${shaShort}`,
        rule: 'commit-co-authored-by',
        message: `Commit ${shaShort} message contains a Co-Authored-By trailer. Remove attribution trailers from commit messages before opening for blind review.`,
      })
    }
    const msgEmails = message.match(EMAIL_RE) || []
    const nonNoreply = msgEmails.filter(e => !NOREPLY_EMAIL_RE.test(e))
    if (nonNoreply.length > 0) {
      findings.push({
        field: `commit:${shaShort}`,
        rule: 'commit-personal-email',
        message: `Commit ${shaShort} message contains a non-noreply email address.`,
      })
    }
  }

  return {
    passed: findings.length === 0,
    bypassed: false,
    override,
    findings,
  }
}

export function evaluateReviewSignoff({ prAuthor = '', headSha = '', reviews = [], labels = [], body = '' } = {}) {
  const override = evaluateOverride(labels, body)
  if (override.hasOverrideLabel) {
    if (override.valid) {
      return {
        passed: true,
        mode: 'override',
        override,
        validApprovalCount: 0,
        staleApprovalCount: 0,
        message: `Review sign-off bypassed via "${override.label}" override (reason recorded).`,
      }
    }
    return {
      passed: false,
      mode: 'override-invalid',
      override,
      validApprovalCount: 0,
      staleApprovalCount: 0,
      message: override.error,
    }
  }

  const authorLower = String(prAuthor || '').trim().toLowerCase()
  const targetSha = String(headSha || '').trim().toLowerCase()

  if (!targetSha) {
    return {
      passed: false,
      mode: 'missing-head-sha',
      override,
      validApprovalCount: 0,
      staleApprovalCount: 0,
      message: 'Review sign-off failed: head commit SHA is empty or missing.',
    }
  }

  // Sort chronologically so latest decisive review per reviewer wins
  const sorted = [...(reviews || [])].sort((a, b) => {
    const ta = Date.parse(a?.submitted_at || '') || 0
    const tb = Date.parse(b?.submitted_at || '') || 0
    if (ta !== tb) return ta - tb
    return Number(a?.id || 0) - Number(b?.id || 0)
  })

  const latestByReviewer = new Map()
  for (const review of sorted) {
    const login = String(review?.user?.login || '').trim().toLowerCase()
    const state = String(review?.state || '').trim().toUpperCase()
    if (!login || login === authorLower) continue
    if (state === 'APPROVED' || state === 'CHANGES_REQUESTED' || state === 'DISMISSED') {
      latestByReviewer.set(login, {
        state,
        commitId: String(review?.commit_id || '').trim().toLowerCase(),
      })
    }
  }

  let validApprovalCount = 0
  let staleApprovalCount = 0
  let changesRequestedCount = 0

  for (const entry of latestByReviewer.values()) {
    if (entry.state === 'CHANGES_REQUESTED') {
      changesRequestedCount += 1
    } else if (entry.state === 'APPROVED') {
      if (Boolean(targetSha) && entry.commitId === targetSha) {
        validApprovalCount += 1
      } else {
        staleApprovalCount += 1
      }
    }
  }

  if (validApprovalCount > 0 && changesRequestedCount === 0) {
    return {
      passed: true,
      mode: 'approved',
      override,
      validApprovalCount,
      staleApprovalCount,
      message: `Review sign-off verified (${validApprovalCount} non-author approval on current head commit).`,
    }
  }

  if (changesRequestedCount > 0) {
    return {
      passed: false,
      mode: 'changes-requested',
      override,
      validApprovalCount,
      staleApprovalCount,
      message: 'Review sign-off blocked: at least one reviewer has requested changes on this pull request.',
    }
  }

  if (staleApprovalCount > 0) {
    return {
      passed: false,
      mode: 'stale-approval',
      override,
      validApprovalCount,
      staleApprovalCount,
      message: 'Review sign-off required: prior approval predates the current head commit SHA. Request a fresh review.',
    }
  }

  return {
    passed: false,
    mode: 'missing-approval',
    override,
    validApprovalCount: 0,
    staleApprovalCount: 0,
    message: 'Review sign-off required: at least one APPROVED review from a non-author reviewer on the current head commit is required (or apply an emergency override label with Override-Reason:).',
  }
}

export function parseGitHubRepoSlug(remoteUrl) {
  const raw = String(remoteUrl || '').trim()
  if (!raw) return null
  const httpsMatch = raw.match(/^https?:\/\/(?:[^@/\s]+@)?github\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i)
  if (httpsMatch) return `${httpsMatch[1]}/${httpsMatch[2]}`
  const sshMatch = raw.match(/^git@github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?$/i)
  if (sshMatch) return `${sshMatch[1]}/${sshMatch[2]}`
  const sshProtoMatch = raw.match(/^ssh:\/\/git@github\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i)
  if (sshProtoMatch) return `${sshProtoMatch[1]}/${sshProtoMatch[2]}`
  return null
}

export function parseNextLinkHeader(linkHeader) {
  const raw = String(linkHeader || '')
  if (!raw) return null
  for (const part of raw.split(',')) {
    const match = part.match(/<([^>]+)>\s*;\s*rel\s*=\s*"?next"?/i)
    if (match) return match[1]
  }
  return null
}

export async function fetchPaginatedGitHubJson(
  initialUrl,
  { headers = {}, fetchImpl = globalThis.fetch, maxPages = 20 } = {},
) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch implementation is not available')
  }
  const items = []
  let nextUrl = initialUrl
  let pageCount = 0

  while (nextUrl) {
    if (pageCount >= maxPages) {
      throw new Error(`GitHub API pagination exceeded maxPages (${maxPages}) for ${initialUrl}`)
    }
    pageCount += 1
    const res = await fetchImpl(nextUrl, { headers })
    if (!res.ok) {
      throw new Error(`GitHub API request failed (${nextUrl}): HTTP ${res.status}`)
    }
    const data = await res.json()
    if (!Array.isArray(data)) {
      throw new Error(`Expected array response from GitHub API (${nextUrl})`)
    }
    items.push(...data)
    const linkHeader = typeof res.headers?.get === 'function' ? res.headers.get('link') : res.headers?.link
    nextUrl = parseNextLinkHeader(linkHeader)
  }

  return items
}
