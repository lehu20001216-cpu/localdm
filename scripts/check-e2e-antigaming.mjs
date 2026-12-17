#!/usr/bin/env node
// Shared AST-based E2E anti-gaming guardrail checker.
// Scans apps/pc-ui/e2e, apps/tablet-rn/e2e, and active scripts/ (excluding scripts/archive and *.test.mjs).
// Usage: node scripts/check-e2e-antigaming.mjs [--root <dir>]

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const here = path.dirname(fileURLToPath(import.meta.url))

export const DEFAULT_SCAN_DIRS = [
  'apps/pc-ui/e2e',
  'apps/tablet-rn/e2e',
  'scripts',
]

const SCAN_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs'])

const PLAYWRIGHT_ACTION_METHODS = new Set([
  'click',
  'dblclick',
  'tap',
  'hover',
  'check',
  'uncheck',
  'setChecked',
  'fill',
  'selectOption',
  'dragTo',
  'focus',
  'press',
  'type',
  'dispatchEvent',
  'clear',
  'selectText',
])

const EVALUATE_METHODS = new Set([
  'evaluate',
  'evaluateAll',
  '$eval',
  '$$eval',
  'evaluateHandle',
])

const GEOMETRY_ASSERTION_IDENTIFIERS = new Set([
  'boundingBox',
  'getBoundingClientRect',
  'scrollWidth',
  'clientWidth',
  'scrollHeight',
  'clientHeight',
  'toBeInViewport',
  'toBeVisible',
  'assertGeometry',
  'assertElementInViewport',
  'assertNoHorizontalOverflow',
  'assertLayoutBounds',
  'assertNoAncestorClipping',
  'assertNoPairwiseOverlap',
  'assertVisibleWithinViewport',
  'collectReflowMetrics',
  'inspectRenderedPageContract',
  'verifyPageGeometry',
  'assertViewportGeometry',
  'inspect',
])

const SCRIPT_KIND_BY_EXT = {
  '.ts': ts.ScriptKind.TS,
  '.tsx': ts.ScriptKind.TSX,
  '.js': ts.ScriptKind.JS,
  '.mjs': ts.ScriptKind.JS,
  '.cjs': ts.ScriptKind.JS,
}

function getLineAndCol(sf, pos) {
  const { line, character } = sf.getLineAndCharacterOfPosition(pos)
  return { line: line + 1, col: character + 1 }
}

function getPropertyName(node) {
  if (!node) return null
  if (ts.isIdentifier(node)) return node.text
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  return null
}

function isForceTrueOption(arg) {
  if (!arg || !ts.isObjectLiteralExpression(arg)) return false
  return arg.properties.some(prop => {
    if (!ts.isPropertyAssignment(prop)) return false
    const key = getPropertyName(prop.name)
    return key === 'force' && prop.initializer.kind === ts.SyntaxKind.TrueKeyword
  })
}

function subtreeHasGeometryAssertion(node) {
  let found = false
  function visit(n) {
    if (found) return
    if (ts.isIdentifier(n) && GEOMETRY_ASSERTION_IDENTIFIERS.has(n.text)) {
      found = true
      return
    }
    ts.forEachChild(n, visit)
  }
  visit(node)
  return found
}

function findEnclosingScope(ancestors) {
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const a = ancestors[i]
    if (
      ts.isFunctionDeclaration(a) ||
      ts.isFunctionExpression(a) ||
      ts.isArrowFunction(a) ||
      ts.isMethodDeclaration(a)
    ) {
      return a
    }
  }
  return ancestors[0]
}

function isInsideEvaluateCallback(ancestors) {
  for (let i = ancestors.length - 1; i >= 1; i--) {
    const fn = ancestors[i]
    if (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) {
      const parent = ancestors[i - 1]
      if (ts.isCallExpression(parent) && parent.arguments.includes(fn)) {
        if (ts.isPropertyAccessExpression(parent.expression)) {
          const methodName = parent.expression.name.text
          if (EVALUATE_METHODS.has(methodName)) {
            return true
          }
        }
      }
    }
  }
  return false
}

