import React, { act } from 'react';
import {
  useAudioClipPlayback as useNativeAudioClipPlayback,
  type AudioPlayerLike,
  type AudioSourceLike,
  type AudioStatusLike,
} from '../src/components/audioClipPlayback';
import { useAudioClipPlayback as useWebAudioClipPlayback } from '../src/components/audioClipPlayback.web';

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

let mockNativePlayer: {
  play: jest.Mock;
  pause: jest.Mock;
  seekTo: jest.Mock;
  replace?: jest.Mock;
} = {
  play: jest.fn(),
  pause: jest.fn(),
  seekTo: jest.fn(),
  replace: jest.fn(),
};

let mockNativeStatus: AudioStatusLike = {
  playing: false,
  currentTime: 0,
  duration: 10,
  didJustFinish: false,
  isLoaded: false,
  error: 'network error',
};

jest.mock('expo-audio', () => ({
  useAudioPlayer: () => mockNativePlayer,
  useAudioPlayerStatus: () => mockNativeStatus,
}));

class FakeAudioElement {
  static instances: FakeAudioElement[] = [];
  src: string;
  preload = '';
  paused = true;
  ended = false;
  duration = NaN;
  currentTime = 0;
  readyState = 0;
  loadCalls = 0;
  playCalls = 0;
  pauseCalls = 0;
  playImpl: (() => Promise<void>) | null = null;
  private listeners = new Map<string, Set<() => void>>();

  constructor(src = '') {
    this.src = src;
    FakeAudioElement.instances.push(this);
  }

  addEventListener(type: string, fn: () => void) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }

  removeEventListener(type: string, fn: () => void) {
    this.listeners.get(type)?.delete(fn);
  }

  emit(type: string) {
    for (const fn of [...(this.listeners.get(type) ?? [])]) {
      fn();
    }
  }

  load() {
    this.loadCalls += 1;
  }

  play() {
    this.playCalls += 1;
    if (this.playImpl) {
      return this.playImpl();
    }
    this.paused = false;
    return Promise.resolve();
  }

  pause() {
    this.pauseCalls += 1;
    this.paused = true;
  }
}

function withDom(run: (container: HTMLElement, root: any) => Promise<void>) {
  return async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    const prevWindow = (globalThis as any).window;
    const prevDocument = (globalThis as any).document;
    const prevAct = (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
    (globalThis as any).window = dom.window;
    (globalThis as any).document = dom.window.document;
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);
    try {
      await run(container, root);
    } finally {
      await act(async () => {
        root.unmount();
      });
      (globalThis as any).window = prevWindow;
      (globalThis as any).document = prevDocument;
      (globalThis as any).IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  };
}

