import { DIM, INK, LIT, MARK, PAPER } from '../v3/colors';
import { COLORS, alpha, dur } from './design';
import { EASE } from './designEasing';
import { APP_GLASS } from './appColors';
export { FONT } from './fonts';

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
  /** 装饰性分隔线；交互控件边框请用 controlBorder（>= 3:1）。 */
  line: string;
  /** 交互控件边框专用（相对 bg/panel/high >= 3:1，满足 WCAG 1.4.11）。 */
  controlBorder: string;
  brass: string;
  brassHi: string;
  on: string;
  scrim: string;
  warn: string;
  blobA: string;
  blobB: string;
  blobC: string;
  glassFillTop: string;
  glassFillBottom: string;
  glassBorder: string;
  glassHighlight: string;
  glassShadowOpacity: number;
  paper: string;
  paperInk: string;
  shade: string;
  inkFaint: string;
}

/** 熄灯，局内用。 */
export const NIGHT_PALETTE: Palette = {
  isDark: true,
  bg: DIM.bg,
  deep: DIM.bg2,
  glow: DIM.sf,
  panel: DIM.sf,
  high: '#32403a',
  ink: DIM.fg,
  ink2: DIM.fg2,
  ink3: DIM.fg3,
  line: DIM.ln,
  controlBorder: '#7d8c84',
  brass: MARK,
  brassHi: MARK,
  on: INK,
  scrim: DIM.veil,
  warn: COLORS.night.warn,
  blobA: DIM.sf,
  blobB: DIM.bg,
  blobC: DIM.bg2,
  glassFillTop: alpha(DIM.sf, APP_GLASS.night.fill),
  glassFillBottom: alpha(DIM.sf, APP_GLASS.night.fill),
  glassBorder: alpha(DIM.fg, APP_GLASS.night.border),
  glassHighlight: alpha(DIM.fg, APP_GLASS.night.highlight),
  glassShadowOpacity: APP_GLASS.night.shadow,
  paper: PAPER,
  paperInk: INK,
  shade: DIM.veil,
  inkFaint: alpha(DIM.fg, APP_GLASS.night.faint),
};

/** 亮灯，开局前用。 */
export const DAY_PALETTE: Palette = {
  isDark: false,
  bg: LIT.bg,
  deep: LIT.bg2,
  glow: LIT.sf,
  panel: LIT.sf,
  high: '#d3dad2',
  ink: LIT.fg,
  ink2: LIT.fg2,
  ink3: LIT.fg3,
  line: LIT.ln,
  controlBorder: '#57655e',
  brass: LIT.btn,
  brassHi: LIT.btn,
  on: LIT.btnf,
  scrim: LIT.veil,
  warn: COLORS.day.warn,
  blobA: LIT.sf,
  blobB: LIT.bg,
  blobC: LIT.bg2,
  glassFillTop: alpha(LIT.sf, APP_GLASS.day.fill),
  glassFillBottom: alpha(LIT.sf, APP_GLASS.day.fill),
  glassBorder: alpha(LIT.fg, APP_GLASS.day.border),
  glassHighlight: alpha(LIT.sf, APP_GLASS.day.highlight),
  glassShadowOpacity: APP_GLASS.day.shadow,
  paper: PAPER,
  paperInk: INK,
  shade: LIT.veil,
  inkFaint: alpha(LIT.fg, APP_GLASS.day.faint),
};

export { SHAPE } from './semantic.generated';

/**
 * 缓动词汇与按住时长。缓动全部取自 spec 里真实存在的曲线（见 design.ts 的 EASE），
 * 按住时长取自 spec mutations 里 holding → done 的间隔。
 */
export const MOTION = {
  easeIos: EASE.settle,
  easeBounce: EASE.pop,
  easeSettle: EASE.settle,
  easeSpring: EASE.spring,
  easeTab: EASE.tab,
  easePress: EASE.press,
  easeSeg: EASE.spring,
  easeSnap: EASE.snap,
  pressScale: 0.97,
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
  holdToOpenMs: dur('t7s2.holdRevert'),
  holdClaimMs: dur('sF.holdClaim'),
  holdCastMs: dur('t7s1.holdCast'),
  holdDangerMs: dur('t7s5.holdTruth'),
  holdUnsealMs: dur('sK.holdUnseal'),
  holdDecayMs: dur('common.holdDecay'),
} as const;
