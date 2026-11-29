const common = {
  testMatch: ['**/__tests__/**/*.test.ts?(x)'],
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@sentry/react-native|native-base|react-native-svg)',
  ],
};

module.exports = {
  projects: [
    { ...common, displayName: 'ios', preset: 'jest-expo/ios' },
    { ...common, displayName: 'android', preset: 'jest-expo/android' },
  ],
};
