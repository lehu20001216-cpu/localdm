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

/** 第三版熄灯（.dim）固定夜色板，严格遵循 INVARIANTS V5。 */
export const NIGHT_PALETTE: Palette = {
  isDark: true,
  bg: '#1a2420',
  deep: '#141c19',
  glow: '#26322d',
  panel: '#26322d',
  high: '#32403a',
  ink: '#eceee6',
  ink2: '#b4beb6',
  ink3: '#99a69d',
  line: 'rgba(236,238,230,0.13)',
  controlBorder: '#7d8c84',
  brass: '#e6d35a',
  brassHi: '#e6d35a',
  on: '#17201c',
  scrim: 'rgba(10,15,13,0.62)',
  warn: COLORS.night.warn,
  blobA: '#26322d',
  blobB: '#1a2420',
  blobC: '#141c19',
  glassFillTop: alpha('#26322d', APP_GLASS.night.fill),
  glassFillBottom: alpha('#26322d', APP_GLASS.night.fill),
  glassBorder: alpha('#eceee6', APP_GLASS.night.border),
  glassHighlight: alpha('#eceee6', APP_GLASS.night.highlight),
  glassShadowOpacity: APP_GLASS.night.shadow,
  paper: '#f6f6f1',
  paperInk: '#17201c',
  shade: 'rgba(10,15,13,0.62)',
  inkFaint: alpha('#eceee6', APP_GLASS.night.faint),
};

/** 第三版亮灯（.lit）固定日色板，严格遵循 INVARIANTS V5。 */
export const DAY_PALETTE: Palette = {
  isDark: false,
  bg: '#dfe4dd',
  deep: '#d3dad2',
  glow: '#eef1eb',
  panel: '#eef1eb',
  high: '#d3dad2',
  ink: '#17201c',
  ink2: '#4a5751',
  ink3: '#4a5751',
  line: 'rgba(23,32,28,0.14)',
  controlBorder: '#57655e',
  brass: '#17201c',
  brassHi: '#17201c',
  on: '#f3f5ef',
  scrim: 'rgba(40,52,46,0.5)',
  warn: COLORS.day.warn,
  blobA: '#d3dad2',
  blobB: '#dfe4dd',
  blobC: '#eef1eb',
  glassFillTop: alpha('#eef1eb', APP_GLASS.day.fill),
  glassFillBottom: alpha('#eef1eb', APP_GLASS.day.fill),
  glassBorder: alpha('#17201c', APP_GLASS.day.border),
  glassHighlight: alpha('#eef1eb', APP_GLASS.day.highlight),
  glassShadowOpacity: APP_GLASS.day.shadow,
  paper: '#f6f6f1',
  paperInk: '#17201c',
  shade: 'rgba(40,52,46,0.5)',
  inkFaint: alpha('#17201c', APP_GLASS.day.faint),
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
