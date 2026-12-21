import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { saveRun, requiredChecks, verifiedRuns, assertSignoff } from './design-evidence.mjs'
import { endpoint, catalog, buildBookDetailFilename } from './design-webview.mjs'
import {
  validateRealBookPackage,
  scanForSyntheticContent,
  validateVersionedFilename,
  validateTabletRealBookCatalog,
} from './real-book-guard.mjs'

const SAMPLE_REAL_BOOK = {
  title: '雪夜庄园实本测试卷',
  packageHash: 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90',
  sourceType: 'real-book',
}

test('PC requiredChecks 无 webview2 死锁，saveRun/verifiedRuns 拦截 synthetic 与 webview2 等非 real-books 模式', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evidence-'))
  t.after(() => fs.rmSync(root, { force: true, recursive: true }))
  const file = path.join(root, 'proof.png')
  fs.writeFileSync(file, 'original')
  const pages = ['pc/library', 'pc/host']
  const required = requiredChecks('pc', pages)
  assert.deepEqual(required, ['real-books:pc/library', 'real-books:pc/host'])
  assert.ok(required.every(k => k.startsWith('real-books:')))

  const check = () => verifiedRuns(root, 'version', required)
  const add = (mode, list, passed = true, extra = {}) => saveRun(root, {
    uiHash: 'version',
    mode,
    ...(mode === 'real-books' ? { realBook: SAMPLE_REAL_BOOK } : {}),
    ...extra,
    results: list.map(pageId => ({ pageId, passed })),
  }, [file])

  // synthetic、webview2、空模式在 saveRun 与 verifiedRuns 均被硬拦截（杜绝绕过 bookSource 校验）
  assert.throws(() => add('synthetic', pages), /real-books/)
  assert.throws(() => add('webview2', pages), /real-books/)
  assert.throws(() => add('webview2', pages, true, { realBook: SAMPLE_REAL_BOOK }), /real-books/)
  assert.throws(() => add('', pages), /real-books/)
  assert.throws(() => verifiedRuns(root, 'version', ['synthetic:pc/library']), /real-books/)
  assert.throws(() => verifiedRuns(root, 'version', ['webview2:pc/library']), /real-books/)

  // 仅覆盖部分页面的实本记录不能放行全部页面
  add('real-books', pages.slice(0, 1))
  assert.throws(check, /real-books:pc\/host/)
  // 补齐其余 PC 页面 real-books 后直接通过，不再被 webview2:* 死锁
  add('real-books', pages.slice(1))

  const runs = check()
  assert.equal(runs.length, 2)
  const sign = { userQuote: '同意这组印样', review: 'review', platform: 'pc', uiHash: 'version', runs }
  assertSignoff(sign, 'version', 'pc', runs)
  assert.throws(() => assertSignoff(sign, 'version', 'rn', runs))
  assert.throws(() => verifiedRuns(root, 'other', required))
  assert.throws(() => verifiedRuns(root, 'version', []))
  await new Promise(resolve => setTimeout(resolve, 5))
  add('real-books', ['pc/host'], false)
  assert.throws(check, /未通过 real-books:pc\/host/)
  await new Promise(resolve => setTimeout(resolve, 5))
  add('real-books', ['pc/host'])
  assert.throws(() => assertSignoff(sign, 'version', 'pc', check()))
  fs.writeFileSync(file, 'changed')
  assert.throws(check, /印样/)
})

