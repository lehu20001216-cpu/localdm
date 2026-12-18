const common = {
  testMatch: ['**/__tests__/**/*.test.ts?(x)'],
  setupFiles: ['<rootDir>/jest.quiet-dom.setup.js'],
  // 动效用例只在 motion project（jest-expo/web）里跑：ios/android 的原生 preset 加载不了
  // Reanimated 的 worklets 运行时，跑起来只会报「Cannot read properties of undefined」。
  // 这些文件依赖 Reanimated 的 web 运行时（CSS 动画 / 拨动画时钟），只在 motion project 里跑
  testPathIgnorePatterns: [
    '/node_modules/',
    'motionSpec\\.test\\.tsx$',
    'designAnimation\\.test\\.tsx$',
    'cssMotion\\.test\\.tsx$',
  ],
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@sentry/react-native|native-base|react-native-svg)',
  ],
};

/**
 * 动效单测单独一个 project：用 `jest-expo/web`（react-native-web + Reanimated 的 web 运行时），
 * 才能把组件渲染成真实 DOM、并按 `jest.advanceTimersByTime` 拨真实动画时钟。
 * 其余 project 保持原样（ios/android），互不影响。
 */
const motion = {
  displayName: 'motion',
  preset: 'jest-expo/web',
  // Hoisted web components must share the renderer's React dispatcher under pnpm.
  moduleNameMapper: {
    '^react$': require.resolve('react').replace(/\\/g, '/'),
    '^react/jsx-runtime$': require.resolve('react/jsx-runtime').replace(/\\/g, '/'),
    '^react/jsx-dev-runtime$': require.resolve('react/jsx-dev-runtime').replace(/\\/g, '/'),
    '^react-dom$': require.resolve('react-dom').replace(/\\/g, '/'),
    '^react-dom/client$': require.resolve('react-dom/client').replace(/\\/g, '/'),
  },
  setupFiles: ['<rootDir>/jest.motion.setup.js'],
  testMatch: ['**/__tests__/motionSpec.test.tsx', '**/__tests__/designAnimation.test.tsx', '**/__tests__/cssMotion.test.tsx'],
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@sentry/react-native|native-base|react-native-svg|react-native-web|react-native-reanimated|react-native-worklets)',
  ],
};

module.exports = {
  projects: [
    { ...common, displayName: 'ios', preset: 'jest-expo/ios' },
    { ...common, displayName: 'android', preset: 'jest-expo/android' },
    motion,
  ],
};
