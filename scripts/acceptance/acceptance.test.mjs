// 验收机制脚本单元测试（node:test）。
// 在临时目录 git init 造小仓库夹具，不触碰本仓库业务代码，不跑 Stryker 本体。

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { describe, it } from 'node:test'

import { addedLines, parseAddedLinesFromDiff, withWorktree } from './lib.mjs'
import { runGuard } from './guard.mjs'
import { runVerifyReport } from './verify-report.mjs'
import { runFailToPass } from './fail-to-pass.mjs'
import { runMutate } from './mutate.mjs'

const SAMPLE_YAML = `version: 1
executors:
  - "google-labs-stitch[bot]"
requirements:
  - id: REQ-0001
    quote: "修复存储读取"
    signed: true
    given: "已保存文件"
    when: "调用读取"
    then: "返回正确内容"
    allowed_paths:
      - "src/storage/**"
    verify: auto
    tests:
      - runner: node
        target: tests/acceptance/node/req-0001.test.mjs
    status: 未完成
`

function gitIn(dir, args, env = {}) {
  return execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'NormalAuthor',
      GIT_AUTHOR_EMAIL: 'normal@example.com',
      GIT_COMMITTER_NAME: 'NormalAuthor',
      GIT_COMMITTER_EMAIL: 'normal@example.com',
      ...env,
    },
  }).trim()
}

function writeRel(root, rel, content) {
  const abs = path.join(root, rel)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, content, 'utf8')
}

