#!/usr/bin/env node
// Shared CI & local check.ps1 scope resolver (Node.js built-ins only).
// Single source of truth for PR/push path matching and frontend full-suite fan-out.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SHARED_FRONTEND_RE = /^apps\/[^/]+\.[jt]sx?$/
const ROOT_WORKSPACE_MANIFEST_RE = /^(pnpm-lock\.yaml|pnpm-workspace\.yaml|package\.json)$/
const PC_APP_MANIFEST_RE = /^apps\/pc-ui\/package\.json$/
const RN_APP_MANIFEST_RE = /^apps\/tablet-rn\/package\.json$/

const CI_PATTERNS = {
  dotnet:
    /^(src\/|tests\/|tools\/LocalDm\.Probe\/|fixtures\/|scripts\/make-synthetic-fixtures\.py$|LocalDm\.slnx$|Directory\.|global\.json$|packaging\/windows\/)/,
  dotnet_heavy_core:
    /^(src\/LocalDm\.(Core|Tablet|Storage)\/|tests\/LocalDm\.Core\.Tests\/|fixtures\/synthetic\/|LocalDm\.slnx$|Directory\.|global\.json$)/,
  dotnet_ui:
    /^(src\/LocalDm\.App\/|tests\/LocalDm\.UiTests\/|apps\/pc-ui\/|apps\/[^/]+\.[jt]sx?$|LocalDm\.slnx$|Directory\.|global\.json$|packaging\/windows\/)/,
  windows_packaging: /^packaging\/windows\//,
  pc: /^(apps\/pc-ui\/|apps\/[^/]+\.[jt]sx?$|design\/tokens\/|\.githooks\/|\.github\/workflows\/full-check\.yml$|apps\/tablet-rn\/scripts\/run-jest-ci\.cjs$|pnpm-lock\.yaml$|pnpm-workspace\.yaml$|package\.json$|scripts\/(check\.ps1$|check-selector\.test\.mjs$|resolve-ci-scope\.mjs$|check-app-source\.mjs$|check-e2e-antigaming\.(mjs|test\.mjs)$|parity-flags-allow\.json$|design-.*\.(mjs|json|ps1)$|prepare-blind-review\.mjs$|verify-design-oracle\.mjs$|provenance.*\.mjs$|merge-gate\.mjs$|real-book-guard\.mjs$|blind-review\.test\.mjs$|build-blind-review-bundle(\.test)?\.mjs$|validate-tablet-ipa\.py$|test_validate_tablet_ipa\.py$|invariants\/))/,
  rn: /^(apps\/tablet-rn\/|apps\/[^/]+\.[jt]sx?$|pnpm-lock\.yaml$|pnpm-workspace\.yaml$|package\.json$|\.github\/workflows\/full-check\.yml$|scripts\/(check-e2e-antigaming\.(mjs|test\.mjs)$|validate-device-acceptance\.(mjs|test\.mjs)$))/,
  tla: /^(verification\/|src\/LocalDm\.(Core|Tablet)\/|apps\/tablet-rn\/|\.github\/workflows\/full-check\.yml$)/,
  tla_broken: /^verification\//,
  // iOS 原生改动（Swift/podspec/原生模块注册/原生依赖）：Windows 上编不了，只能靠 macOS 任务编译把关。
  ios_native:
    /^(apps\/tablet-rn\/(modules\/[^/]+\/(ios\/|expo-module\.config\.json$|[^/]+\.podspec$)|app\.json$|package\.json$)|pnpm-lock\.yaml$|\.github\/workflows\/full-check\.yml$)/,
}

