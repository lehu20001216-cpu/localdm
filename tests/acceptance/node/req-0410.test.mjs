// REQ-0410（Stitch S4-01）：平板手写笔迹、文字笔记和书签只存本机，导出 PDF 不带文字笔记。
// 最小第一步验收：调用 exportRolePdf({ includeLocalInk: true }) 时，
// 导出产物（传给 prepare / printToFileAsync / annotate 的载荷）必须包含本机文字笔记内容。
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

test('REQ-0410 exportRolePdf(includeLocalInk: true) 导出载荷包含文字笔记内容', async () => {
  const noteText = '密室钥匙藏在二楼花瓶底下'
  let capturedAnnotateResult = null
  let capturedPreparePages = null
  let capturedHtml = ''

  const mockRunRolePdfExport = async (_app, ops) => {
    const src = { base64: 'AAA=', contentType: 'image/jpeg' }
    const annotated = ops.annotate ? await ops.annotate(1, src) : src
    capturedAnnotateResult = annotated
    capturedPreparePages = [annotated]
    await ops.prepare('角色-本机批注.pdf', capturedPreparePages)
    return { ok: true, message: 'ok' }
  }

  const mod = loadTsModule('apps/tablet-rn/src/data/rolePdfExport.ts', {
    'expo-print': {
      printToFileAsync: async (opts) => {
        capturedHtml = String(opts?.html ?? '')
        return { uri: 'file:///tmp/out.pdf', numberOfPages: 1 }
      },
    },
    'expo-sharing': { shareAsync: async () => {} },
    'expo-file-system': {
      Directory: class { delete() {} },
      File: class { delete() {} },
    },
    'react-native': { Platform: { OS: 'android' } },
    './nativeBridge': {
      getNativePencilKitModule: () => null,
      getNativeRolePdfModule: () => null,
    },
    './rolePdfStore': {
      rolePdfStore: () => ({ find: async () => null, save: async (_k, u) => u }),
    },
    './rolePdfTask': {
      runRolePdfExport: mockRunRolePdfExport,
      verifyRolePdfIdentity: async () => ({ ok: true, message: 'ok' }),
    },
    './androidRolePdf': {
      prepareAndroidRolePdf: async (pages, print) => {
        const serialized = JSON.stringify(pages)
        capturedHtml = serialized
        await print({ html: serialized, width: 612, height: 792 })
        return 'file:///tmp/android.pdf'
      },
    },
  })

  const mockApp = {
    pencilSessionKey: 'sess-1',
    pencilRoleKey: 'role-a',
    readerNotes: {
      inkReady: true,
      committedStrokesFor: () => [],
      entries: [
        { id: 'n1', page: 1, text: noteText, createdAt: 1000, phaseTitle: '第一幕' },
      ],
      notesFor: (p) => (p === 1 ? [{ id: 'n1', page: 1, text: noteText, createdAt: 1000, phaseTitle: '第一幕' }] : []),
    },
  }

  await mod.exportRolePdf(mockApp, { includeLocalInk: true })

  const blob = JSON.stringify({ capturedAnnotateResult, capturedPreparePages, capturedHtml })
  assert.ok(
    blob.includes(noteText),
    `导出 PDF 载荷中未包含文字笔记「${noteText}」，实际载荷：${blob.slice(0, 300)}`,
  )
})
