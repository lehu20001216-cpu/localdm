import { useAudioStream } from 'expo-audio';
import { File } from 'expo-file-system';
import { useMemo } from 'react';
import type { PcmRecorder } from './pcmRecorderTypes';
import { validPcmFormat } from './pcmRecorderTypes';

/** SDK 58 AudioStream writes actual PCM rather than MediaRecorder AAC. */
export function useAndroidPcmRecorder(): PcmRecorder {
  const { stream } = useAudioStream({ sampleRate: 16000, channels: 1, encoding: 'int16' });
  return useMemo(() => {
    let uri: string | null = null;
    let recording = false;
    return {
      get uri() { return uri; },
      async prepareToRecordAsync() {
        uri = null;
        try {
          await stream.start();
          if (!validPcmFormat(stream.sampleRate, stream.channels, 'int16')) {
            throw new Error('设备未提供 16 kHz 单声道 PCM');
          }
          const result = await stream.startFileRecordingAsync({ format: 'pcm' });
          uri = result.uri;
          recording = true;
        } catch (error) {
          stream.stop();
          throw error;
        }
      },
      // The stream starts during async preparation, before the caller rechecks identity.
      record() {},
      async stop() {
        try {
          if (recording) {
            const result = await stream.stopFileRecordingAsync();
            uri = result.uri;
            if (!validPcmFormat(result.sampleRate, result.channels, result.encoding) ||
                result.size <= 0 || result.size % 2 !== 0) {
              try { new File(result.uri).delete(); } catch { /* best effort */ }
              uri = null;
            }
          }
        } catch (error) {
          if (uri) { try { new File(uri).delete(); } catch { /* best effort */ } }
          uri = null;
          throw error;
        } finally {
          recording = false;
          stream.stop();
        }
      },
    };
  }, [stream]);
}
