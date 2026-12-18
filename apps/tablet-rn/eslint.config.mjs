import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';
import hooks from 'eslint-plugin-react-hooks';

const PLAYWRIGHT_ACTION_METHODS = new Set([
  'click', 'dblclick', 'tap', 'hover', 'check', 'uncheck', 'setChecked',
  'fill', 'selectOption', 'dragTo', 'focus', 'press', 'type', 'dispatchEvent', 'clear', 'selectText',
]);
const EVALUATE_METHODS = new Set(['evaluate', 'evaluateAll', '$eval', '$$eval', 'evaluateHandle']);
const GEOMETRY_SOURCE_TERMS = new Set([
  'boundingBox', 'getBoundingClientRect', 'scrollWidth', 'clientWidth', 'scrollHeight', 'clientHeight',
  'innerWidth', 'innerHeight', 'scrollTop', 'scrollLeft', 'offsetWidth', 'offsetHeight',
  'getComputedStyle', 'collectReflowMetrics', 'inspectRenderedPageContract',
]);
const GEOMETRY_ASSERTION_TERMS = new Set([
  'boundingBox', 'getBoundingClientRect', 'scrollWidth', 'clientWidth', 'scrollHeight', 'clientHeight',
  'innerWidth', 'innerHeight', 'scrollTop', 'scrollLeft', 'offsetWidth', 'offsetHeight',
  'overflowing', 'overflowX', 'overflowY', 'toBeInViewport', 'toBeVisible',
]);
const GEOMETRY_HELPER_NAME_RE =
  /^(assert|verify).*(geometry|viewport|overflow|bounds|clip|overlap|visible|layout|rect|box|reflow|size|render)/i;

