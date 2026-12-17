import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  assertActiveCandidate,
  buildCompareReportHtml,
  buildVersionedEvidenceFilename,
  getGitProvenance,
  readHtmlProvenance,
  readPngDimensions,
  readPngProvenance,
  setActiveCandidate,
  stampPngProvenance,
  validateVersionedFilename,
  verifyArtifactProvenance,
  writeProvenanceManifest,
} from './provenance.mjs'
import { validatePrEvidenceBody } from './real-book-guard.mjs'
import { runMergeGate } from './merge-gate.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const pcRequire = createRequire(path.join(here, '../apps/pc-ui/package.json'))
const { PNG } = pcRequire('pngjs')
const MINIMAL_PNG = (() => {
  const png = new PNG({ width: 2, height: 2 })
  return PNG.sync.write(png)
})()
const TINY_1X1_PNG = PNG.sync.write(new PNG({ width: 1, height: 1 }))
const VALID_EVIDENCE_PNG = PNG.sync.write(new PNG({ width: 320, height: 240 }))

function initTempRepo(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-gate-'))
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
  return { root, git }
}

test('SSOT 单一真相指针校验分支、提交、工作树路径、平台范围与脏状态', t => {
  const { root, git } = initTempRepo(t)
  setActiveCandidate(root, { platformScope: ['pc'], pages: ['pc/library'] })
  git('add', 'scripts/active-candidate.json')
  git('commit', '-qm', 'add ssot')
  // 仅提交了 active-candidate.json 指针本身时，应无自指放行且工作区干净
  const okAfterPointerCommit = assertActiveCandidate(root, { platform: 'pc' })
  assert.equal(okAfterPointerCommit.current.branch, 'main')

  // 若产生了新的代码提交，旧 commitSha 必须报错
  fs.writeFileSync(path.join(root, 'README.md'), 'changed\n')
  git('add', 'README.md')
  git('commit', '-qm', 'code change')
  assert.throws(() => assertActiveCandidate(root, { platform: 'pc' }), /目标 commit/)

  // 更新指针并放行（allowDirty 测更新前后的状态）
  setActiveCandidate(root, { platformScope: ['pc'], allowDirty: true })
  const ok = assertActiveCandidate(root, { platform: 'pc' })
  assert.equal(ok.current.branch, 'main')

  // 平台越界拒收
  assert.throws(() => assertActiveCandidate(root, { platform: 'rn' }), /不在单一真相指针允许范围/)

  // 切换分支后拒收
  git('checkout', '-qb', 'feat/other')
  assert.throws(() => assertActiveCandidate(root, { platform: 'pc', allowDirty: true }), /唯一待验收分支/)
})

test('缺少 active-candidate.json 时默认跳过本地指针锁，仅在 requireSsot 时强制报错', t => {
  const { root } = initTempRepo(t)
  const skipped = assertActiveCandidate(root, { platform: 'pc' })
  assert.equal(skipped.skipped, true)
  assert.equal(skipped.candidate, null)
  assert.equal(skipped.current.branch, 'main')

  assert.throws(() => assertActiveCandidate(root, { platform: 'pc', requireSsot: true }), /缺少单一真相指针文件/)

  // 复制脚本到临时仓库，验证 provenance.mjs --check 与 verify-design-oracle.mjs 在无 active-candidate.json 时不因缺少指针而崩溃
  const scriptsDir = path.join(root, 'scripts')
  fs.mkdirSync(scriptsDir, { recursive: true })
  for (const name of ['provenance.mjs', 'verify-design-oracle.mjs', 'design-parity.mjs', 'design-evidence.mjs', 'design-webview.mjs', 'real-book-guard.mjs']) {
    fs.copyFileSync(path.join(here, name), path.join(scriptsDir, name))
  }
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key]

  const provOk = spawnSync(process.execPath, [path.join(scriptsDir, 'provenance.mjs'), '--check', '--platform', 'pc'], {
    cwd: root,
    encoding: 'utf8',
    env,
  })
  assert.equal(provOk.status, 0, provOk.stderr || provOk.stdout)
  assert.match(provOk.stdout, /已跳过本地单一真相指针校验/)

  const provStrict = spawnSync(process.execPath, [path.join(scriptsDir, 'provenance.mjs'), '--check', '--platform', 'pc', '--require-ssot'], {
    cwd: root,
    encoding: 'utf8',
    env,
  })
  assert.notEqual(provStrict.status, 0)
  assert.match(provStrict.stderr, /缺少单一真相指针文件/)

  // verify-design-oracle.mjs --check-signoff 在无 active-candidate.json 时应跳过 SSOT（不会报缺少指针文件），
  // 而在显式传 --require-ssot 时应报缺少单一真相指针文件。
  fs.mkdirSync(path.join(root, 'apps/pc-ui/dist'), { recursive: true })
  fs.writeFileSync(path.join(root, 'apps/pc-ui/dist/index.html'), '<!doctype html>\n')
  fs.copyFileSync(path.join(here, '../apps/pc-ui/package.json'), path.join(root, 'apps/pc-ui/package.json'))
  fs.symlinkSync(path.join(here, '../node_modules'), path.join(root, 'node_modules'), 'junction')
  fs.symlinkSync(path.join(here, '../apps/pc-ui/node_modules'), path.join(root, 'apps/pc-ui/node_modules'), 'junction')

  const oracleDefault = spawnSync(process.execPath, [path.join(scriptsDir, 'verify-design-oracle.mjs'), '--check-signoff', '--platform', 'pc'], {
    cwd: root,
    encoding: 'utf8',
    env,
  })
  const oracleDefaultOut = `${oracleDefault.stdout}\n${oracleDefault.stderr}`
  assert.doesNotMatch(oracleDefaultOut, /MODULE_NOT_FOUND/)
  assert.doesNotMatch(oracleDefaultOut, /缺少单一真相指针文件/)
  assert.match(oracleDefaultOut, /缺少|印样|签字|records-v2|未通过/)

  const oracleStrict = spawnSync(process.execPath, [path.join(scriptsDir, 'verify-design-oracle.mjs'), '--check-signoff', '--platform', 'pc', '--require-ssot'], {
    cwd: root,
    encoding: 'utf8',
    env,
  })
  assert.notEqual(oracleStrict.status, 0)
  assert.match(`${oracleStrict.stdout}\n${oracleStrict.stderr}`, /缺少单一真相指针文件/)
})

