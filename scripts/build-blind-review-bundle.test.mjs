import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  buildBlindReviewBundle,
  scanForMetadataLeaks,
  stripIdentifyingMetadata,
} from './build-blind-review-bundle.mjs'

function initTempRepo(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'localdm-blind-bundle-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (/^GIT_/i.test(key)) delete env[key]
  }
  const git = (args, extraConfig = []) =>
    execFileSync(
      'git',
      [
        '-c', 'commit.gpgsign=false',
        '-c', 'core.hooksPath=.unused',
        ...extraConfig,
        ...args,
      ],
      { cwd: root, encoding: 'utf8', env },
    ).trim()

  git(['init', '-q', '-b', 'main'])
  fs.writeFileSync(path.join(root, 'README.md'), '# Base Repo\n', 'utf8')
  git(['add', 'README.md'])
  git(
    ['commit', '-qm', 'initial commit'],
    ['-c', 'user.name=Base Owner', '-c', 'user.email=base-owner@example.org'],
  )
  const baseSha = git(['rev-parse', 'HEAD'])
  return { root, git, baseSha }
}

test('buildBlindReviewBundle produces deterministic byte-identical outputs and strips identifying metadata', t => {
  const { root, git, baseSha } = initTempRepo(t)

  git(['checkout', '-qb', 'stitch/secret-agent-feature-123'])
  fs.mkdirSync(path.join(root, 'apps', 'pc-ui', 'src'), { recursive: true })
  fs.writeFileSync(
    path.join(root, 'apps', 'pc-ui', 'src', 'feature.ts'),
    [
      "import * as Dialog from '@radix-ui/react-dialog'",
      'export function renderFeature(): string {',
      "  return typeof Dialog === 'object' ? 'ok' : 'none'",
      '}',
      '',
    ].join('\n'),
    'utf8',
  )
  git(['add', 'apps/pc-ui/src/feature.ts'])
  git(
    [
      'commit',
      '-qm',
      [
        'feat: add dialog helper by @alice-dev',
        '',
        'Co-authored-by: Bob Helper <bob.personal@company.io>',
        '*Automated PR from Stitch Loop*',
      ].join('\n'),
    ],
    ['-c', 'user.name=Alice Realname', '-c', 'user.email=alice.personal@company.io'],
  )
  const headSha = git(['rev-parse', 'HEAD'])

  const outDir1 = fs.mkdtempSync(path.join(os.tmpdir(), 'localdm-bundle-out1-'))
  const outDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'localdm-bundle-out2-'))
  t.after(() => {
    fs.rmSync(outDir1, { recursive: true, force: true })
    fs.rmSync(outDir2, { recursive: true, force: true })
  })

  const opts = {
    repoRoot: root,
    base: baseSha,
    head: headSha,
    prTitle: 'feat: dialog helper by Alice Realname (@alice-dev) from stitch/secret-agent-feature-123 *Automated PR from Stitch Loop*',
    headBranch: 'stitch/secret-agent-feature-123',
    extraHandles: ['alice-dev'],
  }

  buildBlindReviewBundle({ ...opts, outDir: outDir1 })
  buildBlindReviewBundle({ ...opts, outDir: outDir2 })

  const diff1 = fs.readFileSync(path.join(outDir1, 'diff.patch'), 'utf8')
  const diff2 = fs.readFileSync(path.join(outDir2, 'diff.patch'), 'utf8')
  const packet1 = fs.readFileSync(path.join(outDir1, 'packet.md'), 'utf8')
  const packet2 = fs.readFileSync(path.join(outDir2, 'packet.md'), 'utf8')
  const manifest1 = JSON.parse(fs.readFileSync(path.join(outDir1, 'manifest.json'), 'utf8'))

  // Determinism
  assert.equal(diff1, diff2, 'diff.patch must be byte-identical across runs')
  assert.equal(packet1, packet2, 'packet.md must be byte-identical across runs')

  // Scoped npm package identifier in diff is preserved untouched
  assert.match(diff1, /@radix-ui\/react-dialog/)

  // Manifest assertions
  assert.equal(manifest1.baseSha, baseSha)
  assert.equal(manifest1.headSha, headSha)
  assert.equal(manifest1.fileCount, 1)
  assert.equal(manifest1.leakCheck.passed, true)
  assert.deepEqual(manifest1.testScope, ['pc-ui'])

  // Zero identifying metadata in any generated file
  const combined = `${diff1}\n${packet1}\n${JSON.stringify(manifest1)}`
  for (const forbidden of [
    'Alice Realname',
    'alice.personal@company.io',
    'bob.personal@company.io',
    'Bob Helper',
    '@alice-dev',
    'Co-authored-by',
    'stitch/secret-agent-feature-123',
    'Automated PR from Stitch Loop',
  ]) {
    assert.equal(
      combined.toLowerCase().includes(forbidden.toLowerCase()),
      false,
      `Generated bundle must not contain "${forbidden}"`,
    )
  }
})

test('stripIdentifyingMetadata removes bot footers, trailers, emails, handles, and agent branch prefixes', () => {
  const input = [
    'Fix layout by @contributor-x (dev.person@gmail.com)',
    'Branch: claude/fix-bug-99 and stitch/my-run',
    'Co-authored-by: Second Dev <second@domain.com>',
    'Signed-off-by: First Dev <first@domain.com>',
    '*Automated PR from Stitch Loop*',
    'Keep scoped package @types/node intact',
  ].join('\n')

  const stripped = stripIdentifyingMetadata(input, {
    authorNames: ['First Dev'],
    emails: ['dev.person@gmail.com'],
    handles: ['contributor-x'],
    branchNames: ['claude/fix-bug-99'],
  })

  assert.equal(stripped.includes('@contributor-x'), false)
  assert.equal(stripped.includes('dev.person@gmail.com'), false)
  assert.equal(stripped.includes('claude/fix-bug-99'), false)
  assert.equal(stripped.includes('stitch/my-run'), false)
  assert.equal(stripped.includes('Co-authored-by'), false)
  assert.equal(stripped.includes('Signed-off-by'), false)
  assert.equal(stripped.includes('Automated PR from Stitch Loop'), false)
  assert.equal(stripped.includes('@types/node'), true, 'Scoped npm packages should not be mangled')
})

