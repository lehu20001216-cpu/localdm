import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  evaluateOverride,
  evaluateReviewSignoff,
  fetchPaginatedGitHubJson,
  lintPrMetadata,
  makeOverrideAuditKey,
  parseGitHubRepoSlug,
  parseNextLinkHeader,
  redactMetadataText,
  sanitizeUnifiedDiff,
  scanForMetadataLeaks,
} from './blind-review-lib.mjs'
import { buildBlindReviewBundle } from './build-blind-review-bundle.mjs'
import { runMergeGate } from './merge-gate.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))

function initTempGitRepo(t, { authorName = 'Alice Dev', authorEmail = 'alice.dev@corp.example' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-blind-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key]
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c', `user.name=${authorName}`,
        '-c', `user.email=${authorEmail}`,
        '-c', 'commit.gpgsign=false',
        '-c', 'core.hooksPath=.unused',
        ...args,
      ],
      { cwd: root, encoding: 'utf8', env },
    ).trim()
  git('init', '-q', '-b', 'main')
  fs.writeFileSync(
    path.join(root, 'sample.js'),
    '// Copyright (c) Example Corp\nexport function computeTotal(items) {\n  return items.length\n}\n',
  )
  git('add', 'sample.js')
  git('commit', '-qm', 'initial commit')
  return { root, git, env }
}

test('build-blind-review-bundle generates deterministic anonymized bundle and preserves code identifiers/hunks', t => {
  const { root, git } = initTempGitRepo(t)
  git('checkout', '-qb', 'stitch/feat-demo-123')
  fs.writeFileSync(
    path.join(root, 'sample.js'),
    '// Copyright (c) Example Corp\nexport function computeTotal(items) {\n  return items.reduce((sum, item) => sum + item.value, 0)\n}\n',
  )
  git('add', 'sample.js')
  git('commit', '-qm', 'feat: sum values\n\nCo-authored-by: Bot Helper <bot@corp.example>')

  const out1 = path.join(root, 'out-1')
  const out2 = path.join(root, 'out-2')
  const opts = {
    repoRoot: root,
    baseRef: 'main',
    headRef: 'HEAD',
    prTitle: 'Update computeTotal by @alice-handle',
    prBody: [
      'Fixes summation logic.',
      'Contact alice.dev@corp.example for details.',
      'Branch: stitch/feat-demo-123 and claude/old-branch',
      'Co-authored-by: Bot Helper <bot@corp.example>',
      '*Automated PR from Stitch Loop*',
    ].join('\n'),
    headBranch: 'stitch/feat-demo-123',
    prAuthor: 'alice-handle',
  }

  const res1 = buildBlindReviewBundle({ ...opts, outDir: out1 })
  const res2 = buildBlindReviewBundle({ ...opts, outDir: out2 })

  assert.equal(res1.manifest.leakCheckPassed, true)
  assert.equal(res1.manifest.fileCount, 1)
  assert.equal(res1.diffPatch, res2.diffPatch, 'diff.patch must be byte-identical across runs')

  // Preserves license header, code identifiers, and unified diff hunk headers
  assert.match(res1.diffPatch, /@@ -1,4 \+1,4 @@/)
  assert.match(res1.diffPatch, /Copyright \(c\) Example Corp/)
  assert.match(res1.diffPatch, /export function computeTotal\(items\)/)

  // Strips all identifying metadata from diff.patch, packet.md, and manifest.json
  const combined = [
    fs.readFileSync(path.join(out1, 'diff.patch'), 'utf8'),
    fs.readFileSync(path.join(out1, 'packet.md'), 'utf8'),
    fs.readFileSync(path.join(out1, 'manifest.json'), 'utf8'),
  ].join('\n')

  for (const forbidden of [
    'Alice Dev',
    'alice.dev@corp.example',
    '@alice-handle',
    'Co-authored-by:',
    'stitch/feat-demo-123',
    'claude/old-branch',
    'Automated PR from Stitch Loop',
  ]) {
    assert.equal(combined.includes(forbidden), false, `Bundle must not contain "${forbidden}"`)
  }
})

