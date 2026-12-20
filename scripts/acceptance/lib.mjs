// 验收机制公共工具：参数解析、需求表校验、git 变更读取、新增行解析、临时 worktree 管理。
// 零业务依赖，仅使用 Node 24 内置模块 + yaml + scripts/validate-device-acceptance.mjs。

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { parse as parseYaml } from 'yaml'
import { REQUIRED_CHECK_IDS } from '../validate-device-acceptance.mjs'

export const ACCEPTANCE_GLOBS = Object.freeze([
  'tests/acceptance/**',
  'docs/acceptance/requirements.yaml',
  'scripts/acceptance/**',
  '.github/workflows/acceptance.yml',
  '.github/workflows/acceptance-guard.yml',
])

export const REQUIREMENTS_PATH = 'docs/acceptance/requirements.yaml'
export const REPORTS_GLOB = 'docs/acceptance/reports/*.json'
export const REPORTS_DIR_GLOB = 'docs/acceptance/reports/**'
export const EVIDENCE_DIR_GLOB = 'docs/acceptance/evidence/**'
export const PROPOSALS_DIR_GLOB = 'docs/acceptance/proposals/**'

export const ALLOWED_STATUSES = new Set(['已证实修复', '待真机', '未完成'])
export const ALLOWED_VERIFY = new Set(['auto', 'screenshot', 'device'])
export const ALLOWED_RUNNERS = new Set(['node', 'dotnet'])
export const ALLOWED_ENVIRONMENTS = new Set(['真机', '沙盒', '模拟器', '自动测试'])
export const ALLOWED_BOOK_SOURCES = new Set(['真实', '合成', '无'])
export const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif'])

const REQ_ID_RE = /^REQ-\d{4}$/
const DEVICE_CHECK_SET = new Set(REQUIRED_CHECK_IDS)

export function defaultRoot() {
  return path.resolve(import.meta.dirname, '..', '..')
}