test('PNG 与 HTML 溯源写入、读取与过期旧图拒收', t => {
  const { root, git } = initTempRepo(t)
  const outDir = path.join(root, 'out')
  fs.mkdirSync(outDir, { recursive: true })

  const prov1 = { ...getGitProvenance(root), tool: 'unit-test' }
  const pngPath = path.join(outDir, 'pc-library-pair.png')
  const stamped = stampPngProvenance(MINIMAL_PNG, prov1)
  // 重复写入应覆盖旧 chunk 而非堆叠，且写完仍能被 pngjs 无损解析
  const restamped = stampPngProvenance(stamped, prov1)
  assert.equal(stamped.length, restamped.length)
  const decoded = PNG.sync.read(restamped)
  assert.equal(decoded.width, 2)
  assert.equal(decoded.height, 2)
  fs.writeFileSync(pngPath, restamped)
  assert.equal(readPngProvenance(fs.readFileSync(pngPath)).gitHead, prov1.gitHead)

  const htmlPath = path.join(outDir, 'compare-report.html')
  const html = buildCompareReportHtml({
    title: 'test report',
    provenance: prov1,
    results: [{ pageId: 'pc/library', passed: true, visual: { score: 95, layoutCorr: 0.92 }, unwaivedResidue: [], unwaivedMissing: [] }],
    outDir,
  })
  fs.writeFileSync(htmlPath, html, 'utf8')
  assert.equal(readHtmlProvenance(fs.readFileSync(htmlPath, 'utf8')).gitHead, prov1.gitHead)

  writeProvenanceManifest(outDir, prov1, ['pc-library-pair.png', 'compare-report.html'])

  // 当前 HEAD 一致时通过
  const verified = verifyArtifactProvenance(root, outDir)
  assert.equal(verified.expectedHead, prov1.gitHead)

  // 推进 HEAD 后，旧图与旧 HTML 必须被拒收
  fs.writeFileSync(path.join(root, 'README.md'), 'next\n')
  git('add', 'README.md')
  git('commit', '-qm', 'advance head')
  assert.throws(() => verifyArtifactProvenance(root, outDir), /疑似旧图误导/)
  assert.throws(() => verifyArtifactProvenance(root, pngPath), /疑似旧图误导/)
  assert.throws(() => verifyArtifactProvenance(root, htmlPath), /疑似旧图误导/)
})

test('架构合并门禁拦截冲突分支、已淘汰旧壳 v2-stage.css 及非 SSOT 分支', t => {
  const { root, git } = initTempRepo(t)

  // 1) 干净可合并分支 -> 通过
  git('checkout', '-qb', 'feat/clean-page')
  fs.writeFileSync(path.join(root, 'clean.txt'), 'ok\n')
  git('add', 'clean.txt')
  git('commit', '-qm', 'clean page')
  const cleanRes = runMergeGate(root, { base: 'main', branch: 'feat/clean-page', skipSsot: true })
  assert.equal(cleanRes.passed, true)

  // 2) 含已淘汰旧壳 v2-stage.css 的分支 -> 拦截
  git('checkout', '-q', 'main')
  git('checkout', '-qb', 'feat/legacy-shell')
  const styleDir = path.join(root, 'apps/pc-ui/src/styles')
  fs.mkdirSync(styleDir, { recursive: true })
  fs.writeFileSync(path.join(styleDir, 'v2-stage.css'), '.legacy{}\n')
  git('add', 'apps/pc-ui/src/styles/v2-stage.css')
  git('commit', '-qm', 'reintroduce v2-stage.css')
  const legacyRes = runMergeGate(root, { base: 'main', branch: 'feat/legacy-shell', skipSsot: true })
  assert.equal(legacyRes.passed, false)
  assert.ok(legacyRes.failures.some(f => f.includes('v2-stage.css')))

  // 3) 存在合并冲突的分支 -> git merge-tree 无损拦截，且工作区保持干净
  git('checkout', '-q', 'main')
  fs.writeFileSync(path.join(root, 'README.md'), 'main-change\n')
  git('add', 'README.md')
  git('commit', '-qm', 'main change')

  git('checkout', '-qb', 'feat/conflict', 'HEAD~1')
  fs.writeFileSync(path.join(root, 'README.md'), 'branch-change\n')
  git('add', 'README.md')
  git('commit', '-qm', 'branch conflict change')

  git('checkout', '-q', 'main')
  const conflictRes = runMergeGate(root, { base: 'main', branch: 'feat/conflict', skipSsot: true })
  assert.equal(conflictRes.passed, false)
  assert.ok(conflictRes.failures.some(f => f.includes('merge-tree')))
  assert.equal(git('status', '--porcelain'), '')
})