test('scanForMetadataLeaks detects leaked identity in packet and unstripped diff headers', () => {
  const packetLeaks = scanForMetadataLeaks(
    'Reviewed by @someone\nEmail: dev@corp.example\nBranch: stitch/abc\n*Automated PR from Stitch Loop*\nCo-authored-by: Bob <bob@corp.example>\n',
    { kind: 'packet', names: ['Alice Dev'], emails: ['dev@corp.example'], handles: ['someone'], headBranch: 'stitch/abc' },
  )
  assert.ok(packetLeaks.length >= 5)

  const diffLeaks = scanForMetadataLeaks(
    'From: Alice Dev <alice@corp.example>\ndiff --git a/foo.js b/foo.js\n@@ -1 +1 @@\n+const x = "alice@corp.example"\n',
    { kind: 'diff', emails: ['alice@corp.example'], headBranch: 'stitch/leak-branch' },
  )
  assert.ok(diffLeaks.some(l => l.rule === 'commit-header'))
  assert.ok(diffLeaks.some(l => l.rule === 'author-email'))

  // sanitizeUnifiedDiff strips mbox preamble while keeping diff hunk intact
  const cleaned = sanitizeUnifiedDiff(
    'From 0000000 Mon Sep 17 00:00:00 2001\nFrom: Alice <alice@corp.example>\nDate: Mon, 1 Jan 2026\n\ndiff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-old\n+new\n',
  )
  assert.doesNotMatch(cleaned, /alice@corp\.example/)
  assert.match(cleaned, /^diff --git a\/a\.js b\/a\.js/)
  assert.match(cleaned, /@@ -1 \+1 @@/)
})

test('prepare-blind-review.mjs --code works without --oracle-dir and preserves --oracle-dir compatibility', t => {
  const { root, git, env } = initTempGitRepo(t)
  git('checkout', '-qb', 'stitch/code-review-test')
  fs.writeFileSync(path.join(root, 'sample.js'), 'export const value = 42\n')
  git('add', 'sample.js')
  git('commit', '-qm', 'update value\n\nCo-authored-by: Helper <helper@corp.example>')

  const prepScript = path.join(here, 'prepare-blind-review.mjs')
  const outDir = path.join(root, 'blind-out')
  const codeRes = spawnSync(
    process.execPath,
    [
      prepScript,
      '--code',
      '--repo-root', root,
      '--base', 'main',
      '--head', 'HEAD',
      '--out-dir', outDir,
      '--request', 'Fix value export (contact alice.dev@corp.example on stitch/code-review-test)',
    ],
    { encoding: 'utf8', env },
  )
  assert.equal(codeRes.status, 0, codeRes.stderr || codeRes.stdout)
  assert.match(codeRes.stdout, /Clean-Room IV&V 代码盲审任务卡/)
  assert.match(codeRes.stdout, /docs\/INVARIANTS\.md/)
  assert.match(codeRes.stdout, /CODING_STANDARDS\.md/)
  assert.doesNotMatch(codeRes.stdout, /Alice Dev|alice\.dev@corp\.example|stitch\/code-review-test|Co-authored-by/)
  assert.ok(fs.existsSync(path.join(outDir, 'diff.patch')))
  assert.ok(fs.existsSync(path.join(outDir, 'packet.md')))

  // Backward compatibility: without --code, --oracle-dir is still required
  const missingOracle = spawnSync(process.execPath, [prepScript], { encoding: 'utf8', env })
  assert.notEqual(missingOracle.status, 0)
  assert.match(`${missingOracle.stdout}\n${missingOracle.stderr}`, /--oracle-dir/)

  // Missing verdict.json in --oracle-dir still exits 2
  const emptyOracleDir = path.join(root, 'empty-oracle')
  fs.mkdirSync(emptyOracleDir)
  const missingVerdict = spawnSync(
    process.execPath,
    [prepScript, '--repo-root', root, '--oracle-dir', emptyOracleDir, '--skip-ssot'],
    { encoding: 'utf8', env },
  )
  assert.equal(missingVerdict.status, 2)
  assert.match(`${missingVerdict.stdout}\n${missingVerdict.stderr}`, /verdict\.json/)
})