export function normalizePath(p) {
  return String(p || '').replaceAll('\\', '/').replace(/^\.\//, '')
}

export function matches(file, globs) {
  const norm = normalizePath(file)
  if (!norm) return false
  for (const g of globs) {
    if (path.posix.matchesGlob(norm, normalizePath(g))) return true
  }
  return false
}

export function isAcceptanceFile(file) {
  return matches(file, ACCEPTANCE_GLOBS)
}

export function linkedReports(files) {
  return files.map(normalizePath).filter(f => matches(f, [REPORTS_GLOB]))
}

export function git(args, root = defaultRoot(), options = {}) {
  return execFileSync('git', ['-C', root, '-c', 'core.quotepath=false', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  })
}

export function tryGit(args, root = defaultRoot()) {
  try {
    return { ok: true, stdout: git(args, root) }
  } catch (err) {
    return { ok: false, stdout: err.stdout || '', stderr: err.stderr || err.message }
  }
}

export function readFileAtRef(ref, filePath, root = defaultRoot()) {
  const norm = normalizePath(filePath)
  if (!ref || ref === 'WORKTREE') {
    const abs = path.join(root, norm)
    if (!fs.existsSync(abs)) return null
    return fs.readFileSync(abs, 'utf8')
  }
  const spec = ref === '--staged' || ref === 'staged' || ref === ':' ? `:${norm}` : `${ref}:${norm}`
  const res = tryGit(['show', spec], root)
  return res.ok ? res.stdout : null
}

export function fileExistsAtRef(ref, filePath, root = defaultRoot()) {
  const norm = normalizePath(filePath)
  if (!ref || ref === 'WORKTREE') {
    return fs.existsSync(path.join(root, norm))
  }
  const spec = ref === '--staged' || ref === 'staged' || ref === ':' ? `:${norm}` : `${ref}:${norm}`
  return tryGit(['cat-file', '-e', spec], root).ok
}

export function parseRequirementsYaml(rawText, sourceLabel = REQUIREMENTS_PATH) {
  let doc
  try {
    doc = parseYaml(rawText)
  } catch (err) {
    throw new Error(`${sourceLabel} YAML 解析失败：${err.message}`)
  }
  const errors = []
  if (!doc || typeof doc !== 'object') {
    throw new Error(`${sourceLabel} 内容必须是 YAML 对象`)
  }
  if (doc.version !== 1) {
    errors.push(`version 必须为 1（当前：${String(doc.version)}）`)
  }
  if (!Array.isArray(doc.executors) || doc.executors.some(e => typeof e !== 'string' || !e.trim())) {
    errors.push('executors 必须是非空字符串数组（允许为空数组）')
  }
  if (!Array.isArray(doc.requirements)) {
    errors.push('requirements 必须是数组')
  }

  const byId = new Map()
  const reqs = Array.isArray(doc.requirements) ? doc.requirements : []
  reqs.forEach((req, idx) => {
    const prefix = `requirements[${idx}]`
    if (!req || typeof req !== 'object') {
      errors.push(`${prefix} 必须是对象`)
      return
    }
    const id = typeof req.id === 'string' ? req.id.trim() : ''
    if (!REQ_ID_RE.test(id)) {
      errors.push(`${prefix}.id 不合法（需匹配 ^REQ-\\d{4}$）：${String(req.id)}`)
    } else if (byId.has(id)) {
      errors.push(`${prefix}.id 重复：${id}`)
    } else {
      byId.set(id, req)
    }

    for (const field of ['quote', 'given', 'when', 'then']) {
      if (typeof req[field] !== 'string' || !req[field].trim()) {
        errors.push(`${id || prefix} 缺少非空字段 ${field}`)
      }
    }
    if (typeof req.signed !== 'boolean') {
      errors.push(`${id || prefix}.signed 必须是布尔值`)
    }
    if (!Array.isArray(req.allowed_paths) || req.allowed_paths.length === 0 || req.allowed_paths.some(p => typeof p !== 'string' || !p.trim())) {
      errors.push(`${id || prefix}.allowed_paths 必须是非空路径模式数组`)
    }
    if (!ALLOWED_VERIFY.has(req.verify)) {
      errors.push(`${id || prefix}.verify 非法：${String(req.verify)}（允许：auto | screenshot | device）`)
    }
    if (!ALLOWED_STATUSES.has(req.status)) {
      errors.push(`${id || prefix}.status 非法：${String(req.status)}（允许：已证实修复 | 待真机 | 未完成）`)
    }
    if (req.verify === 'auto') {
      if (!Array.isArray(req.tests) || req.tests.length === 0) {
        errors.push(`${id || prefix} verify=auto 时 tests 必须至少有一条`)
      }
    }
    if (req.tests !== undefined) {
      if (!Array.isArray(req.tests)) {
        errors.push(`${id || prefix}.tests 必须是数组`)
      } else {
        req.tests.forEach((t, ti) => {
          if (!t || typeof t !== 'object') {
            errors.push(`${id || prefix}.tests[${ti}] 必须是对象`)
            return
          }
          if (!ALLOWED_RUNNERS.has(t.runner)) {
            errors.push(`${id || prefix}.tests[${ti}].runner 非法：${String(t.runner)}（允许：node | dotnet）`)
          }
          if (typeof t.target !== 'string' || !t.target.trim()) {
            errors.push(`${id || prefix}.tests[${ti}].target 必须是非空字符串`)
          }
        })
      }
    }
    if (req.device_check !== undefined && req.device_check !== null && req.device_check !== '') {
      if (typeof req.device_check !== 'string' || !DEVICE_CHECK_SET.has(req.device_check)) {
        errors.push(`${id || prefix}.device_check 不在 device-acceptance.json 已知检查列表中：${String(req.device_check)}`)
      }
    }
  })

  if (errors.length > 0) {
    throw new Error(`${sourceLabel} 校验失败：\n${errors.join('\n')}`)
  }

  return {
    version: doc.version,
    executors: doc.executors.map(e => e.trim()),
    requirements: reqs,
    byId,
  }
}

export function loadRequirements(root = defaultRoot(), ref = 'WORKTREE') {
  const raw = readFileAtRef(ref, REQUIREMENTS_PATH, root)
  if (raw === null) {
    throw new Error(`找不到需求追溯表：${REQUIREMENTS_PATH}`)
  }
  return parseRequirementsYaml(raw, ref === 'WORKTREE' ? REQUIREMENTS_PATH : `${ref}:${REQUIREMENTS_PATH}`)
}

export function tryLoadRequirements(root = defaultRoot(), ref = 'WORKTREE') {
  const raw = readFileAtRef(ref, REQUIREMENTS_PATH, root)
  if (raw === null) return null
  return parseRequirementsYaml(raw, ref === 'WORKTREE' ? REQUIREMENTS_PATH : `${ref}:${REQUIREMENTS_PATH}`)
}

export function changedFiles(baseOrMode, head, root = defaultRoot()) {
  let out = ''
  if (baseOrMode === '--staged' || baseOrMode === 'staged') {
    out = git(['diff', '--cached', '--name-only', '--no-renames'], root)
  } else {
    out = git(['diff', '--name-only', '--no-renames', baseOrMode, head], root)
  }
  const seen = new Set()
  const files = []
  for (const line of out.split(/\r?\n/)) {
    const norm = normalizePath(line.trim())
    if (norm && !seen.has(norm)) {
      seen.add(norm)
      files.push(norm)
    }
  }
  return files
}

export function stagedAuthor(root = defaultRoot()) {
  const ident = git(['var', 'GIT_AUTHOR_IDENT'], root).trim()
  const idx = ident.indexOf(' <')
  return (idx >= 0 ? ident.slice(0, idx) : ident).trim()
}

// prAuthor：CI 传入的 PR 发起人登录名。提交作者名能随便写，PR 发起人改不了。
export function commitAuthors(base, head, root = defaultRoot(), prAuthor = null) {
  if (base === '--staged' || base === 'staged') {
    return [stagedAuthor(root)].filter(Boolean)
  }
  const out = git(['log', '--format=%an', `${base}..${head}`], root)
  const seen = new Set(prAuthor ? [prAuthor] : [])
  for (const line of out.split(/\r?\n/)) {
    const name = line.trim()
    if (name) seen.add(name)
  }
  return [...seen]
}

export function parseAddedLinesFromDiff(diffText) {
  const ranges = []
  const re = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm
  let m
  while ((m = re.exec(diffText)) !== null) {
    const start = Number.parseInt(m[1], 10)
    const count = m[2] === undefined ? 1 : Number.parseInt(m[2], 10)
    if (count === 0) continue
    ranges.push({ start, end: start + count - 1 })
  }
  return ranges
}

export function addedLines(base, head, file, root = defaultRoot()) {
  const norm = normalizePath(file)
  const out = git(['diff', '-U0', '--no-color', base, head, '--', norm], root)
  return parseAddedLinesFromDiff(out)
}

export async function withWorktree(ref, fn, root = defaultRoot()) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'localdm-acc-'))
  // 临时 worktree 没有依赖：链到主仓的 node_modules，验收测试才能 import yaml 等包。
  const depsLink = path.join(tmp, 'node_modules')
  let linked = false
  try {
    git(['-c', 'core.hooksPath=/dev/null', 'worktree', 'add', '--detach', tmp, ref], root)
    const deps = path.join(root, 'node_modules')
    if (fs.existsSync(deps) && !fs.existsSync(depsLink)) {
      fs.symlinkSync(deps, depsLink, process.platform === 'win32' ? 'junction' : 'dir')
      linked = true
    }
    return await fn(tmp)
  } finally {
    // 先拆链接再删目录，删除不会顺着链接进到主仓的 node_modules。
    if (linked) fs.unlinkSync(depsLink)
    tryGit(['worktree', 'remove', '--force', tmp], root)
    try {
      fs.rmSync(tmp, { recursive: true, force: true })
    } catch {
      // 忽略 Windows 临时目录释放延迟
    }
  }
}