function makeTempRepo(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'localdm-acc-test-'))
  try {
    gitIn(dir, ['init', '-b', 'main'])
    writeRel(dir, 'docs/acceptance/requirements.yaml', SAMPLE_YAML)
    writeRel(dir, 'src/storage/read.js', 'export const read = () => 1\n')
    writeRel(dir, 'src/other/file.js', 'export const other = () => 1\n')
    writeRel(dir, 'tests/acceptance/node/req-0001.test.mjs', '// test stub\n')
    gitIn(dir, ['add', '.'])
    gitIn(dir, ['commit', '-m', 'base'])
    const baseSha = gitIn(dir, ['rev-parse', 'HEAD'])
    return fn(dir, baseSha)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

function commitAs(dir, authorName, message) {
  gitIn(dir, ['add', '-A'])
  gitIn(dir, ['commit', '-m', message], {
    GIT_AUTHOR_NAME: authorName,
    GIT_AUTHOR_EMAIL: `${authorName.replace(/\W+/g, '_')}@example.com`,
    GIT_COMMITTER_NAME: authorName,
    GIT_COMMITTER_EMAIL: `${authorName.replace(/\W+/g, '_')}@example.com`,
  })
  return gitIn(dir, ['rev-parse', 'HEAD'])
}

describe('lib.addedLines', () => {
  it('解析 @@ +a,b @@ 含 b=0 和省略 ,b', () => {
    const sample = [
      '@@ -10,2 +10,0 @@',
      '-old1',
      '-old2',
      '@@ -20 +25 @@',
      '-a',
      '+b',
      '@@ -30,0 +40,3 @@',
      '+x',
      '+y',
      '+z',
    ].join('\n')
    assert.deepEqual(parseAddedLinesFromDiff(sample), [
      { start: 25, end: 25 },
      { start: 40, end: 42 },
    ])
  })

  it('在真实 git 仓库中解析新增与删除行', () => {
    makeTempRepo((dir, baseSha) => {
      writeRel(dir, 'src/storage/read.js', 'export const read = () => 2\nexport const extra = () => 3\n')
      const headSha = commitAs(dir, 'NormalAuthor', 'edit read.js')
      assert.deepEqual(addedLines(baseSha, headSha, 'src/storage/read.js', dir), [
        { start: 1, end: 2 },
      ])
    })
  })
})

describe('guard.mjs', () => {
  it('验收文件和非验收文件混改 → 失败', () => {
    makeTempRepo((dir, baseSha) => {
      writeRel(dir, 'tests/acceptance/node/req-0001.test.mjs', '// changed\n')
      writeRel(dir, 'src/storage/read.js', 'export const read = () => 2\n')
      const headSha = commitAs(dir, 'Claude', 'mixed change')
      const res = runGuard({ base: baseSha, head: headSha, root: dir })
      assert.equal(res.ok, false)
      const joined = res.lines.join('\n')
      assert.match(joined, /验收文件/)
      assert.match(joined, /非验收文件/)
    })
  })

  it('只改验收文件但提交作者在 executors 里 → 失败', () => {
    makeTempRepo((dir, baseSha) => {
      writeRel(dir, 'tests/acceptance/node/req-0001.test.mjs', '// relaxed\n')
      const headSha = commitAs(dir, 'google-labs-stitch[bot]', 'bot edits test')
      const res = runGuard({ base: baseSha, head: headSha, root: dir })
      assert.equal(res.ok, false)
      assert.match(res.lines.join('\n'), /执行者/)
    })
  })

  it('有汇报且改了 allowed_paths 外的文件 → 失败并列出该文件', () => {
    makeTempRepo((dir, baseSha) => {
      writeRel(dir, 'src/storage/read.js', 'export const read = () => 2\n')
      writeRel(dir, 'src/other/file.js', 'export const other = () => 99\n')
      writeRel(dir, 'docs/acceptance/reports/req-0001.json', JSON.stringify({ requirement: 'REQ-0001', claims: [] }))
      const headSha = commitAs(dir, 'google-labs-stitch[bot]', 'out of scope')
      const res = runGuard({ base: baseSha, head: headSha, root: dir })
      assert.equal(res.ok, false)
      assert.match(res.lines.join('\n'), /src\/other\/file\.js/)
    })
  })

  it('执行者无汇报只改 proposals → 通过', () => {
    makeTempRepo((dir, baseSha) => {
      writeRel(dir, 'docs/acceptance/proposals/p1.md', '# 建议\n')
      const headSha = commitAs(dir, 'google-labs-stitch[bot]', 'proposal only')
      const res = runGuard({ base: baseSha, head: headSha, root: dir })
      assert.equal(res.ok, true)
    })
  })

  it('执行者无汇报改别处 → 失败', () => {
    makeTempRepo((dir, baseSha) => {
      writeRel(dir, 'src/storage/read.js', 'export const read = () => 9\n')
      const headSha = commitAs(dir, 'google-labs-stitch[bot]', 'unapproved work')
      const res = runGuard({ base: baseSha, head: headSha, root: dir })
      assert.equal(res.ok, false)
      assert.match(res.lines.join('\n'), /src\/storage\/read\.js/)
    })
  })

  it('普通作者无汇报 → 通过', () => {
    makeTempRepo((dir, baseSha) => {
      writeRel(dir, 'src/other/file.js', 'export const other = () => 2\n')
      const headSha = commitAs(dir, 'NormalAuthor', 'normal commit')
      const res = runGuard({ base: baseSha, head: headSha, root: dir })
      assert.equal(res.ok, true)
      assert.match(res.lines.join('\n'), /未关联需求/)
    })
  })
})

describe('verify-report.mjs', () => {
  async function runWithReport(claimOverrides, execStatus = 0, author = 'NormalAuthor', prAuthor = null, platform = process.platform) {
    return makeTempRepo(async (dir, baseSha) => {
      writeRel(dir, 'docs/acceptance/evidence/REQ-0001/out.txt', 'ok\n')
      const claim = {
        statement: '修复了存储读取逻辑',
        status: '已证实修复',
        evidence: ['docs/acceptance/evidence/REQ-0001/out.txt'],
        command: 'node --test tests/acceptance/node/req-0001.test.mjs',
        expect_exit: 0,
        commit: baseSha,
        environment: '自动测试',
        book_source: '无',
        ...claimOverrides,
      }
      writeRel(dir, 'docs/acceptance/reports/req-0001.json', JSON.stringify({
        requirement: 'REQ-0001',
        claims: [claim],
      }, null, 2))
      const headSha = commitAs(dir, author, 'add report')
      return runVerifyReport({
        base: baseSha,
        head: headSha,
        root: dir,
        prAuthor,
        platform,
        sample: 2,
        execCommand: async () => ({ status: execStatus, output: '' }),
        useWorktree: async (_ref, fn) => fn(dir),
      })
    })
  }

  it('非 Windows 上不抽样重跑 dotnet 命令（WPF 测试工程只能在 Windows 跑）', async () => {
    const claim = { status: '未完成', command: 'dotnet test tests/acceptance/dotnet --filter X' }
    const linux = await runWithReport(claim, 1, 'NormalAuthor', null, 'linux')
    assert.equal(linux.ok, true)
    assert.equal(linux.data.sampled, 0)
    const win = await runWithReport(claim, 0, 'NormalAuthor', null, 'win32')
    assert.equal(win.data.sampled, 1)
  })

  it('environment=沙盒 且 status=已证实修复 → 失败', async () => {
    const res = await runWithReport({ environment: '沙盒', status: '已证实修复' })
    assert.equal(res.ok, false)
    assert.match(res.lines.join('\n'), /沙盒/)
  })

  it('verify=auto 用 environment=自动测试 + 命令在 tests 里 → 通过', async () => {
    const res = await runWithReport({
      environment: '自动测试',
      command: 'node --test tests/acceptance/node/req-0001.test.mjs',
      expect_exit: 0,
    }, 0)
    assert.equal(res.ok, true)
  })

  it('命令带 ; → 失败', async () => {
    const res = await runWithReport({
      status: '未完成',
      command: 'node --test tests/acceptance/node/req-0001.test.mjs; echo hi',
    })
    assert.equal(res.ok, false)
    assert.match(res.lines.join('\n'), /禁止/)
  })

  it('命令不在白名单 → 失败', async () => {
    const res = await runWithReport({
      status: '未完成',
      command: 'rm -rf /tmp/foo',
    })
    assert.equal(res.ok, false)
    assert.match(res.lines.join('\n'), /白名单/)
  })

  it('已证实修复但证据为空 → 失败', async () => {
    const res = await runWithReport({ evidence: [] })
    assert.equal(res.ok, false)
    assert.match(res.lines.join('\n'), /没有证据/)
  })

  it('执行者提交写 environment=真机 → 失败', async () => {
    const res = await runWithReport({ environment: '真机', status: '待真机' }, 0, 'google-labs-stitch[bot]')
    assert.equal(res.ok, false)
    assert.match(res.lines.join('\n'), /执行者没有真机/)
  })

  it('提交作者改了名，但 PR 发起人是执行者 → 仍按执行者判', async () => {
    const res = await runWithReport({ environment: '真机', status: '待真机' }, 0, 'SomeoneElse', 'google-labs-stitch[bot]')
    assert.equal(res.ok, false)
    assert.match(res.lines.join('\n'), /执行者没有真机/)
  })

  it('expect_exit 对不上 → 失败', async () => {
    const res = await runWithReport({
      environment: '自动测试',
      command: 'node --test tests/acceptance/node/req-0001.test.mjs',
      expect_exit: 0,
    }, 1)
    assert.equal(res.ok, false)
    assert.match(res.lines.join('\n'), /退出码不符/)
  })
})

describe('fail-to-pass.mjs', () => {
  async function runF2P(baseRun, headRun) {
    return makeTempRepo(async (dir, baseSha) => {
      writeRel(dir, 'docs/acceptance/reports/req-0001.json', JSON.stringify({
        requirement: 'REQ-0001',
        claims: [],
      }))
      const headSha = commitAs(dir, 'NormalAuthor', 'report')
      return runFailToPass({
        base: baseSha,
        head: headSha,
        root: dir,
        useWorktree: async (ref, fn) => fn(ref === baseSha ? 'BASE_WT' : 'HEAD_WT'),
        runTest: async (_runner, _target, wt) => (wt === 'BASE_WT' ? baseRun : headRun),
      })
    })
  }

  it('基线就通过 → 无效', async () => {
    const res = await runF2P(
      { status: 0, output: '# tests 1\n# pass 1', ms: 120 },
      { status: 0, output: '# tests 1\n# pass 1', ms: 110 },
    )
    assert.equal(res.ok, false)
    assert.match(res.lines.join('\n'), /基线上没失败/)
  })

  it('# tests 0 → 无效', async () => {
    const res = await runF2P(
      { status: 0, output: '# tests 0\n# pass 0', ms: 50 },
      { status: 0, output: '# tests 0\n# pass 0', ms: 50 },
    )
    assert.equal(res.ok, false)
    assert.match(res.lines.join('\n'), /零命中/)
  })

  it('基线失败修后通过 → 有效', async () => {
    const res = await runF2P(
      { status: 1, output: '# tests 1\n# fail 1', ms: 200 },
      { status: 0, output: '# tests 1\n# pass 1', ms: 180 },
    )
    assert.equal(res.ok, true)
    assert.match(res.lines.join('\n'), /有效/)
  })
})

describe('mutate.mjs', () => {
  it('改动行为空 → 退出 0', async () => {
    const res = await makeTempRepo(async (dir, baseSha) => {
      writeRel(dir, 'docs/acceptance/reports/req-0001.json', JSON.stringify({
        requirement: 'REQ-0001',
        claims: [],
      }))
      const headSha = commitAs(dir, 'NormalAuthor', 'report only')
      return runMutate({ base: baseSha, head: headSha, root: dir })
    })
    assert.equal(res.ok, true)
    assert.match(res.lines.join('\n'), /没有可变异的改动行/)
  })

  it('超时分支：先缩范围重试一次，仍超时则警告且不拦合并', async () => {
    const calls = []
    const res = await makeTempRepo(async (dir, baseSha) => {
      writeRel(dir, 'src/storage/read.js', 'export const read = () => 2\n')
      writeRel(dir, 'src/storage/helper.js', 'export const helper = () => 3\n')
      writeRel(dir, 'docs/acceptance/reports/req-0001.json', JSON.stringify({
        requirement: 'REQ-0001',
        claims: [{
          statement: '只改了 read.js 的边界条件',
          evidence: ['docs/acceptance/evidence/REQ-0001/read.js.txt'],
        }],
      }))
      const headSha = commitAs(dir, 'NormalAuthor', 'edit storage')
      return runMutate({
        base: baseSha,
        head: headSha,
        root: dir,
        budgetSec: 1,
        runStryker: ({ entries }) => {
          calls.push(entries.map(e => e.file))
          return { timedOut: true, survived: [], elapsedSec: 1.5, output: '' }
        },
      })
    })
    assert.equal(res.ok, true)
    assert.equal(calls.length, 2)
    assert.deepEqual(calls[1], ['src/storage/read.js'])
    assert.match(res.warnings.join('\n'), /警告：变异测试超时/)
  })
})

describe('平台与依赖', () => {
  it('临时 worktree 能用主仓依赖，清理后主仓依赖还在', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'localdm-acc-test-'))
    try {
      gitIn(dir, ['init', '-b', 'main'])
      writeRel(dir, 'a.txt', 'a\n')
      gitIn(dir, ['add', '.'])
      gitIn(dir, ['commit', '-m', 'base'])
      writeRel(dir, 'node_modules/marker/index.js', 'export default 1\n')
      let seen = false
      await withWorktree('HEAD', async (wt) => {
        seen = fs.existsSync(path.join(wt, 'node_modules', 'marker', 'index.js'))
      }, dir)
      assert.equal(seen, true)
      assert.ok(fs.existsSync(path.join(dir, 'node_modules', 'marker', 'index.js')), '清理 worktree 时删掉了主仓依赖')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
