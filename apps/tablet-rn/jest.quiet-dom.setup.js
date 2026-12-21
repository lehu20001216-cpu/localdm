/**
 * 过滤 jsdom 下 expo-image mock 将 RN 原生属性透传到 <img> 产生的已知无害刷屏告警，
 * 避免单次 Jest 运行输出膨胀至 ~870 KB；不屏蔽任何真实业务错误或未知属性警告。
 */
const KNOWN_NOISY_DOM_PROPS = new Set(['contentFit', 'cachePolicy', 'recyclingKey']);
const origError = console.error.bind(console);

console.error = (...args) => {
  if (
    typeof args[0] === 'string' &&
    args[0].includes('React does not recognize the `%s` prop on a DOM element') &&
    typeof args[1] === 'string' &&
    KNOWN_NOISY_DOM_PROPS.has(args[1])
  ) {
    return;
  }
  origError(...args);
};

// 原生安全区模块在 jsdom 里取不到；要测边距的用例自己再 mock 一次覆盖它
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: ({ children }) => children,
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