export function checkSource(code, filePath = 'input.ts') {
  const ext = path.extname(filePath).toLowerCase()
  const scriptKind = SCRIPT_KIND_BY_EXT[ext] ?? ts.ScriptKind.TS
  const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true, scriptKind)
  const violations = []

  function report(node, rule, message) {
    const { line, col } = getLineAndCol(sf, node.getStart(sf))
    violations.push({ file: filePath, line, col, rule, message })
  }

  const ancestors = []

  function visit(node) {
    ancestors.push(node)

    if (ts.isCallExpression(node)) {
      if (ts.isPropertyAccessExpression(node.expression)) {
        const method = node.expression.name.text

        // 1. waitForTimeout(...)
        if (method === 'waitForTimeout') {
          report(
            node,
            'no-wait-for-timeout',
            'waitForTimeout() is banned; use web-first expect/waitForFunction/expect.poll assertions instead.',
          )
        }

        // 2. scrollIntoView(...) / scrollIntoViewIfNeeded(...)
        if (method === 'scrollIntoView' || method === 'scrollIntoViewIfNeeded') {
          report(
            node,
            'no-scroll-into-view',
            `${method}() is banned; scroll containers with real page.mouse.wheel() interactions instead.`,
          )
        }

        // 3. style.setProperty('min-height', ...)
        if (method === 'setProperty' && node.arguments.length >= 1) {
          const propArg = node.arguments[0]
          const receiver = node.expression.expression
          if (
            ts.isPropertyAccessExpression(receiver) &&
            receiver.name.text === 'style' &&
            (ts.isStringLiteral(propArg) || ts.isNoSubstitutionTemplateLiteral(propArg)) &&
            propArg.text.toLowerCase() === 'min-height'
          ) {
            report(
              node,
              'no-inline-min-height-mutation',
              'Mutating inline style min-height is banned; use real multi-item fixtures to test scrolling.',
            )
          }
        }

        // 4. Playwright { force: true }
        if (PLAYWRIGHT_ACTION_METHODS.has(method)) {
          for (const arg of node.arguments) {
            if (isForceTrueOption(arg)) {
              report(
                arg,
                'no-force-true',
                `{ force: true } on .${method}() is banned; elements must be genuinely visible and actionable.`,
              )
            }
          }
        }

        // 5. Raw DOM .click() inside browser evaluate
        if (method === 'click' && isInsideEvaluateCallback(ancestors)) {
          report(
            node,
            'no-dom-click-in-evaluate',
            'Raw DOM .click() inside evaluate() is banned; use real Playwright locator.click() interactions.',
          )
        }

        // 6. Unasserted .screenshot(...)
        if (method === 'screenshot') {
          const scope = findEnclosingScope(ancestors)
          if (!subtreeHasGeometryAssertion(scope)) {
            report(
              node,
              'no-unasserted-screenshot',
              'screenshot() requires geometric bounding-box, visibility, or overflow assertions in the same test/helper.',
            )
          }
        }
      }
    }

    // 7. Direct scrollTop / scrollLeft assignment & inline style.minHeight assignment
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind
      const isAssignment =
        op === ts.SyntaxKind.EqualsToken ||
        op === ts.SyntaxKind.PlusEqualsToken ||
        op === ts.SyntaxKind.MinusEqualsToken
      if (isAssignment && ts.isPropertyAccessExpression(node.left)) {
        const prop = node.left.name.text
        if (prop === 'scrollTop' || prop === 'scrollLeft') {
          report(
            node,
            'no-direct-scroll-assign',
            `Direct ${prop} assignment is banned; use real page.mouse.wheel() interactions instead.`,
          )
        }
        if (
          prop === 'minHeight' &&
          ts.isPropertyAccessExpression(node.left.expression) &&
          node.left.expression.name.text === 'style'
        ) {
          report(
            node,
            'no-inline-min-height-mutation',
            'Inline style.minHeight mutation is banned; use real multi-item fixtures to test scrolling.',
          )
        }
      }
    }

    ts.forEachChild(node, visit)
    ancestors.pop()
  }

  visit(sf)
  return violations
}

function* walkFiles(dir, root) {
  if (!fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    const rel = path.relative(root, full).split(path.sep).join('/')
    if (entry.isDirectory()) {
      if (
        entry.name === 'node_modules' ||
        entry.name === 'dist' ||
        entry.name === 'dist-web' ||
        entry.name === 'playwright-report' ||
        entry.name === 'test-results' ||
        rel === 'scripts/archive'
      ) {
        continue
      }
      yield* walkFiles(full, root)
      continue
    }
    const ext = path.extname(entry.name).toLowerCase()
    if (!SCAN_EXTENSIONS.has(ext)) continue
    if (entry.name.endsWith('.test.mjs') || entry.name.endsWith('.d.ts')) continue
    yield { full, rel }
  }
}

export function scanDirectories(root, dirs = DEFAULT_SCAN_DIRS) {
  const violations = []
  let scannedFiles = 0
  for (const relDir of dirs) {
    const absDir = path.join(root, relDir)
    for (const { full, rel } of walkFiles(absDir, root)) {
      scannedFiles += 1
      const code = fs.readFileSync(full, 'utf8')
      const fileViolations = checkSource(code, rel)
      violations.push(...fileViolations)
    }
  }
  return { scannedFiles, violations }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (isMain) {
  const args = process.argv.slice(2)
  const rootIdx = args.indexOf('--root')
  const root = rootIdx >= 0 && args[rootIdx + 1]
    ? path.resolve(args[rootIdx + 1])
    : path.resolve(here, '..')

  const { scannedFiles, violations } = scanDirectories(root)
  if (violations.length > 0) {
    console.error(`E2E anti-gaming check failed: ${violations.length} violation(s) across ${scannedFiles} scanned file(s):`)
    for (const v of violations) {
      console.error(`  ${v.file}:${v.line}:${v.col} [${v.rule}] ${v.message}`)
    }
    process.exit(1)
  }
  console.log(`E2E anti-gaming check passed: 0 violations across ${scannedFiles} scanned file(s).`)
}
