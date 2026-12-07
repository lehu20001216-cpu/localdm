import * as RN from 'react-native';

const Platform = (RN as { Platform?: { OS?: string } }).Platform;

export const FONT = {
  sans:
    Platform?.OS === 'web'
      ? '"Noto Sans SC", system-ui, sans-serif'
      : 'Noto Sans SC',
  serif:
    Platform?.OS === 'web'
      ? '"Noto Serif SC", serif'
      : 'Noto Serif SC',
  disp:
    Platform?.OS === 'web'
      ? '"ZCOOL XiaoWei", "Noto Serif SC", serif'
      : 'ZCOOL XiaoWei',
  tabularNums: { fontVariant: ['tabular-nums'] as ('tabular-nums')[] },
} as const;
