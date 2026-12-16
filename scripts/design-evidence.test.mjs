import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { saveRun, requiredChecks, verifiedRuns, assertSignoff } from './design-evidence.mjs'
import { endpoint, catalog } from './design-webview.mjs'

test('同一版本的模拟、实本、宿主和子集不能互相覆盖', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evidence-'))
  t.after(() => fs.rmSync(root, { force: true, recursive: true }))
  const file = path.join(root, 'proof.png')
  fs.writeFileSync(file, 'original')
  const pages = ['pc/library', 'pc/host']
  const required = requiredChecks('pc', pages)
  const check = () => verifiedRuns(root, 'version', required)
  const add = (mode, list, passed = true) => saveRun(root, {
    uiHash: 'version', mode, results: list.map(pageId => ({ pageId, passed })),
  }, [file])
  add('synthetic', pages)
  add('real-books', pages.slice(0, 1))
  add('webview2', pages.slice(0, 1))
  assert.throws(check, /webview2:pc\/host/)
  add('webview2', pages.slice(1))
  const runs = check()
  const sign = { userQuote: '同意这组印样', review: 'review', platform: 'pc', uiHash: 'version', runs }
  assertSignoff(sign, 'version', 'pc', runs)
  assert.throws(() => assertSignoff(sign, 'version', 'rn', runs))
  assert.throws(() => verifiedRuns(root, 'other', required))
  assert.throws(() => verifiedRuns(root, 'version', []))
  await new Promise(resolve => setTimeout(resolve, 5))
  add('synthetic', ['pc/host'], false)
  assert.throws(check, /未通过 synthetic:pc\/host/)
  await new Promise(resolve => setTimeout(resolve, 5))
  add('synthetic', ['pc/host'])
  assert.throws(() => assertSignoff(sign, 'version', 'pc', check()))
  fs.writeFileSync(file, 'changed')
  assert.throws(check, /印样/)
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

import { compareNodes, fanOverlap } from './design-parity.mjs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

test('宽窄窗口按卡宽计算重叠，独立识别旧壳、SVG、动效及字号偏差', () => {
  assert.equal(fanOverlap([1], false), -14)
  assert.equal(fanOverlap([1,1,1,1], true), -50)
  assert.equal(fanOverlap([1,1,1,1], false), -14)
  const fan = { ratios: [1,1,1,1], narrow: true, overlap: -50 }
  const top = { font: 20, paths: ['M1 2'], motion: [{duration: 200}], children: ['BUTTON'] }
  assert.deepEqual(compareNodes({ fan, top }, { fan, top }), [])
  const errors = compareNodes({ fan, top, input: {} }, {
    fan: { ...fan, overlap: -14 }, top: { font: 12, paths: [], motion: [], children: [] },
  })
  assert.equal(errors.length, 6)
})

test('阶段检查拒绝未知场景、错误基线和越界未跟踪文件', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oracle-stage-'))
  t.after(() => fs.rmSync(root, { force: true, recursive: true }))
  const scripts = path.join(root, 'scripts')
  fs.mkdirSync(scripts)
  for (const name of ['verify-design-oracle', 'design-parity', 'design-evidence', 'design-webview', 'design-task', 'provenance']) {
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

test('check-app-source 校验 .chatgpt-review.json 仓库 slug、盲审约束、post_comment 与无 origin 回退', t => {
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
  const writeCfg = obj => fs.writeFileSync(cfgPath, JSON.stringify(obj, null, 2))

  const validCfg = {
    repo: 'lehu20001216-cpu/localdm',
    base: 'main',
    notes: ['严格执行盲审代码审查，禁止引用或暴露作者身份与提交归属'],
    post_comment: false,
  }

  // 1) 无 origin 远端时仍允许合法配置通过（优雅跳过 origin 比对）
  writeCfg(validCfg)
  assert.equal(runCheck().status, 0)

  // 2) 过期的 kyrieove/localdm 即使无 origin 也必须拦截
  writeCfg({ ...validCfg, repo: 'kyrieove/localdm' })
  let res = runCheck()
  assert.notEqual(res.status, 0)
  assert.match(res.stdout, /kyrieove\/localdm/)

  // 3) 未启用盲审模式时 post_comment: true 必须拦截
  writeCfg({ ...validCfg, post_comment: true })
  res = runCheck()
  assert.notEqual(res.status, 0)
  assert.match(res.stdout, /post_comment/)

  // 4) 缺少盲审规则的 notes 必须拦截
  writeCfg({ ...validCfg, notes: ['提交信息用中文'] })
  res = runCheck()
  assert.notEqual(res.status, 0)
  assert.match(res.stdout, /盲审/)

  // 5) 配置 origin 后，repo 必须与 origin slug 一致
  assert.equal(run('git', 'remote', 'add', 'origin', 'https://github.com/lehu20001216-cpu/localdm.git').status, 0)
  writeCfg({ ...validCfg, repo: 'someone-else/localdm' })
  res = runCheck()
  assert.notEqual(res.status, 0)
  assert.match(res.stdout, /不一致/)

  writeCfg(validCfg)
  assert.equal(runCheck().status, 0)
})
