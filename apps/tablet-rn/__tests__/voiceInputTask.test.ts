import type { TabletApi } from '../src/data/api';
import { captureTaskIdentity, isTaskIdentityCurrent } from '../src/data/taskIdentity';
import { finishVoiceInputTask } from '../src/data/voiceInputTask';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

function setup() {
  const app = {
    api: {} as TabletApi,
    sessionId: 'same-session',
    generation: 7,
    myRoleId: 'r1',
    taskIdentityEpoch: 0,
  };
  const identity = captureTaskIdentity(app)!;
  const isCurrent = () => isTaskIdentityCurrent(app, identity);
  const stopAndRead = jest.fn(async () => new Uint8Array([1, 2]));
  const transcribe = jest.fn(async (_recording: Uint8Array) => '合成识别文本');
  const reveal = jest.fn(async (_text: string) => {});
  const commit = jest.fn((_text: string) => {});
  const steps = { isCurrent, stopAndRead, transcribe, reveal, commit };
  return { app, identity, steps, stopAndRead, transcribe, reveal, commit };
}

describe('F-007 录音任务身份', () => {
  test('录音开始后同 SessionId 和角色重开，仍清理录音但不上传', async () => {
    const f = setup();
    f.app.generation += 1;
    await finishVoiceInputTask(f.steps);
    expect(f.stopAndRead).toHaveBeenCalledTimes(1);
    expect(f.transcribe).not.toHaveBeenCalled();
    expect(f.commit).not.toHaveBeenCalled();
  });

  test('ASR 在途时换代，晚到结果不开始动画或落稿', async () => {
    const f = setup();
    const entered = deferred<void>();
    const result = deferred<string>();
    f.transcribe.mockImplementation(async () => {
      entered.resolve(undefined);
      return result.promise;
    });
    const pending = finishVoiceInputTask(f.steps);
    await entered.promise;
    f.app.generation += 1;
    result.resolve('旧局合成文本');
    await pending;
    expect(f.reveal).not.toHaveBeenCalled();
    expect(f.commit).not.toHaveBeenCalled();
  });

  test('动画期间换代，动画返回后不得写入新局草稿', async () => {
    const f = setup();
    const entered = deferred<void>();
    const result = deferred<void>();
    f.reveal.mockImplementation(async () => {
      entered.resolve(undefined);
      return result.promise;
    });
    const pending = finishVoiceInputTask(f.steps);
    await entered.promise;
    f.app.generation += 1;
    result.resolve(undefined);
    await pending;
    expect(f.commit).not.toHaveBeenCalled();
  });

  test('身份有效时完整执行识别、动画与落稿', async () => {
    const f = setup();
    await finishVoiceInputTask(f.steps);
    expect(f.transcribe).toHaveBeenCalledWith(new Uint8Array([1, 2]));
    expect(f.reveal).toHaveBeenCalledWith('合成识别文本');
    expect(f.commit).toHaveBeenCalledTimes(1);
    expect(f.commit).toHaveBeenCalledWith('合成识别文本');
  });

  test('释放后重新认领同一角色不能复活旧任务', () => {
    const f = setup();
    f.app.taskIdentityEpoch += 2;
    expect(isTaskIdentityCurrent(f.app, f.identity)).toBe(false);
  });
});
