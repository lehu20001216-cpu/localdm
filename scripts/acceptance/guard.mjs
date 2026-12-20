#!/usr/bin/env node
// 验收文件锁定、修改范围与巡检建议目录守卫。
// 用法：
//   node scripts/acceptance/guard.mjs --staged [--json] [--root <dir>]
//   node scripts/acceptance/guard.mjs --base <ref> --head <ref> [--json] [--root <dir>]

import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  EVIDENCE_DIR_GLOB,
  PROPOSALS_DIR_GLOB,
  REPORTS_DIR_GLOB,
  REQUIREMENTS_PATH,
  changedFiles,
  commitAuthors,
  emitResult,
  isAcceptanceFile,
  linkedReports,
  matches,
  parseArgs,
  readFileAtRef,
  tryLoadRequirements,
} from './lib.mjs'

export function runGuard({ base, head, staged = false, root, prAuthor = null }) {
  if (!staged && (!base || !head)) {
    throw new Error('guard.mjs 需要 --staged，或同时提供 --base <ref> 与 --head <ref>')
  }

  const modeBase = staged ? '--staged' : base
  const contentRef = staged ? '--staged' : head
  const files = changedFiles(modeBase, head, root)
  const authors = commitAuthors(modeBase, head, root, prAuthor)
  const reports = linkedReports(files)
  const accFiles = files.filter(isAcceptanceFile)
  const nonAccFiles = files.filter(f => !isAcceptanceFile(f))

  const failures = []
  const notes = []

  // executors 优先读 base（防止执行者在同一次提交里把自己从名单移除）
  let reqDocForExecutors = null
  if (!staged) {
    try {
      reqDocForExecutors = tryLoadRequirements(root, base)
    } catch {
      reqDocForExecutors = null
    }
  }
  if (!reqDocForExecutors) {
    try {
      reqDocForExecutors = tryLoadRequirements(root, 'HEAD')
    } catch {
      reqDocForExecutors = null
    }
  }
  if (!reqDocForExecutors) {
    try {
      reqDocForExecutors = tryLoadRequirements(root, contentRef)
    } catch {
      reqDocForExecutors = null
    }
  }
  if (!reqDocForExecutors) {
    try {
      reqDocForExecutors = tryLoadRequirements(root, 'WORKTREE')
    } catch {
      reqDocForExecutors = null
    }
  }

  const executors = reqDocForExecutors ? reqDocForExecutors.executors : []
  const execAuthors = authors.filter(a => executors.includes(a))

  // 1. 锁定（选 A）：验收文件与非验收文件不能混改
  if (accFiles.length > 0 && nonAccFiles.length > 0) {
    failures.push(`失败：验收文件与非验收文件混在同一次改动中`)
    failures.push(`验收文件：${accFiles.join('、')}`)
    failures.push(`非验收文件：${nonAccFiles.join('、')}`)
  }

  // 2. 锁定（作者）：执行者不能修改任何验收文件
  if (accFiles.length > 0 && execAuthors.length > 0) {
    failures.push(`失败：执行者（${execAuthors.join('、')}）不得修改验收文件：${accFiles.join('、')}`)
  }

  // 3. 范围：有汇报文件时，校验需求编号与 allowed_paths 并集
  const linkedReqIds = []
  if (reports.length > 0) {
    let reqDoc = null
    try {
      reqDoc = (!staged && tryLoadRequirements(root, base)) || tryLoadRequirements(root, contentRef) || tryLoadRequirements(root, 'WORKTREE')
    } catch (err) {
      failures.push(`失败：${err.message}`)
    }

    if (!reqDoc) {
      failures.push(`失败：有汇报文件但缺少 ${REQUIREMENTS_PATH}`)
    } else {
      const allowed = new Set([REPORTS_DIR_GLOB, EVIDENCE_DIR_GLOB])
      for (const reportPath of reports) {
        const raw = readFileAtRef(contentRef, reportPath, root)
        if (raw === null) {
          failures.push(`失败：无法读取汇报文件 ${reportPath}`)
          continue
        }
        let parsed
        try {
          parsed = JSON.parse(raw)
        } catch (err) {
          failures.push(`失败：汇报文件 JSON 解析失败 (${reportPath})：${err.message}`)
          continue
        }
        const reqId = typeof parsed?.requirement === 'string' ? parsed.requirement.trim() : ''
        const req = reqDoc.byId.get(reqId)
        if (!req) {
          failures.push(`失败：汇报 ${reportPath} 引用了不存在的需求编号：${reqId || '(空)'}`)
          continue
        }
        if (!linkedReqIds.includes(reqId)) linkedReqIds.push(reqId)
        for (const glob of req.allowed_paths) allowed.add(glob)
      }

      const allowedList = [...allowed]
      const outOfScope = files.filter(f => !matches(f, allowedList))
      if (outOfScope.length > 0) {
        for (const f of outOfScope) {
          failures.push(`失败：文件超出允许范围（${linkedReqIds.join('、') || '未知需求'}）：${f}`)
        }
      }
    }
  } else if (execAuthors.length > 0 && !staged) {
    // 只按整个 PR 判：执行者常先提交修复、下一个提交才补汇报
    // 4. 建议：没有汇报文件且有执行者提交 → 只允许 docs/acceptance/proposals/**
    const disallowed = files.filter(f => !matches(f, [PROPOSALS_DIR_GLOB]))
    if (disallowed.length > 0) {
      for (const f of disallowed) {
        failures.push(`失败：执行者无汇报提交仅允许修改 docs/acceptance/proposals/**，越界文件：${f}`)
      }
    } else {
      notes.push('执行者无汇报提交，仅改动了 proposals 建议目录')
    }
  } else {
    // 5. 没有汇报、也不是执行者 → 通过，说明未关联需求
    notes.push('本次未关联需求，不算任何需求完成')
  }

  const ok = failures.length === 0
  return {
    ok,
    lines: ok ? notes : failures,
    data: {
      hasReports: reports.length > 0,
      reports,
      requirements: linkedReqIds,
      executorsMatched: execAuthors,
      acceptanceFiles: accFiles,
      nonAcceptanceFiles: nonAccFiles,
    },
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isMain) {
  try {
    const opts = parseArgs()
    const res = runGuard(opts)
    process.exit(emitResult({ ...res, json: opts.json }))
  } catch (err) {
    console.error(`失败：${err.message}`)
    console.log('结果：失败')
    process.exit(1)
  }
}
