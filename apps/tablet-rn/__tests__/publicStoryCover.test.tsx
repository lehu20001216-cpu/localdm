import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { type ImageSource } from 'expo-image';
import { TabletApi, type FetchLike } from '../src/data/api';
import { publicCoverHash, publicCoverRoute } from '../src/data/publicStoryCover';
import { clearPublicStoryCoverCacheForTest, usePublicStoryCovers } from '../src/screens/usePublicStoryCovers';

const { createRoot } = require('react-dom/client');
const waiting = '/tablet/public-cover/3';
const binding = 'b'.repeat(64);
const binding2 = 'c'.repeat(64);
const waitingHashed = `${waiting}?h=${binding}`;
const waitingHashed2 = `${waiting}?h=${binding2}`;
const storyId = 'book / &a';
const lobby = waiting + '?packageId=' + encodeURIComponent(storyId) + '&binding=' + binding;

test('只接受当前代次、当前书和实际受控端点，并提取哈希', () => {
  expect(publicCoverRoute(waiting, 3)).toBe(waiting);
  expect(publicCoverRoute(waitingHashed, 3)).toBe(waitingHashed);
  expect(publicCoverRoute(waiting + '?h=short', 3)).toBeNull();
  expect(publicCoverRoute(waiting + '?other=1', 3)).toBeNull();
  expect(publicCoverRoute(lobby, 3, storyId)).toBe(lobby);
  expect(publicCoverRoute(lobby, 3, 'another')).toBeNull();
  expect(publicCoverRoute(lobby, 2, storyId)).toBeNull();
  expect(publicCoverHash(waitingHashed)).toBe(binding);
  expect(publicCoverHash(lobby)).toBe(binding);
  expect(publicCoverHash(waiting)).toBeNull();
  for (const route of ['/tablet/role/source/1', 'https://other.invalid' + waiting,
    '//other.invalid' + waiting, waiting + '#x', waiting + '/../../role/source/1',
    lobby + '&binding=' + binding, lobby.replace(binding, 'short'), lobby.replace(encodeURIComponent(storyId), '%XZ')]) {
    expect(publicCoverRoute(route, 3, storyId)).toBeNull();
  }
});

test('publicStoryCoverSource 直接返回带 cacheKey 的 URL，不走 fetch 或 base64 解码', () => {
  const fetcher: jest.MockedFunction<FetchLike> = jest.fn();
  const api = new TabletApi('http://pc:1234', 'device', fetcher, 'local-test');
  expect(api.publicStoryCoverSource('https://outside.invalid' + waiting, 3)).toBeNull();
  expect(api.publicStoryCoverSource(lobby, 3, storyId)).toEqual({
    uri: 'http://pc:1234' + lobby,
    headers: { 'X-LocalDm-Device': 'device', 'X-LocalDm-Secret': 'local-test' },
    cacheKey: `public-cover:3:${binding}`,
  });
  expect(api.publicStoryCoverSource(waitingHashed, 3)).toEqual({
    uri: 'http://pc:1234' + waitingHashed,
    headers: { 'X-LocalDm-Device': 'device', 'X-LocalDm-Secret': 'local-test' },
    cacheKey: `public-cover:3:${binding}`,
  });
  expect(fetcher).not.toHaveBeenCalled();
  api.close();
  expect(api.publicStoryCoverSource(lobby, 3, storyId)).toBeNull();
});

test('模块级封面缓存跨挂载复用，无 10 秒轮询，哈希或主机变化时更新', async () => {
  const dom = new JSDOM('<div id="mount"></div>');
  const previous = { window: global.window, document: global.document, act: (globalThis as any).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(global, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  jest.useFakeTimers();
  const root = createRoot(document.querySelector('#mount')!);
  const fetcher: jest.MockedFunction<FetchLike> = jest.fn();
  const first = new TabletApi('http://first', 'device', fetcher, 'sec');
  const second = new TabletApi('http://second', 'device', fetcher, 'sec');
  const spy = jest.spyOn(first, 'publicStoryCoverSource');
  let captured: ReadonlyMap<string, ImageSource> = new Map();

  function Probe({ api, generation, scope, route }: { api: TabletApi | null; generation: number; scope: string; route: string | null }) {
    captured = usePublicStoryCovers(api, generation, scope, [{ route }]);
    return <output>{route && captured.get(route) ? '有海报' : '无海报'}</output>;
  }
  const screen = () => document.querySelector('output')!.textContent;

  try {
    // 第一次挂载
    await act(async () => { root.render(<Probe api={first} generation={3} scope="one" route={waitingHashed} />); });
    expect(screen()).toBe('有海报');
    expect(spy).toHaveBeenCalledTimes(1);
    const firstSource = captured.get(waitingHashed);
    expect(firstSource).toBeDefined();

    // 卸载后第二次挂载同一封面：命中模块级缓存，不重复解析也不发 fetch
    await act(async () => { root.render(<Probe api={null} generation={3} scope="none" route={null} />); });
    expect(screen()).toBe('无海报');
    await act(async () => { root.render(<Probe api={first} generation={3} scope="two" route={waitingHashed} />); });
    expect(screen()).toBe('有海报');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(captured.get(waitingHashed)).toBe(firstSource);

    // 推进 60 秒确认无 10 秒轮询
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(fetcher).not.toHaveBeenCalled();

    // 哈希变化：生成新 URL 并触发一次新的解析
    await act(async () => { root.render(<Probe api={first} generation={3} scope="two" route={waitingHashed2} />); });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(captured.get(waitingHashed2)).not.toBe(firstSource);

    // 换主机：立即隔离，不泄漏上一台主机的封面
    await act(async () => { root.render(<Probe api={second} generation={3} scope="three" route={waitingHashed2} />); });
    expect(screen()).toBe('有海报');
    expect((captured.get(waitingHashed2) as { uri: string }).uri).toContain('http://second');

    // 代次变化但 route 不匹配：无海报
    await act(async () => { root.render(<Probe api={second} generation={4} scope="three" route={waitingHashed2} />); });
    expect(screen()).toBe('无海报');

    // 若 route 带新代次：重新构建
    const gen4Route = `/tablet/public-cover/4?h=${binding2}`;
    await act(async () => { root.render(<Probe api={second} generation={4} scope="three" route={gen4Route} />); });
    expect(screen()).toBe('有海报');
    expect((captured.get(gen4Route) as { cacheKey?: string }).cacheKey).toBe(`public-cover:4:${binding2}`);
  } finally {
    await act(async () => root.unmount());
    clearPublicStoryCoverCacheForTest(first);
    clearPublicStoryCoverCacheForTest(second);
    first.close();
    second.close();
    spy.mockRestore();
    jest.useRealTimers();
    dom.window.close();
    Object.assign(global, { window: previous.window, document: previous.document, IS_REACT_ACT_ENVIRONMENT: previous.act });
  }
});