describe('audioClipPlayback Web 与原生适配器', () => {
  const originalAudio = (globalThis as any).Audio;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    FakeAudioElement.instances = [];
    (globalThis as any).Audio = FakeAudioElement;
    mockNativePlayer = {
      play: jest.fn(),
      pause: jest.fn(),
      seekTo: jest.fn(),
      replace: jest.fn(),
    };
    mockNativeStatus = {
      playing: false,
      currentTime: 0,
      duration: 10,
      didJustFinish: false,
      isLoaded: false,
      error: 'network error',
    };
  });

  afterEach(() => {
    (globalThis as any).Audio = originalAudio;
    globalThis.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  test('Web 适配器：瞬时错误标记为 network 并用 HEAD 探测，仅 404/410 标记为 expired，fetch 失败保持 network', withDom(async (_container, root) => {
    let latest!: { player: AudioPlayerLike; status: AudioStatusLike };
    function Harness({ source }: { source: AudioSourceLike }) {
      latest = useWebAudioClipPlayback(source);
      return null;
    }

    // 1. HEAD 返回 503 -> 保持 network，不锁定为 expired
    const fetchMock = jest.fn(async () => ({ status: 503 }) as Response);
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await act(async () => {
      root.render(React.createElement(Harness, { source: 'http://pc:5188/tablet/audio/c1' }));
    });
    const audio1 = FakeAudioElement.instances[0]!;
    await act(async () => {
      audio1.emit('error');
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledWith('http://pc:5188/tablet/audio/c1', { method: 'HEAD' });
    expect(latest.status.errorKind).toBe('network');
    expect(latest.status.error).not.toContain('404');

    // 2. fetch 离线抛错 -> 保持 network
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await act(async () => {
      audio1.emit('error');
      await Promise.resolve();
    });
    expect(latest.status.errorKind).toBe('network');

    // 3. HEAD 返回 404 -> 标记为 expired
    fetchMock.mockResolvedValueOnce({ status: 404 } as Response);
    await act(async () => {
      audio1.emit('error');
      await Promise.resolve();
    });
    expect(latest.status.errorKind).toBe('expired');

    // 4. reload() 清空错误并重载音频元素，之后 HEAD 返回 410 -> 标记为 expired
    await act(async () => {
      latest.player.reload();
    });
    expect(latest.status.error).toBeNull();
    expect(latest.status.errorKind).toBeNull();
    expect(latest.status.isLoaded).toBe(false);
    expect(audio1.loadCalls).toBe(1);

    fetchMock.mockResolvedValueOnce({ status: 410 } as Response);
    await act(async () => {
      audio1.emit('error');
      await Promise.resolve();
    });
    expect(latest.status.errorKind).toBe('expired');
  }));

  test('Web 适配器：uri 变化、reload 或卸载后，迟到的 404 HEAD 探测结果被忽略', withDom(async (_container, root) => {
    let latest!: { player: AudioPlayerLike; status: AudioStatusLike };
    function Harness({ source }: { source: AudioSourceLike }) {
      latest = useWebAudioClipPlayback(source);
      return null;
    }

    let resolveProbe1!: (res: Response) => void;
    let resolveProbe2!: (res: Response) => void;
    let call = 0;
    globalThis.fetch = jest.fn(() => {
      call += 1;
      return new Promise<Response>((res) => {
        if (call === 1) resolveProbe1 = res;
        else resolveProbe2 = res;
      });
    }) as unknown as typeof fetch;

    await act(async () => {
      root.render(React.createElement(Harness, { source: 'http://pc:5188/tablet/audio/first' }));
    });
    const audio1 = FakeAudioElement.instances[0]!;
    await act(async () => {
      audio1.emit('error');
    });
    expect(latest.status.errorKind).toBe('network');

    // 触发 reload 后，先前未返回的 404 探测不得覆盖已清空的状态
    await act(async () => {
      latest.player.reload();
      resolveProbe1({ status: 404 } as Response);
      await Promise.resolve();
    });
    expect(latest.status.errorKind).toBeNull();
    expect(latest.status.error).toBeNull();

    // 切换 uri 后，旧 uri 迟到的 404 探测不得污染新 uri
    await act(async () => {
      audio1.emit('error');
    });
    await act(async () => {
      root.render(React.createElement(Harness, { source: 'http://pc:5188/tablet/audio/second' }));
      resolveProbe2({ status: 404 } as Response);
      await Promise.resolve();
    });
    expect(latest.status.errorKind).toBeNull();
    expect(latest.status.error).toBeNull();
  }));

  test('Web 适配器：HEAD 404/410 判定过期后迟到的 play() 拒绝不会把 expired 覆写为 unknown', withDom(async (_container, root) => {
    let latest!: { player: AudioPlayerLike; status: AudioStatusLike };
    function Harness({ source }: { source: AudioSourceLike }) {
      latest = useWebAudioClipPlayback(source);
      return null;
    }

    const fetchMock = jest.fn(async () => ({ status: 404 }) as Response);
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await act(async () => {
      root.render(React.createElement(Harness, { source: 'http://pc:5188/tablet/audio/expired-race' }));
    });
    const audio1 = FakeAudioElement.instances[0]!;

    // Scenario A1: reload() 后立即 play()，在 play() 拒绝前 onError + HEAD 404 先落定 expired
    let rejectPlay1!: (err: Error) => void;
    audio1.playImpl = () =>
      new Promise<void>((_res, rej) => {
        rejectPlay1 = rej;
      });

    await act(async () => {
      latest.player.reload();
      latest.player.play();
      audio1.emit('error');
      await Promise.resolve();
    });
    expect(latest.status.errorKind).toBe('expired');
    expect(latest.status.error).toContain('404');

    await act(async () => {
      rejectPlay1(new Error('NotSupportedError'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(latest.status.errorKind).toBe('expired');
    expect(latest.status.error).toContain('404');
    expect(latest.status.playing).toBe(false);

    // Scenario A2: 已处于 expired（或 network）状态时再次调用 play() 立即被拒，仍保留原 errorKind
    audio1.playImpl = () => Promise.reject(new Error('NotSupportedError'));
    await act(async () => {
      latest.player.play();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(latest.status.errorKind).toBe('expired');
    expect(latest.status.error).toContain('404');

    // 验证 network 状态同样不会被 play() 拒绝覆写为 unknown
    fetchMock.mockResolvedValueOnce({ status: 503 } as Response);
    await act(async () => {
      audio1.emit('error');
      await Promise.resolve();
    });
    expect(latest.status.errorKind).toBe('network');

    await act(async () => {
      latest.player.play();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(latest.status.errorKind).toBe('network');
  }));

  test('Web 适配器：旧的挂起 play() 在 reload() 后以 AbortError 拒绝时不会污染新的重载状态', withDom(async (_container, root) => {
    let latest!: { player: AudioPlayerLike; status: AudioStatusLike };
    function Harness({ source }: { source: AudioSourceLike }) {
      latest = useWebAudioClipPlayback(source);
      return null;
    }

    await act(async () => {
      root.render(React.createElement(Harness, { source: 'http://pc:5188/tablet/audio/abort-race' }));
    });
    const audio1 = FakeAudioElement.instances[0]!;

    let rejectStalePlay!: (err: Error) => void;
    audio1.playImpl = () =>
      new Promise<void>((_res, rej) => {
        rejectStalePlay = rej;
      });

    await act(async () => {
      latest.player.play();
    });

    // reload() 清空错误并递增序号，随后旧 play() 触发 AbortError 拒绝
    await act(async () => {
      latest.player.reload();
      rejectStalePlay(new Error('AbortError'));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(latest.status.error).toBeNull();
    expect(latest.status.errorKind).toBeNull();
    expect(latest.status.playing).toBe(false);
  }));

  test('原生适配器：reload() 在底层支持 replace 时重新加载当前 source，不支持时静默跳过', withDom(async (_container, root) => {
    let latest!: { player: AudioPlayerLike; status: AudioStatusLike };
    function Harness({ source }: { source: AudioSourceLike }) {
      latest = useNativeAudioClipPlayback(source);
      return null;
    }

    const src = { uri: 'http://pc:5188/tablet/audio/native-1', headers: { 'X-Device': 'd1' } };
    await act(async () => {
      root.render(React.createElement(Harness, { source: src }));
    });
    latest.player.reload();
    latest.player.play();
    expect(mockNativePlayer.replace).toHaveBeenCalledWith(src);
    expect(mockNativePlayer.play).toHaveBeenCalledTimes(1);

    // 底层不含 replace 时 reload 不抛错
    mockNativePlayer = {
      play: jest.fn(),
      pause: jest.fn(),
      seekTo: jest.fn(),
    };
    await act(async () => {
      root.render(React.createElement(Harness, { source: 'http://pc:5188/tablet/audio/native-2' }));
    });
    expect(() => latest.player.reload()).not.toThrow();
  }));
});