test('evaluateOverride, lintPrMetadata, and evaluateReviewSignoff enforce unified blind-review rules', () => {
  // Unified override labels + aliases
  for (const label of ['hotfix', 'emergency-override', 'emergency-hotfix', 'hotfix-override']) {
    const missingReason = evaluateOverride([{ name: label }], '<!-- Override-Reason: <brief> -->\nNo reason here')
    assert.equal(missingReason.hasOverrideLabel, true)
    assert.equal(missingReason.valid, false)

    const valid = evaluateOverride([label], 'Summary\nOverride-Reason: Production P0 crash fix')
    assert.equal(valid.hasOverrideLabel, true)
    assert.equal(valid.valid, true)
    assert.equal(valid.reason, 'Production P0 crash fix')
  }

  assert.equal(
    makeOverrideAuditKey('hotfix', 'abc123', 'P0 fix'),
    makeOverrideAuditKey('HOTFIX', 'abc123', 'P0 fix'),
  )

  // PR metadata lint: clean PR passes
  const cleanLint = lintPrMetadata({
    headBranch: 'feat/neutral-branch',
    title: 'Add blind review helpers',
    body: '## Change Scope\n- Add helpers\n`dev@example.com` inside inline code is ignored',
    commits: [{ sha: '1111111', message: 'feat: add helpers' }],
    labels: [],
  })
  assert.equal(cleanLint.passed, true)

  // PR metadata lint: catches identifying branch, bot footer, @handle, email, Co-Authored-By
  const leakyLint = lintPrMetadata({
    headBranch: 'stitch/feat/leak',
    title: 'Update by @devuser',
    body: 'Reach out to dev@corp.example\n*Automated PR from Stitch Loop*',
    commits: [{ sha: '2222222', message: 'fix: patch\n\nCo-Authored-By: Helper <helper@corp.example>' }],
    labels: [],
  })
  assert.equal(leakyLint.passed, false)
  const rules = new Set(leakyLint.findings.map(f => f.rule))
  assert.ok(rules.has('forbidden-branch-prefix'))
  assert.ok(rules.has('github-handle'))
  assert.ok(rules.has('personal-email'))
  assert.ok(rules.has('bot-footer'))
  assert.ok(rules.has('commit-co-authored-by'))
  assert.ok(rules.has('commit-personal-email'))

  // Emergency override bypasses lint when Override-Reason is present
  const bypassedLint = lintPrMetadata({
    headBranch: 'stitch/hotfix-p0',
    title: 'Urgent fix',
    body: 'Override-Reason: P0 outage mitigation\n*Automated PR from Stitch Loop*',
    labels: ['hotfix-override'],
  })
  assert.equal(bypassedLint.passed, true)
  assert.equal(bypassedLint.bypassed, true)

  // Review sign-off evaluation
  const headSha = 'aaaabbbbccccddddeeeeffff1111222233334444'
  const oldSha = '1111222233334444555566667777888899990000'

  // Self-approval does not count
  const selfApproved = evaluateReviewSignoff({
    prAuthor: 'author1',
    headSha,
    reviews: [{ user: { login: 'author1' }, state: 'APPROVED', commit_id: headSha, submitted_at: '2026-12-01T00:00:00Z' }],
  })
  assert.equal(selfApproved.passed, false)

  // Stale approval on older SHA is invalidated
  const stale = evaluateReviewSignoff({
    prAuthor: 'author1',
    headSha,
    reviews: [{ user: { login: 'reviewer1' }, state: 'APPROVED', commit_id: oldSha, submitted_at: '2026-12-01T00:00:00Z' }],
  })
  assert.equal(stale.passed, false)
  assert.equal(stale.mode, 'stale-approval')

  // Non-author approval on current head SHA passes
  const approved = evaluateReviewSignoff({
    prAuthor: 'author1',
    headSha,
    reviews: [{ user: { login: 'reviewer1' }, state: 'APPROVED', commit_id: headSha, submitted_at: '2026-12-01T00:00:00Z' }],
  })
  assert.equal(approved.passed, true)
  assert.equal(approved.mode, 'approved')

  // Subsequent CHANGES_REQUESTED revokes approval
  const revoked = evaluateReviewSignoff({
    prAuthor: 'author1',
    headSha,
    reviews: [
      { user: { login: 'reviewer1' }, state: 'APPROVED', commit_id: headSha, submitted_at: '2026-12-01T00:00:00Z' },
      { user: { login: 'reviewer1' }, state: 'CHANGES_REQUESTED', commit_id: headSha, submitted_at: '2026-12-01T01:00:00Z' },
    ],
  })
  assert.equal(revoked.passed, false)
  assert.equal(revoked.mode, 'changes-requested')

  // Emergency override with reason passes sign-off
  const overridePass = evaluateReviewSignoff({
    prAuthor: 'author1',
    headSha,
    reviews: [],
    labels: ['emergency-override'],
    body: 'Override-Reason: Restore production service',
  })
  assert.equal(overridePass.passed, true)
  assert.equal(overridePass.mode, 'override')

  // parseGitHubRepoSlug handles HTTPS and SSH
  assert.equal(parseGitHubRepoSlug('https://github.com/lehu20001216-cpu/localdm.git'), 'lehu20001216-cpu/localdm')
  assert.equal(parseGitHubRepoSlug('git@github.com:lehu20001216-cpu/localdm.git'), 'lehu20001216-cpu/localdm')
  assert.equal(parseGitHubRepoSlug('https://example.com/other/repo.git'), null)
})

