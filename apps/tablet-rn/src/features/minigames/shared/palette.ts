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
  onDanger: string;
  dangerBg: string;
  dangerInk: string;
  warning: string;
  warningBg: string;
  warningInk: string;
  success: string;
  onSuccess: string;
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
  /** 数独色板令牌（亮暗两套，预置/填入/冲突/高亮/草稿清晰可辨）。 */
  sudokuBoardBg: string;
  sudokuCellBg: string;
  sudokuPeerBg: string;
  sudokuSameDigitBg: string;
  sudokuSelectedBg: string;
  sudokuConflictBg: string;
  sudokuGridThin: string;
  sudokuGridThick: string;
  sudokuGivenInk: string;
  sudokuEnteredInk: string;
  sudokuConflictInk: string;
  sudokuNoteInk: string;
  /** 消消乐色板令牌（6 种复古徽章棋子的主色、描边、内徽高光）。 */
  match3BoardBg: string;
  match3CellBg: string;
  match3SelectedBorder: string;
  match3ClearHighlightBg: string;
  match3InvalidBg: string;
  match3Pieces: readonly [
    { fill: string; stroke: string; detail: string },
    { fill: string; stroke: string; detail: string },
    { fill: string; stroke: string; detail: string },
    { fill: string; stroke: string; detail: string },
    { fill: string; stroke: string; detail: string },
    { fill: string; stroke: string; detail: string },
  ];
  /** 蜘蛛纸牌色板令牌（暗色牌面采用暖灰底 #E5DDD0，禁止纯白）。 */
  spiderFeltBg: string;
  spiderColumnSlotBg: string;
  spiderCardFaceBg: string;
  spiderCardFaceBorder: string;
  spiderCardBackBg: string;
  spiderCardBackPattern: string;
  spiderBlackSuit: string;
  spiderRedSuit: string;
  spiderSelectedBorder: string;
  spiderTargetBorder: string;
  spiderTargetBg: string;
  spiderHintBorder: string;
  spiderHintBg: string;
}

