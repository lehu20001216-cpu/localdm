// 自动生成，勿手改。生成器：apps/tablet-rn/scripts/gen-design-keyframes.mjs
// 数据来源：docs/ui-redesign/_work/all.src.html 的 @keyframes 原文，
// 以及 docs/ui-redesign/LocalDM-平板-界面改造.html / LocalDM-平板-书页与手册.html
// 里的 animation 声明（时长/延迟/缓动/迭代/方向/fill）。
// 改动请改设计稿或生成器，然后 `node scripts/gen-design-keyframes.mjs` 重新生成。

export type DesignEasingSpec = string | readonly [number, number, number, number];

/** 设计 token 颜色：运行时按当前主题换成具体色值。 */
export interface DesignColorRef {
  readonly token?: string;
  readonly alpha?: number;
  readonly literal?: string;
}

export interface DesignKeyframeUnsupported {
  readonly offset: string;
  readonly property: string;
  readonly value: string;
  readonly reason: string;
}

export interface DesignKeyframeEntry {
  /** 设计稿 @keyframes 原文（去掉换行与缩进），守卫测试逐字比对 */
  readonly css: string;
  /** 转成 Reanimated 关键帧对象的部分（只含 RN 可表达属性） */
  readonly keyframes: Record<string, Record<string, unknown>>;
  /** 关键帧里的设计 token 颜色：按偏移 → 属性 → token/alpha */
  readonly tokenColors: Record<string, Record<string, DesignColorRef>>;
  /** 关键帧里写明的逐段缓动 */
  readonly keyframeEasings: readonly { readonly offset: string; readonly timingFunction: string }[];
  /** RN 无法表达的声明（逐条留证，不静默丢弃） */
  readonly unsupported: readonly DesignKeyframeUnsupported[];
  /** 是否属于平板设计稿（平板场景才允许被平板代码引用） */
  readonly tablet: boolean;
}

export interface DesignAnimationRule {
  readonly selector: string;
  readonly name: string;
  readonly duration: number;
  readonly delay: number;
  readonly easing: DesignEasingSpec;
  readonly iterations: number | 'infinite';
  readonly direction: 'normal' | 'reverse' | 'alternate' | 'alternate-reverse';
  readonly fillMode: 'none' | 'forwards' | 'backwards' | 'both';
  readonly css: string;
  /** 元素在设计稿里的基础样式：CSS 关键帧缺端点时，浏览器用它当隐式端点 */
  readonly base: Record<string, unknown>;
}

/** 设计稿里 RN 无法表达的 CSS 属性总表（守卫测试按此核对，新增必须显式登记）。 */
export const DESIGN_UNSUPPORTED_PROPERTIES = [
  { property: "background-position", count: 8, reasons: ["RN 无法表达"] },
  { property: "box-shadow", count: 22, reasons: ["RN 无法表达"] },
  { property: "filter", count: 5, reasons: ["RN 无法表达"] },
  { property: "offset-distance", count: 2, reasons: ["RN 无法表达"] },
  { property: "r", count: 2, reasons: ["RN 无法表达"] },
  { property: "stroke-dashoffset", count: 2, reasons: ["RN 无法表达"] },
] as const;