function isFunctionNode(node) {
  return node && (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression');
}

function isMinHeightStringNode(arg) {
  if (!arg) return false;
  if (arg.type === 'Literal' && typeof arg.value === 'string') {
    return arg.value.toLowerCase() === 'min-height';
  }
  if (arg.type === 'TemplateLiteral' && arg.expressions.length === 0 && arg.quasis.length === 1) {
    return (arg.quasis[0].value.cooked ?? arg.quasis[0].value.raw).toLowerCase() === 'min-height';
  }
  return false;
}

function subtreeHasAnyIdentifier(node, termSet) {
  if (!node || typeof node !== 'object') return false;
  if (node.type === 'Identifier' && termSet.has(node.name)) return true;
  for (const key of Object.keys(node)) {
    if (key === 'parent') continue;
    const val = node[key];
    if (Array.isArray(val)) {
      if (val.some(child => subtreeHasAnyIdentifier(child, termSet))) return true;
    } else if (val && typeof val.type === 'string') {
      if (subtreeHasAnyIdentifier(val, termSet)) return true;
    }
  }
  return false;
}

function subtreeHasThrowStatement(node) {
  if (!node || typeof node !== 'object') return false;
  if (node.type === 'ThrowStatement') return true;
  for (const key of Object.keys(node)) {
    if (key === 'parent') continue;
    const val = node[key];
    if (Array.isArray(val)) {
      if (val.some(child => subtreeHasThrowStatement(child))) return true;
    } else if (val && typeof val.type === 'string') {
      if (subtreeHasThrowStatement(val)) return true;
    }
  }
  return false;
}

function isExpectChainCall(node) {
  if (!node || node.type !== 'CallExpression') return false;
  let cur = node.callee;
  while (cur) {
    if (cur.type === 'Identifier' && cur.name === 'expect') return true;
    if (cur.type === 'MemberExpression') {
      cur = cur.object;
      continue;
    }
    if (cur.type === 'CallExpression') {
      cur = cur.callee;
      continue;
    }
    break;
  }
  return false;
}

function containsClockNowCall(node) {
  if (!node || typeof node !== 'object') return false;
  if (
    node.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    node.callee.object.type === 'Identifier' &&
    (node.callee.object.name === 'performance' || node.callee.object.name === 'Date') &&
    node.callee.property.type === 'Identifier' &&
    node.callee.property.name === 'now'
  ) {
    return true;
  }
  if (node.type === 'Literal' && typeof node.value === 'string' && /\b(?:performance|Date)\.now\s*\(/.test(node.value)) {
    return true;
  }
  if (
    node.type === 'TemplateLiteral' &&
    node.expressions.length === 0 &&
    node.quasis.length === 1 &&
    /\b(?:performance|Date)\.now\s*\(/.test(node.quasis[0].value.cooked ?? node.quasis[0].value.raw)
  ) {
    return true;
  }
  for (const key of Object.keys(node)) {
    if (key === 'parent') continue;
    const val = node[key];
    if (Array.isArray(val)) {
      if (val.some(child => containsClockNowCall(child))) return true;
    } else if (val && typeof val.type === 'string') {
      if (containsClockNowCall(val)) return true;
    }
  }
  return false;
}

function walkScopeNodes(root, visitor) {
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (node !== root && isFunctionNode(node)) return;
    visitor(node);
    for (const key of Object.keys(node)) {
      if (key === 'parent') continue;
      const val = node[key];
      if (Array.isArray(val)) {
        for (const child of val) {
          if (child && typeof child.type === 'string') visit(child);
        }
      } else if (val && typeof val.type === 'string') {
        visit(val);
      }
    }
  }
  visit(root);
}

function hasPrecedingGeometryAssertion(scope, screenshotNode) {
  const screenshotStart = screenshotNode.range?.[0] ?? 0;
  const geometryVars = new Set();

  const collectVars = () => {
    walkScopeNodes(scope, n => {
      if (n.type === 'VariableDeclarator' && n.init && (n.range?.[1] ?? Infinity) <= screenshotStart) {
        if (subtreeHasAnyIdentifier(n.init, GEOMETRY_SOURCE_TERMS) || subtreeHasAnyIdentifier(n.init, geometryVars)) {
          if (n.id.type === 'Identifier') {
            geometryVars.add(n.id.name);
          } else if (n.id.type === 'ObjectPattern') {
            for (const p of n.id.properties) {
              if (p.type === 'Property' && p.value.type === 'Identifier') geometryVars.add(p.value.name);
            }
          } else if (n.id.type === 'ArrayPattern') {
            for (const el of n.id.elements) {
              if (el && el.type === 'Identifier') geometryVars.add(el.name);
            }
          }
        }
      }
    });
  };
  collectVars();
  collectVars();

  const allowedTerms = new Set([...GEOMETRY_ASSERTION_TERMS, ...geometryVars]);
  let found = false;

  walkScopeNodes(scope, n => {
    if (found) return;
    if ((n.range?.[1] ?? Infinity) > screenshotStart) return;

    if (n.type === 'CallExpression' && isExpectChainCall(n)) {
      if (subtreeHasAnyIdentifier(n, allowedTerms)) {
        found = true;
        return;
      }
    }

    if (n.type === 'CallExpression') {
      const callee = n.callee;
      const calleeName = callee.type === 'Identifier'
        ? callee.name
        : callee.type === 'MemberExpression' && callee.property.type === 'Identifier'
          ? callee.property.name
          : null;
      const receiverName = callee.type === 'MemberExpression' && callee.object.type === 'Identifier'
        ? callee.object.name
        : null;

      if (calleeName && GEOMETRY_HELPER_NAME_RE.test(calleeName)) {
        found = true;
        return;
      }
      if (
        ((calleeName && /^(assert|verify)$/i.test(calleeName)) || receiverName === 'assert') &&
        n.arguments.some(arg => subtreeHasAnyIdentifier(arg, allowedTerms))
      ) {
        found = true;
        return;
      }
    }

    if (n.type === 'IfStatement') {
      if (
        subtreeHasAnyIdentifier(n.test, allowedTerms) &&
        (subtreeHasThrowStatement(n.consequent) || subtreeHasThrowStatement(n.alternate))
      ) {
        found = true;
      }
    }
  });

  return found;
}

function getEnclosingFunction(node) {
  let cur = node.parent;
  while (cur) {
    if (cur.type === 'FunctionDeclaration' || cur.type === 'FunctionExpression' || cur.type === 'ArrowFunctionExpression') {
      return cur;
    }
    cur = cur.parent;
  }
  return null;
}

const localE2ePlugin = {
  rules: {
    'no-wait-for-timeout': {
      meta: { type: 'problem', schema: [] },
      create(context) {
        return {
          CallExpression(node) {
            if (node.callee.type !== 'MemberExpression' || node.callee.property.type !== 'Identifier') return;
            if (node.callee.property.name === 'waitForTimeout') {
              context.report({ node, message: 'waitForTimeout() is banned; use web-first assertions instead.' });
              return;
            }
            if (node.callee.property.name === 'waitForFunction' && node.arguments.length >= 1 && containsClockNowCall(node.arguments[0])) {
              context.report({ node, message: 'Busy-wait sleep using performance.now()/Date.now() inside waitForFunction() is banned; wait for real DOM/UI state or use page.clock instead.' });
            }
          },
        };
      },
    },
    'no-direct-scroll-assign': {
      meta: { type: 'problem', schema: [] },
      create(context) {
        return {
          AssignmentExpression(node) {
            if (node.left.type === 'MemberExpression' && node.left.property.type === 'Identifier' &&
              (node.left.property.name === 'scrollTop' || node.left.property.name === 'scrollLeft')) {
              context.report({ node, message: `Direct ${node.left.property.name} assignment is banned; use real page.mouse.wheel() instead.` });
            }
          },
        };
      },
    },
    'no-scroll-into-view': {
      meta: { type: 'problem', schema: [] },
      create(context) {
        return {
          CallExpression(node) {
            if (node.callee.type === 'MemberExpression' && node.callee.property.type === 'Identifier' &&
              (node.callee.property.name === 'scrollIntoView' || node.callee.property.name === 'scrollIntoViewIfNeeded')) {
              context.report({ node, message: `${node.callee.property.name}() is banned; use real page.mouse.wheel() instead.` });
            }
          },
        };
      },
    },
    'no-inline-min-height-mutation': {
      meta: { type: 'problem', schema: [] },
      create(context) {
        return {
          AssignmentExpression(node) {
            if (node.left.type === 'MemberExpression' && node.left.property.type === 'Identifier' && node.left.property.name === 'minHeight' &&
              node.left.object.type === 'MemberExpression' && node.left.object.property.type === 'Identifier' && node.left.object.property.name === 'style') {
              context.report({ node, message: 'Inline style.minHeight mutation is banned; use real multi-item fixtures to test scrolling.' });
            }
          },
          CallExpression(node) {
            if (node.callee.type === 'MemberExpression' && node.callee.property.type === 'Identifier' && node.callee.property.name === 'setProperty' &&
              node.callee.object.type === 'MemberExpression' && node.callee.object.property.type === 'Identifier' && node.callee.object.property.name === 'style' &&
              isMinHeightStringNode(node.arguments[0])) {
              context.report({ node, message: 'Mutating inline style min-height is banned; use real multi-item fixtures to test scrolling.' });
            }
          },
        };
      },
    },
    'no-force-true': {
      meta: { type: 'problem', schema: [] },
      create(context) {
        return {
          CallExpression(node) {
            if (node.callee.type !== 'MemberExpression' || node.callee.property.type !== 'Identifier') return;
            if (!PLAYWRIGHT_ACTION_METHODS.has(node.callee.property.name)) return;
            for (const arg of node.arguments) {
              if (arg.type !== 'ObjectExpression') continue;
              const forceProp = arg.properties.find(p =>
                p.type === 'Property' && ((p.key.type === 'Identifier' && p.key.name === 'force') || (p.key.type === 'Literal' && p.key.value === 'force')) &&
                p.value.type === 'Literal' && p.value.value === true
              );
              if (forceProp) {
                context.report({ node: arg, message: '{ force: true } on Playwright actions is banned.' });
              }
            }
          },
        };
      },
    },
    'no-dom-click-in-evaluate': {
      meta: { type: 'problem', schema: [] },
      create(context) {
        return {
          CallExpression(node) {
            if (node.callee.type !== 'MemberExpression' || node.callee.property.type !== 'Identifier' || node.callee.property.name !== 'click') return;
            let cur = node.parent;
            while (cur) {
              if ((cur.type === 'ArrowFunctionExpression' || cur.type === 'FunctionExpression') &&
                cur.parent?.type === 'CallExpression' && cur.parent.arguments.includes(cur) &&
                cur.parent.callee.type === 'MemberExpression' && cur.parent.callee.property.type === 'Identifier' &&
                EVALUATE_METHODS.has(cur.parent.callee.property.name)) {
                context.report({ node, message: 'Raw DOM .click() inside evaluate() is banned.' });
                return;
              }
              cur = cur.parent;
            }
          },
        };
      },
    },
    'no-unasserted-screenshot': {
      meta: { type: 'problem', schema: [] },
      create(context) {
        return {
          CallExpression(node) {
            if (node.callee.type !== 'MemberExpression' || node.callee.property.type !== 'Identifier' || node.callee.property.name !== 'screenshot') return;
            const scope = getEnclosingFunction(node) ?? context.sourceCode.ast;
            if (!hasPrecedingGeometryAssertion(scope, node)) {
              context.report({ node, message: 'screenshot() requires a preceding geometric bounding-box, visibility, or overflow assertion in the same test/helper.' });
            }
          },
        };
      },
    },
  },
};

export default tseslint.config(
  {
    ignores: [
      'node_modules',
      '.expo',
      'android',
      'ios',
      'dist',
      'dist-web',
      'web-build',
      'playwright-report',
      'test-results',
      'modules',
      'scripts',
      '**/*.generated.ts',
    ],
  },
  {
    linterOptions: {
      reportUnusedDisableDirectives: 'off',
    },
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    plugins: {
      'react-hooks': hooks,
    },
    rules: {
      // Bug-catching React Hooks guardrails
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',

      // Unused vars/imports as warnings so CI stays zero-noise while surfacing dead code
      '@typescript-eslint/no-unused-vars': [
        'warn',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],

      // Avoid noisy stylistic / React Native incompatible churn
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-require-imports': 'off',
      'no-irregular-whitespace': 'off',
      'prefer-const': 'off',
      'no-empty': 'off',
    },
  },
  {
    files: [
      'src/features/minigames/games/**/*.{ts,tsx}',
      'src/features/minigames/lobby/**/*.{ts,tsx}',
      'src/features/minigames/shared/**/*.{ts,tsx}',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/data/appState',
                '**/data/AppStateContext',
                '**/data/api',
                '**/data/liveEvents',
                '**/screens/*',
                '@/data/appState',
                '@/data/api',
                '@/data/liveEvents',
                '@/screens/*',
              ],
              message: 'games/lobby/shared 禁止直接导入主应用状态、API、SSE 或屏幕模块，必须通过 host/ 桥接',
            },
            {
              group: [
                '../host/bridge',
                '../../host/bridge',
                '../../../host/bridge',
                '**/host/bridge',
              ],
              message: 'games/lobby/shared 禁止直接导入 host/bridge，必须由 MiniGameHost 经由 props 透传',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/features/minigames/games/*/core/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'react', message: 'minigames core/ 必须为纯 TypeScript，禁止导入 react' },
            { name: 'react-native', message: 'minigames core/ 必须为纯 TypeScript，禁止导入 react-native' },
            { name: 'react-native-gesture-handler', message: 'minigames core/ 禁止导入手势库' },
            { name: 'react-native-reanimated', message: 'minigames core/ 禁止导入动画库' },
            { name: 'react-native-svg', message: 'minigames core/ 禁止导入 SVG 库' },
          ],
          patterns: [
            { group: ['expo', 'expo-*', '@expo/*'], message: 'minigames core/ 禁止导入 expo* 模块' },
            {
              group: [
                '@/data',
                '@/data/*',
                '**/data/appState',
                '**/data/AppStateContext',
                '**/data/api',
                '**/data/liveEvents',
                '../../data/*',
                '../../../data/*',
                '../../../../data/*',
                '**/screens/*',
                '../../../../*',
                '../../../../../*',
              ],
              message: 'minigames core/ 禁止导入主应用模块',
            },
            { group: ['../../host/*', '../../../host/*', '*/host/*', '**/host/*'], message: 'minigames core/ 禁止导入 host/* 宿主模块' },
          ],
        },
      ],
    },
  },
  {
    files: ['__tests__/**/*.{ts,tsx}'],
    languageOptions: {
      globals: {
        ...globals.jest,
      },
    },
    rules: {
      '@typescript-eslint/no-this-alias': 'off',
      '@typescript-eslint/no-unsafe-function-type': 'off',
      'no-useless-escape': 'off',
      'no-regex-spaces': 'off',
    },
  },
  {
    files: ['*.{js,cjs,mjs}'],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.browser,
        ...globals.jest,
      },
    },
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  {
    files: ['e2e/**/*.{ts,tsx,js,mjs}'],
    plugins: {
      'local-e2e': localE2ePlugin,
    },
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
);