test('captureBooks 输出文件名含当前 HEAD SHA 且不与 book.hash/runId 冲突，平板实本目录校验拦截合成数据', () => {
  const headSha = 'e44e495715c8f2849f7ea76ca5a79bdce876001e'
  const file = buildBookDetailFilename(
    { title: '雪夜庄园实本测试卷', hash: 'deadbeefcafebabe1234567890abcdef1234567890abcdef1234567890abcdef' },
    0,
    { gitHead: headSha, runId: 'a1b2c3d4' },
  )
  const ver = validateVersionedFilename(file, headSha)
  assert.equal(ver.ok, true, `captureBooks filename ${file} failed validation: ${ver.reason}`)
  assert.ok(file.includes(headSha.slice(0, 7)))

  // 平板 /api/catalog 实本校验：拒绝雨停之前、合成角色、空剧名、与 --books-root 不一致
  const realBook = { bookTitle: '雪夜庄园实本测试卷' }
  assert.throws(() => validateTabletRealBookCatalog({ storyTitle: '雨停之前', roles: [{ name: '林默' }] }, realBook), /合成剧本/)
  assert.throws(() => validateTabletRealBookCatalog({ storyTitle: '雪夜庄园实本测试卷', roles: [{ name: '合成角色 1' }] }, realBook), /黑名单/)
  assert.throws(() => validateTabletRealBookCatalog({ storyTitle: '其他剧本', roles: [{ name: '林默' }] }, realBook), /不一致/)
  assert.throws(() => validateTabletRealBookCatalog({ storyTitle: '雪夜庄园实本测试卷', roles: [] }, realBook), /角色列表/)
  const okCat = validateTabletRealBookCatalog({ storyTitle: '雪夜庄园实本测试卷', roles: [{ name: '林默' }, { name: '苏禾' }] }, realBook)
  assert.equal(okCat.storyTitle, '雪夜庄园实本测试卷')
  assert.equal(okCat.roleCount, 2)
})