export function normalizeChangedPath(raw) {
  return String(raw ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
}

export function resolveScope(changedFiles = [], options = {}) {
  const { eventName = '', ref = '' } = options
  const files = [...new Set(changedFiles.map(normalizeChangedPath).filter(Boolean))]
  const anyMatch = re => files.some(f => re.test(f))
  const isFullEvent = eventName === 'workflow_dispatch' || eventName === 'schedule'
  const isMainPush = eventName === 'push' && ref === 'refs/heads/main'

  const jobs = isFullEvent
    ? {
        dotnet: true,
        dotnet_ui: true,
        dotnet_heavy_core: true,
        pc: true,
        rn: true,
        windows_packaging: true,
        tla: true,
        tla_broken: true,
        ios_native: true,
      }
    : {
        dotnet: anyMatch(CI_PATTERNS.dotnet),
        dotnet_ui: anyMatch(CI_PATTERNS.dotnet_ui),
        dotnet_heavy_core: anyMatch(CI_PATTERNS.dotnet_heavy_core),
        pc: anyMatch(CI_PATTERNS.pc),
        rn: anyMatch(CI_PATTERNS.rn),
        windows_packaging: anyMatch(CI_PATTERNS.windows_packaging),
        tla: anyMatch(CI_PATTERNS.tla) || isMainPush,
        tla_broken: anyMatch(CI_PATTERNS.tla_broken) || isMainPush,
        ios_native: anyMatch(CI_PATTERNS.ios_native),
      }

  const sharedFrontendFiles = files.filter(f => SHARED_FRONTEND_RE.test(f))
  const rootManifestFiles = files.filter(f => ROOT_WORKSPACE_MANIFEST_RE.test(f))
  const pcManifestFiles = files.filter(f => PC_APP_MANIFEST_RE.test(f))
  const rnManifestFiles = files.filter(f => RN_APP_MANIFEST_RE.test(f))

  const pcReasons = []
  const rnReasons = []

  if (sharedFrontendFiles.length > 0) {
    const label = `共享前端模块 (${sharedFrontendFiles.join(', ')})`
    pcReasons.push(label)
    rnReasons.push(label)
  }
  if (rootManifestFiles.length > 0) {
    const label = `工作区依赖清单 (${rootManifestFiles.join(', ')})`
    pcReasons.push(label)
    rnReasons.push(label)
  }
  if (pcManifestFiles.length > 0) {
    pcReasons.push(`应用清单 (${pcManifestFiles.join(', ')})`)
  }
  if (rnManifestFiles.length > 0) {
    rnReasons.push(`应用清单 (${rnManifestFiles.join(', ')})`)
  }

  return {
    jobs,
    frontend: {
      'pc-ui': {
        forceFullSuite: pcReasons.length > 0,
        forceTypecheck: pcReasons.length > 0,
        reasons: pcReasons,
      },
      'tablet-rn': {
        forceFullSuite: rnReasons.length > 0,
        forceTypecheck: rnReasons.length > 0,
        reasons: rnReasons,
      },
    },
    matched: {
      sharedFrontendFiles,
      rootManifestFiles,
      pcManifestFiles,
      rnManifestFiles,
    },
  }
}

function parseArgs(argv) {
  const opts = {
    stdin: false,
    fromFile: null,
    githubOutput: null,
    eventName: process.env.GITHUB_EVENT_NAME || '',
    ref: process.env.GITHUB_REF || '',
    files: [],
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--stdin') {
      opts.stdin = true
    } else if (arg === '--from-file') {
      opts.fromFile = argv[++i]
    } else if (arg === '--github-output') {
      opts.githubOutput = argv[++i]
    } else if (arg === '--event-name') {
      opts.eventName = argv[++i] ?? ''
    } else if (arg === '--ref') {
      opts.ref = argv[++i] ?? ''
    } else {
      opts.files.push(arg)
    }
  }
  return opts
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  const files = [...opts.files]
  if (opts.fromFile) {
    const raw = fs.readFileSync(opts.fromFile, 'utf8')
    files.push(...raw.split(/\r?\n/))
  }
  if (opts.stdin) {
    const raw = fs.readFileSync(0, 'utf8')
    files.push(...raw.split(/\r?\n/))
  }

  const result = resolveScope(files, {
    eventName: opts.eventName,
    ref: opts.ref,
  })

  if (opts.githubOutput) {
    const lines = []
    for (const [key, enabled] of Object.entries(result.jobs)) {
      if (enabled) lines.push(`${key}=true`)
    }
    if (lines.length > 0) {
      fs.appendFileSync(opts.githubOutput, `${lines.join('\n')}\n`, 'utf8')
    }
  }

  process.stdout.write(`${JSON.stringify(result)}\n`)
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  main()
}