test('scanForMetadataLeaks flags leaked emails, handles, branch prefixes, trailers, and bot footers', () => {
  const leakyPacket = [
    '# Packet',
    'Author: Jane Doe <jane@personal.org>',
    'Reviewed by @reviewer1',
    'Source: stitch/agent-branch',
    'Co-authored-by: Partner <partner@personal.org>',
    '*Automated PR from Stitch Loop*',
  ].join('\n')

  const result = scanForMetadataLeaks(
    { packetMd: leakyPacket, diffPatch: '' },
    {
      authorNames: ['Jane Doe'],
      emails: ['jane@personal.org'],
      handles: ['reviewer1'],
      branchNames: ['stitch/agent-branch'],
    },
  )

  assert.equal(result.ok, false)
  const kinds = new Set(result.findings.map(f => f.kind))
  assert.ok(kinds.has('bot-footer'))
  assert.ok(kinds.has('co-authored-by'))
  assert.ok(kinds.has('email'))
  assert.ok(kinds.has('github-handle'))
  assert.ok(kinds.has('agent-branch'))
  assert.ok(kinds.has('author-name'))
})

test('buildBlindReviewBundle rejects diff containing commit author email or raw bot footer', t => {
  const { root, git, baseSha } = initTempRepo(t)

  git(['checkout', '-qb', 'feat/leaky-doc'])
  fs.writeFileSync(
    path.join(root, 'NOTES.md'),
    'Contact me at leaky.author@private.dev\n*Automated PR from Stitch Loop*\n',
    'utf8',
  )
  git(['add', 'NOTES.md'])
  git(
    ['commit', '-qm', 'docs: add notes'],
    ['-c', 'user.name=Leaky Author', '-c', 'user.email=leaky.author@private.dev'],
  )
  const headSha = git(['rev-parse', 'HEAD'])

  assert.throws(
    () => buildBlindReviewBundle({ repoRoot: root, base: baseSha, head: headSha }),
    /Metadata leak scanner failed/,
  )
})

test('stripIdentifyingMetadata and scanForMetadataLeaks handle non-ASCII/Chinese author names and unprefixed handles', () => {
  const input = '修复由张三提交的布局问题，参考 José García 和 dev-handle-99 的建议'
  const stripped = stripIdentifyingMetadata(input, {
    authorNames: ['张三', 'José García'],
    handles: ['dev-handle-99'],
  })

  assert.equal(stripped.includes('张三'), false, 'Chinese author name should be stripped')
  assert.equal(stripped.includes('José García'), false, 'Accented Latin author name should be stripped')
  assert.equal(stripped.includes('dev-handle-99'), false, 'Unprefixed handle should be stripped')

  const leak = scanForMetadataLeaks(
    { packetMd: '本次修改由张三完成，复核人 José García', diffPatch: '' },
    { authorNames: ['张三', 'José García'] },
  )
  assert.equal(leak.ok, false)
  assert.equal(leak.findings.filter(f => f.kind === 'author-name').length, 2)
})

// Windows 文件系统不分大小写，A.txt 与 a.txt 无法并存，这条只在 Linux CI 上跑
test('buildBlindReviewBundle sorts files by deterministic code-point order and CLI scrubs PR_AUTHOR_LOGIN', { skip: process.platform === 'win32' && '大小写不敏感的文件系统' }, t => {
  const { root, git, baseSha } = initTempRepo(t)

  git(['checkout', '-qb', 'feat/sort-and-cli'])
  fs.writeFileSync(path.join(root, 'b.txt'), 'b\n', 'utf8')
  fs.writeFileSync(path.join(root, 'A.txt'), 'A\n', 'utf8')
  fs.writeFileSync(path.join(root, 'a.txt'), 'a\n', 'utf8')
  git(['add', 'b.txt', 'A.txt', 'a.txt'])
  git(
    ['commit', '-qm', 'chore: add files'],
    ['-c', 'user.name=李明', '-c', 'user.email=liming@example.org'],
  )
  const headSha = git(['rev-parse', 'HEAD'])

  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'localdm-bundle-cli-'))
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }))

  const scriptPath = path.resolve(import.meta.dirname, 'build-blind-review-bundle.mjs')
  const stdout = execFileSync(
    process.execPath,
    [scriptPath, '--repo', root, '--base', baseSha, '--head', headSha, '--out-dir', outDir, '--json'],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        PR_TITLE: 'chore: update by unprefixed-login and 李明',
        PR_AUTHOR_LOGIN: 'unprefixed-login',
      },
    },
  )

  const manifest = JSON.parse(stdout)
  assert.deepEqual(
    manifest.files.map(f => f.path),
    ['A.txt', 'a.txt', 'b.txt'],
    'Files must be sorted in deterministic code-point order (uppercase before lowercase)',
  )
  const packet = fs.readFileSync(path.join(outDir, 'packet.md'), 'utf8')
  assert.equal(packet.includes('unprefixed-login'), false, 'CLI must scrub PR_AUTHOR_LOGIN from packet')
  assert.equal(packet.includes('李明'), false, 'CLI must scrub Chinese commit author name from packet')
})