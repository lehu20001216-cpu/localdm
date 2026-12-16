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

  // 1) 缓存穿透文件名生成与校验
  const versionedName = buildVersionedEvidenceFilename('pc-library-pair.png', { gitHead: sha, runId: 'batch01' })
  assert.match(versionedName, new RegExp(`^pc-library-pair-${shortSha}-batch01\\.png$`))
  assert.equal(validateVersionedFilename(versionedName, sha).ok, true)
  assert.equal(validateVersionedFilename('pc-library-pair.png', sha).ok, false)
  assert.equal(validateVersionedFilename('pc-library-pair-deadbeef.png', sha).ok, false)

  // 2) PNG 实本溯源水印（requireRealBook 拒收缺 bookSource、拒收 synthetic、拒收无水印）
  const outDir = path.join(root, 'oracle-out')
  fs.mkdirSync(outDir, { recursive: true })
  const unwatermarkedPath = path.join(outDir, `pc-host-pair-${shortSha}.png`)
  fs.writeFileSync(unwatermarkedPath, MINIMAL_PNG)
  assert.throws(() => verifyArtifactProvenance(root, unwatermarkedPath, { requireRealBook: true }), /缺少有效的 git HEAD/)

  const noBookPng = stampPngProvenance(MINIMAL_PNG, { ...headProv, mode: 'real-books', tool: 'verify-design-oracle:real-books' })
  fs.writeFileSync(unwatermarkedPath, noBookPng)
  assert.throws(() => verifyArtifactProvenance(root, unwatermarkedPath, { requireRealBook: true }), /bookSource/)

  const synthPng = stampPngProvenance(MINIMAL_PNG, { ...headProv, mode: 'synthetic', tool: 'verify-design-oracle:synthetic', bookSource })
  fs.writeFileSync(unwatermarkedPath, synthPng)
  assert.throws(() => verifyArtifactProvenance(root, unwatermarkedPath, { requireRealBook: false }), /synthetic/)

  const validPng = stampPngProvenance(MINIMAL_PNG, { ...headProv, mode: 'real-books', tool: 'verify-design-oracle:real-books', bookSource })
  fs.writeFileSync(unwatermarkedPath, validPng)
  const verified = verifyArtifactProvenance(root, unwatermarkedPath, { requireRealBook: true, requireVersionedNames: true })
  assert.equal(verified.expectedHead, sha.toLowerCase())

  // 3) PR 正文附图防伪校验：拒绝本地路径、file://、相对路径、无版本号 URL、过期旧 SHA、合成黑名单与占位标记
  const badBodies = [
    { name: '本地 /tmp 路径', body: '![PC](/tmp/pc-library.png)', expect: /本地\/相对\/失效图片路径/ },
    { name: 'file:// 协议', body: '![PC](file:///tmp/pc-library.png)', expect: /本地\/相对\/失效图片路径/ },
    { name: '相对路径', body: '![PC](./screenshots/pc-library.png)', expect: /本地\/相对\/失效图片路径/ },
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

  // 4) 合法远程 HTTPS + 当前 commit SHA + 实本说明 -> merge-gate 通过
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
    requireVersionedNames: true,
  })
  assert.equal(goodGate.passed, true, JSON.stringify(goodGate.failures))
})
