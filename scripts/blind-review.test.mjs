import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildVersionedEvidenceFilename,
  getGitProvenance,
  stampPngProvenance,
  writeProvenanceManifest,
} from './provenance.mjs'
import { prepareBlindReview, prepareBlindCodeReview, anonymizeCodeDiff, scanBlindCodeReviewLeaks } from './prepare-blind-review.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const pcRequire = createRequire(path.join(here, '../apps/pc-ui/package.json'))
const { PNG } = pcRequire('pngjs')
const MINIMAL_PNG = PNG.sync.write(new PNG({ width: 2, height: 2 }))
const VALID_EVIDENCE_PNG = PNG.sync.write(new PNG({ width: 320, height: 240 }))

const CLEAN_BOOK_SOURCE = {
  title: '雾海庄园实本测试卷',
  packageHash: 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
  sourceType: 'real-book',
}

function initTempRepo(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-blind-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key]
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=.unused', ...args],
      { cwd: root, encoding: 'utf8', env },
    ).trim()
  git('init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(root, 'README.md'), 'base\n')
  git('add', 'README.md')
  git('commit', '-qm', 'init')
  return { root, git, env }
}

function writeOracleBundle(root, oracleDir, overrides = {}) {
  fs.mkdirSync(oracleDir, { recursive: true })
  const headProv = getGitProvenance(root)
  const mode = overrides.mode ?? 'real-books'
  const bookSource = overrides.bookSource === undefined ? CLEAN_BOOK_SOURCE : overrides.bookSource
  const prov = {
    ...headProv,
    tool: `verify-design-oracle:${mode}`,
    mode,
    ...(bookSource ? { bookSource } : {}),
    ...(overrides.provenance || {}),
  }
  const pngName = overrides.pngName || buildVersionedEvidenceFilename('pc-library-pair.png', headProv)
  const pngBuf = overrides.skipWatermark
    ? VALID_EVIDENCE_PNG
    : stampPngProvenance(VALID_EVIDENCE_PNG, overrides.pngProvenance || prov)
  fs.writeFileSync(path.join(oracleDir, pngName), pngBuf)

  const verdict = {
    mode,
    realBook: bookSource,
    provenance: prov,
    activeWaivers: [],
    results: overrides.results || [
      {
        pageId: 'pc/library',
        scene: 'library',
        pairFile: pngName,
        passed: true,
        syntheticViolations: [],
        fallbackViolations: [],
      },
    ],
    ...(overrides.verdictExtra || {}),
  }
  fs.writeFileSync(path.join(oracleDir, 'verdict.json'), JSON.stringify(verdict, null, 2))
  writeProvenanceManifest(oracleDir, prov, [pngName])
  return { prov, pngName }
}

