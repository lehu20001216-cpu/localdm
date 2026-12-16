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
  { files: ['**/*.mjs', 'e2e/**', 'scripts/**'], languageOptions: { globals: { ...globals.node, ...globals.browser } }, rules: { 'no-console': 'off', 'no-redeclare': 'off' } }
)