test('merge-gate enforces review-signoff and --hotfix-override never skips merge-tree or retired-shells', t => {
  const { root, git } = initTempGitRepo(t)
  git('checkout', '-qb', 'feat/good-change')
  fs.writeFileSync(path.join(root, 'feature.txt'), 'ok\n')
  git('add', 'feature.txt')
  git('commit', '-qm', 'add feature')
  const headSha = git('rev-parse', 'HEAD')

  // 1) Requiring review-signoff without approval fails
  const missingSignoff = runMergeGate(root, {
    base: 'main',
    branch: 'feat/good-change',
    skipSsot: true,
    requireReviewSignoff: true,
  })
  assert.equal(missingSignoff.passed, false)
  assert.ok(missingSignoff.checks.some(c => c.id === 'review-signoff' && !c.passed))

  // 2) Valid non-author approval on headSha passes
  const approvedGate = runMergeGate(root, {
    base: 'main',
    branch: 'feat/good-change',
    skipSsot: true,
    reviewSignoff: {
      prAuthor: 'author1',
      headSha,
      reviews: [{ user: { login: 'reviewer1' }, state: 'APPROVED', commit_id: headSha, submitted_at: '2026-12-01T00:00:00Z' }],
    },
  })
  assert.equal(approvedGate.passed, true)
  assert.ok(approvedGate.checks.some(c => c.id === 'review-signoff' && c.passed))

  // 3) --hotfix-override records override metadata while running merge-tree and retired-shells
  const hotfixPass = runMergeGate(root, {
    base: 'main',
    branch: 'feat/good-change',
    skipSsot: true,
    hotfixOverride: true,
    overrideReason: 'Urgent P0 fix',
    overrideActor: 'maintainer1',
  })
  assert.equal(hotfixPass.passed, true)
  assert.equal(hotfixPass.hotfixOverride.enabled, true)
  assert.equal(hotfixPass.hotfixOverride.reason, 'Urgent P0 fix')
  assert.ok(hotfixPass.checks.some(c => c.id === 'merge-tree' && c.passed))
  assert.ok(hotfixPass.checks.some(c => c.id === 'retired-shells' && c.passed))

  // 4) --hotfix-override MUST still fail when retired shell v2-stage.css is reintroduced
  git('checkout', '-q', 'main')
  git('checkout', '-qb', 'feat/hotfix-bad-shell')
  fs.mkdirSync(path.join(root, 'apps/pc-ui/src/styles'), { recursive: true })
  fs.writeFileSync(path.join(root, 'apps/pc-ui/src/styles/v2-stage.css'), '.bad{}\n')
  git('add', 'apps/pc-ui/src/styles/v2-stage.css')
  git('commit', '-qm', 'reintroduce retired shell')
  const hotfixRetiredFail = runMergeGate(root, {
    base: 'main',
    branch: 'feat/hotfix-bad-shell',
    skipSsot: true,
    hotfixOverride: true,
    overrideReason: 'Urgent P0 fix',
  })
  assert.equal(hotfixRetiredFail.passed, false)
  assert.ok(hotfixRetiredFail.checks.some(c => c.id === 'retired-shells' && !c.passed))

  // 5) --hotfix-override MUST still fail on merge-tree conflict
  git('checkout', '-q', 'main')
  fs.writeFileSync(path.join(root, 'sample.js'), 'main conflict line\n')
  git('add', 'sample.js')
  git('commit', '-qm', 'main conflict')
  git('checkout', '-qb', 'feat/hotfix-conflict', 'HEAD~1')
  fs.writeFileSync(path.join(root, 'sample.js'), 'branch conflict line\n')
  git('add', 'sample.js')
  git('commit', '-qm', 'branch conflict')
  const hotfixConflictFail = runMergeGate(root, {
    base: 'main',
    branch: 'feat/hotfix-conflict',
    skipSsot: true,
    hotfixOverride: true,
    overrideReason: 'Urgent P0 fix',
  })
  assert.equal(hotfixConflictFail.passed, false)
  assert.ok(hotfixConflictFail.checks.some(c => c.id === 'merge-tree' && !c.passed))
})