test('实本溯源水印、缓存穿透版本文件名与 PR 正文附图防伪门禁对抗测试', t => {
  const { root, git } = initTempRepo(t)
  git('checkout', '-qb', 'feat/real-book-pr')
  fs.writeFileSync(path.join(root, 'note.txt'), 'ok\n')
  git('add', 'note.txt')
  git('commit', '-qm', 'real book pr commit')

  const headProv = getGitProvenance(root)
  const sha = headProv.gitHead
  const shortSha = sha.slice(0, 8)
  const bookSource = {
    title: '深海钟楼实本测试卷',
    packageHash: '1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef',
    sourceType: 'real-book',
  }

  // 1) 缓存穿透文件名生成与校验（含 URL 路径前缀 SHA 伪造拦截）
  const versionedName = buildVersionedEvidenceFilename('pc-library-pair.png', { gitHead: sha, runId: 'batch01' })
  assert.match(versionedName, new RegExp(`^pc-library-pair-${shortSha}-batch01\\.png$`))
  assert.equal(validateVersionedFilename(versionedName, sha).ok, true)
  // 纯十六进制 runId 自动加 r 前缀，不与过期 SHA 规则冲突
  const hexRunName = buildVersionedEvidenceFilename('pc-library-pair.png', { gitHead: sha, runId: 'deadbeef' })
  assert.equal(validateVersionedFilename(hexRunName, sha).ok, true)
  assert.equal(validateVersionedFilename('pc-library-pair.png', sha).ok, false)
  assert.equal(validateVersionedFilename('pc-library-pair-deadbeef.png', sha).ok, false)
  // URL 路径前缀带当前 SHA，但文件名本身无版本号或带过期 SHA -> 必须拒收
  assert.equal(validateVersionedFilename(`https://raw.githubusercontent.com/org/repo/${sha}/pc-library-pair.png`, sha).ok, false)
  assert.equal(validateVersionedFilename(`https://raw.githubusercontent.com/org/repo/${sha}/pc-library-pair-deadbeef.png`, sha).ok, false)
  assert.equal(validateVersionedFilename(`https://raw.githubusercontent.com/org/repo/${sha}/pc-library-pair-${shortSha}-deadbeef.png`, sha).ok, false)

  // 2) PNG 实本溯源水印（requireRealBook 拒收缺 bookSource、拒收 synthetic、拒收无水印）
  const outDir = path.join(root, 'oracle-out')
  fs.mkdirSync(outDir, { recursive: true })
  const unwatermarkedPath = path.join(outDir, `pc-host-pair-${shortSha}.png`)
  fs.writeFileSync(unwatermarkedPath, VALID_EVIDENCE_PNG)
  assert.throws(() => verifyArtifactProvenance(root, unwatermarkedPath, { requireRealBook: true }), /缺少有效的 git HEAD/)

  const noBookPng = stampPngProvenance(VALID_EVIDENCE_PNG, { ...headProv, mode: 'real-books', tool: 'verify-design-oracle:real-books' })
  fs.writeFileSync(unwatermarkedPath, noBookPng)
  assert.throws(() => verifyArtifactProvenance(root, unwatermarkedPath, { requireRealBook: true }), /bookSource/)

  const synthPng = stampPngProvenance(VALID_EVIDENCE_PNG, { ...headProv, mode: 'synthetic', tool: 'verify-design-oracle:synthetic', bookSource })
  fs.writeFileSync(unwatermarkedPath, synthPng)
  assert.throws(() => verifyArtifactProvenance(root, unwatermarkedPath, { requireRealBook: false }), /synthetic/)

  const validPng = stampPngProvenance(VALID_EVIDENCE_PNG, { ...headProv, mode: 'real-books', tool: 'verify-design-oracle:real-books', bookSource })
  fs.writeFileSync(unwatermarkedPath, validPng)
  const verified = verifyArtifactProvenance(root, unwatermarkedPath, { requireRealBook: true, requireVersionedNames: true })
  assert.equal(verified.expectedHead, sha.toLowerCase())

  // 2b) verifyArtifactProvenance 必须扫描 HTML 正文黑名单并递归子目录
  const htmlSynthDir = path.join(root, 'oracle-html-synth')
  fs.mkdirSync(path.join(htmlSynthDir, 'nested'), { recursive: true })
  const cleanHtmlProv = { ...headProv, mode: 'real-books', tool: 'verify-design-oracle:real-books', bookSource }
  fs.writeFileSync(
    path.join(htmlSynthDir, 'compare-report.html'),
    `<!doctype html><html><head><meta name="localdm-provenance" content="${JSON.stringify(cleanHtmlProv).replaceAll('"', '&quot;')}"></head><body>矢泽理惠 av-fallback</body></html>`,
    'utf8',
  )
  assert.throws(() => verifyArtifactProvenance(root, htmlSynthDir, { requireRealBook: true }), /正文命中合成\/占位黑名单/)

  const nestedBadDir = path.join(root, 'oracle-nested-bad')
  fs.mkdirSync(path.join(nestedBadDir, 'sub', 'deep'), { recursive: true })
  fs.writeFileSync(path.join(nestedBadDir, `ok-${shortSha}.png`), validPng)
  fs.writeFileSync(path.join(nestedBadDir, 'sub', 'deep', 'unversioned.png'), validPng)
  assert.throws(() => verifyArtifactProvenance(root, nestedBadDir, { requireRealBook: true, requireVersionedNames: true }), /sub\/deep\/unversioned\.png/)

  // 3) PR 正文附图防伪校验：拒绝本地路径、单引号/圆括号标题、引用式 Markdown 图片、URL 路径前缀 SHA 伪造、合成黑名单与占位标记
  const badBodies = [
    { name: '本地 /tmp 路径', body: '![PC](/tmp/pc-library.png)', expect: /本地\/相对\/失效图片路径/ },
    { name: '单引号标题绕过', body: "![leak](/tmp/secret-local.png 'title')", expect: /本地\/相对\/失效图片路径/ },
    { name: '圆括号标题绕过', body: '![leak](/tmp/secret-local.png (title))', expect: /本地\/相对\/失效图片路径/ },
    { name: '引用式 Markdown 图片绕过', body: '![leak][img1]\n\n[img1]: /tmp/secret-local.png', expect: /本地\/相对\/失效图片路径/ },
    { name: '引用式尖括号 URL 绕过', body: '![leak][img2]\n\n[img2]: </tmp/secret-local.png> \'t\'', expect: /本地\/相对\/失效图片路径/ },
    { name: 'URL 路径前缀 SHA 伪造（无版本文件名）', body: `![PC](https://raw.githubusercontent.com/org/repo/${sha}/pc-library-pair.png)`, expect: /缺少当前提交版本号/ },
    { name: 'URL 路径前缀 SHA 伪造（过期文件名）', body: `![PC](https://raw.githubusercontent.com/org/repo/${sha}/pc-library-pair-deadbeef.png)`, expect: /过期旧提交 SHA/ },
    { name: 'file:// 协议', body: '![PC](file:///tmp/pc-library.png)', expect: /本地\/相对\/失效图片路径/ },
    { name: '相对路径', body: './x\n![PC](./screenshots/pc-library.png)', expect: /本地\/相对\/失效图片路径/ },
    { name: 'Windows 盘符路径', body: '![PC](C:\\temp\\pc-library.png)', expect: /本地\/相对\/失效图片路径/ },
    { name: '无版本号覆盖链接', body: '![PC](https://raw.githubusercontent.com/org/repo/stitch/pr-assets/pc-library.png)', expect: /缺少当前提交版本号/ },
    { name: '过期旧 SHA 链接', body: '![PC](https://raw.githubusercontent.com/org/repo/stitch/pr-assets/pc-library-9a8b7c6d.png)', expect: /过期旧提交 SHA/ },
    { name: '合成角色名矢泽理惠', body: `![矢泽理惠 角色页](https://raw.githubusercontent.com/org/repo/stitch/pr-assets/rn-pick-${shortSha}.png)`, expect: /矢泽理惠/ },
    { name: '合成角色名神谷修', body: `![神谷修 角色页](https://raw.githubusercontent.com/org/repo/stitch/pr-assets/rn-pick-${shortSha}.png)`, expect: /神谷修/ },
    { name: '纯色占位/字母圆圈标记', body: `![av-fallback 封面](https://raw.githubusercontent.com/org/repo/stitch/pr-assets/pc-library-${shortSha}.png)`, expect: /av-fallback/ },
  ]
  for (const tc of badBodies) {
    const res = validatePrEvidenceBody(tc.body, { expectedHead: sha, requireImages: true })
    assert.equal(res.ok, false, `expected PR body rejection for ${tc.name}`)
    assert.match(res.errors.join('\n'), tc.expect, `unexpected error for ${tc.name}`)
    const gateRes = runMergeGate(root, { base: 'main', branch: 'feat/real-book-pr', prBody: tc.body, skipSsot: true })
    assert.equal(gateRes.passed, false, `merge-gate must reject ${tc.name}`)
  }

  // 4) 默认 merge-gate 必须开启 requireVersionedNames（拒绝无版本号 PNG）
  const unversionedDir = path.join(root, 'oracle-unversioned')
  fs.mkdirSync(unversionedDir, { recursive: true })
  fs.writeFileSync(path.join(unversionedDir, 'pc-library-pair.png'), validPng)
  const defaultGateUnver = runMergeGate(root, {
    base: 'main',
    branch: 'feat/real-book-pr',
    oracleDir: unversionedDir,
    skipSsot: true,
  })
  assert.equal(defaultGateUnver.passed, false)
  assert.ok(defaultGateUnver.failures.some(f => f.includes('缺少当前提交版本号')))

  // 5) 合法远程 HTTPS + 当前 commit SHA + 实本说明 -> merge-gate 默认参数通过
  const goodPrBody = [
    '## 实本视觉验收证据',
    `实本来源：《深海钟楼实本测试卷》 · commit \`${shortSha}\``,
    `![PC 书架实本验收](https://raw.githubusercontent.com/org/repo/stitch/pr-assets/pc-library-pair-${shortSha}-b1.png)`,
    `![平板选角实本验收](https://raw.githubusercontent.com/org/repo/stitch/pr-assets/rn-pick-pair-${shortSha}-b1.png)`,
  ].join('\n')
  const goodGate = runMergeGate(root, {
    base: 'main',
    branch: 'feat/real-book-pr',
    oracleDir: outDir,
    prBody: goodPrBody,
    skipSsot: true,
  })
  assert.equal(goodGate.passed, true, JSON.stringify(goodGate.failures))
})