test('全量 PC 与平板所有页面均强制要求 real-books，拦截合成角色/占位标记与缺失实本资产', t => {
  const allPc = ['pc/library', 'pc/all', 'pc/detail', 'pc/wizard', 'pc/prep', 'pc/host', 'pc/send', 'pc/truth', 'pc/settings', 'pc/voice']
  const allRn = ['rn/connect', 'rn/lobby', 'rn/pick', 'rn/wait', 'rn/download', 'rn/book', 'rn/manual', 'rn/cards', 'rn/talk', 'rn/whisper']

  const pcReq = requiredChecks('pc', allPc)
  const rnReq = requiredChecks('rn', allRn)
  for (const p of allPc) {
    assert.ok(pcReq.includes(`real-books:${p}`), `missing real-books requirement for ${p}`)
    assert.ok(!pcReq.includes(`synthetic:${p}`), `synthetic must not be required for ${p}`)
  }
  for (const p of allRn) {
    assert.ok(rnReq.includes(`real-books:${p}`), `missing real-books requirement for ${p}`)
    assert.ok(!rnReq.includes(`rn-web:${p}`), `rn-web must not replace real-books for ${p}`)
  }

  // 验证平板实本闭环与缺实本元数据拦截
  const evRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rn-evidence-'))
  t.after(() => fs.rmSync(evRoot, { force: true, recursive: true }))
  const pngFile = path.join(evRoot, 'rn-pick.png')
  fs.writeFileSync(pngFile, 'rn-img')

  assert.throws(() => saveRun(evRoot, {
    uiHash: 'v-rn',
    mode: 'real-books',
    results: [{ pageId: 'rn/pick', passed: true }],
  }, [pngFile]), /bookSource/)

  assert.throws(() => saveRun(evRoot, {
    uiHash: 'v-rn',
    mode: 'real-books',
    realBook: { ...SAMPLE_REAL_BOOK, title: '灯塔回声' },
    results: [{ pageId: 'rn/pick', passed: true }],
  }, [pngFile]), /合成剧本/)

  assert.throws(() => saveRun(evRoot, {
    uiHash: 'v-rn',
    mode: 'real-books',
    realBook: SAMPLE_REAL_BOOK,
    results: [{ pageId: 'rn/pick', passed: true, syntheticViolations: [{ detail: '命中矢泽理惠' }] }],
  }, [pngFile]), /矢泽理惠|合成/)

  assert.throws(() => saveRun(evRoot, {
    uiHash: 'v-rn',
    mode: 'real-books',
    realBook: SAMPLE_REAL_BOOK,
    results: [{ pageId: 'rn/pick', passed: true, fallbackViolations: [{ detail: '检出 .av-fallback 字母圆圈' }] }],
  }, [pngFile]), /占位|av-fallback|字母圆圈/)

  // 黑名单扫描覆盖合成剧本、合成角色（矢泽理惠/神谷修）与纯色块/字母圆圈标记
  for (const bad of ['矢泽理惠', '神谷修', '灯塔回声', '雨停之前', 'fixtures/synthetic/images/01-cover.png', 'av-fallback', 'pg-placeholder', 'letter-circle', 'data-fallback="true"', '纯色占位']) {
    const scan = scanForSyntheticContent(bad)
    assert.equal(scan.ok, false, `expected blacklist hit for ${bad}`)
  }

  // validateRealBookPackage：缺失目录、指向 fixtures/synthetic、缺素材、含合成角色名均硬拦截
  assert.throws(() => validateRealBookPackage(''), /缺少真实剧本包目录/)
  assert.throws(() => validateRealBookPackage(path.join(evRoot, 'does-not-exist')), /不存在/)
  const synthDir = path.join(evRoot, 'fixtures', 'synthetic')
  fs.mkdirSync(path.join(synthDir, 'packages'), { recursive: true })
  assert.throws(() => validateRealBookPackage(synthDir), /合成夹具目录/)

  const bookRoot = path.join(evRoot, 'real-book-case')
  fs.mkdirSync(path.join(bookRoot, 'packages'), { recursive: true })
  // 含合成角色名 -> 拦截
  fs.writeFileSync(path.join(bookRoot, 'packages', 'fake.json'), JSON.stringify({ Title: '测试卷', Roles: ['矢泽理惠', '神谷修'] }))
  assert.throws(() => validateRealBookPackage(bookRoot), /矢泽理惠|神谷修/)

  // 改为干净非商业测试实本包，但缺少 assets/public-covers -> 拦截（禁止静默降级为纯色块/字母圆圈）
  fs.rmSync(path.join(bookRoot, 'packages', 'fake.json'))
  fs.writeFileSync(path.join(bookRoot, 'packages', 'clean.json'), JSON.stringify({ Title: '孤岛钟声测试卷', Roles: ['林默', '苏禾'] }))
  assert.throws(() => validateRealBookPackage(bookRoot), /缺少必需图片素材/)

  // 补齐真实非空封面素材后通过
  fs.mkdirSync(path.join(bookRoot, 'public-covers'), { recursive: true })
  fs.writeFileSync(path.join(bookRoot, 'public-covers', 'cover.png'), Buffer.from([137, 80, 78, 71, 1, 2, 3, 4]))
  const okPkg = validateRealBookPackage(bookRoot, '孤岛钟声测试卷')
  assert.equal(okPkg.bookTitle, '孤岛钟声测试卷')
  assert.equal(okPkg.assetCount, 1)
})

test('限定本机 CDP 端口，拒绝无效或远端地址', () => {
  assert.equal(endpoint('http://127.0.0.1:9222'), 'http://127.0.0.1:9222')
  for (const url of ['', 'http://example.org:9222', 'http://localhost:9000/other', 'http://localhost:99999'])
    assert.throws(() => endpoint(url))
})

test('只读取真实包，过滤流程文件并拒绝歧义标题', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const dir = path.join(root, 'packages')
  fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir, 'a.flow.json'), '{}')
  assert.throws(() => catalog(root))
  fs.writeFileSync(path.join(dir, 'a.json'), '{"Title":"A"}')
  assert.equal(catalog(root).length, 1)
  fs.copyFileSync(path.join(dir, 'a.json'), path.join(dir, 'b.json'))
  assert.throws(() => catalog(root))
})

import { compareNodes, inspectParity, landmarks, openDesign, showDesign } from './design-parity.mjs'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