test('markdown-linked Stitch Loop footer is caught by lint, stripped by redaction/bundle, and detected by leak scanner', t => {
  const linkedFooter =
    '*Automated PR from [Stitch Loop](https://stitch.google.com/loop/c8addacb-b24b-46bd-849b-72a283bbfdec/insights/1188562a-a92e-4a92-8d12-d49981c83a0d?utm_source=github_pr&utm_medium=referral).*'

  // 1) lintPrMetadata catches markdown-linked bot footer
  const lint = lintPrMetadata({
    headBranch: 'feat/neutral-name',
    title: 'Neutral title',
    body: `## Change Scope\n- Clean change\n\n---\n${linkedFooter}`,
    commits: [{ sha: 'abcdef1', message: 'feat: clean change' }],
    labels: [],
  })
  assert.equal(lint.passed, false)
  assert.ok(lint.findings.some(f => f.field === 'pr.body' && f.rule === 'bot-footer'))

  // 2) redactMetadataText strips attribution and URL completely
  const redacted = redactMetadataText(`Summary line.\n\n---\n${linkedFooter}`)
  assert.equal(redacted.includes('Automated PR from'), false)
  assert.equal(redacted.includes('Stitch Loop'), false)
  assert.equal(redacted.includes('stitch.google.com'), false)

  // 3) scanForMetadataLeaks detects markdown-linked bot footer in packet
  const leaks = scanForMetadataLeaks(`Summary\n${linkedFooter}\n`, { kind: 'packet' })
  assert.ok(leaks.some(l => l.rule === 'bot-footer'))

  // 4) buildBlindReviewBundle strips markdown-linked footer + URL from packet.md and passes leak check
  const { root, git } = initTempGitRepo(t)
  git('checkout', '-qb', 'feat/footer-regression')
  fs.writeFileSync(path.join(root, 'sample.js'), 'export const ok = true\n')
  git('add', 'sample.js')
  git('commit', '-qm', 'feat: test footer redaction')

  const outDir = path.join(root, 'bundle-out')
  const res = buildBlindReviewBundle({
    repoRoot: root,
    baseRef: 'main',
    headRef: 'HEAD',
    outDir,
    prTitle: 'Test footer redaction',
    prBody: `Neutral description.\n\n---\n${linkedFooter}`,
    headBranch: 'feat/footer-regression',
    prAuthor: 'bot-user',
  })
  assert.equal(res.manifest.leakCheckPassed, true)
  const packetText = fs.readFileSync(path.join(outDir, 'packet.md'), 'utf8')
  assert.equal(packetText.includes('Stitch Loop'), false)
  assert.equal(packetText.includes('stitch.google.com'), false)
})