export const DESIGN_KEYFRAMES = {
  "b1pc_bar": {
    css: "@keyframes b1pc_bar{0%,100%{height:4px}50%{height:var(--h,16px)}}",
    keyframes: {
      "0%": {"height":4},
      "100%": {"height":4},
      "50%": {"height":16},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "b1pc_flash": {
    css: "@keyframes b1pc_flash{0%{box-shadow:0 0 0 0 var(--brass)}100%{box-shadow:0 0 0 14px transparent}}",
    keyframes: {
      "0%": {},
      "100%": {},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"0%","property":"box-shadow","value":"0 0 0 0 var(--brass)","reason":"RN 无法表达"},
      {"offset":"100%","property":"box-shadow","value":"0 0 0 14px transparent","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "b1pc_ink": {
    css: "@keyframes b1pc_ink{to{opacity:1;filter:blur(0);transform:none}}",
    keyframes: {
      "100%": {"opacity":1,"transform":[]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"100%","property":"filter","value":"blur(0)","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "b1pc_plus": {
    css: "@keyframes b1pc_plus{0%{opacity:0;transform:translateY(6px)}25%{opacity:1}100%{opacity:0;transform:translateY(-16px)}}",
    keyframes: {
      "0%": {"opacity":0,"transform":[{"translateY":6}]},
      "25%": {"opacity":1},
      "100%": {"opacity":0,"transform":[{"translateY":-16}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "b1pc_ring": {
    css: "@keyframes b1pc_ring{from{transform:scale(1);opacity:1}to{transform:scale(2.4);opacity:0}}",
    keyframes: {
      "0%": {"opacity":1,"transform":[{"scale":1}]},
      "100%": {"opacity":0,"transform":[{"scale":2.4}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "b1pc_scan": {
    css: "@keyframes b1pc_scan{to{top:260px}}",
    keyframes: {
      "100%": {"top":260},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "b1pc_shine": {
    css: "@keyframes b1pc_shine{to{background-position:0 0}}",
    keyframes: {
      "100%": {},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"100%","property":"background-position","value":"0 0","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "b1tab_bre": {
    css: "@keyframes b1tab_bre{50%{transform:scale(1.15)}}",
    keyframes: {
      "50%": {"transform":[{"scale":1.15}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "b1tab_land": {
    css: "@keyframes b1tab_land{0%{transform:translateY(-300px) scale(2.4);opacity:0;filter:blur(10px)}60%{opacity:1;filter:blur(0)}100%{transform:none;opacity:1}}",
    keyframes: {
      "0%": {"opacity":0,"transform":[{"translateY":-300},{"scale":2.4}]},
      "60%": {"opacity":1},
      "100%": {"opacity":1,"transform":[]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"0%","property":"filter","value":"blur(10px)","reason":"RN 无法表达"},
      {"offset":"60%","property":"filter","value":"blur(0)","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "b1tab_roll": {
    css: "@keyframes b1tab_roll{0%{transform:translateY(-10px);opacity:0;color:var(--brass)}100%{transform:none;opacity:1;color:var(--brass)}}",
    keyframes: {
      "0%": {"opacity":0,"transform":[{"translateY":-10}]},
      "100%": {"opacity":1,"transform":[]},
    },
    tokenColors: {
      "0%": {"color":{"token":"brass","alpha":1}},
      "100%": {"color":{"token":"brass","alpha":1}},
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "b1tab_wave": {
    css: "@keyframes b1tab_wave{0%{opacity:1;background-position:-50% 0}100%{opacity:1;background-position:150% 0}}",
    keyframes: {
      "0%": {"opacity":1},
      "100%": {"opacity":1},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"0%","property":"background-position","value":"-50% 0","reason":"RN 无法表达"},
      {"offset":"100%","property":"background-position","value":"150% 0","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "b1tab_wave2": {
    css: "@keyframes b1tab_wave2{0%{transform:scale(.5);opacity:0}20%{opacity:.9}100%{transform:scale(1.9);opacity:0}}",
    keyframes: {
      "0%": {"opacity":0,"transform":[{"scale":0.5}]},
      "20%": {"opacity":0.9},
      "100%": {"opacity":0,"transform":[{"scale":1.9}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "b2pc_dropb": {
    css: "@keyframes b2pc_dropb{from{transform:translateY(-40px);opacity:0}}",
    keyframes: {
      "0%": {"opacity":0,"transform":[{"translateY":-40}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "b2pc_pop": {
    css: "@keyframes b2pc_pop{45%{transform:scale(1.2)}}",
    keyframes: {
      "45%": {"transform":[{"scale":1.2}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "b2pc_rimglow": {
    css: "@keyframes b2pc_rimglow{50%{opacity:.45}}",
    keyframes: {
      "50%": {"opacity":0.45},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "b2pc_rip": {
    css: "@keyframes b2pc_rip{0%{opacity:.9;r:5}100%{opacity:0;r:18}}",
    keyframes: {
      "0%": {"opacity":0.9},
      "100%": {"opacity":0},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"0%","property":"r","value":"5","reason":"RN 无法表达"},
      {"offset":"100%","property":"r","value":"18","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "b2pc_scanp": {
    css: "@keyframes b2pc_scanp{to{top:200px}}",
    keyframes: {
      "100%": {"top":200},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "b2tab_bump": {
    css: "@keyframes b2tab_bump{40%{transform:scale(1.12);box-shadow:0 0 0 8px color-mix(in srgb,var(--brass) 25%,transparent)}}",
    keyframes: {
      "40%": {"transform":[{"scale":1.12}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"40%","property":"box-shadow","value":"0 0 0 8px color-mix(in srgb,var(--brass) 25%,transparent)","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "b2tab_draw": {
    css: "@keyframes b2tab_draw{from{transform:scaleX(0)}}",
    keyframes: {
      "0%": {"transform":[{"scaleX":0}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "b2tab_pop": {
    css: "@keyframes b2tab_pop{50%{transform:scale(1.14)}}",
    keyframes: {
      "50%": {"transform":[{"scale":1.14}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "breathe": {
    css: "@keyframes breathe{50%{box-shadow:0 10px 36px -4px color-mix(in srgb,var(--brass) 90%,transparent)}}",
    keyframes: {
      "50%": {},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"50%","property":"box-shadow","value":"0 10px 36px -4px color-mix(in srgb,var(--brass) 90%,transparent)","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "drift": {
    css: "@keyframes drift{to{transform:translate(60px,40px) scale(1.12)}}",
    keyframes: {
      "100%": {"transform":[{"translateX":60},{"translateY":40},{"scale":1.12}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "p1CardFlash": {
    css: "@keyframes p1CardFlash{0% {border-color: var(--brass);box-shadow: 0 0 0 0 color-mix(in srgb, var(--brass) 75%, transparent), 0 0 28px -4px color-mix(in srgb, var(--brass) 65%, transparent);}100% {border-color: color-mix(in srgb, var(--ink) 10%, transparent);box-shadow: 0 0 0 12px transparent, 0 0 0 transparent;}}",
    keyframes: {
      "0%": {},
      "100%": {},
    },
    tokenColors: {
      "0%": {"borderColor":{"token":"brass","alpha":1}},
      "100%": {"borderColor":{"token":"ink","alpha":0.1}},
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"0%","property":"box-shadow","value":"0 0 0 0 color-mix(in srgb, var(--brass) 75%, transparent), 0 0 28px -4px color-mix(in srgb, var(--brass) 65%, transparent)","reason":"RN 无法表达"},
      {"offset":"100%","property":"box-shadow","value":"0 0 0 12px transparent, 0 0 0 transparent","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "p1Caret": {
    css: "@keyframes p1Caret{0%, 49% { opacity: 1; }50%, 100% { opacity: 0; }}",
    keyframes: {
      "0%": {"opacity":1},
      "49%": {"opacity":1},
      "50%": {"opacity":0},
      "100%": {"opacity":0},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "p1GhostPulse": {
    css: "@keyframes p1GhostPulse{0%, 100% {opacity: .42;border-color: color-mix(in srgb, var(--ink) 20%, transparent);}50% {opacity: .85;border-color: color-mix(in srgb, var(--brass) 45%, transparent);}}",
    keyframes: {
      "0%": {"opacity":0.42},
      "100%": {"opacity":0.42},
      "50%": {"opacity":0.85},
    },
    tokenColors: {
      "0%": {"borderColor":{"token":"ink","alpha":0.2}},
      "100%": {"borderColor":{"token":"ink","alpha":0.2}},
      "50%": {"borderColor":{"token":"brass","alpha":0.45}},
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "p2ChipIn": {
    css: "@keyframes p2ChipIn{from{transform:scale(.6);opacity:0}}",
    keyframes: {
      "0%": {"opacity":0,"transform":[{"scale":0.6}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "p2CutH": {
    css: "@keyframes p2CutH{from{transform:scaleX(0);opacity:0}to{transform:scaleX(1);opacity:1}}",
    keyframes: {
      "0%": {"opacity":0,"transform":[{"scaleX":0}]},
      "100%": {"opacity":1,"transform":[{"scaleX":1}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "p2CutV": {
    css: "@keyframes p2CutV{from{transform:scaleY(0);opacity:0}to{transform:scaleY(1);opacity:1}}",
    keyframes: {
      "0%": {"opacity":0,"transform":[{"scaleY":0}]},
      "100%": {"opacity":1,"transform":[{"scaleY":1}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "p2PopDot": {
    css: "@keyframes p2PopDot{from{transform:scale(0);opacity:0}}",
    keyframes: {
      "0%": {"opacity":0,"transform":[{"scale":0}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "p3LogIn": {
    css: "@keyframes p3LogIn{from{opacity:0;transform:translateX(28px) scale(.94)}}",
    keyframes: {
      "0%": {"opacity":0,"transform":[{"translateX":28},{"scale":0.94}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "p3RimGlow": {
    css: "@keyframes p3RimGlow{50%{opacity:.4}}",
    keyframes: {
      "50%": {"opacity":0.4},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "p3Sweep": {
    css: "@keyframes p3Sweep{to{transform:translateX(130%)}}",
    keyframes: {
      "100%": {"transform":[{"translateX":"130%"}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "p4CharSet": {
    css: "@keyframes p4CharSet{to{opacity:1;filter:none;transform:none}}",
    keyframes: {
      "100%": {"opacity":1,"transform":[]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"100%","property":"filter","value":"none","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "p4HandlePulse": {
    css: "@keyframes p4HandlePulse{0%,100%{background:color-mix(in srgb,var(--ink) 32%,transparent);height:46px;box-shadow:none}50%{background:var(--brass);height:64px;box-shadow:0 0 18px 2px color-mix(in srgb,var(--brass) 75%,transparent)}}",
    keyframes: {
      "0%": {"height":46},
      "100%": {"height":46},
      "50%": {"height":64},
    },
    tokenColors: {
      "0%": {"backgroundColor":{"token":"ink","alpha":0.32}},
      "100%": {"backgroundColor":{"token":"ink","alpha":0.32}},
      "50%": {"backgroundColor":{"token":"brass","alpha":1}},
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"0%","property":"box-shadow","value":"none","reason":"RN 无法表达"},
      {"offset":"100%","property":"box-shadow","value":"none","reason":"RN 无法表达"},
      {"offset":"50%","property":"box-shadow","value":"0 0 18px 2px color-mix(in srgb,var(--brass) 75%,transparent)","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "p4NumPop": {
    css: "@keyframes p4NumPop{45%{transform:scale(1.35)}}",
    keyframes: {
      "45%": {"transform":[{"scale":1.35}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "p4Packet": {
    css: "@keyframes p4Packet{0%{offset-distance:0%;opacity:0;transform:scale(.6)}15%{opacity:1;transform:scale(1.15)}85%{opacity:1;transform:scale(1)}100%{offset-distance:100%;opacity:0;transform:scale(.5)}}",
    keyframes: {
      "0%": {"opacity":0,"transform":[{"scale":0.6}]},
      "15%": {"opacity":1,"transform":[{"scale":1.15}]},
      "85%": {"opacity":1,"transform":[{"scale":1}]},
      "100%": {"opacity":0,"transform":[{"scale":0.5}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"0%","property":"offset-distance","value":"0%","reason":"RN 无法表达"},
      {"offset":"100%","property":"offset-distance","value":"100%","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "p4PauseBreathe": {
    css: "@keyframes p4PauseBreathe{0%,100%{transform:scale(1);box-shadow:0 0 32px -8px color-mix(in srgb,var(--brass) 35%,transparent)}50%{transform:scale(1.06);box-shadow:0 0 54px 0 color-mix(in srgb,var(--brass) 60%,transparent)}}",
    keyframes: {
      "0%": {"transform":[{"scale":1}]},
      "100%": {"transform":[{"scale":1}]},
      "50%": {"transform":[{"scale":1.06}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"0%","property":"box-shadow","value":"0 0 32px -8px color-mix(in srgb,var(--brass) 35%,transparent)","reason":"RN 无法表达"},
      {"offset":"100%","property":"box-shadow","value":"0 0 32px -8px color-mix(in srgb,var(--brass) 35%,transparent)","reason":"RN 无法表达"},
      {"offset":"50%","property":"box-shadow","value":"0 0 54px 0 color-mix(in srgb,var(--brass) 60%,transparent)","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "p4PulseRing": {
    css: "@keyframes p4PulseRing{0%{transform:scale(1);opacity:.85}100%{transform:scale(1.85);opacity:0}}",
    keyframes: {
      "0%": {"opacity":0.85,"transform":[{"scale":1}]},
      "100%": {"opacity":0,"transform":[{"scale":1.85}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "p4QCount": {
    css: "@keyframes p4QCount{from{stroke-dashoffset:0}to{stroke-dashoffset:120}}",
    keyframes: {
      "0%": {},
      "100%": {},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"0%","property":"stroke-dashoffset","value":"0","reason":"RN 无法表达"},
      {"offset":"100%","property":"stroke-dashoffset","value":"120","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "p4RestoreWave": {
    css: "@keyframes p4RestoreWave{0%{transform:scale(1);opacity:.9}70%{opacity:.45}100%{transform:scale(66);opacity:0}}",
    keyframes: {
      "0%": {"opacity":0.9,"transform":[{"scale":1}]},
      "70%": {"opacity":0.45},
      "100%": {"opacity":0,"transform":[{"scale":66}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "p4TokIn": {
    css: "@keyframes p4TokIn{to{opacity:.78;transform:none}}",
    keyframes: {
      "100%": {"opacity":0.78,"transform":[]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "p4WaveLive": {
    css: "@keyframes p4WaveLive{0%,100%{height:4px}50%{height:var(--h,18px)}}",
    keyframes: {
      "0%": {"height":4},
      "100%": {"height":4},
      "50%": {"height":18},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "p5bar": {
    css: "@keyframes p5bar{0%,100%{height:4px}50%{height:var(--h,16px)}}",
    keyframes: {
      "0%": {"height":4},
      "100%": {"height":4},
      "50%": {"height":16},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "p5meter": {
    css: "@keyframes p5meter{0%{height:4px}100%{height:var(--mh,14px)}}",
    keyframes: {
      "0%": {"height":4},
      "100%": {"height":14},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "p5pulse": {
    css: "@keyframes p5pulse{50%{box-shadow:0 0 0 6px color-mix(in srgb,var(--brass) 0%,transparent)}}",
    keyframes: {
      "50%": {},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"50%","property":"box-shadow","value":"0 0 0 6px color-mix(in srgb,var(--brass) 0%,transparent)","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "p5scan": {
    css: "@keyframes p5scan{to{top:248px}}",
    keyframes: {
      "100%": {"top":248},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: false,
  },
  "pulse": {
    css: "@keyframes pulse{50%{box-shadow:0 0 0 8px color-mix(in srgb,var(--brass) 0%,transparent)}}",
    keyframes: {
      "50%": {},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"50%","property":"box-shadow","value":"0 0 0 8px color-mix(in srgb,var(--brass) 0%,transparent)","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t1Breathe": {
    css: "@keyframes t1Breathe{50%{opacity:.45;transform:scale(.96)}}",
    keyframes: {
      "50%": {"opacity":0.45,"transform":[{"scale":0.96}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t1Flash": {
    css: "@keyframes t1Flash{0%{opacity:0}25%{opacity:1}100%{opacity:0}}",
    keyframes: {
      "0%": {"opacity":0},
      "25%": {"opacity":1},
      "100%": {"opacity":0},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t1Float1": {
    css: "@keyframes t1Float1{50%{transform:translate(-38px,-4px) rotate(-9deg)}}",
    keyframes: {
      "50%": {"transform":[{"translateX":-38},{"translateY":-4},{"rotate":"-9deg"}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t1Float2": {
    css: "@keyframes t1Float2{50%{transform:translate(38px,-3px) rotate(8deg)}}",
    keyframes: {
      "50%": {"transform":[{"translateX":38},{"translateY":-3},{"rotate":"8deg"}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t1Float3": {
    css: "@keyframes t1Float3{50%{transform:translateY(-13px)}}",
    keyframes: {
      "50%": {"transform":[{"translateY":-13}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t1Orb": {
    css: "@keyframes t1Orb{0%{transform:scale(.4);opacity:0}25%{opacity:.85}100%{transform:scale(1.65);opacity:0}}",
    keyframes: {
      "0%": {"opacity":0,"transform":[{"scale":0.4}]},
      "25%": {"opacity":0.85},
      "100%": {"opacity":0,"transform":[{"scale":1.65}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t1Scan": {
    css: "@keyframes t1Scan{0%,100%{transform:translateY(0)}50%{transform:translateY(290px)}}",
    keyframes: {
      "0%": {"transform":[{"translateY":0}]},
      "100%": {"transform":[{"translateY":0}]},
      "50%": {"transform":[{"translateY":290}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t1Spin": {
    css: "@keyframes t1Spin{to{transform:rotate(360deg)}}",
    keyframes: {
      "100%": {"transform":[{"rotate":"360deg"}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t1Sweep": {
    css: "@keyframes t1Sweep{0%,65%{background-position:110% 0}100%{background-position:-10% 0}}",
    keyframes: {
      "0%": {},
      "65%": {},
      "100%": {},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"0%","property":"background-position","value":"110% 0","reason":"RN 无法表达"},
      {"offset":"65%","property":"background-position","value":"110% 0","reason":"RN 无法表达"},
      {"offset":"100%","property":"background-position","value":"-10% 0","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t2_spin": {
    css: "@keyframes t2_spin{to{transform:rotate(360deg)}}",
    keyframes: {
      "100%": {"transform":[{"rotate":"360deg"}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t2_sweep": {
    css: "@keyframes t2_sweep{0%{transform:translateX(-120%) skewX(-18deg);opacity:0}20%{opacity:1}80%{opacity:1}100%{transform:translateX(220%) skewX(-18deg);opacity:0}}",
    keyframes: {
      "0%": {"opacity":0,"transform":[{"translateX":"-120%"},{"skewX":"-18deg"}]},
      "20%": {"opacity":1},
      "80%": {"opacity":1},
      "100%": {"opacity":0,"transform":[{"translateX":"220%"},{"skewX":"-18deg"}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t2_warnpulse": {
    css: "@keyframes t2_warnpulse{0%,100%{opacity:.78;box-shadow:0 0 0 0 color-mix(in srgb,var(--warn) 35%,transparent)}50%{opacity:1;box-shadow:0 0 18px 2px color-mix(in srgb,var(--warn) 55%,transparent)}}",
    keyframes: {
      "0%": {"opacity":0.78},
      "100%": {"opacity":0.78},
      "50%": {"opacity":1},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"0%","property":"box-shadow","value":"0 0 0 0 color-mix(in srgb,var(--warn) 35%,transparent)","reason":"RN 无法表达"},
      {"offset":"100%","property":"box-shadow","value":"0 0 0 0 color-mix(in srgb,var(--warn) 35%,transparent)","reason":"RN 无法表达"},
      {"offset":"50%","property":"box-shadow","value":"0 0 18px 2px color-mix(in srgb,var(--warn) 55%,transparent)","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t3Bump": {
    css: "@keyframes t3Bump{40%{transform:scale(1.1);box-shadow:0 0 0 8px color-mix(in srgb,var(--brass) 24%,transparent)}}",
    keyframes: {
      "40%": {"transform":[{"scale":1.1}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"40%","property":"box-shadow","value":"0 0 0 8px color-mix(in srgb,var(--brass) 24%,transparent)","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t3Land": {
    css: "@keyframes t3Land{from{transform:scale(.82)}to{transform:none}}",
    keyframes: {
      "0%": {"transform":[{"scale":0.82}]},
      "100%": {"transform":[]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t3Spin": {
    css: "@keyframes t3Spin{to{transform:rotate(360deg)}}",
    keyframes: {
      "100%": {"transform":[{"rotate":"360deg"}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t3xArcBreath": {
    css: "@keyframes t3xArcBreath{0%,100%{opacity:.4}50%{opacity:.9;filter:drop-shadow(0 0 4px var(--brass))}}",
    keyframes: {
      "0%": {"opacity":0.4},
      "100%": {"opacity":0.4},
      "50%": {"opacity":0.9},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"50%","property":"filter","value":"drop-shadow(0 0 4px var(--brass))","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t4s2pop": {
    css: "@keyframes t4s2pop{from{opacity:0;transform:scale(.75) translateX(12px)}to{opacity:1;transform:none}}",
    keyframes: {
      "0%": {"opacity":0,"transform":[{"scale":0.75},{"translateX":12}]},
      "100%": {"opacity":1,"transform":[]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t4s3blink": {
    css: "@keyframes t4s3blink{50%{opacity:0}}",
    keyframes: {
      "50%": {"opacity":0},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t4s3drop": {
    css: "@keyframes t4s3drop{from{opacity:0;transform:translateY(-18px) scale(.94)}to{opacity:1;transform:none}}",
    keyframes: {
      "0%": {"opacity":0,"transform":[{"translateY":-18},{"scale":0.94}]},
      "100%": {"opacity":1,"transform":[]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t4s3flash": {
    css: "@keyframes t4s3flash{0%{opacity:0;transform:scale(1.02)}18%{opacity:1;transform:scale(1)}100%{opacity:0;transform:scale(1)}}",
    keyframes: {
      "0%": {"opacity":0,"transform":[{"scale":1.02}]},
      "18%": {"opacity":1,"transform":[{"scale":1}]},
      "100%": {"opacity":0,"transform":[{"scale":1}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t5float": {
    css: "@keyframes t5float{0%{translate:0 0}50%{translate:0 -9px}100%{translate:0 4px}}",
    keyframes: {
      "0%": {"transform":[{"translateX":0},{"translateY":0}]},
      "50%": {"transform":[{"translateX":0},{"translateY":-9}]},
      "100%": {"transform":[{"translateX":0},{"translateY":4}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t5pulse": {
    css: "@keyframes t5pulse{40%{transform:scale(1.14);box-shadow:0 0 0 4px var(--brass)}}",
    keyframes: {
      "40%": {"transform":[{"scale":1.14}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"40%","property":"box-shadow","value":"0 0 0 4px var(--brass)","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t5wave": {
    css: "@keyframes t5wave{0%{opacity:1;background-position:-60% 0}100%{opacity:0;background-position:160% 0}}",
    keyframes: {
      "0%": {"opacity":1},
      "100%": {"opacity":0},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"0%","property":"background-position","value":"-60% 0","reason":"RN 无法表达"},
      {"offset":"100%","property":"background-position","value":"160% 0","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t6bar": {
    css: "@keyframes t6bar{ 0%, 100% { transform: scaleY(.72); } 50% { transform: scaleY(1.18); } }",
    keyframes: {
      "0%": {"transform":[{"scaleY":0.72}]},
      "100%": {"transform":[{"scaleY":0.72}]},
      "50%": {"transform":[{"scaleY":1.18}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t6bump": {
    css: "@keyframes t6bump{40% { transform: scale(1.1); box-shadow: 0 0 0 8px color-mix(in srgb, var(--brass) 28%, transparent); }}",
    keyframes: {
      "40%": {"transform":[{"scale":1.1}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"40%","property":"box-shadow","value":"0 0 0 8px color-mix(in srgb, var(--brass) 28%, transparent)","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t6draw": {
    css: "@keyframes t6draw{ from { transform: scaleX(0); } }",
    keyframes: {
      "0%": {"transform":[{"scaleX":0}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t6pop": {
    css: "@keyframes t6pop{ 50% { transform: scale(1.14); } }",
    keyframes: {
      "50%": {"transform":[{"scale":1.14}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t6spin": {
    css: "@keyframes t6spin{ to { transform: rotate(360deg); } }",
    keyframes: {
      "100%": {"transform":[{"rotate":"360deg"}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t7bump": {
    css: "@keyframes t7bump{40%{transform:scale(1.1);box-shadow:0 0 0 8px color-mix(in srgb,var(--brass) 25%,transparent)}}",
    keyframes: {
      "40%": {"transform":[{"scale":1.1}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"40%","property":"box-shadow","value":"0 0 0 8px color-mix(in srgb,var(--brass) 25%,transparent)","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t7fade": {
    css: "@keyframes t7fade{from{opacity:0;transform:translateY(6px) scale(.98)}}",
    keyframes: {
      "0%": {"opacity":0,"transform":[{"translateY":6},{"scale":0.98}]},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
  "t7pulse": {
    css: "@keyframes t7pulse{50%{box-shadow:0 0 0 9px color-mix(in srgb,var(--brass) 0%,transparent)}}",
    keyframes: {
      "50%": {},
    },
    tokenColors: {
    },
    keyframeEasings: [] as readonly { readonly offset: string; readonly timingFunction: string }[],
    unsupported: [
      {"offset":"50%","property":"box-shadow","value":"0 0 0 9px color-mix(in srgb,var(--brass) 0%,transparent)","reason":"RN 无法表达"},
    ] as readonly DesignKeyframeUnsupported[],
    tablet: true,
  },
} as const;

export type DesignKeyframeName = keyof typeof DESIGN_KEYFRAMES;

export const DESIGN_ANIMATION_RULES: readonly DesignAnimationRule[] = [
  { selector: "#sG .filters button em.roll", name: "b1tab_roll", duration: 600, delay: 0, easing: [0.3,1.6,0.5,1], iterations: 1, direction: "normal", fillMode: "none", css: "b1tab_roll .6s cubic-bezier(.3,1.6,.5,1)", base: {} },
  { selector: "#sG .th.new", name: "b1tab_land", duration: 900, delay: 0, easing: [0.25,1.4,0.4,1], iterations: 1, direction: "normal", fillMode: "both", css: "b1tab_land .9s cubic-bezier(.25,1.4,.4,1) both", base: {} },
  { selector: "#sG .wave.go", name: "b1tab_wave", duration: 1100, delay: 0, easing: "ease-out", iterations: 1, direction: "normal", fillMode: "none", css: "b1tab_wave 1.1s ease-out", base: {} },
  { selector: "#sH .conn i", name: "b1tab_bre", duration: 2400, delay: 0, easing: "ease-in-out", iterations: "infinite", direction: "normal", fillMode: "none", css: "b1tab_bre 2.4s ease-in-out infinite", base: {"width":7,"height":7} },
  { selector: "#sH .orb b", name: "b1tab_bre", duration: 3200, delay: 0, easing: "ease-in-out", iterations: "infinite", direction: "normal", fillMode: "none", css: "b1tab_bre 3.2s ease-in-out infinite", base: {} },
  { selector: "#sH .orb i:nth-child(2)", name: "b1tab_wave2", duration: 4000, delay: 1330, easing: "ease-out", iterations: "infinite", direction: "normal", fillMode: "none", css: "b1tab_wave2 4s (由 #sH .orb i:nth-child(2) 覆盖)", base: {"opacity":0} },
  { selector: "#sH .orb i:nth-child(3)", name: "b1tab_wave2", duration: 4000, delay: 2660, easing: "ease-out", iterations: "infinite", direction: "normal", fillMode: "none", css: "b1tab_wave2 4s (由 #sH .orb i:nth-child(3) 覆盖)", base: {"opacity":0} },
  { selector: "#sH .orb i", name: "b1tab_wave2", duration: 4000, delay: 0, easing: "ease-out", iterations: "infinite", direction: "normal", fillMode: "none", css: "b1tab_wave2 4s ease-out infinite", base: {"opacity":0} },
  { selector: "#sL .dv::before,#sL .dv::after", name: "b2tab_draw", duration: 900, delay: 0, easing: [0.2,0.8,0.2,1], iterations: 1, direction: "normal", fillMode: "both", css: "b2tab_draw .9s cubic-bezier(.2,.8,.2,1) both", base: {"height":1} },
  { selector: "#sL .tpill.bump", name: "b2tab_bump", duration: 800, delay: 0, easing: [0.3,1.6,0.5,1], iterations: 1, direction: "normal", fillMode: "none", css: "b2tab_bump .8s cubic-bezier(.3,1.6,.5,1)", base: {} },
  { selector: "#sM .code span.fill", name: "b2tab_pop", duration: 350, delay: 0, easing: [0.3,1.8,0.5,1], iterations: 1, direction: "normal", fillMode: "none", css: "b2tab_pop .35s cubic-bezier(.3,1.8,.5,1)", base: {} },
  { selector: "#t1s1 .vf .beam,#t1s2 .vf .beam", name: "t1Scan", duration: 2400, delay: 0, easing: "ease-in-out", iterations: "infinite", direction: "normal", fillMode: "none", css: "t1Scan 2.4s ease-in-out infinite", base: {"left":64,"right":64,"top":72,"height":2,"opacity":0.85} },
  { selector: "#t1s1 .vf .corners i,#t1s2 .vf .corners i", name: "t1Breathe", duration: 2800, delay: 0, easing: "ease-in-out", iterations: "infinite", direction: "normal", fillMode: "none", css: "t1Breathe 2.8s ease-in-out infinite", base: {"width":38,"height":38,"opacity":0.85} },
  { selector: "#t1s1 .vf.locked .flash,#t1s2 .vf.locked .flash", name: "t1Flash", duration: 650, delay: 0, easing: "ease-out", iterations: 1, direction: "normal", fillMode: "forwards", css: "t1Flash .65s ease-out forwards", base: {} },
  { selector: "#t1s3 .btitle", name: "t1Sweep", duration: 4200, delay: 0, easing: "ease-in-out", iterations: "infinite", direction: "normal", fillMode: "none", css: "t1Sweep 4.2s ease-in-out infinite", base: {} },
  { selector: "#t1s4 .wait .orb i:nth-child(2)", name: "t1Orb", duration: 3200, delay: 1600, easing: "ease-out", iterations: "infinite", direction: "normal", fillMode: "none", css: "t1Orb 3.2s (由 #t1s4 .wait .orb i:nth-child(2) 覆盖)", base: {"opacity":0} },
  { selector: "#t1s4 .wait .orb i", name: "t1Orb", duration: 3200, delay: 0, easing: "ease-out", iterations: "infinite", direction: "normal", fillMode: "none", css: "t1Orb 3.2s ease-out infinite", base: {"opacity":0} },
  { selector: "#t1s5 .outline:nth-child(1)", name: "t1Float1", duration: 5400, delay: 0, easing: "ease-in-out", iterations: "infinite", direction: "normal", fillMode: "none", css: "t1Float1 5.4s ease-in-out infinite", base: {"transform":[{"translateX":-34},{"translateY":6},{"rotate":"-11deg"}]} },
  { selector: "#t1s5 .outline:nth-child(2)", name: "t1Float2", duration: 6200, delay: 0, easing: "ease-in-out", iterations: "infinite", direction: "normal", fillMode: "none", css: "t1Float2 6.2s ease-in-out infinite", base: {"transform":[{"translateX":34},{"translateY":8},{"rotate":"10deg"}]} },
  { selector: "#t1s5 .outline:nth-child(3)", name: "t1Float3", duration: 4800, delay: 0, easing: "ease-in-out", iterations: "infinite", direction: "normal", fillMode: "none", css: "t1Float3 4.8s ease-in-out infinite", base: {"transform":[{"translateY":-4}]} },
  { selector: "#t1s5 .refbtn.spinning .arc svg", name: "t1Spin", duration: 850, delay: 0, easing: "linear", iterations: "infinite", direction: "normal", fillMode: "none", css: "t1Spin .85s linear infinite", base: {} },
  { selector: "#t2s3.done .paper::after", name: "t2_sweep", duration: 1200, delay: 0, easing: [0.2,0.8,0.2,1], iterations: 1, direction: "normal", fillMode: "forwards", css: "t2_sweep 1.2s cubic-bezier(.2,.8,.2,1) forwards", base: {} },
  { selector: "#t2s4 .need .over", name: "t2_warnpulse", duration: 1800, delay: 0, easing: "ease-in-out", iterations: "infinite", direction: "normal", fillMode: "none", css: "t2_warnpulse 1.8s ease-in-out infinite", base: {"right":0,"top":1,"bottom":1,"width":"54.5%"} },
  { selector: "#t2s5 .arc svg", name: "t2_spin", duration: 1100, delay: 0, easing: "linear", iterations: "infinite", direction: "normal", fillMode: "none", css: "t2_spin 1.1s linear infinite", base: {"width":14,"height":14} },
  { selector: "#t3s7 .conn .arc svg", name: "t3Spin", duration: 1100, delay: 0, easing: "linear", iterations: "infinite", direction: "normal", fillMode: "none", css: "t3Spin 1.1s linear infinite", base: {} },
  { selector: "#t3s7 .conn.reconn", name: "t3Bump", duration: 750, delay: 0, easing: [0.3,1.6,0.5,1], iterations: 1, direction: "normal", fillMode: "none", css: "t3Bump .75s cubic-bezier(.3,1.6,.5,1)", base: {} },
  { selector: "#t3s7 .th.just", name: "t3Land", duration: 550, delay: 0, easing: [0.3,1.5,0.45,1], iterations: 1, direction: "normal", fillMode: "none", css: "t3Land .55s cubic-bezier(.3,1.5,.45,1)", base: {} },
  { selector: "#t3xs1 .dot-item.next .ring-arc", name: "t3xArcBreath", duration: 2400, delay: 0, easing: "ease-in-out", iterations: "infinite", direction: "normal", fillMode: "none", css: "t3xArcBreath 2.4s ease-in-out infinite", base: {} },
  { selector: "#t4s2 .stab.pop", name: "t4s2pop", duration: 420, delay: 0, easing: [0.3,1.5,0.45,1], iterations: 1, direction: "normal", fillMode: "none", css: "t4s2pop .42s cubic-bezier(.3,1.5,.45,1)", base: {} },
  { selector: "#t4s3 .compose .cur", name: "t4s3blink", duration: 900, delay: 0, easing: "step-end", iterations: "infinite", direction: "normal", fillMode: "none", css: "t4s3blink .9s step-end infinite", base: {"width":1.5,"height":15} },
  { selector: "#t4s3 .ncard.spring", name: "t4s3drop", duration: 550, delay: 0, easing: [0.3,1.4,0.45,1], iterations: 1, direction: "normal", fillMode: "none", css: "t4s3drop .55s cubic-bezier(.3,1.4,.45,1)", base: {} },
  { selector: "#t4s3 .pp.flash .flash-rim", name: "t4s3flash", duration: 1400, delay: 0, easing: [0.2,0.8,0.2,1], iterations: 1, direction: "normal", fillMode: "none", css: "t4s3flash 1.4s cubic-bezier(.2,.8,.2,1)", base: {} },
  { selector: "#t5s1 .outlines i:nth-child(2)", name: "t5float", duration: 5200, delay: -1700, easing: "ease-in-out", iterations: "infinite", direction: "alternate", fillMode: "none", css: "t5float 5.2s (由 #t5s1 .outlines i:nth-child(2) 覆盖)", base: {} },
  { selector: "#t5s1 .outlines i:nth-child(3)", name: "t5float", duration: 5200, delay: -3400, easing: "ease-in-out", iterations: "infinite", direction: "alternate", fillMode: "none", css: "t5float 5.2s (由 #t5s1 .outlines i:nth-child(3) 覆盖)", base: {} },
  { selector: "#t5s1 .outlines i", name: "t5float", duration: 5200, delay: 0, easing: "ease-in-out", iterations: "infinite", direction: "alternate", fillMode: "none", css: "t5float 5.2s ease-in-out infinite alternate", base: {} },
  { selector: "#t5s1 .wave.go", name: "t5wave", duration: 1000, delay: 0, easing: "ease-out", iterations: 1, direction: "normal", fillMode: "none", css: "t5wave 1s ease-out", base: {} },
  { selector: "#t5s5 .th.pulse", name: "t5pulse", duration: 750, delay: 0, easing: [0.3,1.5,0.5,1], iterations: 1, direction: "normal", fillMode: "none", css: "t5pulse .75s cubic-bezier(.3,1.5,.5,1)", base: {} },
  { selector: "#t6s1 .dv::before, #t6s1 .dv::after", name: "t6draw", duration: 900, delay: 0, easing: [0.2,0.8,0.2,1], iterations: 1, direction: "normal", fillMode: "both", css: "t6draw .9s cubic-bezier(.2,.8,.2,1) both", base: {"height":1} },
  { selector: "#t6s1 .tpill.bump, #t6s8 .tpill.bump", name: "t6bump", duration: 800, delay: 0, easing: [0.3,1.6,0.5,1], iterations: 1, direction: "normal", fillMode: "none", css: "t6bump .8s cubic-bezier(.3,1.6,.5,1)", base: {} },
  { selector: "#t6s3 .vcaps.playing .vwave b.cur", name: "t6bar", duration: 480, delay: 0, easing: "ease-in-out", iterations: "infinite", direction: "normal", fillMode: "none", css: "t6bar .48s ease-in-out infinite", base: {} },
  { selector: "#t6s5 .cchip", name: "t6pop", duration: 380, delay: 0, easing: [0.3,1.5,0.45,1], iterations: 1, direction: "normal", fillMode: "none", css: "t6pop .38s cubic-bezier(.3,1.5,.45,1)", base: {"height":36} },
  { selector: "#t6s8 .tpill .dot-stat .arc", name: "t6spin", duration: 1050, delay: 0, easing: "linear", iterations: "infinite", direction: "normal", fillMode: "none", css: "t6spin 1.05s linear infinite", base: {"opacity":0} },
  { selector: "#t6s8 .wait-tag .arc", name: "t6spin", duration: 1050, delay: 0, easing: "linear", iterations: "infinite", direction: "normal", fillMode: "none", css: "t6spin 1.05s linear infinite", base: {} },
  { selector: "#t7s1 .tpill.bump", name: "t7bump", duration: 750, delay: 0, easing: [0.3,1.5,0.5,1], iterations: 1, direction: "normal", fillMode: "none", css: "t7bump .75s cubic-bezier(.3,1.5,.5,1)", base: {} },
  { selector: "#t7s4 .tl-item.cur .tl-node b", name: "t7pulse", duration: 2000, delay: 0, easing: "ease", iterations: "infinite", direction: "normal", fillMode: "none", css: "t7pulse 2s infinite", base: {"width":14,"height":14} },
  { selector: "#t7s5 .pane.on", name: "t7fade", duration: 320, delay: 0, easing: [0.2,0.8,0.2,1], iterations: 1, direction: "normal", fillMode: "none", css: "t7fade .32s cubic-bezier(.2,.8,.2,1)", base: {} },
  { selector: ".stage .node.cur b", name: "pulse", duration: 2000, delay: 0, easing: "ease", iterations: "infinite", direction: "normal", fillMode: "none", css: "pulse 2s infinite", base: {} },
  { selector: ".stage.t .tbg i:nth-child(2)", name: "drift", duration: 22000, delay: 0, easing: "ease-in-out", iterations: "infinite", direction: "alternate", fillMode: "none", css: "drift 22s (由 .stage.t .tbg i:nth-child(2) 覆盖)", base: {"opacity":0.55} },
  { selector: ".stage.t .tbg i:nth-child(3)", name: "drift", duration: 26000, delay: 0, easing: "ease-in-out", iterations: "infinite", direction: "alternate", fillMode: "none", css: "drift 26s (由 .stage.t .tbg i:nth-child(3) 覆盖)", base: {"opacity":0.55} },
  { selector: ".stage.t .tbg i", name: "drift", duration: 18000, delay: 0, easing: "ease-in-out", iterations: "infinite", direction: "alternate", fillMode: "none", css: "drift 18s ease-in-out infinite alternate", base: {"opacity":0.55} },
] as const;

/** 平板设计稿里出现的全部关键帧名（其余是 PC 场景专用）。 */
export const DESIGN_TABLET_KEYFRAME_NAMES = [
  "b1tab_bre",
  "b1tab_land",
  "b1tab_roll",
  "b1tab_wave",
  "b1tab_wave2",
  "b2tab_bump",
  "b2tab_draw",
  "b2tab_pop",
  "breathe",
  "drift",
  "pulse",
  "t1Breathe",
  "t1Flash",
  "t1Float1",
  "t1Float2",
  "t1Float3",
  "t1Orb",
  "t1Scan",
  "t1Spin",
  "t1Sweep",
  "t2_spin",
  "t2_sweep",
  "t2_warnpulse",
  "t3Bump",
  "t3Land",
  "t3Spin",
  "t3xArcBreath",
  "t4s2pop",
  "t4s3blink",
  "t4s3drop",
  "t4s3flash",
  "t5float",
  "t5pulse",
  "t5wave",
  "t6bar",
  "t6bump",
  "t6draw",
  "t6pop",
  "t6spin",
  "t7bump",
  "t7fade",
  "t7pulse",
] as const;
