// REQ-0401（Stitch S2-12）：共享黑板同步在切局或重连时卡住或丢修改。
// 覆盖 3 个确定性异步竞态：
// 1. flush 进行中切 scope 并入队新操作，旧 flush 结束后新 scope 的待发操作必须被发出。
// 2. restoreSnapshot 异步读取期间到达的实时事件，在 restore 完成后必须保留。
// 3. persistSnapshot 连续写入必须串行化，不能并发覆盖。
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

function makeStore(storageOverrides = {}) {
  const storage = new Map()
  const mockStorage = {
    getPref: async (k) => storage.get(k) ?? null,
    setPref: async (k, v) => { storage.set(k, v) },
    removePref: async (k) => { storage.delete(k) },
    ...storageOverrides,
  }
  const mod = loadTsModule('apps/tablet-rn/src/data/sharedBoardStore.ts', {
    './storage': mockStorage,
  })
  return { store: new mod.SharedBoardStore(), storage }
}

function makeWireEvent(seq, clientOpId, elementId, authorRoleId = 'role-a', text = 'note') {
  return {
    seq,
    clientOpId,
    kind: 'add_element',
    authorRoleId,
    payload: {
      element: {
        id: elementId,
        kind: 'text',
        authorRoleId,
        x: 10,
        y: 20,
        width: 120,
        height: 40,
        text,
        createdAt: 1000 + seq,
        updatedAt: 1000 + seq,
      },
    },
    createdAt: 1000 + seq,
  }
}

const flushMicrotasks = async (n = 8) => {
  for (let i = 0; i < n; i++) await Promise.resolve()
}

test('REQ-0401 flush 进行中切 scope 并入队新操作，旧 flush 结束后新操作被发出', async () => {
  const { store } = makeStore()
  const firstPost = deferred()
  const postedOps = []
  store.setTransport({
    postEvent: async (body) => {
      postedOps.push({ sessionId: body.sessionId, clientOpId: body.clientOpId })
      if (postedOps.length === 1) {
        await firstPost.promise
        return { status: 200, body: { event: makeWireEvent(1, body.clientOpId, 'el-a', 'role-a', 'A') } }
      }
      return { status: 200, body: { event: makeWireEvent(1, body.clientOpId, 'el-b', 'role-b', 'B') } }
    },
    getEvents: async () => ({ status: 200, body: { events: [], viewers: [] } }),
  })

  await store.bind('sess-a', 'role-a', 1)
  store.addCardReference({ cardId: 'card-a', sourceLabel: 'from A' })
  const flushA = store.flushPendingOps()
  await flushMicrotasks()
  assert.equal(postedOps.length, 1)
  assert.equal(postedOps[0].sessionId, 'sess-a')

  // 旧 flush 尚未返回时切换到新 scope B 并入队操作
  await store.bind('sess-b', 'role-b', 1)
  store.addCardReference({ cardId: 'card-b', sourceLabel: 'from B' })
  const flushB = store.flushPendingOps()

  // 完成旧 scope A 的网络请求
  firstPost.resolve()
  await flushA
  await flushB
  await flushMicrotasks(12)

  assert.ok(
    postedOps.some((op) => op.sessionId === 'sess-b'),
    `切 scope 后新操作未被发出，已发送列表：${JSON.stringify(postedOps)}`,
  )
})

test('REQ-0401 restoreSnapshot 异步读取期间到达的实时事件不被覆盖', async () => {
  const getPrefGate = deferred()
  const { store } = makeStore({
    getPref: async () => await getPrefGate.promise,
  })
  const scopeKey = 'sess-1::g1::role-a'
  const snapKey = `localdm:shared-board:v1:${scopeKey}`
  // 触发 bind，使 restoreSnapshot 挂起在 getPref
  const bindPromise = store.bind('sess-1', 'role-a', 1)
  await flushMicrotasks()

  // 读取快照期间到达一条新的实时事件 seq=2
  const liveEvent = makeWireEvent(2, 'op-live-2', 'el-live-2', 'role-b', 'live')
  store.applyIncomingServerEvent(liveEvent)

  // 快照返回仅包含旧事件 seq=1
  const oldSnap = {
    version: 1,
    scopeKey,
    lastSeq: 1,
    committedEvents: [makeWireEvent(1, 'op-old-1', 'el-old-1', 'role-a', 'old')],
    pendingOps: [],
  }
  // 兼容不同前缀的 key：直接在 getPref mock 中返回 snap（若 store 校验 scopeKey，会通过）
  const actualSnapKey = store.snapshotStorageKey ? store.snapshotStorageKey(scopeKey) : snapKey
  void actualSnapKey
  getPrefGate.resolve(JSON.stringify(oldSnap))
  await bindPromise

  const ids = store.elements.map((e) => e.id)
  assert.ok(
    ids.includes('el-old-1') && ids.includes('el-live-2'),
    `快照恢复应合并保留旧事件与实时事件（el-old-1 和 el-live-2），当前元素：${JSON.stringify(ids)}`,
  )
})

test('REQ-0401 persistSnapshot 连续写入必须串行化，避免并发乱序覆盖', async () => {
  let inFlight = 0
  let maxInFlight = 0
  const gates = []
  const savedTexts = []
  const { store } = makeStore({
    setPref: async (_k, v) => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      const parsed = JSON.parse(v)
      const lastLabel = parsed.pendingOps?.at(-1)?.payload?.element?.sourceLabel ?? null
      savedTexts.push(lastLabel)
      const g = deferred()
      gates.push(g)
      await g.promise
      inFlight -= 1
    },
  })

  await store.bind('sess-s', 'role-a', 1)
  store.addCardReference({ cardId: 'card-1', sourceLabel: 'first' })
  store.addCardReference({ cardId: 'card-2', sourceLabel: 'second' })
  await flushMicrotasks()

  assert.equal(maxInFlight, 1, `persistSnapshot 存在并发写入（maxInFlight=${maxInFlight}），未串行化`)

  // 按顺序放行所有挂起的写入
  for (let i = 0; i < 10 && gates.length > 0; i++) {
    const g = gates.shift()
    g.resolve()
    await flushMicrotasks()
  }
  assert.equal(savedTexts.at(-1), 'second')
})