test('默认 CLI 门禁路径拒绝无版本号 PNG、缺失 bookSource 与 --mode synthetic', t => {
  const { root, git } = initTempRepo(t)
  const scriptsDir = path.join(root, 'scripts')
  fs.mkdirSync(scriptsDir, { recursive: true })
  for (const name of ['provenance.mjs', 'merge-gate.mjs', 'prepare-blind-review.mjs', 'verify-design-oracle.mjs', 'design-parity.mjs', 'design-evidence.mjs', 'design-webview.mjs', 'real-book-guard.mjs']) {
    fs.copyFileSync(path.join(here, name), path.join(scriptsDir, name))
  }
  git('add', 'scripts')
  git('commit', '-qm', 'add gate scripts')

  const env = { ...process.env }
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key]
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-cli-gate-'))
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }))

  const headProv = getGitProvenance(root)
  const shortSha = headProv.gitHead.slice(0, 8)
  const bookSource = {
    title: '长夜钟楼实本测试卷',
    packageHash: '1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef',
    sourceType: 'real-book',
  }

  // 1) provenance.mjs --stamp-png 拒绝 --mode synthetic 与缺失 bookSource
  const stampTarget = path.join(scratch, `pc-library-pair-${shortSha}.png`)
  fs.writeFileSync(stampTarget, VALID_EVIDENCE_PNG)
  const stampSynth = spawnSync(
    process.execPath,
    [path.join(scriptsDir, 'provenance.mjs'), '--stamp-png', stampTarget, '--mode', 'synthetic', '--book-title', bookSource.title, '--book-hash', bookSource.packageHash],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.notEqual(stampSynth.status, 0)
  assert.match(`${stampSynth.stdout}\n${stampSynth.stderr}`, /仅允许 --mode real-books/)

  const stampNoBook = spawnSync(
    process.execPath,
    [path.join(scriptsDir, 'provenance.mjs'), '--stamp-png', stampTarget],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.notEqual(stampNoBook.status, 0)
  assert.match(`${stampNoBook.stdout}\n${stampNoBook.stderr}`, /bookSource|title|packageHash/)

  // 合法 --stamp-png 通过
  const stampOk = spawnSync(
    process.execPath,
    [path.join(scriptsDir, 'provenance.mjs'), '--stamp-png', stampTarget, '--book-title', bookSource.title, '--book-hash', bookSource.packageHash],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.equal(stampOk.status, 0, stampOk.stderr)

  // 2) verify-design-oracle.mjs --verify-provenance 默认拒绝缺 bookSource 的 PNG
  const noBookPngPath = path.join(scratch, `no-book-${shortSha}.png`)
  fs.writeFileSync(noBookPngPath, stampPngProvenance(VALID_EVIDENCE_PNG, { ...headProv, mode: 'real-books', tool: 'manual' }))
  const verifyNoBook = spawnSync(
    process.execPath,
    [path.join(scriptsDir, 'verify-design-oracle.mjs'), '--verify-provenance', noBookPngPath],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.notEqual(verifyNoBook.status, 0)
  assert.match(`${verifyNoBook.stdout}\n${verifyNoBook.stderr}`, /bookSource/)

  // 合法版本化实本 PNG 通过 --verify-provenance
  const verifyOk = spawnSync(
    process.execPath,
    [path.join(scriptsDir, 'verify-design-oracle.mjs'), '--verify-provenance', stampTarget],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.equal(verifyOk.status, 0, verifyOk.stderr)

  // 3) merge-gate.mjs 默认 CLI 拒绝无版本号 PNG
  const unverDir = path.join(scratch, 'unver-dir')
  fs.mkdirSync(unverDir, { recursive: true })
  fs.writeFileSync(path.join(unverDir, 'pc-library-pair.png'), fs.readFileSync(stampTarget))
  const mergeCliUnver = spawnSync(
    process.execPath,
    [path.join(scriptsDir, 'merge-gate.mjs'), '--base', 'main', '--oracle-dir', unverDir, '--skip-ssot'],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.notEqual(mergeCliUnver.status, 0)
  assert.match(`${mergeCliUnver.stdout}\n${mergeCliUnver.stderr}`, /缺少当前提交版本号/)
})

test('Run-2 对抗负测：省略 mode/metadata 与伪造/占位 URL 绕过必须失败关闭并返回非 0 退出码', t => {
  const { root, git } = initTempRepo(t)
  const scriptsDir = path.join(root, 'scripts')
  fs.mkdirSync(scriptsDir, { recursive: true })
  for (const name of ['provenance.mjs', 'merge-gate.mjs', 'prepare-blind-review.mjs', 'verify-design-oracle.mjs', 'design-parity.mjs', 'design-evidence.mjs', 'design-webview.mjs', 'real-book-guard.mjs']) {
    fs.copyFileSync(path.join(here, name), path.join(scriptsDir, name))
  }
  git('add', 'scripts')
  git('commit', '-qm', 'add gate scripts for run-2 adversarial tests')

  const env = { ...process.env }
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key]
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-run2-adv-'))
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }))

  const headProv = getGitProvenance(root)
  const sha = headProv.gitHead
  const shortSha = sha.slice(0, 8)
  const bookSource = {
    title: '长夜钟楼实本测试卷',
    packageHash: '1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef',
    sourceType: 'real-book',
  }

  // 1) 省略 prov.mode 的 PNG -> API、provenance.mjs --verify-artifacts、verify-design-oracle --verify-provenance、merge-gate 全部非 0 拒收
  const omittedModeDir = path.join(scratch, 'omitted-mode')
  fs.mkdirSync(omittedModeDir, { recursive: true })
  const omittedModePng = path.join(omittedModeDir, `pc-library-pair-${shortSha}.png`)
  fs.writeFileSync(omittedModePng, stampPngProvenance(VALID_EVIDENCE_PNG, { ...headProv, tool: 'verify-design-oracle', bookSource }))

  assert.throws(() => verifyArtifactProvenance(root, omittedModePng, { requireRealBook: true }), /缺少或非法采集模式/)

  const provCliOmittedMode = spawnSync(
    process.execPath,
    [path.join(scriptsDir, 'provenance.mjs'), '--verify-artifacts', omittedModePng],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.notEqual(provCliOmittedMode.status, 0)
  assert.match(`${provCliOmittedMode.stdout}\n${provCliOmittedMode.stderr}`, /缺少或非法采集模式/)

  const oracleCliOmittedMode = spawnSync(
    process.execPath,
    [path.join(scriptsDir, 'verify-design-oracle.mjs'), '--verify-provenance', omittedModePng],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.notEqual(oracleCliOmittedMode.status, 0)
  assert.match(`${oracleCliOmittedMode.stdout}\n${oracleCliOmittedMode.stderr}`, /缺少或非法采集模式/)

  const mergeCliOmittedMode = spawnSync(
    process.execPath,
    [path.join(scriptsDir, 'merge-gate.mjs'), '--base', 'main', '--oracle-dir', omittedModeDir, '--skip-ssot'],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.notEqual(mergeCliOmittedMode.status, 0)
  assert.match(`${mergeCliOmittedMode.stdout}\n${mergeCliOmittedMode.stderr}`, /缺少或非法采集模式/)

  // 2) 省略 bookSource.sourceType 或 prov.tool -> 拒收
  const omittedSourceTypePng = path.join(scratch, `no-source-type-${shortSha}.png`)
  fs.writeFileSync(
    omittedSourceTypePng,
    stampPngProvenance(VALID_EVIDENCE_PNG, {
      ...headProv,
      mode: 'real-books',
      tool: 'verify-design-oracle:real-books',
      bookSource: { title: bookSource.title, packageHash: bookSource.packageHash },
    }),
  )
  assert.throws(() => verifyArtifactProvenance(root, omittedSourceTypePng, { requireRealBook: true }), /sourceType/)

  const omittedToolPng = path.join(scratch, `no-tool-${shortSha}.png`)
  fs.writeFileSync(
    omittedToolPng,
    stampPngProvenance(VALID_EVIDENCE_PNG, { ...headProv, mode: 'real-books', bookSource }),
  )
  assert.throws(() => verifyArtifactProvenance(root, omittedToolPng, { requireRealBook: true }), /采集工具标识 tool/)

  // 3) provenance.json 缺少 sha256 或路径穿越 -> 拒收
  const badManifestDir = path.join(scratch, 'bad-manifest')
  fs.mkdirSync(badManifestDir, { recursive: true })
  const validPngName = `pc-host-pair-${shortSha}.png`
  const validPngBuf = stampPngProvenance(VALID_EVIDENCE_PNG, {
    ...headProv,
    mode: 'real-books',
    tool: 'verify-design-oracle:real-books',
    bookSource,
  })
  fs.writeFileSync(path.join(badManifestDir, validPngName), validPngBuf)
  fs.writeFileSync(
    path.join(badManifestDir, 'provenance.json'),
    JSON.stringify({
      ...headProv,
      mode: 'real-books',
      tool: 'verify-design-oracle:real-books',
      bookSource,
      artifacts: [{ file: validPngName }],
    }),
  )
  assert.throws(() => verifyArtifactProvenance(root, badManifestDir, { requireRealBook: true }), /缺少有效 sha256/)

  fs.writeFileSync(
    path.join(badManifestDir, 'provenance.json'),
    JSON.stringify({
      ...headProv,
      mode: 'real-books',
      tool: 'verify-design-oracle:real-books',
      bookSource,
      artifacts: [{ file: '../escape.png', sha256: 'a'.repeat(64) }],
    }),
  )
  assert.throws(() => verifyArtifactProvenance(root, badManifestDir, { requireRealBook: true }), /路径越界/)

  // 4) provenance.mjs --verify-artifacts 默认不传 --require-real-book / --require-versioned-names 也必须失败关闭
  const unverPng = path.join(scratch, 'pc-library-pair.png')
  fs.writeFileSync(unverPng, validPngBuf)
  const provCliUnver = spawnSync(
    process.execPath,
    [path.join(scriptsDir, 'provenance.mjs'), '--verify-artifacts', unverPng],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.notEqual(provCliUnver.status, 0)
  assert.match(`${provCliUnver.stdout}\n${provCliUnver.stderr}`, /缺少当前提交版本号/)

  // 5) --mode / --oracle-dir / --pr-body 省略参数值 -> 非 0 退出（禁止静默回退或跳过）
  const stampEmptyMode = spawnSync(
    process.execPath,
    [path.join(scriptsDir, 'provenance.mjs'), '--stamp-png', unverPng, '--book-title', bookSource.title, '--book-hash', bookSource.packageHash, '--mode'],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.notEqual(stampEmptyMode.status, 0)
  assert.match(`${stampEmptyMode.stdout}\n${stampEmptyMode.stderr}`, /--mode 缺少有效参数值/)

  const mergeMissingOracleArg = spawnSync(
    process.execPath,
    [path.join(scriptsDir, 'merge-gate.mjs'), '--base', 'main', '--oracle-dir', '--skip-ssot'],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.notEqual(mergeMissingOracleArg.status, 0)
  assert.match(`${mergeMissingOracleArg.stdout}\n${mergeMissingOracleArg.stderr}`, /--oracle-dir 必须指定有效/)

  const mergeMissingPrBodyArg = spawnSync(
    process.execPath,
    [path.join(scriptsDir, 'merge-gate.mjs'), '--base', 'main', '--pr-body', '--skip-ssot'],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.notEqual(mergeMissingPrBodyArg.status, 0)
  assert.match(`${mergeMissingPrBodyArg.stdout}\n${mergeMissingPrBodyArg.stderr}`, /--pr-body 必须指定有效/)

  // 6) 伪造/占位/未受信任 URL 与缺少 expectedHead 绕过 -> validatePrEvidenceBody 与 merge-gate CLI 全部非 0 拒收
  const missingHeadRes = validatePrEvidenceBody(
    `![PC](https://raw.githubusercontent.com/org/repo/stitch/pr-assets/pc-library-pair-${shortSha}.png)`,
    { requireImages: true },
  )
  assert.equal(missingHeadRes.ok, false)
  assert.match(missingHeadRes.errors.join('\n'), /expectedHead/)

  const fakeUrlCases = [
    { name: 'example.com 占位域名', body: `![PC](https://example.com/pc-library-pair-${shortSha}.png)`, expect: /占位\/示例域名/ },
    { name: 'invalid 保留域名', body: `![PC](https://assets.invalid/pc-library-pair-${shortSha}.png)`, expect: /占位\/示例域名/ },
    { name: 'placehold.co 占位图服务', body: `![PC](https://placehold.co/600x400/pc-library-pair-${shortSha}.png)`, expect: /占位\/示例域名/ },
    { name: '任意外部未受信任域名', body: `![PC](https://evil-cdn.attacker.org/pc-library-pair-${shortSha}.png)`, expect: /未受信任或伪造的外部图片域名/ },
    { name: '裸 IPv4 地址', body: `![PC](https://192.168.1.10/pc-library-pair-${shortSha}.png)`, expect: /裸 IP 地址/ },
    { name: '带凭据 URL', body: `![PC](https://user:pass@raw.githubusercontent.com/org/repo/stitch/pr-assets/pc-library-pair-${shortSha}.png)`, expect: /携带凭据/ },
    { name: '非图片扩展名 .txt', body: `![PC](https://raw.githubusercontent.com/org/repo/stitch/pr-assets/pc-library-pair-${shortSha}.txt)`, expect: /非图片扩展名/ },
    { name: 'github.com blob 网页链接', body: `![PC](https://github.com/org/repo/blob/main/pc-library-pair-${shortSha}.png)`, expect: /非实证资产路径/ },
    { name: 'raw.githubusercontent.com 占位路径 fake', body: `![PC](https://raw.githubusercontent.com/org/repo/stitch/pr-assets/fake-${shortSha}.png)`, expect: /占位\/伪造路径段/ },
    { name: '空行内 Markdown 图片链接', body: `![PC](https://raw.githubusercontent.com/org/repo/stitch/pr-assets/pc-library-pair-${shortSha}.png)\n![Empty]()`, expect: /本地\/相对\/失效图片路径/ },
  ]

  for (const tc of fakeUrlCases) {
    const res = validatePrEvidenceBody(tc.body, { expectedHead: sha, requireImages: true })
    assert.equal(res.ok, false, `expected validatePrEvidenceBody rejection for ${tc.name}`)
    assert.match(res.errors.join('\n'), tc.expect, `unexpected error for ${tc.name}`)

    const prFile = path.join(scratch, `pr-body-${fakeUrlCases.indexOf(tc)}.md`)
    fs.writeFileSync(prFile, tc.body, 'utf8')
    const cliRes = spawnSync(
      process.execPath,
      [path.join(scriptsDir, 'merge-gate.mjs'), '--base', 'main', '--pr-body', prFile, '--skip-ssot'],
      { cwd: root, encoding: 'utf8', env },
    )
    assert.notEqual(cliRes.status, 0, `merge-gate CLI must reject ${tc.name}`)
    assert.match(`${cliRes.stdout}\n${cliRes.stderr}`, tc.expect)
  }

  // 7) 跨仓库伪造 URL（配置 origin 为 lehu20001216-cpu/localdm 时拒绝指向其他 owner/repo 的链接）
  const wrongRepoRes = validatePrEvidenceBody(
    `![PC](https://raw.githubusercontent.com/other-owner/other-repo/stitch/pr-assets/pc-library-pair-${shortSha}.png)`,
    { expectedHead: sha, expectedRepo: 'lehu20001216-cpu/localdm', requireImages: true },
  )
  assert.equal(wrongRepoRes.ok, false)
  assert.match(wrongRepoRes.errors.join('\n'), /跨仓库\/伪造仓库/)
})

test('后 PR #69 反作弊加固：1x1/极小 PNG 拒收、查询参数去重、严格缺参拦截、--hotfix-override 与 --require-review-signoff', t => {
  const { root, git } = initTempRepo(t)
  const scriptsDir = path.join(root, 'scripts')
  fs.mkdirSync(scriptsDir, { recursive: true })
  for (const name of ['provenance.mjs', 'merge-gate.mjs', 'prepare-blind-review.mjs', 'real-book-guard.mjs']) {
    fs.copyFileSync(path.join(here, name), path.join(scriptsDir, name))
  }
  git('add', 'scripts')
  git('commit', '-qm', 'add hardened gate scripts')

  const env = { ...process.env }
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key]
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-post69-'))
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }))

  const headProv = getGitProvenance(root)
  const sha = headProv.gitHead
  const shortSha = sha.slice(0, 8)
  const bookSource = {
    title: '白雾公馆实本测试卷',
    packageHash: 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
    sourceType: 'real-book',
  }
  const fullProv = {
    ...headProv,
    mode: 'real-books',
    tool: 'verify-design-oracle:real-books',
    bookSource,
  }

  // 1) PNG IHDR 尺寸校验：解析正常尺寸、拒绝 1x1 / 极小图 (< 320x240) / 损坏退化 PNG
  assert.deepEqual(readPngDimensions(VALID_EVIDENCE_PNG), { width: 320, height: 240 })
  assert.deepEqual(readPngDimensions(TINY_1X1_PNG), { width: 1, height: 1 })
  assert.equal(readPngDimensions(Buffer.from('not-a-png')), null)

  const tiny1x1Path = path.join(scratch, `pc-library-pair-${shortSha}.png`)
  fs.writeFileSync(tiny1x1Path, stampPngProvenance(TINY_1X1_PNG, fullProv))
  assert.throws(
    () => verifyArtifactProvenance(root, tiny1x1Path, { requireRealBook: true, requireVersionedNames: true }),
    /截图尺寸过小（1x1）.*320x240/,
  )
  const cliTiny = spawnSync(
    process.execPath,
    [path.join(scriptsDir, 'provenance.mjs'), '--verify-artifacts', tiny1x1Path],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.notEqual(cliTiny.status, 0)
  assert.match(`${cliTiny.stdout}\n${cliTiny.stderr}`, /截图尺寸过小（1x1）/)

  const tiny319Path = path.join(scratch, `pc-host-pair-${shortSha}.png`)
  fs.writeFileSync(tiny319Path, stampPngProvenance(PNG.sync.write(new PNG({ width: 319, height: 240 })), fullProv))
  assert.throws(
    () => verifyArtifactProvenance(root, tiny319Path, { requireRealBook: true, requireVersionedNames: true }),
    /截图尺寸过小（319x240）/,
  )

  const corruptPath = path.join(scratch, `pc-corrupt-pair-${shortSha}.png`)
  fs.writeFileSync(corruptPath, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]))
  assert.throws(
    () => verifyArtifactProvenance(root, corruptPath, { requireRealBook: true, requireVersionedNames: true }),
    /IHDR 头部无效/,
  )

  // IHDR 块长度必须严格等于 13 字节（拒绝 length=14 的畸形 IHDR）
  const badIhdrLenBuf = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    Buffer.from([0, 0, 0, 14]),
    Buffer.from('IHDR', 'ascii'),
    Buffer.alloc(14, 0),
    Buffer.alloc(4, 0),
  ])
  badIhdrLenBuf.writeUInt32BE(320, 16)
  badIhdrLenBuf.writeUInt32BE(240, 20)
  assert.equal(readPngDimensions(badIhdrLenBuf), null)

  // 2) PR 附图 URL 查询参数 (?v=1/?v=2)、锚点 (#a/#b)、路径大小写与百分号编码归一化去重
  const queryDupBody = [
    `![PC 1](https://raw.githubusercontent.com/org/repo/stitch/pr-assets/pc-library-pair-${shortSha}.png?v=1)`,
    `![PC 2](https://raw.githubusercontent.com/org/repo/stitch/pr-assets/pc-library-pair-${shortSha}.png?v=2)`,
  ].join('\n')
  const queryDupRes = validatePrEvidenceBody(queryDupBody, { expectedHead: sha, requireImages: true })
  assert.equal(queryDupRes.ok, false)
  assert.match(queryDupRes.errors.join('\n'), /重复截图 URL/)

  const fragDupBody = [
    `![PC 1](https://raw.githubusercontent.com/org/repo/stitch/pr-assets/pc-library-pair-${shortSha}.png#top)`,
    `![PC 2](https://raw.githubusercontent.com/org/repo/stitch/pr-assets/pc-library-pair-${shortSha}.png#bottom)`,
  ].join('\n')
  const fragDupRes = validatePrEvidenceBody(fragDupBody, { expectedHead: sha, requireImages: true })
  assert.equal(fragDupRes.ok, false)
  assert.match(fragDupRes.errors.join('\n'), /重复截图 URL/)

  const caseDupBody = [
    `![PC 1](https://raw.githubusercontent.com/Org/Repo/stitch/pr-assets/pc-library-pair-${shortSha}.png)`,
    `![PC 2](https://raw.githubusercontent.com/org/repo/stitch/pr-assets/PC-Library-Pair-${shortSha}.png)`,
  ].join('\n')
  const caseDupRes = validatePrEvidenceBody(caseDupBody, { expectedHead: sha, requireImages: true })
  assert.equal(caseDupRes.ok, false)
  assert.match(caseDupRes.errors.join('\n'), /重复截图 URL/)

  const pctEncDupBody = [
    `![PC 1](https://raw.githubusercontent.com/org/repo/stitch/pr-assets/pc-library-pair-${shortSha}.png)`,
    `![PC 2](https://raw.githubusercontent.com/org/repo/stitch/pr-assets/%70c-library-pair-${shortSha}.png)`,
  ].join('\n')
  const pctEncDupRes = validatePrEvidenceBody(pctEncDupBody, { expectedHead: sha, requireImages: true })
  assert.equal(pctEncDupRes.ok, false)
  assert.match(pctEncDupRes.errors.join('\n'), /重复截图 URL/)

  const pctUpperEncDupBody = [
    `![PC 1](https://raw.githubusercontent.com/org/repo/stitch/pr-assets/pc-library-pair-${shortSha}.png)`,
    `![PC 2](https://raw.githubusercontent.com/ORG/REPO/stitch/pr-assets/%50c-library-pair-${shortSha}.png)`,
  ].join('\n')
  const pctUpperEncDupRes = validatePrEvidenceBody(pctUpperEncDupBody, { expectedHead: sha, requireImages: true })
  assert.equal(pctUpperEncDupRes.ok, false)
  assert.match(pctUpperEncDupRes.errors.join('\n'), /重复截图 URL/)

  // 3) --require-pr-evidence 与 --require-oracle-dir 失败关闭（缺参即非 0，不再静默跳过）
  const strictMissingBoth = runMergeGate(root, {
    base: 'main',
    branch: 'HEAD',
    skipSsot: true,
    requirePrEvidence: true,
    requireOracleDir: true,
  })
  assert.equal(strictMissingBoth.passed, false)
  assert.ok(strictMissingBoth.failures.some(f => f.includes('--require-pr-evidence')))
  assert.ok(strictMissingBoth.failures.some(f => f.includes('--require-oracle-dir')))

  const cliStrictPr = spawnSync(
    process.execPath,
    [path.join(scriptsDir, 'merge-gate.mjs'), '--base', 'main', '--branch', 'HEAD', '--skip-ssot', '--require-pr-evidence'],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.notEqual(cliStrictPr.status, 0)
  assert.match(`${cliStrictPr.stdout}\n${cliStrictPr.stderr}`, /--require-pr-evidence/)

  const cliStrictOracle = spawnSync(
    process.execPath,
    [path.join(scriptsDir, 'merge-gate.mjs'), '--base', 'main', '--branch', 'HEAD', '--skip-ssot', '--require-oracle-dir'],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.notEqual(cliStrictOracle.status, 0)
  assert.match(`${cliStrictOracle.stdout}\n${cliStrictOracle.stderr}`, /--require-oracle-dir/)

  // 4) --require-review-signoff：缺签字失败，--review-approved / 有效 signoff 文件通过
  const missingSignoff = runMergeGate(root, {
    base: 'main',
    branch: 'HEAD',
    skipSsot: true,
    requireReviewSignoff: true,
  })
  assert.equal(missingSignoff.passed, false)
  assert.ok(missingSignoff.failures.some(f => f.includes('--require-review-signoff')))

  const approvedSignoff = runMergeGate(root, {
    base: 'main',
    branch: 'HEAD',
    skipSsot: true,
    requireReviewSignoff: true,
    reviewApproved: true,
  })
  assert.equal(approvedSignoff.passed, true)

  const signoffFile = path.join(scratch, 'review-signoff.json')
  fs.writeFileSync(signoffFile, JSON.stringify({ approved: true, reviewer: 'clean-room-ivv' }))
  const fileSignoffOk = runMergeGate(root, {
    base: 'main',
    branch: 'HEAD',
    skipSsot: true,
    requireReviewSignoff: true,
    reviewSignoffFile: signoffFile,
  })
  assert.equal(fileSignoffOk.passed, true)

  // --review-signoff-file 含 approved: false 时必须驳回（即使同时存在 verdict: "approved"，API 与 CLI 均失败关闭）
  const rejectedSignoffFile = path.join(scratch, 'review-signoff-rejected.json')
  fs.writeFileSync(rejectedSignoffFile, JSON.stringify({ approved: false, verdict: 'approved', reviewer: 'clean-room-ivv' }))
  const fileSignoffRejected = runMergeGate(root, {
    base: 'main',
    branch: 'HEAD',
    skipSsot: true,
    requireReviewSignoff: true,
    reviewSignoffFile: rejectedSignoffFile,
  })
  assert.equal(fileSignoffRejected.passed, false)
  assert.ok(fileSignoffRejected.failures.some(f => f.includes('approved !== true')))

  const cliSignoffRejected = spawnSync(
    process.execPath,
    [
      path.join(scriptsDir, 'merge-gate.mjs'),
      '--base', 'main',
      '--branch', 'HEAD',
      '--skip-ssot',
      '--require-review-signoff',
      '--review-signoff-file', rejectedSignoffFile,
    ],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.notEqual(cliSignoffRejected.status, 0)
  assert.match(`${cliSignoffRejected.stdout}\n${cliSignoffRejected.stderr}`, /approved !== true/)

  // --hotfix-override 原因短于 4 个字符时必须拒收（API 与 CLI 均非 0）
  assert.throws(
    () => runMergeGate(root, {
      base: 'main',
      branch: 'HEAD',
      skipSsot: true,
      hotfixOverride: 'fix',
    }),
    /至少 4 个字符/,
  )
  const cliShortHotfix = spawnSync(
    process.execPath,
    [
      path.join(scriptsDir, 'merge-gate.mjs'),
      '--base', 'main',
      '--branch', 'HEAD',
      '--skip-ssot',
      '--hotfix-override', 'fix',
    ],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.notEqual(cliShortHotfix.status, 0)
  assert.match(`${cliShortHotfix.stdout}\n${cliShortHotfix.stderr}`, /至少 4 个字符/)

  // 5) --hotfix-override <reason>：记录审计元数据并放行缺失证据/签字，但仍强制拦截 merge-tree 冲突与 retired-shells
  const hotfixCleanCli = spawnSync(
    process.execPath,
    [
      path.join(scriptsDir, 'merge-gate.mjs'),
      '--base', 'main',
      '--branch', 'HEAD',
      '--skip-ssot',
      '--require-pr-evidence',
      '--require-oracle-dir',
      '--require-review-signoff',
      '--hotfix-override', 'urgent production crash hotfix #999',
      '--json',
    ],
    { cwd: root, encoding: 'utf8', env },
  )
  assert.equal(hotfixCleanCli.status, 0, hotfixCleanCli.stderr || hotfixCleanCli.stdout)
  const hotfixJson = JSON.parse(hotfixCleanCli.stdout)
  assert.equal(hotfixJson.passed, true)
  assert.equal(hotfixJson.hotfixOverride.active, true)
  assert.equal(hotfixJson.hotfixOverride.reason, 'urgent production crash hotfix #999')
  assert.deepEqual(hotfixJson.hotfixOverride.enforcedChecks, ['merge-tree', 'retired-shells'])
  assert.ok(hotfixJson.hotfixOverride.bypassedChecks.includes('artifact-provenance'))
  assert.ok(hotfixJson.hotfixOverride.bypassedChecks.includes('pr-evidence'))
  assert.ok(hotfixJson.hotfixOverride.bypassedChecks.includes('review-signoff'))

  // 含已淘汰旧壳 v2-stage.css 时，即使传 --hotfix-override 也必须拦截
  git('checkout', '-qb', 'hotfix/legacy-shell')
  const styleDir = path.join(root, 'apps/pc-ui/src/styles')
  fs.mkdirSync(styleDir, { recursive: true })
  fs.writeFileSync(path.join(styleDir, 'v2-stage.css'), '.legacy{}\n')
  git('add', 'apps/pc-ui/src/styles/v2-stage.css')
  git('commit', '-qm', 'hotfix with legacy shell')
  const hotfixLegacy = runMergeGate(root, {
    base: 'main',
    branch: 'hotfix/legacy-shell',
    skipSsot: true,
    requirePrEvidence: true,
    hotfixOverride: 'urgent production crash hotfix',
  })
  assert.equal(hotfixLegacy.passed, false)
  assert.ok(hotfixLegacy.failures.some(f => f.includes('v2-stage.css')))

  // 存在合并冲突时，即使传 --hotfix-override 也必须拦截
  git('checkout', '-q', 'main')
  fs.writeFileSync(path.join(root, 'README.md'), 'main-hotfix-base\n')
  git('add', 'README.md')
  git('commit', '-qm', 'main conflict base')
  git('checkout', '-qb', 'hotfix/conflict', 'HEAD~1')
  fs.writeFileSync(path.join(root, 'README.md'), 'hotfix-conflict-side\n')
  git('add', 'README.md')
  git('commit', '-qm', 'hotfix conflict branch')
  git('checkout', '-q', 'main')
  const hotfixConflict = runMergeGate(root, {
    base: 'main',
    branch: 'hotfix/conflict',
    skipSsot: true,
    hotfixOverride: 'urgent production crash hotfix',
  })
  assert.equal(hotfixConflict.passed, false)
  assert.ok(hotfixConflict.failures.some(f => f.includes('merge-tree')))
})
