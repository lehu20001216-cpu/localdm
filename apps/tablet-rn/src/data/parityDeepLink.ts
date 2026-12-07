import { Linking } from 'react-native';
import type { AppState } from './appState';
import { applyParitySceneQuery } from './parityShowcase';

/**
 * 原生端的场景注入入口（第五轮）：`localdm://parity?scene=sK&theme=night`。
 *
 * 只做一件事——把 deep link 的查询参数交给 `parityShowcase.ts` 里同一套数据注入，
 * 不改变任何组件的外观或交互（组件仍然不认识任何演示开关）。
 *
 * 只在模拟器构建里打开：`EXPO_PUBLIC_PARITY=1` 是构建期环境变量（Expo 会把
 * EXPO_PUBLIC_* 内联进包），只写进模拟器构建配置；ipa / 真机构建不带这个变量，
 * 下面 `PARITY_DEEPLINK_ENABLED` 就是 false，deep link 一律不做任何注入。
 */

export const PARITY_DEEPLINK_ENABLED: boolean = process.env.EXPO_PUBLIC_PARITY === '1';

export interface ParityInjection {
  active: boolean;
  forceCameraUnavailable: boolean;
}

const NOTHING: ParityInjection = { active: false, forceCameraUnavailable: false };

/**
 * `localdm://parity?scene=sK&theme=night` → 交给 parityShowcase 的查询参数。
 * 不是场景链接（另一个 host、缺 scene、别的 scheme）一律返回 null。
 */
export function paramsFromParityUrl(url: string): URLSearchParams | null {
  const m = /^localdm:\/\/([^/?#]*)([^#]*)/i.exec(String(url || '').trim());
  if (!m) return null;
  const host = m[1] ?? '';
  if (host.toLowerCase() !== 'parity') return null;
  const tail = m[2] ?? '';
  const raw = tail.startsWith('?') ? tail.slice(1) : tail;
  const given = new URLSearchParams(raw);
  const scene = given.get('scene') || given.get('parity');
  if (!scene) return null;

  const params = new URLSearchParams();
  params.set('parity', scene);
  // 场景规格叫 night / day；parityShowcase 只认 light / dark
  const theme = given.get('theme');
  if (theme) params.set('theme', theme === 'day' || theme === 'light' ? 'light' : 'dark');
  if (given.get('settled') === '1') params.set('settled', '1');
  return params;
}

/** 把一个 deep link 应用成场景状态；非场景链接或未开启注入时什么都不做。 */
export function injectParityDeepLink(app: AppState, url: string): ParityInjection {
  if (!PARITY_DEEPLINK_ENABLED) return NOTHING;
  const params = paramsFromParityUrl(url);
  if (!params) return NOTHING;
  const res = applyParitySceneQuery(app, params);
  if (res.active) app.notify();
  return { active: res.active, forceCameraUnavailable: res.forceCameraUnavailable };
}

/**
 * 监听原生 deep link（冷启动的 initial URL + 运行中的 url 事件），逐个注入。
 * 返回取消订阅函数；未开启注入时既不读 initial URL 也不订阅事件。
 */
export function watchParityDeepLink(
  app: AppState,
  onInjected?: (res: ParityInjection) => void,
): () => void {
  if (!PARITY_DEEPLINK_ENABLED) return () => {};

  let alive = true;
  const apply = (url: string | null | undefined) => {
    if (!alive || !url) return;
    const res = injectParityDeepLink(app, url);
    if (res.active) onInjected?.(res);
  };

  void Linking.getInitialURL()
    .then((url) => apply(url))
    .catch(() => {});

  const sub = Linking.addEventListener('url', (event) => apply(event?.url ?? null));
  return () => {
    alive = false;
    sub.remove();
  };
}
