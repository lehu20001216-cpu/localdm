/**
 * 动效单测的浏览器环境补丁。
 *
 * 这些测试用 `jest-expo/web` 跑：react-native-web 把组件渲染成真实 DOM，Reanimated 走它的
 * web 运行时，于是 `jest.advanceTimersByTime` 拨的就是真实动画时钟，读到的也是真实内联样式
 * （不是手写 mock）。jsdom 缺下面这几个浏览器 API，补最小实现即可，不影响被测代码语义。
 */
if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  window.matchMedia = (query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return false;
    },
  });
}

if (typeof globalThis.ResizeObserver !== 'function') {
  // react-native-web 用 ResizeObserver 驱动 onLayout；jsdom 没有，给一个不上报的占位，
  // 需要布局的组件由测试自己显式触发 onLayout。
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

if (typeof globalThis.requestAnimationFrame !== 'function') {
  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 16);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
}
