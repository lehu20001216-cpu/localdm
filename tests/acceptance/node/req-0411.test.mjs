// REQ-0411（Stitch S4-15）：平板导出角色本 PDF 串行逐页拉取、编码与批注。
// 要求：使用有界并发 worker 池（并发峰值 >= 2 且 <= 4），输出页码严格按 1..N 排序，进度单调递增。
// 不使用任何墙钟毫秒阈值。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

const ROOT = process.cwd()

function loadTsModule(relPath, mocks = {}, cache = new Map()) {
  const fullPath = path.resolve(ROOT, relPath)
  if (cache.has(fullPath)) return cache.get(fullPath).exports
  const source = fs.readFileSync(fullPath, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    fileName: fullPath,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  })
  const mod = { exports: {} }
  cache.set(fullPath, mod)
  const localRequire = (spec) => {
    if (Object.prototype.hasOwnProperty.call(mocks, spec)) return mocks[spec]
    if (spec.startsWith('.')) {
      const base = path.resolve(path.dirname(fullPath), spec)
      const resolved = [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')]
        .find((p) => fs.existsSync(p) && fs.statSync(p).isFile())
      if (resolved) return loadTsModule(path.relative(ROOT, resolved), mocks, cache)
    }
    throw new Error(`Unexpected require: ${spec} from ${relPath}`)
  }
  const fn = new Function('require', 'module', 'exports', outputText)
  fn(localRequire, mod, mod.exports)
  return mod.exports
}

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const flushMicrotasks = async (n = 10) => {
  for (let i = 0; i < n; i++) await Promise.resolve()
}

test('REQ-0411 runRolePdfExport 10 页导出有界并发（2..4）、页序严格正确且进度单调不回退', async () => {
  const { runRolePdfExport } = loadTsModule('apps/tablet-rn/src/data/rolePdfTask.ts')
  const PAGE_COUNT = 10
  const metaJson = JSON.stringify({
    sessionId: 'sess-1',
    generation: 1,
    roleId: 'role-a',
    pageCount: PAGE_COUNT,
    claimEpoch: 1,
    transitionEpoch: 1,
    instanceId: 'inst-1',
  })

  let inFlight = 0
  let maxInFlight = 0
  const pageGates = new Map()
  const progressLog = []
  let preparedPages = []

  const api = {
    get: async (url) => {
      if (url.startsWith('/tablet/role/export?')) {
        return { status: 200, text: async () => metaJson, headers: { get: () => 'application/json' } }
      }
      const m = url.match(/\/tablet\/role\/export\/(\d+)\?/)
      assert.ok(m, `unexpected url: ${url}`)
      const pageNum = Number(m[1])
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      const gate = deferred()
      pageGates.set(pageNum, gate)
      await gate.promise
      inFlight -= 1
      return {
        status: 200,
        headers: { get: () => 'image/jpeg' },
        arrayBuffer: async () => new Uint8Array([pageNum]).buffer,
      }
    },
    json: async () => ({ roleId: 'role-a', openedPages: PAGE_COUNT }),
  }

  const app = {
    api,
    sessionId: 'sess-1',
    generation: 1,
    taskIdentityEpoch: 1,
    myRoleId: 'role-a',
    rolePageCount: PAGE_COUNT,
    openedPages: PAGE_COUNT,
    myRole: { displayName: '侦探' },
    readerManifest: null,
  }

  const exportPromise = runRolePdfExport(app, {
    encode: (buf) => String(new Uint8Array(buf)[0]),
    prepare: async (_fileName, pages) => {
      preparedPages = pages.map((p) => Number(p.base64))
      return 'file:///tmp/role.pdf'
    },
    publish: async () => {},
    discard: async () => {},
    onProgress: (p) => progressLog.push(p.page),
  })

  // 驱动所有挂起的页面请求，乱序放行以检验页序重排正确性
  for (let round = 0; round < 20; round++) {
    await flushMicrotasks(12)
    if (pageGates.size === 0) continue
    const entries = Array.from(pageGates.entries()).sort((a, b) => b[0] - a[0])
    pageGates.clear()
    for (const [, g] of entries) g.resolve()
  }

  const result = await exportPromise
  assert.equal(result.ok, true, `导出失败：${result.message}`)
  assert.ok(
    maxInFlight >= 2 && maxInFlight <= 4,
    `在途并发峰值应处于 [2, 4]，实际 maxInFlight=${maxInFlight}`,
  )
  assert.deepEqual(
    preparedPages,
    Array.from({ length: PAGE_COUNT }, (_, i) => i + 1),
    `输出页序错误：${JSON.stringify(preparedPages)}`,
  )
  assert.equal(progressLog.length, PAGE_COUNT, `进度回调次数应为 ${PAGE_COUNT}，实际 ${progressLog.length}`)
  for (let i = 1; i < progressLog.length; i++) {
    assert.ok(progressLog[i] >= progressLog[i - 1], `进度回调回退：${JSON.stringify(progressLog)}`)
  }
})
