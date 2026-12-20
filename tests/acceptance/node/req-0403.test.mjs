// REQ-0403（Stitch S2-16）：切换角色或会话会串漏或覆盖个人时间线。
// 覆盖 3 个确定性竞态：
// 1. 切换 scope 时必须在 await getPref 之前同步清空旧 scope 的时间线数组。
// 2. A -> B -> A 快速切换时，慢返回的旧 A 读取不得覆盖新 A 的状态。
// 3. 连续两次写入必须串行化，不能并发调用 setPref。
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
      if (resolved) {
        return loadTsModule(path.relative(ROOT, resolved), mocks, cache)
      }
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

const flushMicrotasks = async (n = 8) => {
  for (let i = 0; i < n; i++) await Promise.resolve()
}

function makeTimelineStore(storageOverrides = {}) {
  const storage = new Map()
  const mockStorage = {
    getPref: async (k) => storage.get(k) ?? null,
    setPref: async (k, v) => { storage.set(k, v) },
    removePref: async (k) => { storage.delete(k) },
    ...storageOverrides,
  }
  const mod = loadTsModule('apps/tablet-rn/src/data/personalTimelineStore.ts', {
    './storage': mockStorage,
  })
  return { store: new mod.PersonalTimelineStore(), storage }
}

function makePayload(label) {
  return JSON.stringify({
    version: 1,
    ticks: [{ id: `t-${label}`, label, order: 0 }],
    lanes: [{ id: 'self', label: '我', roleId: 'role-a', isSelf: true, order: 0 }],
    events: [{ id: `e-${label}`, laneId: 'self', tickId: `t-${label}`, title: label }],
    cellStrokes: {},
    tickStrokes: {},
    laneNameStrokes: {},
    cellSpans: {},
    colWidths: {},
    rowHeights: {},
  })
}

test('REQ-0403 bind 切换 scope 时在 await getPref 前同步清空旧数据', async () => {
  const bRead = deferred()
  let readCount = 0
  const { store } = makeTimelineStore({
    getPref: async () => {
      readCount += 1
      if (readCount === 1) return makePayload('old-A')
      return await bRead.promise
    },
  })

  await store.bind('sess-1', 'role-a', 1)
  assert.equal(store.getTicks().length, 1)
  assert.equal(store.getEvents().length, 1)

  const bindB = store.bind('sess-1', 'role-b', 1)
  // getPref(B) 尚未 resolve，旧 A 的时间线数据必须已被同步清空
  assert.equal(store.getTicks().length, 0, '切 scope 后 ticks 未在 await 前同步清空')
  assert.equal(store.getEvents().length, 0, '切 scope 后 events 未在 await 前同步清空')

  bRead.resolve(null)
  await bindB
})

test('REQ-0403 A->B->A 快速切换时延迟返回的旧 A 读取不得覆盖新 A', async () => {
  const staleARead = deferred()
  const freshARead = deferred()
  const bRead = deferred()
  let aReads = 0
  const { store } = makeTimelineStore({
    getPref: async (k) => {
      if (k.includes('role-b')) return await bRead.promise
      aReads += 1
      return aReads === 1 ? await staleARead.promise : await freshARead.promise
    },
  })

  const bindA1 = store.bind('sess-1', 'role-a', 1)
  await flushMicrotasks()
  const bindB = store.bind('sess-1', 'role-b', 1)
  await flushMicrotasks()
  const bindA2 = store.bind('sess-1', 'role-a', 1)
  await flushMicrotasks()

  bRead.resolve(null)
  freshARead.resolve(makePayload('fresh-A'))
  await bindB
  await bindA2
  assert.equal(store.getTicks()[0]?.label, 'fresh-A')

  // 延迟返回旧的 A 读取，不得覆盖 fresh-A
  staleARead.resolve(makePayload('stale-A'))
  await bindA1
  await flushMicrotasks()

  assert.equal(
    store.getTicks()[0]?.label,
    'fresh-A',
    `延迟返回的旧 A 读取覆盖了新 A：实际为 ${store.getTicks()[0]?.label}`,
  )
})

test('REQ-0403 连续两次写入必须串行化，不并发调用 setPref', async () => {
  let inFlight = 0
  let maxInFlight = 0
  const gates = []
  const { store } = makeTimelineStore({
    setPref: async () => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      const g = deferred()
      gates.push(g)
      await g.promise
      inFlight -= 1
    },
  })

  await store.bind('sess-1', 'role-a', 1)
  store.insertTick({ label: '第一幕' })
  store.insertTick({ label: '第二幕' })
  await flushMicrotasks()

  assert.equal(maxInFlight, 1, `persist 存在并发写入（maxInFlight=${maxInFlight}），未串行化`)

  while (gates.length > 0) {
    gates.shift().resolve()
    await flushMicrotasks()
  }
})
