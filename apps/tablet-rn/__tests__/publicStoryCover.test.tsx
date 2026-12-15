import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { TabletApi, type FetchLike } from '../src/data/api';
import { publicCoverRoute } from '../src/data/publicStoryCover';
import { usePublicStoryCovers } from '../src/screens/usePublicStoryCovers';

const { createRoot } = require('react-dom/client');
const waiting = '/tablet/public-cover/3';
const binding = 'b'.repeat(64);
const storyId = 'book / &a';
const lobby = waiting + '?packageId=' + encodeURIComponent(storyId) + '&binding=' + binding;
const jpeg = new Uint8Array([255, 216, 255, 219, 255, 217]);
const source = {uri: 'data:image/jpeg;base64,' + Buffer.from(jpeg).toString('base64'), tag: '"cover"'};
function response(status = 200, mime = 'image/jpeg', bytes = jpeg) {
  return {
    status,
    headers: { get: (name: string) => name === 'content-type' ? mime : name === 'etag' ? '"cover"' : null },
    arrayBuffer: async () => bytes.buffer,
    text: async () => '',
  };
}

test('只接受当前代次、当前书和实际受控端点，不接受 URL 或绕路字段', () => {
  expect(publicCoverRoute(waiting, 3)).toBe(waiting);
  expect(publicCoverRoute(lobby, 3, storyId)).toBe(lobby);
  expect(publicCoverRoute(lobby, 3, 'another')).toBeNull();
  expect(publicCoverRoute(lobby, 2, storyId)).toBeNull();
  for (const route of ['/tablet/role/source/1', 'https://other.invalid' + waiting,
    '//other.invalid' + waiting, waiting + '#x', waiting + '/../../role/source/1',
    lobby + '&binding=' + binding, lobby.replace(binding, 'short'), lobby.replace(encodeURIComponent(storyId), '%XZ')]) {
    expect(publicCoverRoute(route, 3, storyId)).toBeNull();
  }
});

test('已连主机只读 JPEG，不跟随跳转、不落缓存，撤销或不合格图不能复用', async () => {
  let reply = response();
  const fetcher: jest.MockedFunction<FetchLike> = jest.fn<ReturnType<FetchLike>, Parameters<FetchLike>>(async () => reply);
  const api = new TabletApi('http://pc:1234', 'device', fetcher, 'local-test');
  const signal = new AbortController().signal;
  expect(await api.publicStoryCover('https://outside.invalid' + waiting, 3, undefined, signal)).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
  expect(await api.publicStoryCover(lobby, 3, storyId, signal)).toEqual(source);
  expect(fetcher).toHaveBeenLastCalledWith('http://pc:1234' + lobby, expect.objectContaining({
    method: 'GET', cache: 'no-store', redirect: 'error', credentials: 'omit',
    headers: { 'X-LocalDm-Device': 'device', 'X-LocalDm-Secret': 'local-test' },
  }));
  reply = response(304);
  expect(await api.publicStoryCover(lobby, 3, storyId, signal, source)).toBe(source);
  expect(fetcher.mock.lastCall?.[1]?.headers).toHaveProperty('If-None-Match', '"cover"');
  for (const denied of [response(404), response(302), response(200, 'text/html'), response(200, 'image/jpeg', new Uint8Array(8))]) {
    reply = denied;
    expect(await api.publicStoryCover(lobby, 3, storyId, signal, source)).toBeNull();
  }
  api.close();
});

test('换电脑、离开等待与失效响应都不留下原先的海报', async () => {
  const dom = new JSDOM('<div id="mount"></div>');
  const previous = {window: global.window, document: global.document, act: (globalThis as any).IS_REACT_ACT_ENVIRONMENT};
  Object.assign(global, {window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true});
  jest.useFakeTimers();
  const root = createRoot(document.querySelector('#mount')!);
  let deliver!: () => void;
  let sentSignal: AbortSignal | undefined;
  let revoked = false;
  const waitingSecond = new Promise<void>(r => {deliver = r;});
  const first = new TabletApi('http://first', 'device', async () => revoked ? response(404) : response());
  const second = new TabletApi('http://second', 'device', async (_url, init) => {
    sentSignal = init?.signal;
    await waitingSecond;
    return response();
  });
  // Keep the same mounted hook across host/session changes, not separate components.
  function Probe({ api, scope, route }: {api: TabletApi | null; scope: string; route: string | null}) {
    const shown = usePublicStoryCovers(api, 3, scope, [{route}]);
    return <output>{route && shown.get(route)?.uri ? '有海报' : '无海报'}</output>;
  }
  const screen = () => document.querySelector('output')!.textContent;
  try {
    await act(async () => {root.render(<Probe api={first} scope="one" route={waiting}/>);});
    expect(screen()).toBe('有海报');
    revoked = true;
    await act(async () => {jest.advanceTimersByTime(10000);});
    expect(screen()).toBe('无海报');
    revoked = false;
    await act(async () => {jest.advanceTimersByTime(10000);});
    expect(screen()).toBe('有海报');
    await act(async () => {root.render(<Probe api={second} scope="two" route={waiting}/>);});
    expect(screen()).toBe('无海报');
    expect(sentSignal?.aborted).toBe(false);
    await act(async () => {root.render(<Probe api={second} scope="none" route={null}/>);});
    expect(sentSignal?.aborted).toBe(true);
    await act(async () => {deliver();});
    expect(screen()).toBe('无海报');
  } finally {
    await act(async () => root.unmount());
    first.close();
    second.close();
    jest.useRealTimers();
    dom.window.close();
    Object.assign(global, {window: previous.window, document: previous.document, IS_REACT_ACT_ENVIRONMENT: previous.act});
  }
});
