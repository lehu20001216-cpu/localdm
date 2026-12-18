import type { MinigameThemeMode } from '../types';

export interface MinigamePalette {
  mode: MinigameThemeMode;
  bg: string;
  surface: string;
  surfaceElevated: string;
  cardBorder: string;
  ink: string;
  inkMuted: string;
  inkSubtle: string;
  accent: string;
  accentSoft: string;
  onAccent: string;
  danger: string;
  dangerBg: string;
  dangerInk: string;
  warning: string;
  warningBg: string;
  warningInk: string;
  success: string;
  successBg: string;
  infoBg: string;
  infoBorder: string;
  scrim: string;
  badgeBg: string;
  badgeInk: string;
  /** 供扫雷数字 1-8 使用的高对比度色板（与 mineCellRevealedBg 对比度均 >= 4.5:1）。 */
  mineNumbers: readonly [string, string, string, string, string, string, string, string];
  mineCellHiddenBg: string;
  mineCellHiddenBorder: string;
  mineCellRevealedBg: string;
  mineCellRevealedBorder: string;
  mineCellMineBg: string;
  mineCellWrongFlagBg: string;
  mineFlagColor: string;
}

export const MINIGAME_PALETTE: Readonly<Record<MinigameThemeMode, MinigamePalette>> = {
  light: {
    mode: 'light',
    bg: '#F4EFE6',
    surface: '#FBF8F1',
    surfaceElevated: '#FFFFFF',
    cardBorder: '#D5CBB8',
    ink: '#221E19',
    inkMuted: '#5C5347',
    inkSubtle: '#7A7062',
    accent: '#8B6225',
    accentSoft: 'rgba(139, 98, 37, 0.14)',
    onAccent: '#FFFDF8',
    danger: '#B3261E',
    dangerBg: '#FCE8E6',
    dangerInk: '#7D1712',
    warning: '#9A5B00',
    warningBg: '#FFF3DC',
    warningInk: '#6B3D00',
    success: '#1E6B43',
    successBg: '#E4F4EB',
    infoBg: '#EFE8DA',
    infoBorder: '#C7B89E',
    scrim: 'rgba(26, 22, 18, 0.56)',
    badgeBg: '#E7DEC9',
    badgeInk: '#3D352B',
    mineNumbers: ['#1A4D8F', '#1F6B3B', '#A62323', '#3D2B85', '#7A2E1D', '#0E666B', '#2C2824', '#5A554E'],
    mineCellHiddenBg: '#E5DCC9',
    mineCellHiddenBorder: '#C3B499',
    mineCellRevealedBg: '#F8F4EC',
    mineCellRevealedBorder: '#DDD3BF',
    mineCellMineBg: '#F9D2CF',
    mineCellWrongFlagBg: '#FFE8B6',
    mineFlagColor: '#B3261E',
  },
  dark: {
    mode: 'dark',
    bg: '#141716',
    surface: '#1C211F',
    surfaceElevated: '#252B28',
    cardBorder: '#3C4641',
    ink: '#F2ECE1',
    inkMuted: '#BDB5A8',
    inkSubtle: '#918A7E',
    accent: '#D2A663',
    accentSoft: 'rgba(210, 166, 99, 0.18)',
    onAccent: '#1A1610',
    danger: '#F27970',
    dangerBg: '#4A1D1A',
    dangerInk: '#FFE4E1',
    warning: '#F0B654',
    warningBg: '#422F10',
    warningInk: '#FFEDC9',
    success: '#6AD199',
    successBg: '#163826',
    infoBg: '#232926',
    infoBorder: '#47534D',
    scrim: 'rgba(8, 10, 9, 0.72)',
    badgeBg: '#2E3632',
    badgeInk: '#E3DACB',
    mineNumbers: ['#7AB4FF', '#73D695', '#FF8A80', '#B79CFF', '#F2A365', '#64D8CB', '#E6DFD3', '#B0A99D'],
    mineCellHiddenBg: '#2D3632',
    mineCellHiddenBorder: '#46544E',
    mineCellRevealedBg: '#1B201E',
    mineCellRevealedBorder: '#2C3430',
    mineCellMineBg: '#5C221E',
    mineCellWrongFlagBg: '#523A12',
    mineFlagColor: '#FF8A80',
  },
};

export function getMinigamePalette(mode: MinigameThemeMode): MinigamePalette {
  return mode === 'light' ? MINIGAME_PALETTE.light : MINIGAME_PALETTE.dark;
}
