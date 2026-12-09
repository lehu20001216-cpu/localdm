import {
  createAppleSpeechController,
  type AppleSpeechBridgeLike,
} from '../src/data/appleSpeechStrategy';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createBridgeMock(overrides: Partial<AppleSpeechBridgeLike> = {}): jest.Mocked<AppleSpeechBridgeLike> {
  return {
    isAvailable: jest.fn(async () => true),
    prepare: jest.fn(async () => 'zh-CN'),
    transcribeFile: jest.fn(async () => '端侧识别文本'),
    transcribeBase64: jest.fn(async () => '端侧 Base64 文本'),
    ...overrides,
  } as jest.Mocked<AppleSpeechBridgeLike>;
}

describe('appleSpeechStrategy 端侧语音识别与无缝回落策略', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  test('预热单飞并发去重，成功后缓存命中 0 次重复调用', async () => {
    const prepDeferred = deferred<string | null>();
    const bridge = createBridgeMock({
      prepare: jest.fn(() => prepDeferred.promise),
    });
    const controller = createAppleSpeechController(bridge);

    const p1 = controller.warmUp(['zh-CN']);
    const p2 = controller.warmUp(['zh-CN', 'zh-Hans']);
    await Promise.resolve();
    expect(bridge.isAvailable).toHaveBeenCalledTimes(1);

    prepDeferred.resolve('zh-CN');
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe('zh-CN');
    expect(r2).toBe('zh-CN');
    expect(bridge.prepare).toHaveBeenCalledTimes(1);

    const r3 = await controller.warmUp();
    expect(r3).toBe('zh-CN');
    expect(bridge.isAvailable).toHaveBeenCalledTimes(1);
    expect(bridge.prepare).toHaveBeenCalledTimes(1);

    const fallback = jest.fn(async () => ({ text: '服务端文本', serverRecordingSaved: true }));
    const res = await controller.transcribeWithFallback({
      fileUri: 'file:///clip.wav',
      wavBytes: new Uint8Array(64),
      isCurrent: () => true,
      fallbackToServer: fallback,
    });
    expect(res).toEqual({
      text: '端侧识别文本',
      source: 'device',
      serverRecordingSaved: false,
    });
    expect(bridge.prepare).toHaveBeenCalledTimes(1);
    expect(fallback).not.toHaveBeenCalled();
  });

  test('预热失败后进入冷却窗口，冷却到期后允许重新试探', async () => {
    let fakeNow = 10_000;
    const bridge = createBridgeMock({
      isAvailable: jest.fn()
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(true),
      prepare: jest.fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce('zh-Hans'),
    });
    const controller = createAppleSpeechController(bridge, {
      now: () => fakeNow,
      cooldownMs: 60_000,
    });

    expect(await controller.warmUp()).toBeNull();
    expect(bridge.prepare).toHaveBeenCalledTimes(1);

    fakeNow += 30_000;
    expect(await controller.warmUp()).toBeNull();
    expect(bridge.prepare).toHaveBeenCalledTimes(1);

    fakeNow += 30_000;
    expect(await controller.warmUp()).toBe('zh-Hans');
    expect(bridge.prepare).toHaveBeenCalledTimes(2);
  });

  test('端侧识别成功时不触发 fallbackToServer 且 serverRecordingSaved 为 false', async () => {
    const bridge = createBridgeMock({
      transcribeFile: jest.fn(async () => '  这是端侧转写  '),
    });
    const controller = createAppleSpeechController(bridge);
    const fallback = jest.fn(async () => ({ text: '服务端文本', serverRecordingSaved: true }));

    const result = await controller.transcribeWithFallback({
      fileUri: 'file:///voice.wav',
      wavBytes: new Uint8Array(64),
      isCurrent: () => true,
      fallbackToServer: fallback,
    });

    expect(result).toEqual({
      text: '这是端侧转写',
      source: 'device',
      serverRecordingSaved: false,
    });
    expect(bridge.transcribeFile).toHaveBeenCalledWith('file:///voice.wav', 'zh-CN');
    expect(fallback).not.toHaveBeenCalled();
  });

  test('端侧模块缺失 / 不可用时无缝回落 fallbackToServer', async () => {
    const bridge = createBridgeMock({
      isAvailable: jest.fn(async () => false),
    });
    const controller = createAppleSpeechController(bridge, {
      isSupportedPlatform: () => false,
    });
    const fallback = jest.fn(async () => ({ text: '电脑转写', serverRecordingSaved: true }));

    const result = await controller.transcribeWithFallback({
      fileUri: 'file:///voice.wav',
      wavBytes: new Uint8Array(64),
      isCurrent: () => true,
      fallbackToServer: fallback,
    });

    expect(result).toEqual({
      text: '电脑转写',
      source: 'server',
      serverRecordingSaved: true,
    });
    expect(bridge.prepare).not.toHaveBeenCalled();
    expect(bridge.transcribeFile).not.toHaveBeenCalled();
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  test('端侧返回空串时无缝回落 fallbackToServer', async () => {
    const bridge = createBridgeMock({
      transcribeFile: jest.fn(async () => '   \n\t  '),
    });
    const controller = createAppleSpeechController(bridge);
    const fallback = jest.fn(async () => ({ text: '电脑兜底文本', serverRecordingSaved: false }));

    const result = await controller.transcribeWithFallback({
      fileUri: 'file:///voice.wav',
      wavBytes: new Uint8Array(64),
      isCurrent: () => true,
      fallbackToServer: fallback,
    });

    expect(result).toEqual({
      text: '电脑兜底文本',
      source: 'server',
      serverRecordingSaved: false,
    });
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  test('端侧抛异常时无缝回落 fallbackToServer', async () => {
    const bridge = createBridgeMock({
      transcribeFile: jest.fn(async () => {
        throw new Error('SpeechAnalyzer crashed');
      }),
    });
    const controller = createAppleSpeechController(bridge);
    const fallback = jest.fn(async () => ({ text: '异常回落文本', serverRecordingSaved: true }));

    const result = await controller.transcribeWithFallback({
      fileUri: 'file:///voice.wav',
      wavBytes: new Uint8Array(64),
      isCurrent: () => true,
      fallbackToServer: fallback,
    });

    expect(result).toEqual({
      text: '异常回落文本',
      source: 'server',
      serverRecordingSaved: true,
    });
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  test('端侧 prepare 或 transcribeFile 超时均无缝回落 fallbackToServer', async () => {
    jest.useFakeTimers();

    const hangingPrepareBridge = createBridgeMock({
      prepare: jest.fn(() => new Promise<string | null>(() => {})),
    });
    const controller1 = createAppleSpeechController(hangingPrepareBridge, {
      prepareTimeoutMs: 4000,
    });
    const fallback1 = jest.fn(async () => ({ text: '准备超时回落', serverRecordingSaved: true }));
    const task1 = controller1.transcribeWithFallback({
      fileUri: 'file:///voice.wav',
      wavBytes: new Uint8Array(64),
      isCurrent: () => true,
      fallbackToServer: fallback1,
    });
    await jest.advanceTimersByTimeAsync(4001);
    expect(await task1).toEqual({
      text: '准备超时回落',
      source: 'server',
      serverRecordingSaved: true,
    });
    expect(fallback1).toHaveBeenCalledTimes(1);

    const hangingTranscribeBridge = createBridgeMock({
      transcribeFile: jest.fn(() => new Promise<string | null>(() => {})),
    });
    const controller2 = createAppleSpeechController(hangingTranscribeBridge, {
      transcribeTimeoutMs: 15000,
    });
    const fallback2 = jest.fn(async () => ({ text: '转写超时回落', serverRecordingSaved: true }));
    const task2 = controller2.transcribeWithFallback({
      fileUri: 'file:///voice.wav',
      wavBytes: new Uint8Array(64),
      isCurrent: () => true,
      fallbackToServer: fallback2,
    });
    await jest.advanceTimersByTimeAsync(15001);
    expect(await task2).toEqual({
      text: '转写超时回落',
      source: 'server',
      serverRecordingSaved: true,
    });
    expect(fallback2).toHaveBeenCalledTimes(1);
  });

  test('isCurrent 在 prepare 或 transcribeFile 期间变 false 时立即丢弃且不回落', async () => {
    const prepDeferred = deferred<string | null>();
    const bridge1 = createBridgeMock({
      prepare: jest.fn(() => prepDeferred.promise),
    });
    const controller1 = createAppleSpeechController(bridge1);
    let current1 = true;
    const fallback1 = jest.fn(async () => ({ text: '不应调用', serverRecordingSaved: true }));
    const p1 = controller1.transcribeWithFallback({
      fileUri: 'file:///voice.wav',
      wavBytes: new Uint8Array(64),
      isCurrent: () => current1,
      fallbackToServer: fallback1,
    });
    await Promise.resolve();
    await Promise.resolve();
    current1 = false;
    prepDeferred.resolve('zh-CN');
    expect(await p1).toBeNull();
    expect(bridge1.transcribeFile).not.toHaveBeenCalled();
    expect(fallback1).not.toHaveBeenCalled();

    const transDeferred = deferred<string | null>();
    const bridge2 = createBridgeMock({
      transcribeFile: jest.fn(() => transDeferred.promise),
    });
    const controller2 = createAppleSpeechController(bridge2);
    await controller2.warmUp();
    let current2 = true;
    const fallback2 = jest.fn(async () => ({ text: '不应调用', serverRecordingSaved: true }));
    const p2 = controller2.transcribeWithFallback({
      fileUri: 'file:///voice.wav',
      wavBytes: new Uint8Array(64),
      isCurrent: () => current2,
      fallbackToServer: fallback2,
    });
    await Promise.resolve();
    current2 = false;
    transDeferred.resolve('旧局文本');
    expect(await p2).toBeNull();
    expect(fallback2).not.toHaveBeenCalled();
  });
});
