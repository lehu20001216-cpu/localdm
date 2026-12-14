import { COLORS, SURFACE, alpha, dur } from './design';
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
  line: string;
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

/** 夜色板：产品语义色与设计稿保留色由 design.ts 汇合。 */
export const NIGHT_PALETTE: Palette = {
  isDark: true,
  bg: SURFACE.night[1],
  deep: SURFACE.night[0],
  glow: COLORS.night.glow,
  panel: SURFACE.night[2],
  high: SURFACE.night[3],
  ink: COLORS.night.ink,
  ink2: COLORS.night.ink2,
  ink3: COLORS.night.ink3,
  line: COLORS.night.line,
  brass: COLORS.night.brass,
  brassHi: COLORS.night.brass,
  on: COLORS.night.onBrass,
  scrim: COLORS.night.shade,
  warn: COLORS.night.warn,
  blobA: COLORS.night.blobA,
  blobB: COLORS.night.blobB,
  blobC: COLORS.night.blobC,
  glassFillTop: alpha(COLORS.night.panel, APP_GLASS.night.fill),
  glassFillBottom: alpha(COLORS.night.panel, APP_GLASS.night.fill),
  glassBorder: alpha(COLORS.night.ink, APP_GLASS.night.border),
  glassHighlight: alpha(COLORS.night.ink, APP_GLASS.night.highlight),
  glassShadowOpacity: APP_GLASS.night.shadow,
  paper: COLORS.night.paper,
  paperInk: COLORS.night.paperInk,
  shade: COLORS.night.shade,
  inkFaint: alpha(COLORS.night.ink, APP_GLASS.night.faint),
};

/** 日色板：使用独立的产品颜色和玻璃配方。 */
export const DAY_PALETTE: Palette = {
  isDark: false,
  bg: SURFACE.day[1],
  deep: SURFACE.day[0],
  glow: COLORS.day.glow,
  panel: SURFACE.day[2],
  high: SURFACE.day[3],
  ink: COLORS.day.ink,
  ink2: COLORS.day.ink2,
  ink3: COLORS.day.ink3,
  line: COLORS.day.line,
  brass: COLORS.day.brass,
  brassHi: COLORS.day.brass,
  on: COLORS.day.onBrass,
  scrim: COLORS.day.shade,
  warn: COLORS.day.warn,
  blobA: COLORS.day.blobA,
  blobB: COLORS.day.blobB,
  blobC: COLORS.day.blobC,
  glassFillTop: alpha(COLORS.day.panel, APP_GLASS.day.fill),
  glassFillBottom: alpha(COLORS.day.panel, APP_GLASS.day.fill),
  glassBorder: alpha(COLORS.day.ink, APP_GLASS.day.border),
  glassHighlight: alpha(COLORS.day.high, APP_GLASS.day.highlight),
  glassShadowOpacity: APP_GLASS.day.shadow,
  paper: COLORS.day.paper,
  paperInk: COLORS.day.paperInk,
  shade: COLORS.day.shade,
  inkFaint: alpha(COLORS.day.ink, APP_GLASS.day.faint),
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
