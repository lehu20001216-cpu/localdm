import { validPcmFormat } from '../src/data/pcmRecorderTypes';

test('only server-compatible PCM is accepted', () => {
  expect(validPcmFormat(16000, 1, 'int16')).toBe(true);
  expect(validPcmFormat(48000, 1, 'int16')).toBe(false);
  expect(validPcmFormat(16000, 2, 'int16')).toBe(false);
  expect(validPcmFormat(16000, 1, 'float32')).toBe(false);
});
