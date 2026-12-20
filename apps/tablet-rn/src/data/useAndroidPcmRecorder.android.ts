import { useAudioStream } from 'expo-audio';
import { File } from 'expo-file-system';
import { useMemo } from 'react';
import type { PcmRecorder } from './pcmRecorderTypes';
import { validPcmFormat } from './pcmRecorderTypes';

function safeDeleteFile(uri: string | null | undefined) {
  if (!uri) return;
  try {
    new File(uri).delete();
  } catch {
    /* best effort */
  }
}

/** SDK 58 AudioStream writes actual PCM rather than MediaRecorder AAC. */
export function useAndroidPcmRecorder(): PcmRecorder {
  const { stream } = useAudioStream({ sampleRate: 16000, channels: 1, encoding: 'int16' });
  return useMemo(() => {
    let uri: string | null = null;
    let recording = false;
    let prepareEpoch = 0;

    const safeStopStream = () => {
      try {
        stream.stop();
      } catch {
        /* best effort */
      }
    };

    return {
      get uri() { return uri; },
      async prepareToRecordAsync() {
        const myEpoch = ++prepareEpoch;
        uri = null;
        recording = false;
        if (!stream || typeof stream.start !== 'function') {
          throw new Error('安卓音频流模块不可用，请检查录音组件');
        }
        try {
          try {
            await stream.start();
          } catch (startError) {
            const detail = startError instanceof Error ? startError.message : String(startError);
            throw new Error(`安卓音频采集启动失败：${detail}`);
          }
          if (myEpoch !== prepareEpoch) {
            safeStopStream();
            return;
          }
          if (!validPcmFormat(stream.sampleRate, stream.channels, 'int16')) {
            throw new Error(
              `设备未提供 16 kHz 单声道 PCM（实际：${String(stream.sampleRate)}Hz / ${String(stream.channels)} 声道）`,
            );
          }
          const result = await stream.startFileRecordingAsync({ format: 'pcm' });
          if (myEpoch !== prepareEpoch) {
            try {
              const finalized = await stream.stopFileRecordingAsync();
              safeDeleteFile(finalized?.uri);
            } catch {
              /* best effort */
            }
            safeDeleteFile(result?.uri);
            safeStopStream();
            uri = null;
            recording = false;
            return;
          }
          if (!result?.uri) {
            throw new Error('录音文件创建失败');
          }
          uri = result.uri;
          recording = true;
        } catch (error) {
          uri = null;
          recording = false;
          safeStopStream();
          throw error;
        }
      },
      // The stream starts during async preparation, before the caller rechecks identity.
      record() {},
      async stop() {
        prepareEpoch++;
        const previousUri = uri;
        try {
          if (recording) {
            const result = await stream.stopFileRecordingAsync();
            const finalUri = result?.uri || null;
            uri = finalUri;
            if (!finalUri || !Number.isSafeInteger(result.size) || result.size <= 0 || result.size % 2 !== 0) {
              safeDeleteFile(finalUri);
              if (previousUri && previousUri !== finalUri) safeDeleteFile(previousUri);
              uri = null;
            } else if (!validPcmFormat(result.sampleRate, result.channels, result.encoding)) {
              console.warn(
                `[useAndroidPcmRecorder] 安卓录音格式不兼容（${String(result.sampleRate)}Hz / ${String(result.channels)} 声道 / ${String(result.encoding)}），已清理临时文件`,
              );
              safeDeleteFile(finalUri);
              if (previousUri && previousUri !== finalUri) safeDeleteFile(previousUri);
              uri = null;
            }
          }
        } catch (error) {
          safeDeleteFile(previousUri);
          uri = null;
          throw error;
        } finally {
          recording = false;
          safeStopStream();
        }
      },
    };
  }, [stream]);
}