export const MINIGAME_PALETTE: Readonly<Record<MinigameThemeMode, MinigamePalette>> = {
  light: {
    mode: 'light',
    bg: '#ebe8e1',
    surface: '#f5f3ed',
    surfaceElevated: '#faf8f3',
    cardBorder: '#c8c2b6',
    ink: '#241815',
    inkMuted: '#5e534d',
    inkSubtle: '#7c7069',
    accent: '#7c5a1c',
    accentSoft: 'rgba(124, 90, 28, 0.14)',
    onAccent: '#faf8f3',
    danger: '#a63621',
    onDanger: '#FFFFFF',
    dangerBg: '#f4e3dd',
    dangerInk: '#7c2414',
    warning: '#8c5a14',
    warningBg: '#f3e8d2',
    warningInk: '#633e0b',
    success: '#2c6045',
    onSuccess: '#FFFFFF',
    successBg: '#e0ebe4',
    infoBg: '#e4dfd4',
    infoBorder: '#c8c2b6',
    scrim: 'rgba(36, 24, 21, 0.52)',
    badgeBg: '#e2dcd0',
    badgeInk: '#3d332c',
    mineNumbers: ['#264b73', '#2c6045', '#a63621', '#4b3b75', '#7c361c', '#1c5e63', '#241815', '#5e534d'],
    mineCellHiddenBg: '#dfd9cc',
    mineCellHiddenBorder: '#c0b8a8',
    mineCellRevealedBg: '#f5f3ed',
    mineCellRevealedBorder: '#d8d2c5',
    mineCellMineBg: '#f2d4cc',
    mineCellWrongFlagBg: '#f4e3be',
    mineFlagColor: '#a63621',
    sudokuBoardBg: '#e6e1d6',
    sudokuCellBg: '#faf8f3',
    sudokuPeerBg: '#ece7dc',
    sudokuSameDigitBg: '#e2d4b8',
    sudokuSelectedBg: '#d4be92',
    sudokuConflictBg: '#f3d6ce',
    sudokuGridThin: '#c8c2b6',
    sudokuGridThick: '#4d433b',
    sudokuGivenInk: '#241815',
    sudokuEnteredInk: '#264b73',
    sudokuConflictInk: '#a63621',
    sudokuNoteInk: '#6b6058',
    match3BoardBg: '#e2dcd0',
    match3CellBg: '#f5f3ed',
    match3SelectedBorder: '#7c5a1c',
    match3ClearHighlightBg: '#f2dea8',
    match3InvalidBg: '#f3d6ce',
    match3Pieces: [
      { fill: '#a63621', stroke: '#742213', detail: '#fae8e3' },
      { fill: '#2c587c', stroke: '#1b3a54', detail: '#e4eff7' },
      { fill: '#2c6849', stroke: '#1b452f', detail: '#e2f2e9' },
      { fill: '#b37a1e', stroke: '#784f0e', detail: '#faf1db' },
      { fill: '#6b427d', stroke: '#452752', detail: '#f0e6f5' },
      { fill: '#a85a28', stroke: '#6e3715', detail: '#f9ebe1' },
    ],
    spiderFeltBg: '#d8e0d8',
    spiderColumnSlotBg: 'rgba(36, 56, 46, 0.08)',
    spiderCardFaceBg: '#faf8f3',
    spiderCardFaceBorder: '#c8c2b6',
    spiderCardBackBg: '#364d44',
    spiderCardBackPattern: '#597469',
    spiderBlackSuit: '#241815',
    spiderRedSuit: '#a63621',
    spiderSelectedBorder: '#7c5a1c',
    spiderTargetBorder: '#2c6045',
    spiderTargetBg: 'rgba(44, 96, 69, 0.14)',
    spiderHintBorder: '#8c5a14',
    spiderHintBg: 'rgba(140, 90, 20, 0.16)',
  },
  dark: {
    mode: 'dark',
    bg: '#090c0b',
    surface: '#131816',
    surfaceElevated: '#1a211e',
    cardBorder: '#34413c',
    ink: '#f4ece1',
    inkMuted: '#bfb6a9',
    inkSubtle: '#91897d',
    accent: '#edd19a',
    accentSoft: 'rgba(237, 209, 154, 0.16)',
    onAccent: '#131816',
    danger: '#f0a08c',
    onDanger: '#131816',
    dangerBg: '#3b211c',
    dangerInk: '#fae0d9',
    warning: '#e6b86a',
    warningBg: '#362a16',
    warningInk: '#f8e6c4',
    success: '#6ec496',
    onSuccess: '#131816',
    successBg: '#163124',
    infoBg: '#18201d',
    infoBorder: '#3c4a44',
    scrim: 'rgba(9, 12, 11, 0.76)',
    badgeBg: '#222b27',
    badgeInk: '#e6ddd0',
    mineNumbers: ['#82b4e8', '#74cc98', '#f09488', '#b89ff0', '#eba368', '#68cfc2', '#f4ece1', '#b3aba0'],
    mineCellHiddenBg: '#242e2a',
    mineCellHiddenBorder: '#405049',
    mineCellRevealedBg: '#131816',
    mineCellRevealedBorder: '#26302c',
    mineCellMineBg: '#4c221d',
    mineCellWrongFlagBg: '#473416',
    mineFlagColor: '#f0a08c',
    sudokuBoardBg: '#111614',
    sudokuCellBg: '#161c1a',
    sudokuPeerBg: '#202925',
    sudokuSameDigitBg: '#362f20',
    sudokuSelectedBg: '#4a3d24',
    sudokuConflictBg: '#4a211c',
    sudokuGridThin: '#2e3935',
    sudokuGridThick: '#a39988',
    sudokuGivenInk: '#f4ece1',
    sudokuEnteredInk: '#82b4e8',
    sudokuConflictInk: '#f0a08c',
    sudokuNoteInk: '#a69e90',
    match3BoardBg: '#111614',
    match3CellBg: '#1a211e',
    match3SelectedBorder: '#edd19a',
    match3ClearHighlightBg: '#4f3f1c',
    match3InvalidBg: '#4c221d',
    match3Pieces: [
      { fill: '#cf5e50', stroke: '#732920', detail: '#fce9e6' },
      { fill: '#558ec7', stroke: '#22476e', detail: '#e6f1fc' },
      { fill: '#4ca674', stroke: '#1e5737', detail: '#e4f7ec' },
      { fill: '#d9a443', stroke: '#755315', detail: '#faf2dd' },
      { fill: '#9e6ec2', stroke: '#502f6b', detail: '#f2e8fa' },
      { fill: '#d47f46', stroke: '#733c18', detail: '#fceee3' },
    ],
    spiderFeltBg: '#121d18',
    spiderColumnSlotBg: 'rgba(229, 221, 208, 0.06)',
    spiderCardFaceBg: '#E5DDD0',
    spiderCardFaceBorder: '#9e9585',
    spiderCardBackBg: '#283c34',
    spiderCardBackPattern: '#46564f',
    spiderBlackSuit: '#241815',
    spiderRedSuit: '#a63621',
    spiderSelectedBorder: '#edd19a',
    spiderTargetBorder: '#6ec496',
    spiderTargetBg: 'rgba(110, 196, 150, 0.18)',
    spiderHintBorder: '#edd19a',
    spiderHintBg: 'rgba(237, 209, 154, 0.2)',
  },
};

export function getMinigamePalette(mode: MinigameThemeMode): MinigamePalette {
  return mode === 'light' ? MINIGAME_PALETTE.light : MINIGAME_PALETTE.dark;
}
