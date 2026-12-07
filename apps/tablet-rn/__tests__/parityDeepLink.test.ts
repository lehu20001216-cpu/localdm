import { Linking } from 'react-native';

/**
 * 原生场景注入的锁（ROUND5-tablet 第 1 节）：
 * - `localdm://parity?scene=<id>&theme=<night|day>` 在原生端调用 parityShowcase 的同一套数据注入；
 * - 只有构建期变量 EXPO_PUBLIC_PARITY=1（模拟器构建）时生效；
 * - 未设该变量时 deep link 不做任何注入（ipa / 真机构建就是这种情形）。
 *
 * 两个开关状态必须在同一个测试文件里验，所以每个用例都 `jest.resetModules()` 后重新
 * require 模块 —— EXPO_PUBLIC_* 在构建期被内联，模块级常量只读一次。
 */
type Loaded = {
  deepLink: typeof import('../src/data/parityDeepLink');
  AppState: typeof import('../src/data/appState').AppState;
};

function loadModules(parity: string | undefined): Loaded {
  jest.resetModules();
  if (parity === undefined) delete process.env.EXPO_PUBLIC_PARITY;
  else process.env.EXPO_PUBLIC_PARITY = parity;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const deepLink = require('../src/data/parityDeepLink') as Loaded['deepLink'];
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { AppState } = require('../src/data/appState') as Loaded;
  return { deepLink, AppState };
}

function snapshot(app: import('../src/data/appState').AppState) {
  return {
    stage: app.stage,
    section: app.section,
    themePref: app.themePref,
    showDemoMode: app.showDemoMode,
    page: app.page,
    api: app.api,
  };
}

afterEach(() => {
  delete process.env.EXPO_PUBLIC_PARITY;
  jest.restoreAllMocks();
});

test('未设 EXPO_PUBLIC_PARITY 时：deep link 不做任何注入（ipa / 真机构建）', () => {
  const { deepLink, AppState } = loadModules(undefined);
  expect(deepLink.PARITY_DEEPLINK_ENABLED).toBe(false);

  const app = new AppState();
  const before = snapshot(app);
  for (const url of [
    'localdm://parity?scene=sK&theme=night',
    'localdm://parity?scene=t7s1&theme=day',
    'localdm://parity?scene=t5s2',
  ]) {
    const res = deepLink.injectParityDeepLink(app, url);
    expect(res).toEqual({ active: false, forceCameraUnavailable: false });
  }
  // 状态一点没动：没有进场景、没有开演示模式、没有塞 api
  expect(snapshot(app)).toEqual(before);
  expect(app.stage).toBe('connect');
  expect(app.showDemoMode).toBe(false);
});

test('未设 EXPO_PUBLIC_PARITY 时：不读 initial URL、不订阅 url 事件', () => {
  const { deepLink, AppState } = loadModules(undefined);
  const initial = jest.spyOn(Linking, 'getInitialURL');
  const listen = jest.spyOn(Linking, 'addEventListener');

  const app = new AppState();
  const stop = deepLink.watchParityDeepLink(app);
  expect(typeof stop).toBe('function');
  expect(initial).not.toHaveBeenCalled();
  expect(listen).not.toHaveBeenCalled();
  stop();
});

test('设了 EXPO_PUBLIC_PARITY=1 时：deep link 走同一套场景注入', () => {
  const { deepLink, AppState } = loadModules('1');
  expect(deepLink.PARITY_DEEPLINK_ENABLED).toBe(true);

  const app = new AppState();
  const res = deepLink.injectParityDeepLink(app, 'localdm://parity?scene=sK&theme=night');
  expect(res.active).toBe(true);
  expect(app.showDemoMode).toBe(true);
  expect(app.stage).toBe('inGame');
  expect(app.section).toBe('book');
  expect(app.themePref).toBe('dark');
  expect(app.page).toBe(3); // 与 web 端 ?parity=sK 的终态一致（封印页居中）
});

test('theme=day 映射成 light（parityShowcase 只认 light / dark）', () => {
  const { deepLink, AppState } = loadModules('1');
  const app = new AppState();
  deepLink.injectParityDeepLink(app, 'localdm://parity?scene=sK&theme=day');
  expect(app.themePref).toBe('light');
});

test('不是场景链接就什么都不做（即使开关打开）', () => {
  const { deepLink, AppState } = loadModules('1');
  const app = new AppState();
  const before = snapshot(app);
  for (const url of [
    'https://localhost:8095/?parity=sK',
    'localdm://other?scene=sK',
    'localdm://parity',
    'localdm://parity?theme=night',
    '',
  ]) {
    expect(deepLink.paramsFromParityUrl(url)).toBeNull();
    expect(deepLink.injectParityDeepLink(app, url)).toEqual({ active: false, forceCameraUnavailable: false });
  }
  expect(snapshot(app)).toEqual(before);
});

test('开关打开时 subscribe 会注入冷启动链接与运行中链接', async () => {
  const { deepLink, AppState } = loadModules('1');
  type UrlHandler = (event: { url: string }) => void;
  const box: { handler: UrlHandler | null } = { handler: null };
  jest.spyOn(Linking, 'getInitialURL').mockResolvedValue('localdm://parity?scene=t5s2');
  jest.spyOn(Linking, 'addEventListener').mockImplementation((_type, cb) => {
    box.handler = cb as unknown as UrlHandler;
    return { remove: () => {} } as never;
  });

  const app = new AppState();
  const seen: boolean[] = [];
  const stop = deepLink.watchParityDeepLink(app, (res) => seen.push(res.active));
  await Promise.resolve();
  await Promise.resolve();
  expect(app.stage).toBe('inGame');
  expect(app.section).toBe('cards');

  expect(box.handler).not.toBeNull();
  box.handler?.({ url: 'localdm://parity?scene=t7s1&theme=day&settled=1' });
  expect(app.phaseSheetOpen).toBe(true); // settled=1 → 阶段面板展开的终态
  expect(seen).toEqual([true, true]);

  stop();
});
