import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

test('check-doc-links 拦截指向未入库路径的引用，放过历史快照和子项目相对路径', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'doc-links-'))
  t.after(() => fs.rmSync(root, { force: true, recursive: true }))
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key]
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text) }
  const git = (...a) => assert.equal(spawnSync('git', a, { cwd: root, env }).status, 0)
  const script = fileURLToPath(new URL('./check-doc-links.mjs', import.meta.url))
  const run = () => spawnSync(process.execPath, [script, '--root', root], { encoding: 'utf8', env })

  git('init', '-q')
  write('scripts/a.mjs', '')
  write('apps/x/src/kit.tsx', '')
  write('apps/x/README.md', '见 `src/kit.tsx`、[脚本](../../scripts/a.mjs)、`scripts/a.mjs:3`、[外网](https://example.com)。\n')
  write('docs/old.md', '# 旧\n\n> 历史快照：内容停在 2026-12-10。\n\n`scripts/gone.mjs`\n')
  git('add', '-A')
  assert.equal(run().status, 0)

  write('docs/new.md', '跑 `scripts/gone.mjs`，再看 [说明](missing.md)。\n')
  git('add', 'docs/new.md')
  const res = run()
  assert.equal(res.status, 1)
  assert.match(res.stdout, /docs\/new\.md:1 引用的 scripts\/gone\.mjs 不在仓库里/)
  assert.match(res.stdout, /docs\/new\.md:1 引用的 missing\.md 不在仓库里/)

  // 只在本机、没入库的文件也算缺失
  write('scripts/gone.mjs', '')
  write('docs/missing.md', '')
  assert.equal(run().status, 1)
})