test('evaluateReviewSignoff fails closed on empty headSha and tie-breaks identical timestamps by review id', () => {
  const headSha = 'aaaabbbbccccddddeeeeffff1111222233334444'

  // Empty or missing headSha must fail closed even with a non-author APPROVED review
  for (const badSha of ['', '   ', undefined, null]) {
    const res = evaluateReviewSignoff({
      prAuthor: 'author1',
      headSha: badSha,
      reviews: [{ id: 1, user: { login: 'reviewer1' }, state: 'APPROVED', commit_id: headSha, submitted_at: '2026-12-01T00:00:00Z' }],
    })
    assert.equal(res.passed, false)
    assert.equal(res.mode, 'missing-head-sha')
  }

  // Deterministic tie-breaker by numeric id when submitted_at timestamps are equal
  const sameTs = '2026-12-01T12:00:00Z'
  const revokedSameTs = evaluateReviewSignoff({
    prAuthor: 'author1',
    headSha,
    reviews: [
      { id: 202, user: { login: 'reviewer1' }, state: 'CHANGES_REQUESTED', commit_id: headSha, submitted_at: sameTs },
      { id: 101, user: { login: 'reviewer1' }, state: 'APPROVED', commit_id: headSha, submitted_at: sameTs },
    ],
  })
  assert.equal(revokedSameTs.passed, false)
  assert.equal(revokedSameTs.mode, 'changes-requested')

  const reapprovedSameTs = evaluateReviewSignoff({
    prAuthor: 'author1',
    headSha,
    reviews: [
      { id: 303, user: { login: 'reviewer1' }, state: 'APPROVED', commit_id: headSha, submitted_at: sameTs },
      { id: 202, user: { login: 'reviewer1' }, state: 'CHANGES_REQUESTED', commit_id: headSha, submitted_at: sameTs },
    ],
  })
  assert.equal(reapprovedSameTs.passed, true)
  assert.equal(reapprovedSameTs.mode, 'approved')
})

