import { nextRecordingSequence, TabletApi, type FetchLike, type HttpResponseLike } from '../src/data/api';

function response(): HttpResponseLike {
  return {
    status: 200,
    headers: { get: () => null },
    arrayBuffer: async () => new ArrayBuffer(0),
    text: async () => '',
  };
}

describe('音频上传协议', () => {
  test('按服务器预期上传 WAV 容器，并保留音频字节', async () => {
    const bytes = new Uint8Array([82, 73, 70, 70, 87, 65, 86, 69]);
    let url = '';
    let request: Parameters<FetchLike>[1] | undefined;
    const fetchAudio: FetchLike = async (input, init) => {
      url = input;
      request = init;
      return response();
    };
    const api = new TabletApi('http://pc/', 'device', fetchAudio);

    await api.postAudio(bytes, 'audio/wav', 'recording-1', 42);

    expect(url).toBe('http://pc/tablet/say/audio?recordingId=recording-1&recordingSeq=42');
    expect(request?.method).toBe('POST');
    expect(request?.headers?.['content-type']).toBe('audio/wav');
    expect(request?.body).toEqual(bytes);
  });

  test('保留现有原始 L16 上传协议', async () => {
    let contentType: string | undefined;
    const api = new TabletApi('http://pc/', 'device', async (_url, init) => {
      contentType = init?.headers?.['content-type'];
      return response();
    });

    await api.postAudio(new Uint8Array([1, 2]));

    expect(contentType).toBe('audio/L16; rate=16000; channels=1');
  });

  test('私聊转写只请求识别，不带公开录音编号或开口事件', async () => {
    let url = '';
    let request: Parameters<FetchLike>[1] | undefined;
    const api = new TabletApi('http://pc/', 'device', async (input, init) => {
      url = input;
      request = init;
      return response();
    });

    await api.transcribeWhisperAudio(new Uint8Array([1, 2]), 'audio/wav');

    expect(url).toBe('http://pc/tablet/say/audio');
    expect(request?.headers?.['x-localdm-whisper-transcription']).toBe('1');
    expect(request?.headers?.['content-type']).toBe('audio/wav');
    expect(request?.body).toEqual(new Uint8Array([1, 2]));
  });

  test('录音开始时先发送带当前身份的轻量开口信号', async () => {
    let url = '';
    let request: Parameters<FetchLike>[1] | undefined;
    const api = new TabletApi('http://pc/', 'device', async (input, init) => {
      url = input;
      request = init;
      return response();
    });

    await api.notifySpeechStarted({ sessionId: 'session-1', generation: 3, roleId: 'r1', recordingId: 'recording-1', recordingSeq: 42 });

    expect(url).toBe('http://pc/tablet/say/started');
    expect(request?.method).toBe('POST');
    expect(request?.headers?.['content-type']).toBe('application/json');
    expect(request?.body).toBe(JSON.stringify({ sessionId: 'session-1', generation: 3, roleId: 'r1', recordingId: 'recording-1', recordingSeq: 42 }));
  });

  test('录音取消或结束时通知电脑清除录音标记', async () => {
    let url = '';
    let request: Parameters<FetchLike>[1] | undefined;
    const api = new TabletApi('http://pc/', 'device', async (input, init) => {
      url = input;
      request = init;
      return response();
    });

    await api.notifySpeechEnded('recording-1', 42);

    expect(url).toBe('http://pc/tablet/say/ended');
    expect(request?.method).toBe('POST');
    expect(request?.headers?.['content-type']).toBe('application/json');
    expect(request?.body).toBe(JSON.stringify({ recordingId: 'recording-1', recordingSeq: 42 }));
  });

  test('为每次录音生成严格递增的设备序号', async () => {
    const first = await nextRecordingSequence();
    const second = await nextRecordingSequence();

    expect(second).toBe(first + 1);
  });
});