test('比对能识别缺构件、位置和字号偏差', () => {
  const top = { x: 0, y: 0, width: 1600, height: 64, font: 20, radius: 0 }
  assert.deepEqual(compareNodes({ top }, { top }), [])
  assert.equal(compareNodes({ top, input: top }, { top: { ...top, font: 12, height: 90 } }).length, 3)
})

test('第三版每个对照屏的定位构件都在稿里，拿稿子比自己没有偏差，换一屏就报偏差', async t => {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const { chromium } = createRequire(path.join(root, 'apps/pc-ui/package.json'))('@playwright/test')
  if (!fs.existsSync(chromium.executablePath())) return t.skip('本机没有 Playwright 浏览器')
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await openDesign(browser, root, { width: 1920, height: 1032 })
  const src = fs.readFileSync(path.join(root, 'scripts/verify-design-oracle.mjs'), 'utf8')
  const scenes = [...src.matchAll(/id: 'pc\/\w+', scene: '(\w+)', design: '(\w+)'/g)]
  assert.equal(scenes.length, Object.keys(landmarks).length)
  for (const [, scene, id] of scenes) {
    await showDesign(page, id)
    await page.evaluate(() => document.querySelector('#fit').classList.add('v3'))
    assert.deepEqual((await inspectParity(page, page, scene)).differences, [], scene)
  }
  const other = await openDesign(browser, root, { width: 1920, height: 1032 })
  await showDesign(page, 'p25')
  await showDesign(other, 'p03')
  await other.evaluate(() => document.querySelector('#fit').classList.add('v3'))
  assert.ok((await inspectParity(page, other, 'host')).differences.length > 0)
  for (const [, id] of src.matchAll(/id: 'rn\/\w+', scene: '\w+', design: '(\w+)'/g)) await showDesign(page, id)
})

test('阶段检查拒绝未知场景、错误基线和越界未跟踪文件', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oracle-stage-'))
  t.after(() => fs.rmSync(root, { force: true, recursive: true }))
  const scripts = path.join(root, 'scripts')
  fs.mkdirSync(scripts)
  for (const name of ['verify-design-oracle', 'design-parity', 'design-evidence', 'design-webview', 'design-task', 'provenance', 'real-book-guard']) {
    fs.copyFileSync(fileURLToPath(new URL('./' + name + '.mjs', import.meta.url)), path.join(scripts, name + '.mjs'))
  }
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (/^GIT_|^DESIGN_PAGES$/i.test(key)) delete env[key]
  const run = (cmd, ...args) => spawnSync(cmd, args, { cwd: root, encoding: 'utf8', env })
  for (const args of [['init', '-q'], ['-c','user.name=Test','-c','user.email=test@example.invalid','-c','commit.gpgsign=false','-c','core.hooksPath=.unused','commit','-qm','base','--allow-empty']])
    assert.equal(run('git', ...args).status, 0)
  const task = (...args) => run(process.execPath, 'scripts/design-task.mjs', ...args)
  assert.notEqual(task('--pages','pc/missing').status, 0)
  assert.notEqual(task('--pages','pc/host','--since','no-such-ref').status, 0)
  assert.notEqual(task('--pages','pc/host,pc/voice,pc/library').status, 0)
  assert.equal(task('--pages','pc/library').status, 0)
  const dir = path.join(root, 'apps/pc-ui/src/components')
  fs.mkdirSync(dir, {recursive:true})
  fs.writeFileSync(path.join(dir, 'PrivateClueCards.tsx'), '')
  assert.notEqual(task('--check').status, 0)
  assert.equal(task('--pages','pc/send').status, 0)
  assert.equal(task('--finish').status, 0)
})

