export interface PcmRecorder {
  readonly uri: string | null;
  prepareToRecordAsync(): Promise<void>;
  record(): void;
  stop(): Promise<void>;
}

export function validPcmFormat(rate: number, channels: number, encoding: string): boolean {
  return rate === 16000 && channels === 1 && encoding === 'int16';
}
