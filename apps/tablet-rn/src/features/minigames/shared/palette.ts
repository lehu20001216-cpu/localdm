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
    sudokuBoardBg: '#EFE9DC',
    sudokuCellBg: '#FBF8F1',
    sudokuPeerBg: '#EFE7D6',
    sudokuSameDigitBg: '#E5D5B5',
    sudokuSelectedBg: '#D8BE8C',
    sudokuConflictBg: '#FAD8D5',
    sudokuGridThin: '#C9BEA8',
    sudokuGridThick: '#4F4639',
    sudokuGivenInk: '#1F1B16',
    sudokuEnteredInk: '#1E4E8C',
    sudokuConflictInk: '#B3261E',
    sudokuNoteInk: '#6E6456',
    match3BoardBg: '#E8DFCE',
    match3CellBg: '#F7F2E7',
    match3SelectedBorder: '#8B6225',
    match3ClearHighlightBg: '#FBE5AE',
    match3InvalidBg: '#FAD8D5',
    match3Pieces: [
      { fill: '#B8332A', stroke: '#7A1D16', detail: '#FDE8E6' },
      { fill: '#1F5C9E', stroke: '#123A66', detail: '#E3F0FC' },
      { fill: '#227447', stroke: '#134A2B', detail: '#E2F5EA' },
      { fill: '#C28219', stroke: '#7E5109', detail: '#FFF5DC' },
      { fill: '#6F3B8E', stroke: '#46215C', detail: '#F2E7FA' },
      { fill: '#B55B24', stroke: '#753610', detail: '#FCECE1' },
    ],
    spiderFeltBg: '#DCE5DC',
    spiderColumnSlotBg: 'rgba(34, 62, 44, 0.08)',
    spiderCardFaceBg: '#FDFBF7',
    spiderCardFaceBorder: '#C5BBA8',
    spiderCardBackBg: '#395248',
    spiderCardBackPattern: '#5E7C70',
    spiderBlackSuit: '#1D1B18',
    spiderRedSuit: '#B3261E',
    spiderSelectedBorder: '#8B6225',
    spiderTargetBorder: '#1E6B43',
    spiderTargetBg: 'rgba(30, 107, 67, 0.14)',
    spiderHintBorder: '#9A5B00',
    spiderHintBg: 'rgba(154, 91, 0, 0.16)',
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
    sudokuBoardBg: '#1A201D',
    sudokuCellBg: '#202724',
    sudokuPeerBg: '#29322E',
    sudokuSameDigitBg: '#3D3525',
    sudokuSelectedBg: '#52442A',
    sudokuConflictBg: '#572320',
    sudokuGridThin: '#36413C',
    sudokuGridThick: '#A99F8E',
    sudokuGivenInk: '#F4EFE6',
    sudokuEnteredInk: '#7DB8FF',
    sudokuConflictInk: '#FF8A80',
    sudokuNoteInk: '#A8A092',
    match3BoardBg: '#1A201D',
    match3CellBg: '#232A27',
    match3SelectedBorder: '#E2B76E',
    match3ClearHighlightBg: '#5A471E',
    match3InvalidBg: '#5C2522',
    match3Pieces: [
      { fill: '#D9574E', stroke: '#7A251F', detail: '#FFEAE8' },
      { fill: '#4E94E6', stroke: '#1E4A7D', detail: '#E6F2FF' },
      { fill: '#46B376', stroke: '#1B5E38', detail: '#E4FAEE' },
      { fill: '#E3A73C', stroke: '#7D5713', detail: '#FFF6DE' },
      { fill: '#A86FD1', stroke: '#552E73', detail: '#F5EBFF' },
      { fill: '#E08245', stroke: '#7A3E18', detail: '#FFF0E4' },
    ],
    spiderFeltBg: '#16221C',
    spiderColumnSlotBg: 'rgba(229, 221, 208, 0.06)',
    spiderCardFaceBg: '#E5DDD0',
    spiderCardFaceBorder: '#9F9584',
    spiderCardBackBg: '#2D433B',
    spiderCardBackPattern: '#557267',
    spiderBlackSuit: '#1D1B18',
    spiderRedSuit: '#A3211A',
    spiderSelectedBorder: '#E2B76E',
    spiderTargetBorder: '#6AD199',
    spiderTargetBg: 'rgba(106, 209, 153, 0.18)',
    spiderHintBorder: '#F0B654',
    spiderHintBg: 'rgba(240, 182, 84, 0.22)',
  },
};

export function getMinigamePalette(mode: MinigameThemeMode): MinigamePalette {
  return mode === 'light' ? MINIGAME_PALETTE.light : MINIGAME_PALETTE.dark;
}