test('check-app-source 拦截跨端源码读取测试、硬编码历史 commit SHA、git merge-base 与删文件禁令', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'app-source-guard-'))
  t.after(() => fs.rmSync(root, { force: true, recursive: true }))
  const scriptsDir = path.join(root, 'scripts')
  fs.mkdirSync(scriptsDir, { recursive: true })
  fs.writeFileSync(path.join(scriptsDir, 'design-waivers.json'), JSON.stringify({ approvedWaivers: [] }))
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key]
  const run = (cmd, ...args) => spawnSync(cmd, args, { cwd: root, encoding: 'utf8', env })
  assert.equal(run('git', 'init', '-q').status, 0)
  const checkScript = fileURLToPath(new URL('./check-app-source.mjs', import.meta.url))
  const runCheck = () => spawnSync(process.execPath, [checkScript, '--root', root], { encoding: 'utf8', env })

  // 干净仓库通过
  assert.equal(runCheck().status, 0)

  // 0) 界面源码出现对号箭头 -> 拦截；写在注释或测试里不算
  const ui = path.join(root, 'apps/pc-ui/src/Badge.tsx')
  fs.mkdirSync(path.dirname(ui), { recursive: true })
  fs.writeFileSync(ui, "export const done = '已完成 ✓'\n")
  const glyph = runCheck()
  assert.notEqual(glyph.status, 0)
  assert.match(glyph.stdout, /Badge\.tsx:1 界面用了 ✓/)
  fs.writeFileSync(ui, "// 旧版用过 → 箭头\nexport const done = '已完成'\n")
  assert.equal(runCheck().status, 0)
  fs.rmSync(ui)

  // 1) pc-ui 测试读取 tablet-rn / tablet（含斜杠、反斜杠、path.join/resolve 分段） -> 拦截
  const pcTest = path.join(root, 'apps/pc-ui/src/cross.test.ts')
  fs.mkdirSync(path.dirname(pcTest), { recursive: true })
  for (const snippet of [
    "const s = '../../apps/tablet-rn/src/Foo.tsx'\n",
    "const s = 'apps\\\\tablet-rn\\\\src\\\\Foo.tsx'\n",
    "const s = path.resolve(__dirname, '..', 'tablet-rn', 'src/App.tsx')\n",
    "const s = path.join(__dirname, '..', '..', 'tablet', 'lib/main.dart')\n",
  ]) {
    fs.writeFileSync(pcTest, snippet)
    const res = runCheck()
    assert.notEqual(res.status, 0, `expected failure for: ${snippet}`)
    assert.match(res.stdout, /禁止跨端源码读取测试/)
  }
  fs.rmSync(pcTest)

  // 2) tablet-rn 测试读取 pc-ui（含斜杠、反斜杠、path.join 分段） -> 拦截
  const rnTest = path.join(root, 'apps/tablet-rn/__tests__/cross.test.ts')
  fs.mkdirSync(path.dirname(rnTest), { recursive: true })
  for (const snippet of [
    "const p = '../../../pc-ui/src/ProductionShell'\n",
    "const p = '..\\\\pc-ui\\\\src\\\\ProductionShell.tsx'\n",
    "const p = path.join(__dirname, '..', '..', 'pc-ui', 'src/ProductionShell.tsx')\n",
  ]) {
    fs.writeFileSync(rnTest, snippet)
    const res = runCheck()
    assert.notEqual(res.status, 0, `expected failure for: ${snippet}`)
    assert.match(res.stdout, /禁止跨端源码读取测试/)
  }
  fs.rmSync(rnTest)

  // 3) 测试中硬编码历史 commit SHA、git merge-base 与删文件自锁门禁（C# 与 JS/TS） -> 拦截
  const csTest = path.join(root, 'tests/LocalDm.UiTests/BadGateTests.cs')
  fs.mkdirSync(path.dirname(csTest), { recursive: true })
  fs.writeFileSync(csTest, [
    'const string sha = "d078fa997949d01cc42575785fe001848bd60557";',
    'RunGit("merge-base", sha, "HEAD");',
    'Assert.NotEqual("D", status);',
    'Assert.DoesNotContain("D", statuses);',
  ].join('\n'))
  let res = runCheck()
  assert.notEqual(res.status, 0)
  assert.match(res.stdout, /git merge-base/)
  assert.match(res.stdout, /Assert\.NotEqual\("D"/)
  assert.match(res.stdout, /40 位历史 Git commit SHA/)
  assert.equal((res.stdout.match(/删文件自锁门禁/g) || []).length, 2)
  fs.rmSync(csTest)

  const jsDeleteBanTest = path.join(root, 'apps/pc-ui/src/delete-ban.test.ts')
  fs.writeFileSync(jsDeleteBanTest, [
    "expect(status).not.toBe('D')",
    'expect(status).not.toEqual("D")',
  ].join('\n'))
  res = runCheck()
  assert.notEqual(res.status, 0)
  assert.equal((res.stdout.match(/删文件自锁门禁/g) || []).length, 2)
  fs.rmSync(jsDeleteBanTest)

  // 清理后恢复通过
  assert.equal(runCheck().status, 0)
})

