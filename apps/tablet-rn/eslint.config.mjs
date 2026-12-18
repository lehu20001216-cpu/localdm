import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';
import hooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  {
    ignores: [
      'node_modules',
      '.expo',
      'android',
      'ios',
      'dist',
      'web-build',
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
            { group: ['@/data', '@/data/*', '**/data/*', '**/screens/*', '../../../../*', '../../../../../*'], message: 'minigames core/ 禁止导入主应用模块' },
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
);
