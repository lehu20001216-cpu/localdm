import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import globals from 'globals'
import hooks from 'eslint-plugin-react-hooks'
import jsxA11y from 'eslint-plugin-jsx-a11y'

const GENERIC_ELEMENTS = new Set(['div', 'span', 'p', 'b', 'strong', 'em', 'i', 'small'])
const localA11yPlugin = {
  rules: {
    'no-prohibited-aria-label': {
      meta: {
        type: 'problem',
        docs: { description: 'Disallow aria-label on generic HTML elements without a valid ARIA role' },
        schema: [],
      },
      create(context) {
        return {
          JSXOpeningElement(node) {
            if (node.name.type !== 'JSXIdentifier' || !GENERIC_ELEMENTS.has(node.name.name)) return
            const attrs = node.attributes.filter(a => a.type === 'JSXAttribute')
            const hasAriaLabel = attrs.some(a => a.name.type === 'JSXIdentifier' && a.name.name === 'aria-label')
            if (!hasAriaLabel) return
            const hasRole = attrs.some(a => a.name.type === 'JSXIdentifier' && a.name.name === 'role')
            const hasSpread = node.attributes.some(a => a.type === 'JSXSpreadAttribute')
            if (!hasRole && !hasSpread) {
              context.report({
                node,
                message: `Generic <${node.name.name}> element must not use aria-label without an explicit ARIA role.`,
              })
            }
          },
        }
      },
    },
  },
}

const PLAYWRIGHT_ACTION_METHODS = new Set([
  'click', 'dblclick', 'tap', 'hover', 'check', 'uncheck', 'setChecked',
  'fill', 'selectOption', 'dragTo', 'focus', 'press', 'type', 'dispatchEvent', 'clear', 'selectText',
])
const EVALUATE_METHODS = new Set(['evaluate', 'evaluateAll', '$eval', '$$eval', 'evaluateHandle'])
const GEOMETRY_SOURCE_TERMS = new Set([
  'boundingBox', 'getBoundingClientRect', 'scrollWidth', 'clientWidth', 'scrollHeight', 'clientHeight',
  'innerWidth', 'innerHeight', 'scrollTop', 'scrollLeft', 'offsetWidth', 'offsetHeight',
  'getComputedStyle', 'collectReflowMetrics', 'inspectRenderedPageContract',
])
const GEOMETRY_ASSERTION_TERMS = new Set([
  'boundingBox', 'getBoundingClientRect', 'scrollWidth', 'clientWidth', 'scrollHeight', 'clientHeight',
  'innerWidth', 'innerHeight', 'scrollTop', 'scrollLeft', 'offsetWidth', 'offsetHeight',
  'overflowing', 'overflowX', 'overflowY', 'toBeInViewport', 'toBeVisible',
])
const GEOMETRY_HELPER_NAME_RE =
  /^(assert|verify).*(geometry|viewport|overflow|bounds|clip|overlap|visible|layout|rect|box|reflow|size|render)/i

