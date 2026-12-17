import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';
import hooks from 'eslint-plugin-react-hooks';

const PLAYWRIGHT_ACTION_METHODS = new Set([
  'click', 'dblclick', 'tap', 'hover', 'check', 'uncheck', 'setChecked',
  'fill', 'selectOption', 'dragTo', 'focus', 'press', 'type', 'dispatchEvent', 'clear', 'selectText',
]);
const EVALUATE_METHODS = new Set(['evaluate', 'evaluateAll', '$eval', '$$eval', 'evaluateHandle']);

const localE2ePlugin = {
  rules: {
    'no-wait-for-timeout': {
      meta: { type: 'problem', schema: [] },
      create(context) {
        return {
          CallExpression(node) {
            if (node.callee.type === 'MemberExpression' && node.callee.property.type === 'Identifier' && node.callee.property.name === 'waitForTimeout') {
              context.report({ node, message: 'waitForTimeout() is banned; use web-first assertions instead.' });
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
      'local-e2e/no-force-true': 'error',
      'local-e2e/no-dom-click-in-evaluate': 'error',
    },
  },
);