test('merge-gate rejects reviewSignoff headSha mismatch and requires non-empty overrideReason on --hotfix-override', t => {
  const { root, git, env } = initTempGitRepo(t)
  git('checkout', '-qb', 'feat/sha-mismatch-test')
  fs.writeFileSync(path.join(root, 'a.txt'), 'v1\n')
  git('add', 'a.txt')
  git('commit', '-qm', 'v1')
  const approvedOldSha = git('rev-parse', 'HEAD')

  fs.writeFileSync(path.join(root, 'a.txt'), 'v2\n')
  git('add', 'a.txt')
  git('commit', '-qm', 'v2 unapproved commit')

  // Passing an older approved headSha in reviewSignoff MUST fail against newer local branchSha
  const mismatch = runMergeGate(root, {
    base: 'main',
    branch: 'feat/sha-mismatch-test',
    skipSsot: true,
    reviewSignoff: {
      prAuthor: 'author1',
      headSha: approvedOldSha,
      reviews: [
        { id: 1, user: { login: 'reviewer1' }, state: 'APPROVED', commit_id: approvedOldSha, submitted_at: '2026-12-01T00:00:00Z' },
      ],
    },
  })
  assert.equal(mismatch.passed, false)
  assert.ok(mismatch.checks.some(c => c.id === 'review-signoff' && !c.passed && c.mode === 'sha-mismatch'))

  // Programmatic hotfixOverride without overrideReason fails closed
  const emptyReason = runMergeGate(root, {
    base: 'main',
    branch: 'feat/sha-mismatch-test',
    skipSsot: true,
    hotfixOverride: true,
    overrideReason: '   ',
  })
  assert.equal(emptyReason.passed, false)
  assert.ok(emptyReason.checks.some(c => c.id === 'review-signoff' && !c.passed && c.mode === 'override-invalid'))

  // CLI --hotfix-override without --override-reason fails closed (against isolated temp repo)
  const mergeGateScript = path.join(here, 'merge-gate.mjs')
  const cliRes = spawnSync(
    process.execPath,
    [mergeGateScript, '--repo-root', root, '--branch', 'HEAD', '--base', 'main', '--skip-ssot', '--hotfix-override', '--json'],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.equal(cliRes.status, 1)
  const parsed = JSON.parse(cliRes.stdout)
  assert.equal(parsed.passed, false)
  assert.ok(parsed.checks.some(c => c.id === 'review-signoff' && !c.passed && c.mode === 'override-invalid'))
})

test('fetchPaginatedGitHubJson traverses multi-page Link headers and enforces maxPages guard', async () => {
  assert.equal(
    parseNextLinkHeader('<https://api.github.com/items?page=2>; rel="next", <https://api.github.com/items?page=5>; rel="last"'),
    'https://api.github.com/items?page=2',
  )
  assert.equal(parseNextLinkHeader('<https://api.github.com/items?page=1>; rel="prev"'), null)

  const pages = new Map([
    [
      'https://api.github.com/repos/o/r/pulls/1/reviews?per_page=100',
      {
        ok: true,
        status: 200,
        headers: new Headers({
          link: '<https://api.github.com/repos/o/r/pulls/1/reviews?per_page=100&page=2>; rel="next"',
        }),
        json: async () => [{ id: 1, user: { login: 'rev1' }, state: 'APPROVED', commit_id: 'sha1', submitted_at: '2026-12-01T00:00:00Z' }],
      },
    ],
    [
      'https://api.github.com/repos/o/r/pulls/1/reviews?per_page=100&page=2',
      {
        ok: true,
        status: 200,
        headers: new Headers({
          link: '<https://api.github.com/repos/o/r/pulls/1/reviews?per_page=100&page=3>; rel="next"',
        }),
        json: async () => [{ id: 2, user: { login: 'rev2' }, state: 'COMMENTED', commit_id: 'sha1', submitted_at: '2026-12-01T01:00:00Z' }],
      },
    ],
    [
      'https://api.github.com/repos/o/r/pulls/1/reviews?per_page=100&page=3',
      {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => [{ id: 3, user: { login: 'rev1' }, state: 'CHANGES_REQUESTED', commit_id: 'sha1', submitted_at: '2026-12-01T02:00:00Z' }],
      },
    ],
  ])

  const visited = []
  const mockFetch = async url => {
    visited.push(url)
    return pages.get(url) || { ok: false, status: 404, headers: new Headers(), json: async () => ({}) }
  }

  const allReviews = await fetchPaginatedGitHubJson(
    'https://api.github.com/repos/o/r/pulls/1/reviews?per_page=100',
    { fetchImpl: mockFetch },
  )
  assert.equal(visited.length, 3)
  assert.equal(allReviews.length, 3)

  // Page 3 revocation overrides page 1 approval
  const verdict = evaluateReviewSignoff({ prAuthor: 'author1', headSha: 'sha1', reviews: allReviews })
  assert.equal(verdict.passed, false)
  assert.equal(verdict.mode, 'changes-requested')

  // maxPages guard prevents runaway loops
  await assert.rejects(
    () =>
      fetchPaginatedGitHubJson('https://api.github.com/repos/o/r/pulls/1/reviews?per_page=100', {
        fetchImpl: mockFetch,
        maxPages: 2,
      }),
    /maxPages/,
  )

  // Non-2xx response rejects
  await assert.rejects(
    () =>
      fetchPaginatedGitHubJson('https://api.github.com/repos/o/r/pulls/999/reviews?per_page=100', {
        fetchImpl: mockFetch,
      }),
    /HTTP 404/,
  )
})

test('prepare-blind-review.mjs --code does not write diff.patch when leak scan fails', t => {
  const { root, git, env } = initTempGitRepo(t)
  git('checkout', '-qb', 'feat/leak-before-write')
  // Embed the commit author's email inside the diff content so diff leak scan fails
  fs.writeFileSync(path.join(root, 'sample.js'), 'export const contact = "alice.dev@corp.example"\n')
  git('add', 'sample.js')
  git('commit', '-qm', 'add leaked email')

  const prepScript = path.join(here, 'prepare-blind-review.mjs')
  const outDir = path.join(root, 'leak-out')
  const res = spawnSync(
    process.execPath,
    [prepScript, '--code', '--repo-root', root, '--base', 'main', '--head', 'HEAD', '--out-dir', outDir],
    { encoding: 'utf8', env },
  )
  assert.equal(res.status, 1)
  assert.equal(fs.existsSync(path.join(outDir, 'diff.patch')), false, 'diff.patch must not be written when leak scan fails')
  assert.equal(fs.existsSync(path.join(outDir, 'packet.md')), false, 'packet.md must not be written when leak scan fails')
})