function isFunctionNode(node) {
  return node && (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression')
}

function isMinHeightStringNode(arg) {
  if (!arg) return false
  if (arg.type === 'Literal' && typeof arg.value === 'string') {
    return arg.value.toLowerCase() === 'min-height'
  }
  if (arg.type === 'TemplateLiteral' && arg.expressions.length === 0 && arg.quasis.length === 1) {
    return (arg.quasis[0].value.cooked ?? arg.quasis[0].value.raw).toLowerCase() === 'min-height'
  }
  return false
}

function subtreeHasAnyIdentifier(node, termSet) {
  if (!node || typeof node !== 'object') return false
  if (node.type === 'Identifier' && termSet.has(node.name)) return true
  for (const key of Object.keys(node)) {
    if (key === 'parent') continue
    const val = node[key]
    if (Array.isArray(val)) {
      if (val.some(child => subtreeHasAnyIdentifier(child, termSet))) return true
    } else if (val && typeof val.type === 'string') {
      if (subtreeHasAnyIdentifier(val, termSet)) return true
    }
  }
  return false
}

function subtreeHasThrowStatement(node) {
  if (!node || typeof node !== 'object') return false
  if (node.type === 'ThrowStatement') return true
  for (const key of Object.keys(node)) {
    if (key === 'parent') continue
    const val = node[key]
    if (Array.isArray(val)) {
      if (val.some(child => subtreeHasThrowStatement(child))) return true
    } else if (val && typeof val.type === 'string') {
      if (subtreeHasThrowStatement(val)) return true
    }
  }
  return false
}

function isExpectChainCall(node) {
  if (!node || node.type !== 'CallExpression') return false
  let cur = node.callee
  while (cur) {
    if (cur.type === 'Identifier' && cur.name === 'expect') return true
    if (cur.type === 'MemberExpression') {
      cur = cur.object
      continue
    }
    if (cur.type === 'CallExpression') {
      cur = cur.callee
      continue
    }
    break
  }
  return false
}

function containsClockNowCall(node) {
  if (!node || typeof node !== 'object') return false
  if (
    node.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    node.callee.object.type === 'Identifier' &&
    (node.callee.object.name === 'performance' || node.callee.object.name === 'Date') &&
    node.callee.property.type === 'Identifier' &&
    node.callee.property.name === 'now'
  ) {
    return true
  }
  if (node.type === 'Literal' && typeof node.value === 'string' && /\b(?:performance|Date)\.now\s*\(/.test(node.value)) {
    return true
  }
  if (
    node.type === 'TemplateLiteral' &&
    node.expressions.length === 0 &&
    node.quasis.length === 1 &&
    /\b(?:performance|Date)\.now\s*\(/.test(node.quasis[0].value.cooked ?? node.quasis[0].value.raw)
  ) {
    return true
  }
  for (const key of Object.keys(node)) {
    if (key === 'parent') continue
    const val = node[key]
    if (Array.isArray(val)) {
      if (val.some(child => containsClockNowCall(child))) return true
    } else if (val && typeof val.type === 'string') {
      if (containsClockNowCall(val)) return true
    }
  }
  return false
}

function walkScopeNodes(root, visitor) {
  function visit(node) {
    if (!node || typeof node !== 'object') return
    if (node !== root && isFunctionNode(node)) return
    visitor(node)
    for (const key of Object.keys(node)) {
      if (key === 'parent') continue
      const val = node[key]
      if (Array.isArray(val)) {
        for (const child of val) {
          if (child && typeof child.type === 'string') visit(child)
        }
      } else if (val && typeof val.type === 'string') {
        visit(val)
      }
    }
  }
  visit(root)
}

function hasPrecedingGeometryAssertion(scope, screenshotNode) {
  const screenshotStart = screenshotNode.range?.[0] ?? 0
  const geometryVars = new Set()

  const collectVars = () => {
    walkScopeNodes(scope, n => {
      if (n.type === 'VariableDeclarator' && n.init && (n.range?.[1] ?? Infinity) <= screenshotStart) {
        if (subtreeHasAnyIdentifier(n.init, GEOMETRY_SOURCE_TERMS) || subtreeHasAnyIdentifier(n.init, geometryVars)) {
          if (n.id.type === 'Identifier') {
            geometryVars.add(n.id.name)
          } else if (n.id.type === 'ObjectPattern') {
            for (const p of n.id.properties) {
              if (p.type === 'Property' && p.value.type === 'Identifier') geometryVars.add(p.value.name)
            }
          } else if (n.id.type === 'ArrayPattern') {
            for (const el of n.id.elements) {
              if (el && el.type === 'Identifier') geometryVars.add(el.name)
            }
          }
        }
      }
    })
  }
  collectVars()
  collectVars()

  const allowedTerms = new Set([...GEOMETRY_ASSERTION_TERMS, ...geometryVars])
  let found = false

  walkScopeNodes(scope, n => {
    if (found) return
    if ((n.range?.[1] ?? Infinity) > screenshotStart) return

    if (n.type === 'CallExpression' && isExpectChainCall(n)) {
      if (subtreeHasAnyIdentifier(n, allowedTerms)) {
        found = true
        return
      }
    }

    if (n.type === 'CallExpression') {
      const callee = n.callee
      const calleeName = callee.type === 'Identifier'
        ? callee.name
        : callee.type === 'MemberExpression' && callee.property.type === 'Identifier'
          ? callee.property.name
          : null
      const receiverName = callee.type === 'MemberExpression' && callee.object.type === 'Identifier'
        ? callee.object.name
        : null

      if (calleeName && GEOMETRY_HELPER_NAME_RE.test(calleeName)) {
        found = true
        return
      }
      if (
        ((calleeName && /^(assert|verify)$/i.test(calleeName)) || receiverName === 'assert') &&
        n.arguments.some(arg => subtreeHasAnyIdentifier(arg, allowedTerms))
      ) {
        found = true
        return
      }
    }

    if (n.type === 'IfStatement') {
      if (
        subtreeHasAnyIdentifier(n.test, allowedTerms) &&
        (subtreeHasThrowStatement(n.consequent) || subtreeHasThrowStatement(n.alternate))
      ) {
        found = true
      }
    }
  })

  return found
}

function getEnclosingFunction(node) {
  let cur = node.parent
  while (cur) {
    if (cur.type === 'FunctionDeclaration' || cur.type === 'FunctionExpression' || cur.type === 'ArrowFunctionExpression') {
      return cur
    }
    cur = cur.parent
  }
  return null
}

const localE2ePlugin = {
  rules: {
    'no-wait-for-timeout': {
      meta: { type: 'problem', docs: { description: 'Disallow page.waitForTimeout() and clock busy-waits in E2E tests' }, schema: [] },
      create(context) {
        return {
          CallExpression(node) {
            if (node.callee.type !== 'MemberExpression' || node.callee.property.type !== 'Identifier') return
            if (node.callee.property.name === 'waitForTimeout') {
              context.report({ node, message: 'waitForTimeout() is banned; use web-first expect/waitForFunction/expect.poll assertions instead.' })
              return
            }
            if (node.callee.property.name === 'waitForFunction' && node.arguments.length >= 1 && containsClockNowCall(node.arguments[0])) {
              context.report({ node, message: 'Busy-wait sleep using performance.now()/Date.now() inside waitForFunction() is banned; wait for real DOM/UI state or use page.clock instead.' })
            }
          },
        }
      },
    },
    'no-direct-scroll-assign': {
      meta: { type: 'problem', docs: { description: 'Disallow direct scrollTop/scrollLeft assignment in E2E tests' }, schema: [] },
      create(context) {
        return {
          AssignmentExpression(node) {
            if (node.left.type === 'MemberExpression' && node.left.property.type === 'Identifier' &&
              (node.left.property.name === 'scrollTop' || node.left.property.name === 'scrollLeft')) {
              context.report({ node, message: `Direct ${node.left.property.name} assignment is banned; use real page.mouse.wheel() interactions instead.` })
            }
          },
        }
      },
    },
    'no-scroll-into-view': {
      meta: { type: 'problem', docs: { description: 'Disallow scrollIntoView/scrollIntoViewIfNeeded in E2E tests' }, schema: [] },
      create(context) {
        return {
          CallExpression(node) {
            if (node.callee.type === 'MemberExpression' && node.callee.property.type === 'Identifier' &&
              (node.callee.property.name === 'scrollIntoView' || node.callee.property.name === 'scrollIntoViewIfNeeded')) {
              context.report({ node, message: `${node.callee.property.name}() is banned; scroll containers with real page.mouse.wheel() interactions instead.` })
            }
          },
        }
      },
    },
    'no-inline-min-height-mutation': {
      meta: { type: 'problem', docs: { description: 'Disallow inline style.minHeight mutation in E2E tests' }, schema: [] },
      create(context) {
        return {
          AssignmentExpression(node) {
            if (node.left.type === 'MemberExpression' && node.left.property.type === 'Identifier' && node.left.property.name === 'minHeight' &&
              node.left.object.type === 'MemberExpression' && node.left.object.property.type === 'Identifier' && node.left.object.property.name === 'style') {
              context.report({ node, message: 'Inline style.minHeight mutation is banned; use real multi-item fixtures to test scrolling.' })
            }
          },
          CallExpression(node) {
            if (node.callee.type === 'MemberExpression' && node.callee.property.type === 'Identifier' && node.callee.property.name === 'setProperty' &&
              node.callee.object.type === 'MemberExpression' && node.callee.object.property.type === 'Identifier' && node.callee.object.property.name === 'style' &&
              isMinHeightStringNode(node.arguments[0])) {
              context.report({ node, message: 'Mutating inline style min-height is banned; use real multi-item fixtures to test scrolling.' })
            }
          },
        }
      },
    },
    'no-force-true': {
      meta: { type: 'problem', docs: { description: 'Disallow { force: true } on Playwright actions' }, schema: [] },
      create(context) {
        return {
          CallExpression(node) {
            if (node.callee.type !== 'MemberExpression' || node.callee.property.type !== 'Identifier') return
            const method = node.callee.property.name
            if (!PLAYWRIGHT_ACTION_METHODS.has(method)) return
            for (const arg of node.arguments) {
              if (arg.type !== 'ObjectExpression') continue
              const forceProp = arg.properties.find(p =>
                p.type === 'Property' && ((p.key.type === 'Identifier' && p.key.name === 'force') || (p.key.type === 'Literal' && p.key.value === 'force')) &&
                p.value.type === 'Literal' && p.value.value === true
              )
              if (forceProp) {
                context.report({ node: arg, message: `{ force: true } on .${method}() is banned; elements must be genuinely visible and actionable.` })
              }
            }
          },
        }
      },
    },
    'no-dom-click-in-evaluate': {
      meta: { type: 'problem', docs: { description: 'Disallow raw DOM .click() inside evaluate() callbacks' }, schema: [] },
      create(context) {
        return {
          CallExpression(node) {
            if (node.callee.type !== 'MemberExpression' || node.callee.property.type !== 'Identifier' || node.callee.property.name !== 'click') return
            let cur = node.parent
            while (cur) {
              if ((cur.type === 'ArrowFunctionExpression' || cur.type === 'FunctionExpression') &&
                cur.parent?.type === 'CallExpression' && cur.parent.arguments.includes(cur) &&
                cur.parent.callee.type === 'MemberExpression' && cur.parent.callee.property.type === 'Identifier' &&
                EVALUATE_METHODS.has(cur.parent.callee.property.name)) {
                context.report({ node, message: 'Raw DOM .click() inside evaluate() is banned; use real Playwright locator.click() interactions.' })
                return
              }
              cur = cur.parent
            }
          },
        }
      },
    },
    'no-unasserted-screenshot': {
      meta: { type: 'problem', docs: { description: 'Require geometric/visibility/overflow assertions before screenshot() calls' }, schema: [] },
      create(context) {
        return {
          CallExpression(node) {
            if (node.callee.type !== 'MemberExpression' || node.callee.property.type !== 'Identifier' || node.callee.property.name !== 'screenshot') return
            const scope = getEnclosingFunction(node) ?? context.sourceCode.ast
            if (!hasPrecedingGeometryAssertion(scope, node)) {
              context.report({ node, message: 'screenshot() requires a preceding geometric bounding-box, visibility, or overflow assertion in the same test/helper.' })
            }
          },
        }
      },
    },
  },
}

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'playwright-report', 'test-results', 'scratch'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    plugins: { 'react-hooks': hooks, 'jsx-a11y': jsxA11y, 'local-a11y': localA11yPlugin },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      'jsx-a11y/aria-role': 'error',
      'jsx-a11y/aria-props': 'error',
      'jsx-a11y/aria-proptypes': 'error',
      'jsx-a11y/no-static-element-interactions': 'error',
      'jsx-a11y/interactive-supports-focus': 'error',
      'local-a11y/no-prohibited-aria-label': 'error',
    },
  },
  // 构建/量具脚本跑在 Node 里，注入页面的片段又用浏览器全局，两者都放开
  { files: ['**/*.mjs', 'e2e/**', 'scripts/**'], languageOptions: { globals: { ...globals.node, ...globals.browser } }, rules: { 'no-console': 'off', 'no-redeclare': 'off' } },
  {
    files: ['e2e/**/*.{ts,tsx,js,mjs}'],
    plugins: { 'local-e2e': localE2ePlugin },
    rules: {
      'local-e2e/no-wait-for-timeout': 'error',
      'local-e2e/no-direct-scroll-assign': 'error',
      'local-e2e/no-scroll-into-view': 'error',
      'local-e2e/no-inline-min-height-mutation': 'error',
      'local-e2e/no-force-true': 'error',
      'local-e2e/no-dom-click-in-evaluate': 'error',
      'local-e2e/no-unasserted-screenshot': 'error',
    },
  },
)
