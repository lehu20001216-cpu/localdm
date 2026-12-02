import { Easing } from 'react-native-reanimated';

export interface Palette {
  isDark: boolean;
  bg: string;
  deep: string;
  glow: string;
  panel: string;
  high: string;
  ink: string;
  ink2: string;
  ink3: string;
  line: string;
  brass: string;
  brassHi: string;
  on: string;
  scrim: string;
  ok: string;
  warn: string;
  banner: string;
  blobA: string;
  blobB: string;
  blobC: string;
  glassFillTop: string;
  glassFillBottom: string;
  glassBackdrop: string;
  glassBorder: string;
  glassHighlight: string;
  glassShadowOpacity: number;
}

export const NIGHT_PALETTE: Palette = {
  isDark: true,
  bg: '#1B0A0E',
  deep: '#12060A',
  glow: '#3A121B',
  panel: '#2A1016',
  high: '#3A1820',
  ink: '#F6EBDD',
  ink2: '#CDB9A8',
  ink3: '#9A8274',
  line: '#4A2229',
  brass: '#D9B26F',
  brassHi: '#E8CC99',
  on: '#2A1405',
  scrim: 'rgba(8, 3, 4, 0.62)',
  ok: '#8FBF8A',
  warn: '#C9503F',
  banner: '#B8462F',
  blobA: 'rgba(140, 40, 55, 0.55)',
  blobB: 'rgba(217, 178, 111, 0.28)',
  blobC: 'rgba(90, 30, 60, 0.50)',
  glassFillTop: 'rgba(255, 255, 255, 0.13)',
  glassFillBottom: 'rgba(255, 255, 255, 0.04)',
  glassBackdrop: 'rgba(26, 10, 14, 0.78)',
  glassBorder: 'rgba(255, 255, 255, 0.16)',
  glassHighlight: 'rgba(255, 255, 255, 0.32)',
  glassShadowOpacity: 0.22,
};

export const DAY_PALETTE: Palette = {
  isDark: false,
  bg: '#F3ECE2',
  deep: '#E9DFD2',
  glow: '#FBF6EE',
  panel: '#FFFBF5',
  high: '#EADCCB',
  ink: '#2A1517',
  ink2: '#5E4740',
  ink3: '#8A7366',
  line: '#DCCBBB',
  brass: '#8E2B33',
  brassHi: '#AA464E',
  on: '#FFF6EC',
  scrim: 'rgba(60, 30, 20, 0.28)',
  ok: '#4E7A4A',
  warn: '#B8462F',
  banner: '#B8462F',
  blobA: 'rgba(214, 150, 140, 0.45)',
  blobB: 'rgba(217, 178, 111, 0.40)',
  blobC: 'rgba(190, 120, 130, 0.35)',
  glassFillTop: 'rgba(255, 255, 255, 0.62)',
  glassFillBottom: 'rgba(255, 255, 255, 0.34)',
  glassBackdrop: 'rgba(255, 250, 244, 0.86)',
  glassBorder: 'rgba(255, 255, 255, 0.75)',
  glassHighlight: 'rgba(255, 255, 255, 0.95)',
  glassShadowOpacity: 0.08,
};

export const SHAPE = {
  glass: 32,
  capsule: 31,
  pill: 22,
  chip: 18,
  sheet: 24,
  dialog: 22,
  card: 10,
} as const;

export const MOTION = {
  easeIos: Easing.bezier(0.32, 0.72, 0, 1),
  easeBounce: Easing.bezier(0.34, 1.4, 0.64, 1),
  springConfig: {
    damping: 18,
    stiffness: 220,
    mass: 0.9,
  },
  bounceSpring: {
    damping: 13,
    stiffness: 240,
    mass: 0.85,
  },
  holdToOpenMs: 650,
} as const;