test('check-app-source 校验 .chatgpt-review.json 仓库 slug、origin 一致性与盲审护栏', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chatgpt-review-guard-'))
  t.after(() => fs.rmSync(root, { force: true, recursive: true }))
  const scriptsDir = path.join(root, 'scripts')
  fs.mkdirSync(scriptsDir, { recursive: true })
  fs.writeFileSync(path.join(scriptsDir, 'design-waivers.json'), JSON.stringify({ approvedWaivers: [] }))

  const env = { ...process.env }
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key]
  const run = (cmd, ...args) => spawnSync(cmd, args, { cwd: root, encoding: 'utf8', env })
  assert.equal(run('git', 'init', '-q').status, 0)

  const checkScript = fileURLToPath(new URL('./check-app-source.mjs', import.meta.url))
  const runCheck = () => spawnSync(process.execPath, [checkScript, '--root', root], { encoding: 'utf8', env })
  const cfgPath = path.join(root, '.chatgpt-review.json')
  const writeCfg = obj => fs.writeFileSync(cfgPath, JSON.stringify(obj, null, 2), 'utf8')

  const validCfg = {
    repo: 'lehu20001216-cpu/localdm',
    base: 'main',
    notes: ['提交信息用中文', '代码审查必须采用匿名盲审（Clean-Room IV&V）'],
    post_comment: false,
  }

  // 1) 无 origin 远端时，合法配置通过
  writeCfg(validCfg)
  assert.equal(runCheck().status, 0)

  // 2) 过期 slug kyrieove/localdm -> 拦截
  writeCfg({ ...validCfg, repo: 'kyrieove/localdm' })
  let res = runCheck()
  assert.notEqual(res.status, 0)
  assert.match(res.stdout, /kyrieove\/localdm/)

  // 3) post_comment: true 且未开启 blind-diff 模式 -> 拦截；显式开启 blind_diff: true -> 通过
  writeCfg({ ...validCfg, post_comment: true })
  res = runCheck()
  assert.notEqual(res.status, 0)
  assert.match(res.stdout, /post_comment/)

  writeCfg({ ...validCfg, post_comment: true, blind_diff: true })
  assert.equal(runCheck().status, 0)

  // 4) notes 缺少盲审规则 -> 拦截
  writeCfg({ ...validCfg, notes: ['提交信息用中文'] })
  res = runCheck()
  assert.notEqual(res.status, 0)
  assert.match(res.stdout, /盲审/)

  // 5) 配置 origin 远端后，repo 必须与 origin 匹配
  assert.equal(run('git', 'remote', 'add', 'origin', 'https://github.com/lehu20001216-cpu/localdm.git').status, 0)
  writeCfg(validCfg)
  assert.equal(runCheck().status, 0)

  writeCfg({ ...validCfg, repo: 'other-owner/localdm' })
  res = runCheck()
  assert.notEqual(res.status, 0)
  assert.match(res.stdout, /git remote origin/)

  // 6) 非法 JSON -> 拦截
  fs.writeFileSync(cfgPath, '{bad json', 'utf8')
  res = runCheck()
  assert.notEqual(res.status, 0)
  assert.match(res.stdout, /JSON 解析失败/)
})
