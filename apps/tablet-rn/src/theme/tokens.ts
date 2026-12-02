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
  bg: '#0E0D10',
  deep: '#09080B',
  glow: '#23171B',
  panel: '#151418',
  high: '#1D1C22',
  ink: '#F3EFEA',
  ink2: '#B4ACA3',
  ink3: '#78726C',
  line: 'rgba(255, 255, 255, 0.09)',
  brass: '#DFC18A',
  brassHi: '#ECD6AA',
  on: '#17130D',
  scrim: 'rgba(9, 8, 11, 0.62)',
  ok: '#7EC48A',
  warn: '#E06C60',
  banner: '#B8462F',
  blobA: 'rgba(138, 38, 58, 0.22)',
  blobB: 'rgba(223, 193, 138, 0.06)',
  blobC: 'rgba(90, 30, 60, 0.09)',
  glassFillTop: 'rgba(255, 255, 255, 0.13)',
  glassFillBottom: 'rgba(255, 255, 255, 0.04)',
  glassBackdrop: 'rgba(24, 23, 28, 0.78)',
  glassBorder: 'rgba(255, 255, 255, 0.10)',
  glassHighlight: 'rgba(255, 255, 255, 0.14)',
  glassShadowOpacity: 0.22,
};

export const DAY_PALETTE: Palette = {
  isDark: false,
  bg: '#F7F5F2',
  deep: '#ECE8E2',
  glow: '#F9F6F2',
  panel: '#FFFFFF',
  high: '#F0ECE6',
  ink: '#1A1817',
  ink2: '#5A544E',
  ink3: '#8E867E',
  line: 'rgba(26, 24, 23, 0.09)',
  brass: '#8F2E37',
  brassHi: '#AA3C45',
  on: '#FFFFFF',
  scrim: 'rgba(26, 24, 23, 0.28)',
  ok: '#3E7B4A',
  warn: '#C24136',
  banner: '#B8462F',
  blobA: 'rgba(185, 130, 95, 0.11)',
  blobB: 'rgba(185, 130, 95, 0.05)',
  blobC: 'rgba(190, 120, 130, 0.04)',
  glassFillTop: 'rgba(255, 255, 255, 0.62)',
  glassFillBottom: 'rgba(255, 255, 255, 0.34)',
  glassBackdrop: 'rgba(255, 255, 255, 0.86)',
  glassBorder: 'rgba(26, 24, 23, 0.09)',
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