test('prepare-blind-review 放行实本带水印印样，拒绝 synthetic/缺水印/黑名单/占位回退', t => {
  const { root, git, env } = initTempRepo(t)
  const scriptsDir = path.join(root, 'scripts')
  fs.mkdirSync(scriptsDir, { recursive: true })
  for (const name of ['prepare-blind-review.mjs', 'provenance.mjs', 'real-book-guard.mjs']) {
    fs.copyFileSync(path.join(here, name), path.join(scriptsDir, name))
  }
  git('add', 'scripts')
  git('commit', '-qm', 'add blind-review scripts')

  const scratchRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-blind-out-'))
  t.after(() => fs.rmSync(scratchRoot, { recursive: true, force: true }))

  // 1) 合法实本包 -> 通过并产出盲审任务卡
  const okDir = path.join(scratchRoot, 'oracle-ok')
  writeOracleBundle(root, okDir)
  const okRes = prepareBlindReview(root, { oracleDir: okDir, skipSsot: true, requireVersionedNames: true })
  assert.match(okRes.packet, /Clean-Room IV&V 独立盲审任务卡/)
  assert.match(okRes.packet, /雾海庄园实本测试卷/)

  // CLI 同样返回 0
  const cliOk = spawnSync(
    process.execPath,
    [path.join(scriptsDir, 'prepare-blind-review.mjs'), '--oracle-dir', okDir, '--skip-ssot', '--require-versioned-names'],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.equal(cliOk.status, 0, cliOk.stderr)
  assert.match(cliOk.stdout, /雾海庄园实本测试卷/)

  // 2) synthetic 模式 -> 拒收并非 0 退出
  const synthDir = path.join(scratchRoot, 'oracle-synth')
  writeOracleBundle(root, synthDir, { mode: 'synthetic' })
  assert.throws(() => prepareBlindReview(root, { oracleDir: synthDir, skipSsot: true }), /synthetic/)
  const cliSynth = spawnSync(
    process.execPath,
    [path.join(scriptsDir, 'prepare-blind-review.mjs'), '--oracle-dir', synthDir, '--skip-ssot'],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.notEqual(cliSynth.status, 0)
  assert.equal(cliSynth.stdout.trim(), '')

  // 3) 缺少 PNG 水印 -> 拒收
  const noMarkDir = path.join(scratchRoot, 'oracle-nomark')
  writeOracleBundle(root, noMarkDir, { skipWatermark: true })
  assert.throws(() => prepareBlindReview(root, { oracleDir: noMarkDir, skipSsot: true }), /缺少有效的 git HEAD/)

  // 4) 命中合成角色名（矢泽理惠 / 神谷修）-> 拒收
  const fakeCharDir = path.join(scratchRoot, 'oracle-fake-char')
  writeOracleBundle(root, fakeCharDir, {
    verdictExtra: { notes: '角色：矢泽理惠、神谷修' },
  })
  assert.throws(() => prepareBlindReview(root, { oracleDir: fakeCharDir, skipSsot: true }), /矢泽理惠|神谷修/)

  // 5) 命中纯色块 / 字母圆圈占位回退 -> 拒收
  const fallbackDir = path.join(scratchRoot, 'oracle-fallback')
  writeOracleBundle(root, fallbackDir, {
    results: [
      {
        pageId: 'pc/detail',
        scene: 'detail',
        passed: false,
        syntheticViolations: [],
        fallbackViolations: [{ ruleId: 'real-book-placeholder-dom', detail: '检出字母圆圈占位头像（.av-fallback）' }],
      },
    ],
  })
  assert.throws(() => prepareBlindReview(root, { oracleDir: fallbackDir, skipSsot: true }), /av-fallback|字母圆圈|占位/)

  // 6) 默认 CLI / API 拒绝无版本号 PNG 文件名（requireVersionedNames 默认开启）
  const unverDir = path.join(scratchRoot, 'oracle-unversioned')
  writeOracleBundle(root, unverDir, { pngName: 'pc-library-pair.png' })
  assert.throws(() => prepareBlindReview(root, { oracleDir: unverDir, skipSsot: true }), /缺少当前提交版本号/)
  const cliUnver = spawnSync(
    process.execPath,
    [path.join(scriptsDir, 'prepare-blind-review.mjs'), '--oracle-dir', unverDir, '--skip-ssot'],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.notEqual(cliUnver.status, 0)
  assert.equal(cliUnver.stdout.trim(), '')

  // 7) 推进 HEAD 后，过期旧图被拒收
  fs.writeFileSync(path.join(root, 'README.md'), 'updated\n')
  git('add', 'README.md')
  git('commit', '-qm', 'advance head')
  assert.throws(() => prepareBlindReview(root, { oracleDir: okDir, skipSsot: true }), /疑似旧图误导/)
})

test('verify-design-oracle --live 零静默回退：缺 --books-root、指向合成夹具或缺少素材时立即非 0 退出', t => {
  const { root, env } = initTempRepo(t)
  const scriptsDir = path.join(root, 'scripts')
  fs.mkdirSync(scriptsDir, { recursive: true })
  for (const name of ['verify-design-oracle.mjs', 'design-parity.mjs', 'design-evidence.mjs', 'design-webview.mjs', 'provenance.mjs', 'real-book-guard.mjs']) {
    fs.copyFileSync(path.join(here, name), path.join(scriptsDir, name))
  }
  fs.mkdirSync(path.join(root, 'apps/pc-ui/dist'), { recursive: true })
  fs.writeFileSync(path.join(root, 'apps/pc-ui/dist/index.html'), '<!doctype html>\n')
  fs.copyFileSync(path.join(here, '../apps/pc-ui/package.json'), path.join(root, 'apps/pc-ui/package.json'))
  fs.symlinkSync(path.join(here, '../node_modules'), path.join(root, 'node_modules'), 'junction')
  fs.symlinkSync(path.join(here, '../apps/pc-ui/node_modules'), path.join(root, 'apps/pc-ui/node_modules'), 'junction')

  const runOracle = (...args) => spawnSync(
    process.execPath,
    [path.join(scriptsDir, 'verify-design-oracle.mjs'), ...args],
    { cwd: root, encoding: 'utf8', env },
  )

  // 1) 未传 --books-root -> 必须立即非 0 退出（禁止静默回退 synthetic）
  const noBooks = runOracle('--live', '--skip-ssot')
  assert.notEqual(noBooks.status, 0)
  assert.match(`${noBooks.stdout}\n${noBooks.stderr}`, /缺少真实剧本包目录|禁止静默回退/)

  // 2) 平板 --rn-only 未传 --books-root -> 同样必须非 0 退出
  const rnNoBooks = runOracle('--live', '--rn-only', '--rn-web-dir', path.join(root, 'rn-web'), '--skip-ssot')
  assert.notEqual(rnNoBooks.status, 0)
  assert.match(`${rnNoBooks.stdout}\n${rnNoBooks.stderr}`, /缺少真实剧本包目录|禁止静默回退/)

  // 3) --books-root 指向 fixtures/synthetic -> 拒绝
  const synthDir = path.join(root, 'fixtures', 'synthetic')
  fs.mkdirSync(path.join(synthDir, 'packages'), { recursive: true })
  const synthRun = runOracle('--live', '--books-root', synthDir, '--skip-ssot')
  assert.notEqual(synthRun.status, 0)
  assert.match(`${synthRun.stdout}\n${synthRun.stderr}`, /合成夹具目录/)

  // 4) --books-root 存在但缺少 assets/public-covers -> 拒绝（禁止降级纯色块/字母圆圈）
  const missingAssetsDir = path.join(root, 'books-no-assets')
  fs.mkdirSync(path.join(missingAssetsDir, 'packages'), { recursive: true })
  fs.writeFileSync(path.join(missingAssetsDir, 'packages', 'real.json'), JSON.stringify({ Title: '山海实本测试卷' }))
  const noAssetsRun = runOracle('--live', '--books-root', missingAssetsDir, '--skip-ssot')
  assert.notEqual(noAssetsRun.status, 0)
  assert.match(`${noAssetsRun.stdout}\n${noAssetsRun.stderr}`, /缺少必需图片素材/)

  // 5) --books-root 存在且有素材，但 PC 未传 --cdp -> 拒绝（禁止回退合成模拟桥）
  fs.mkdirSync(path.join(missingAssetsDir, 'assets'), { recursive: true })
  fs.writeFileSync(path.join(missingAssetsDir, 'assets', 'cover.png'), MINIMAL_PNG)
  const noCdpRun = runOracle('--live', '--books-root', missingAssetsDir, '--pages', 'pc/host', '--skip-ssot')
  assert.notEqual(noCdpRun.status, 0)
  assert.match(`${noCdpRun.stdout}\n${noCdpRun.stderr}`, /必须连接真实 WebView2 宿主/)

  // 6) 平板 --rn-only 提供了 --books-root，但未提供 --tablet-host -> 拒绝（禁止回退到合成 parityShowcase）
  const rnWebDir = path.join(root, 'rn-web')
  fs.mkdirSync(rnWebDir, { recursive: true })
  fs.writeFileSync(path.join(rnWebDir, 'index.html'), '<!doctype html>\n')
  const rnNoHost = runOracle('--live', '--rn-only', '--rn-web-dir', rnWebDir, '--books-root', missingAssetsDir, '--skip-ssot')
  assert.notEqual(rnNoHost.status, 0)
  assert.match(`${rnNoHost.stdout}\n${rnNoHost.stderr}`, /--tablet-host|parityShowcase/)

  // 7) 源码合约验证：verify-design-oracle.mjs 不得再通过 ?parity= 打开合成 parityShowcase
  const oracleSrc = fs.readFileSync(path.join(scriptsDir, 'verify-design-oracle.mjs'), 'utf8')
  assert.doesNotMatch(oracleSrc, /goto\([^)]*\?parity=/)
})

test('verify-design-oracle --live --rn-only 拒绝返回合成剧本（雨停之前）或剧本不匹配的 --tablet-host', async t => {
  const { root, env } = initTempRepo(t)
  const scriptsDir = path.join(root, 'scripts')
  fs.mkdirSync(scriptsDir, { recursive: true })
  for (const name of ['verify-design-oracle.mjs', 'design-parity.mjs', 'design-evidence.mjs', 'design-webview.mjs', 'provenance.mjs', 'real-book-guard.mjs']) {
    fs.copyFileSync(path.join(here, name), path.join(scriptsDir, name))
  }
  fs.mkdirSync(path.join(root, 'apps/pc-ui'), { recursive: true })
  fs.copyFileSync(path.join(here, '../apps/pc-ui/package.json'), path.join(root, 'apps/pc-ui/package.json'))
  fs.symlinkSync(path.join(here, '../node_modules'), path.join(root, 'node_modules'), 'junction')
  fs.symlinkSync(path.join(here, '../apps/pc-ui/node_modules'), path.join(root, 'apps/pc-ui/node_modules'), 'junction')

  const booksDir = path.join(root, 'real-books')
  fs.mkdirSync(path.join(booksDir, 'packages'), { recursive: true })
  fs.mkdirSync(path.join(booksDir, 'assets'), { recursive: true })
  fs.writeFileSync(path.join(booksDir, 'packages', 'real.json'), JSON.stringify({ Title: '山海实本测试卷' }))
  fs.writeFileSync(path.join(booksDir, 'assets', 'cover.png'), MINIMAL_PNG)

  const rnWebDir = path.join(root, 'rn-web')
  fs.mkdirSync(rnWebDir, { recursive: true })
  fs.writeFileSync(path.join(rnWebDir, 'index.html'), '<!doctype html>\n')

  let catalogPayload = { storyTitle: '雨停之前', storyState: 'Ready', roles: [{ id: 'r1', name: '合成角色 1' }] }
  const server = http.createServer((req, res) => {
    if (req.url === '/api/catalog') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(catalogPayload))
      return
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const { port } = server.address()

  const runAsync = args => new Promise(resolve => {
    const child = spawn(process.execPath, args, { cwd: root, env })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', d => { stdout += d })
    child.stderr.on('data', d => { stderr += d })
    child.on('close', status => resolve({ status, stdout, stderr }))
  })

  const synthHostRes = await runAsync([
    path.join(scriptsDir, 'verify-design-oracle.mjs'),
    '--live', '--rn-only',
    '--rn-web-dir', rnWebDir,
    '--books-root', booksDir,
    '--tablet-host', `http://127.0.0.1:${port}`,
    '--skip-ssot',
  ])
  assert.notEqual(synthHostRes.status, 0)
  assert.match(`${synthHostRes.stdout}\n${synthHostRes.stderr}`, /合成剧本|雨停之前/)

  catalogPayload = { storyTitle: '另一本无关剧本', storyState: 'Ready', roles: [{ id: 'r1', name: '林默' }] }
  const mismatchHostRes = await runAsync([
    path.join(scriptsDir, 'verify-design-oracle.mjs'),
    '--live', '--rn-only',
    '--rn-web-dir', rnWebDir,
    '--books-root', booksDir,
    '--tablet-host', `http://127.0.0.1:${port}`,
    '--skip-ssot',
  ])
  assert.notEqual(mismatchHostRes.status, 0)
  assert.match(`${mismatchHostRes.stdout}\n${mismatchHostRes.stderr}`, /不一致/)
})

test('prepare-blind-review --code 生成去标识化代码差异并剥离作者/邮箱/分支/Co-authored-by/工作树路径', t => {
  const { root, git, env } = initTempRepo(t)
  const scriptsDir = path.join(root, 'scripts')
  fs.mkdirSync(scriptsDir, { recursive: true })
  for (const name of ['prepare-blind-review.mjs', 'provenance.mjs', 'real-book-guard.mjs']) {
    fs.copyFileSync(path.join(here, name), path.join(scriptsDir, name))
  }
  git('add', 'scripts')
  git('commit', '-qm', 'add blind-review scripts')

  // 在具名分支上用特定作者/邮箱提交，并在代码注释中混入作者名、邮箱、分支名、工作树路径与 Co-authored-by
  const secretBranch = 'feat/alice-secret-feature'
  git('checkout', '-qb', secretBranch)
  const sampleFile = path.join(root, 'feature.js')
  fs.writeFileSync(
    sampleFile,
    [
      '// Author: Alice Developer <alice.dev@corp.example>',
      `// Branch: ${secretBranch}`,
      `// Worktree: ${root}`,
      '// Co-authored-by: Bob Reviewer <bob.rev@corp.example>',
      'export function computeScore(x) {',
      '  // implemented by Alice Developer (alice.dev@corp.example)',
      '  return x * 2',
      '}',
      '',
    ].join('\n'),
    'utf8',
  )
  git('add', 'feature.js')
  execFileSync(
    'git',
    [
      '-c', 'user.name=Alice Developer',
      '-c', 'user.email=alice.dev@corp.example',
      '-c', 'commit.gpgsign=false',
      '-c', 'core.hooksPath=.unused',
      'commit', '-qm', 'feat: add computeScore\n\nCo-authored-by: Bob Reviewer <bob.rev@corp.example>',
    ],
    { cwd: root, encoding: 'utf8', env },
  )

  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-blind-code-out-'))
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }))

  // 1) API 调用 --code 模式无需 --oracle-dir，产出匿名 diff 与 Clean-Room IV&V 任务卡
  const res = prepareBlindCodeReview(root, {
    base: 'main',
    head: secretBranch,
    request: `审查 ${secretBranch} 上 Alice Developer 的改动`,
    outDir,
  })
  assert.match(res.reviewToken, /^BLIND-CODE-[A-F0-9]{8}$/)
  assert.ok(res.changedFiles.some(f => f.includes('feature.js')))
  assert.ok(fs.existsSync(res.diffPath))
  assert.ok(fs.existsSync(res.promptPath))
  assert.match(res.diff, /^@@ -\d+,\d+ \+\d+,\d+ @@/m)
  assert.match(res.diff, /return x \* 2/)

  for (const text of [res.diff, res.packet, fs.readFileSync(res.diffPath, 'utf8'), fs.readFileSync(res.promptPath, 'utf8')]) {
    assert.doesNotMatch(text, /Alice Developer/i)
    assert.doesNotMatch(text, /alice\.dev@corp\.example/i)
    assert.doesNotMatch(text, /Bob Reviewer/i)
    assert.doesNotMatch(text, /bob\.rev@corp\.example/i)
    assert.doesNotMatch(text, new RegExp(secretBranch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'))
    assert.doesNotMatch(text, new RegExp(root.replaceAll('\\', '/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'))
  }
  assert.match(res.packet, /Clean-Room IV&V 匿名代码盲审任务卡/)
  assert.match(res.packet, /docs\/INVARIANTS\.md/)
  assert.match(res.packet, /CODING_STANDARDS\.md/)

  // 2) CLI 调用 --code 模式无需 --oracle-dir 且退出码 0
  const cliCode = spawnSync(
    process.execPath,
    [path.join(scriptsDir, 'prepare-blind-review.mjs'), '--code', '--base', 'main', '--head', 'HEAD'],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.equal(cliCode.status, 0, cliCode.stderr)
  assert.match(cliCode.stdout, /Clean-Room IV&V 匿名代码盲审任务卡/)
  assert.doesNotMatch(cliCode.stdout, /Alice Developer|alice\.dev@corp\.example|Bob Reviewer|feat\/alice-secret-feature/i)

  // 3) anonymizeCodeDiff 原地替换保留 unified diff 行前缀
  const redacted = anonymizeCodeDiff('+Co-authored-by: Carol <carol@example.org>\n+const ok = 1\n', {
    names: ['Carol'],
    emails: ['carol@example.org'],
  })
  assert.equal(redacted, '+Co-authored-by: [REDACTED]\n+const ok = 1\n')

  // 4) review-branch.ps1 包含 -Blind 开关、中性 worktree 命名、prepare-blind-review.mjs --code 与 --redact-branch $Ref 调用
  const ps1Src = fs.readFileSync(path.join(here, 'review-branch.ps1'), 'utf8')
  assert.match(ps1Src, /\[switch\]\$Blind/)
  assert.match(ps1Src, /dm-review-\$blindToken/)
  assert.match(ps1Src, /prepare-blind-review\.mjs/)
  assert.match(ps1Src, /--code/)
  assert.match(ps1Src, /--redact-branch/)
  assert.match(ps1Src, /\$Ref/)
})

test('prepare-blind-review --code 剥离 Bot/AI 脚注、脱敏 changedFiles 并在泄露扫描命中时失败关闭', t => {
  const { root, git, env } = initTempRepo(t)
  const scriptsDir = path.join(root, 'scripts')
  fs.mkdirSync(scriptsDir, { recursive: true })
  for (const name of ['prepare-blind-review.mjs', 'provenance.mjs', 'real-book-guard.mjs']) {
    fs.copyFileSync(path.join(here, name), path.join(scriptsDir, name))
  }
  git('add', 'scripts')
  git('commit', '-qm', 'add blind-review scripts')

  const secretBranch = 'feat/alice-secret-feature'
  git('checkout', '-qb', secretBranch)

  // 文件路径本身包含作者名，文件内容包含多种 Bot/AI 脚注与 [bot] 署名
  const leakyFileRel = 'notes/Alice Developer-notes.md'
  fs.mkdirSync(path.join(root, 'notes'), { recursive: true })
  fs.writeFileSync(
    path.join(root, leakyFileRel),
    [
      '# Feature Notes',
      '🤖 Generated with [Claude Code](https://claude.ai/code)',
      'Generated with Cursor AI',
      '*Automated PR from [Stitch Loop](https://stitch.google.com/loop/abc).*',
      'Triggered by google-labs-stitch[bot] and dependabot[bot]',
      'const value = 42',
      '',
    ].join('\n'),
    'utf8',
  )
  git('add', leakyFileRel)
  execFileSync(
    'git',
    [
      '-c', 'user.name=Alice Developer',
      '-c', 'user.email=alice.dev@corp.example',
      '-c', 'commit.gpgsign=false',
      '-c', 'core.hooksPath=.unused',
      'commit', '-qm', 'add bot footer sample',
    ],
    { cwd: root, encoding: 'utf8', env },
  )

  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-blind-bot-out-'))
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }))

  // 1) Bot/AI 脚注、[bot] 署名与 changedFiles 中的作者名均被脱敏，且正常生成输出
  const res = prepareBlindCodeReview(root, {
    base: 'main',
    head: secretBranch,
    outDir,
  })
  assert.ok(res.changedFiles.every(f => !/Alice Developer/i.test(f)))
  assert.ok(res.changedFiles.some(f => f.includes('[REDACTED_AUTHOR]-notes.md')))
  for (const text of [res.diff, res.packet, fs.readFileSync(res.diffPath, 'utf8'), fs.readFileSync(res.promptPath, 'utf8')]) {
    assert.doesNotMatch(text, /Generated with/i)
    assert.doesNotMatch(text, /Automated PR from/i)
    assert.doesNotMatch(text, /\[bot\]/i)
    assert.doesNotMatch(text, /Alice Developer/i)
    assert.match(text, /\[REDACTED_BOT_FOOTER\]/)
    assert.match(text, /\[REDACTED_BOT\]/)
    assert.match(text, /const value = 42/)
  }

  // 2) scanBlindCodeReviewLeaks 检出所有残留泄露类型
  const leakCases = [
    { name: '残留邮箱', text: 'contact: leak@corp.example', opts: {}, expect: /残留邮箱/ },
    { name: '残留署名行', text: '+Co-authored-by: Evil Person <evil@corp.example>', opts: {}, expect: /残留作者\/提交者署名行/ },
    { name: '残留 Bot 脚注', text: '+🤖 Generated with Claude Code', opts: {}, expect: /残留 Bot\/AI 脚注/ },
    { name: '残留 Automated PR 脚注', text: '+*Automated PR from Stitch Loop*', opts: {}, expect: /残留 Bot\/AI 脚注/ },
    { name: '残留 [bot] 署名', text: '+by google-labs-stitch[bot]', opts: {}, expect: /残留 \[bot\] 署名/ },
    { name: '残留已知作者名', text: '+// written by Alice Developer', opts: { names: ['Alice Developer'] }, expect: /残留已知作者姓名/ },
    { name: '残留分支名', text: '+// branch feat/alice-secret-feature', opts: { branches: ['feat/alice-secret-feature'] }, expect: /残留分支名/ },
    { name: '残留工作树路径', text: `+// path ${root}`, opts: { paths: [root] }, expect: /残留本地工作树路径/ },
  ]
  for (const tc of leakCases) {
    const scan = scanBlindCodeReviewLeaks(tc.text, tc.opts)
    assert.equal(scan.ok, false, `expected leak scanner to fail for ${tc.name}`)
    assert.match(scan.hits.map(h => h.detail).join('\n'), tc.expect, `unexpected detail for ${tc.name}`)
  }

  // 3) 脱敏后若有泄露残留，prepareBlindCodeReview 必须抛出错误且不得写入输出文件（失败关闭）
  const failOutDir = path.join(outDir, 'fail-closed-should-not-write')
  assert.throws(
    () => prepareBlindCodeReview(root, {
      base: 'main',
      head: secretBranch,
      outDir: failOutDir,
      anonymize: text => text,
    }),
    /脱敏后泄露扫描失败/,
  )
  assert.equal(fs.existsSync(path.join(failOutDir, 'blind-diff.patch')), false)
  assert.equal(fs.existsSync(path.join(failOutDir, 'blind-review-prompt.md')), false)
})

test('prepare-blind-review --code 在分离 HEAD worktree 中通过 --redact-branch 脱敏原始分支名', t => {
  const { root, git, env } = initTempRepo(t)
  const scriptsDir = path.join(root, 'scripts')
  fs.mkdirSync(scriptsDir, { recursive: true })
  for (const name of ['prepare-blind-review.mjs', 'provenance.mjs', 'real-book-guard.mjs']) {
    fs.copyFileSync(path.join(here, name), path.join(scriptsDir, name))
  }
  git('add', 'scripts')
  git('commit', '-qm', 'add blind-review scripts')

  const secretBranch = 'feat/alice-secret-feature'
  const extraBranch = 'fix/bob-private-branch'
  git('checkout', '-qb', secretBranch)
  fs.writeFileSync(
    path.join(root, 'detached.js'),
    [
      `// Original branch: ${secretBranch}`,
      `// Related branch: ${extraBranch}`,
      'export const detachedOk = true',
      '',
    ].join('\n'),
    'utf8',
  )
  git('add', 'detached.js')
  git('commit', '-qm', 'commit mentioning secret branches')

  // 创建分离 HEAD worktree（模拟 review-branch.ps1 -Blind 的 git worktree add --detach）
  const detachedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-review-BLIND-'))
  fs.rmSync(detachedDir, { recursive: true, force: true })
  git('worktree', 'add', '-q', '--detach', detachedDir, secretBranch)
  t.after(() => {
    try { git('worktree', 'remove', '--force', detachedDir) } catch { /* ignore */ }
    fs.rmSync(detachedDir, { recursive: true, force: true })
  })

  // 确认 worktree 确实处于分离 HEAD
  const abbrev = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: detachedDir, encoding: 'utf8', env }).trim()
  assert.equal(abbrev, 'HEAD')

  // 1) 通过 --redact-branch 传入原始分支名（支持重复参数与逗号分隔），CLI 成功脱敏且退出码 0
  const cliDetached = spawnSync(
    process.execPath,
    [
      path.join(scriptsDir, 'prepare-blind-review.mjs'),
      '--code',
      '--repo-root', detachedDir,
      '--base', 'main',
      '--head', 'HEAD',
      '--redact-branch', secretBranch,
      '--redact-branch', `origin/${extraBranch}`,
    ],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.equal(cliDetached.status, 0, cliDetached.stderr)
  assert.doesNotMatch(cliDetached.stdout, /feat\/alice-secret-feature/i)
  assert.doesNotMatch(cliDetached.stdout, /fix\/bob-private-branch/i)
  assert.match(cliDetached.stdout, /\[REDACTED_BRANCH\]/)
  assert.match(cliDetached.stdout, /export const detachedOk = true/)

  // 2) 逗号分隔的 --redact-branch 同样生效
  const cliComma = spawnSync(
    process.execPath,
    [
      path.join(scriptsDir, 'prepare-blind-review.mjs'),
      '--code',
      '--repo-root', detachedDir,
      '--base', 'main',
      '--head', 'HEAD',
      '--redact-branch', `${secretBranch},${extraBranch}`,
    ],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.equal(cliComma.status, 0, cliComma.stderr)
  assert.doesNotMatch(cliComma.stdout, /feat\/alice-secret-feature|fix\/bob-private-branch/i)
})

test('anonymizeCodeDiff 与 scanBlindCodeReviewLeaks：@handle 脱敏/检出并保留 scoped npm 包与 CSS/JSDoc/TS 标签', () => {
  const sample = [
    '+import react from "@vitejs/plugin-react"',
    '+import type {} from "@types/node"',
    '+import pkg from "@scope/pkg"',
    '+@media (max-width: 768px) { @keyframes fadeIn { from { opacity: 0 } } }',
    '+@import "./base.css";',
    '+/** @param {string} id @returns {number} @deprecated */',
    '+// @ts-expect-error intentional check',
    '+// @vitest-environment jsdom',
    '+// cc @alice-dev and @kyrieove for review.',
    '+// email: dev@corp.example',
    '',
  ].join('\n')

  const redacted = anonymizeCodeDiff(sample)
  assert.match(redacted, /@vitejs\/plugin-react/)
  assert.match(redacted, /@types\/node/)
  assert.match(redacted, /@scope\/pkg/)
  assert.match(redacted, /@media \(max-width: 768px\)/)
  assert.match(redacted, /@keyframes fadeIn/)
  assert.match(redacted, /@import "\.\/base\.css";/)
  assert.match(redacted, /@param \{string\} id @returns \{number\} @deprecated/)
  assert.match(redacted, /@ts-expect-error/)
  assert.match(redacted, /@vitest-environment jsdom/)
  assert.doesNotMatch(redacted, /@alice-dev|@kyrieove/)
  assert.match(redacted, /cc \[REDACTED_HANDLE\] and \[REDACTED_HANDLE\] for review\./)
  assert.match(redacted, /\[REDACTED_EMAIL\]/)

  // 脱敏后不应误报任何泄露
  const cleanScan = scanBlindCodeReviewLeaks(redacted)
  assert.equal(cleanScan.ok, true, JSON.stringify(cleanScan.hits))

  // 未脱敏的 @handle 必须被 scanBlindCodeReviewLeaks 捕获，且 scoped npm 包 / 技术标签不误报
  const leakyScan = scanBlindCodeReviewLeaks('+// reviewed by @alice-dev and @kyrieove\n')
  assert.equal(leakyScan.ok, false)
  assert.ok(leakyScan.hits.some(h => h.category === 'handle' && h.match === '@alice-dev'))
  assert.ok(leakyScan.hits.some(h => h.category === 'handle' && h.match === '@kyrieove'))

  const techOnlyScan = scanBlindCodeReviewLeaks(
    '+import "@types/node"\n+import "@vitejs/plugin-react"\n+@media screen {}\n+// @param x @returns y\n',
  )
  assert.equal(techOnlyScan.ok, true, JSON.stringify(techOnlyScan.hits))
})

test('anonymizeCodeDiff 与 scanBlindCodeReviewLeaks：不吞噬多行 author/from 代码字段且仍脱敏真实署名行', () => {
  const codeDiff = [
    '+const transition = {',
    "+  from: 'idle',",
    '+  author: book.author,',
    '+  author:',
    '+    id: 1,',
    '+}',
    '',
  ].join('\n')

  const redactedCode = anonymizeCodeDiff(codeDiff)
  assert.equal(redactedCode, codeDiff)
  const codeScan = scanBlindCodeReviewLeaks(redactedCode)
  assert.equal(codeScan.ok, true, JSON.stringify(codeScan.hits))

  // 真实注释署名与带邮箱提交头仍被脱敏并在未脱敏时被检出
  const headerSample = [
    '+// Author: Alice Developer <alice@corp.example>',
    '+# From: Bob Reviewer',
    '+Author: Carol <carol@corp.example>',
    '+From: Dave <dave@corp.example>',
    '+Signed-off-by: Eve <eve@corp.example>',
    '',
  ].join('\n')
  const redactedHeaders = anonymizeCodeDiff(headerSample)
  assert.equal(
    redactedHeaders,
    [
      '+// Author: [REDACTED]',
      '+# From: [REDACTED]',
      '+Author: [REDACTED]',
      '+From: [REDACTED]',
      '+Signed-off-by: [REDACTED]',
      '',
    ].join('\n'),
  )
  assert.equal(scanBlindCodeReviewLeaks(redactedHeaders).ok, true)

  for (const unredactedLine of [
    '+// Author: Alice',
    '+Author: Carol <carol@corp.example>',
    '+From: Dave <dave@corp.example>',
    '+Signed-off-by: Eve <eve@corp.example>',
  ]) {
    const scan = scanBlindCodeReviewLeaks(unredactedLine)
    assert.equal(scan.ok, false, `expected leak detection for: ${unredactedLine}`)
  }
})

test('anonymizeCodeDiff 与 scanBlindCodeReviewLeaks：通用 AI/Agent 分支前缀脱敏与短 ASCII 作者名边界安全', () => {
  // 1) 即使未传入 branches，常见 AI/Agent 分支前缀也必须被脱敏与检出
  const agentBranchDiff = [
    '+// branch: stitch/harden-gate-123',
    '+// see codex/fix-auth and claude/refactor-ui',
    '+// also origin/copilot/add-check, cursor/perf-fix, devin/task-9, aider/cleanup, jules/patch-1',
    '+const keepNormalPath = "apps/pc-ui/src/main.tsx"',
    '',
  ].join('\n')

  const redactedBranches = anonymizeCodeDiff(agentBranchDiff)
  for (const leak of [
    'stitch/harden-gate-123',
    'codex/fix-auth',
    'claude/refactor-ui',
    'copilot/add-check',
    'cursor/perf-fix',
    'devin/task-9',
    'aider/cleanup',
    'jules/patch-1',
  ]) {
    assert.doesNotMatch(redactedBranches, new RegExp(leak.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'))
  }
  assert.match(redactedBranches, /apps\/pc-ui\/src\/main\.tsx/)
  assert.equal(scanBlindCodeReviewLeaks(redactedBranches).ok, true)

  const branchLeakScan = scanBlindCodeReviewLeaks('+// merged from codex/secret-run and stitch/demo-branch\n')
  assert.equal(branchLeakScan.ok, false)
  assert.ok(branchLeakScan.hits.some(h => h.category === 'agent-branch' && h.match === 'codex/secret-run'))
  assert.ok(branchLeakScan.hits.some(h => h.category === 'agent-branch' && h.match === 'stitch/demo-branch'))

  // 2) 短 ASCII 作者名（Li / Dev）不破坏 list/valid/width/device 等标识符，同时仍脱敏独立提及与中文姓名
  const boundaryDiff = [
    '+const list = getDeviceList(valid, width, device)',
    '+// implemented by Li and Dev',
    '+// 复核人：由张三实现',
    '',
  ].join('\n')

  const authorOpts = { names: ['Li', 'Dev', '张三'] }
  const redactedAuthors = anonymizeCodeDiff(boundaryDiff, authorOpts)
  assert.match(redactedAuthors, /const list = getDeviceList\(valid, width, device\)/)
  assert.match(redactedAuthors, /\/\/ implemented by \[REDACTED_AUTHOR\] and \[REDACTED_AUTHOR\]/)
  assert.match(redactedAuthors, /\/\/ 复核人：由\[REDACTED_AUTHOR\]实现/)

  const authorCleanScan = scanBlindCodeReviewLeaks(redactedAuthors, authorOpts)
  assert.equal(authorCleanScan.ok, true, JSON.stringify(authorCleanScan.hits))

  // 未脱敏的独立短 ASCII 作者名仍被检出，而 list/device 不误报
  assert.equal(scanBlindCodeReviewLeaks('+const list = device.width\n', authorOpts).ok, true)
  const standaloneLeak = scanBlindCodeReviewLeaks('+// authored by Li\n', authorOpts)
  assert.equal(standaloneLeak.ok, false)
  assert.ok(standaloneLeak.hits.some(h => h.category === 'author-name' && h.match === 'Li'))
})

test('prepare-blind-review --code 从 GitHub noreply 邮箱提取用户名并脱敏独立提及', t => {
  const { root, git, env } = initTempRepo(t)
  git('checkout', '-qb', 'feat/noreply-extract')
  fs.writeFileSync(
    path.join(root, 'noreply.js'),
    [
      '// maintained by octo-handle',
      'export const ok = true',
      '',
    ].join('\n'),
    'utf8',
  )
  git('add', 'noreply.js')
  execFileSync(
    'git',
    [
      '-c', 'user.name=Octo Display',
      '-c', 'user.email=123456+octo-handle@users.noreply.github.com',
      '-c', 'commit.gpgsign=false',
      '-c', 'core.hooksPath=.unused',
      'commit', '-qm', 'feat: noreply test',
    ],
    { cwd: root, encoding: 'utf8', env },
  )

  const res = prepareBlindCodeReview(root, { base: 'main', head: 'HEAD' })
  assert.doesNotMatch(res.diff, /octo-handle/i)
  assert.doesNotMatch(res.packet, /octo-handle/i)
  assert.match(res.diff, /\[REDACTED_AUTHOR\]/)
  assert.match(res.diff, /export const ok = true/)
})