export function parseArgs(argv = process.argv.slice(2)) {
  const opts = {
    base: null,
    head: null,
    staged: false,
    json: false,
    root: defaultRoot(),
    stage: null,
    budgetSec: 300,
    sample: 2,
    prAuthor: null,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--staged') opts.staged = true
    else if (a === '--json') opts.json = true
    else if (a === '--base') opts.base = argv[++i]
    else if (a === '--head') opts.head = argv[++i]
    else if (a === '--root') opts.root = path.resolve(argv[++i])
    else if (a === '--stage') opts.stage = argv[++i]
    else if (a === '--budget-sec') opts.budgetSec = Number.parseInt(argv[++i], 10)
    else if (a === '--sample') opts.sample = Number.parseInt(argv[++i], 10)
    else if (a === '--pr-author') opts.prAuthor = argv[++i]
    else throw new Error(`未知参数：${a}`)
  }
  return opts
}

export function emitResult({ ok, lines = [], warnings = [], data = {}, json = false }) {
  if (json) {
    console.log(JSON.stringify({ ok, lines, warnings, ...data }, null, 2))
  } else {
    for (const w of warnings) console.log(w)
    for (const l of lines) console.log(l)
    console.log(`结果：${ok ? '通过' : '失败'}`)
  }
  return ok ? 0 : 1
}

export function expectedTestCommands(testEntry) {
  if (testEntry.runner === 'node') {
    return [`node --test ${testEntry.target}`]
  }
  if (testEntry.runner === 'dotnet') {
    return [
      `dotnet test tests/acceptance/dotnet --filter "${testEntry.target}"`,
      `dotnet test tests/acceptance/dotnet --filter ${testEntry.target}`,
      `dotnet test tests/acceptance/dotnet --no-build --filter "${testEntry.target}"`,
      `dotnet test tests/acceptance/dotnet --no-build --filter ${testEntry.target}`,
    ]
  }
  return []
}
