/**
 * 应用色出口。
 *
 * 三段来源：
 * 1. `COLORS` / `SHADOW_BASE`：`designSpec.generated.ts`，由 `parity/spec/*.json` 生成
 *    （蒙版纯黑取自 `--shade` 的颜色通道）。
 * 2. `DESIGN_COLORS`：设计稿源文件里的 CSS 渐变停与角色调色板。spec 的抽取器只存纯色
 *    `background`，渐变（role card 的 `--c1/--c2`、lobby cover）会被丢掉，所以这一组由
 *    `gen-tablet.mjs` 直接读设计稿源文件出值（见 tablet-map.json 的 designColors）。
 * 3. `APP_GLASS`：玻璃层次的不透明度比例（`base.src.html` 的 .74/.09/.08/.06），
 *    不是颜色；spec 未抽取，暂留此处。
 *
 * 「批准例外」段（文件末）：第五轮总设计师裁决保留的应用自有色，允许写颜色字面量，
 * 每条注明出处与用途；`noHandMotion.test.ts` 只放行这一段里的具名键，段外出现任何
 * 颜色字面量仍然失败。
 *
 * 已按裁决处置、不再列为例外的：
 * - 蜡封 / 火漆印（`unseal/art.ts`、`unseal/core.ts`）：用户禁止实物道具，整段艺术与
 *   其 4 个颜色（#4C0D12 / #8E2228 / #D4554A / #F3D9C0）一并删除。
 * - 夜视滤镜（`NightFilterImage.tsx`）：改用语义最近的墨色 token（`night.ink3`）。
 * - 暗纸页脚 / 真相纸（`ReaderScreen.tsx`）：改用语义最近的纸色 token（`day.rule` / `night.paper`）。
 */
import { COLORS, DESIGN_COLORS, SHADOW_BASE } from './designSpec.generated';

const N = COLORS.night;
const D = COLORS.day;

export const APP_COLORS = {
  // ---- 设计稿 token / 元素色（生成文件） ----
  /** 蒙版、阴影、遮罩渐变、mask 的不透明端：`--shade` 的颜色通道。 */
  black: SHADOW_BASE,
  /** 纯白：设计稿元素色（sF 选中卡面序号）。 */
  white: N.pureWhite,

  /** 玻璃/浮层的夜色（原样对齐 spec night token）。 */
  tint0A0306: N.deep,
  tint0A0406: N.deep,
  tint10080B: N.deep,
  tint12080B: N.deep,
  tint17080C: N.bg,
  tint180E11: N.bg,
  tint191417: N.panel,
  tint1A0A0E: N.bg,
  tint1C1612: N.panel,
  tint1E1115: N.deep,
  tint22160C: N.plank2,
  tint231015: N.panel,
  tint241016: N.panel,
  tint241215: N.panel,
  tint2A1216: N.panel,
  tint2A1318: N.panel,
  tint2A1F22: N.panel,
  tint2B1318: N.panel,
  tint2E1216: N.panel,
  tint3A1A22: N.high,

  /** 日色板对应物。 */
  tint1A1817: D.text,
  tint362024: D.text,
  tint5A4637: D.ink2,
  tint8F2E37: D.accent,
  tintDFC18A: N.brass,
  tintF4ECE1: D.bg,
  tintF6EEE4: D.bg,
  tintFFF2DF: D.onBrass,
  tintFFF2EE: D.panel,
  tintFFF5DF: D.blobC,
  tintFFFAF2: D.panel,
  tintFFFAF4: D.panel,
  tintFFFBF6: D.panel,
  tintFFFCF6: D.panel,

  /** 笔与纸（设计稿元素色 / token）。 */
  tint261718: N.text,
  tint2D3C28: N.eyePaperInk,
  tintDCE7D3: N.eyePaper,
  tintEAA08E: N.warn,

  /** 夜视滤镜叠加色：设计稿没有滤镜元素，按裁决取语义最近的墨色 token。 */
  tintB6D0AA: N.ink3,
  /** 阅读器暗纸页脚：设计稿没有这套纸样，按裁决取语义最近的纸色 token。 */
  tintD6C4B8: D.rule,
  /** 真相纸（阅读器暗纸正文）：按裁决取语义最近的纸色 token。 */
  tintDFE1CE: N.paper,

  // ---- 设计稿源文件的渐变停与角色调色板（生成文件 DESIGN_COLORS） ----
  tint6B2332: DESIGN_COLORS.roleSeat1Top,
  tint280B12: DESIGN_COLORS.roleSeat1Bottom,
  tint614223: DESIGN_COLORS.roleSeat2Top,
  tint26180B: DESIGN_COLORS.roleSeat2Bottom,
  tint3B1219: DESIGN_COLORS.roleSeat3Bottom,
  tint294957: DESIGN_COLORS.roleSeat4Top,
  tint0E1B22: DESIGN_COLORS.roleSeat4Bottom,
  tint483358: DESIGN_COLORS.roleSeat5Top,
  tint1B1224: DESIGN_COLORS.roleSeat5Bottom,
  tint3B4A38: DESIGN_COLORS.roleSeat6Top,
  tint141C13: DESIGN_COLORS.roleSeat6Bottom,
  tint4B3A78: DESIGN_COLORS.lobbyCover1Top,
  tint1A1230: DESIGN_COLORS.lobbyCover1Bottom,
  tint8A2E3C: DESIGN_COLORS.lobbyCover2Top,
  tint240B11: DESIGN_COLORS.lobbyCover2Bottom,
  tint2F5E52: DESIGN_COLORS.lobbyCover3Top,
  tint0F211C: DESIGN_COLORS.lobbyCover3Bottom,
  tint3F6474: DESIGN_COLORS.rolePick1Top,
  tint1B2C34: DESIGN_COLORS.rolePick1Bottom,
  tint5A3A34: DESIGN_COLORS.rolePick2Top,
  tint24130F: DESIGN_COLORS.rolePick2Bottom,
  tint8A3A36: DESIGN_COLORS.rolePick3Top,
  tint3A1414: DESIGN_COLORS.rolePick3Bottom,
  tint5B4A7A: DESIGN_COLORS.rolePick4Top,
  tint251D38: DESIGN_COLORS.rolePick4Bottom,
  tint4A6650: DESIGN_COLORS.rolePick5Top,
  tint1B2A1F: DESIGN_COLORS.rolePick5Bottom,
  tint7A6648: DESIGN_COLORS.rolePick6Top,
  tint2E2618: DESIGN_COLORS.rolePick6Bottom,

  // BEGIN APPROVED-EXCEPTIONS
  // 批准例外（第五轮总设计师裁决）。每条只写「服务哪个自绘元素 + 依据」，
  // 允许在此段内写颜色字面量；段外出现颜色字面量仍由 noHandMotion.test.ts 拦下。
  /** 流星彩蛋尾迹主色（unseal/meteor.ts）。依据：用户批准过的彩蛋，设计稿没有此元素。 */
  tint785AFF: '#785AFF',
  /** 流星彩蛋尾迹（unseal/meteor.ts）。依据：同上。 */
  tint8D6BFF: '#8D6BFF',
  /** 流星彩蛋头部泛光（unseal/meteor.ts）。依据：同上。 */
  tintA082FF: '#A082FF',
  /** 流星彩蛋环光外圈（unseal/meteor.ts）。依据：同上。 */
  tintC9B8FF: '#C9B8FF',
  /** 流星彩蛋 bloom（unseal/meteor.ts）。依据：同上。 */
  tintD6C8FF: '#D6C8FF',
  /** 流星彩蛋火花（unseal/meteor.ts）。依据：同上。 */
  tintE3D9FF: '#E3D9FF',
  /** 流星彩蛋核心金（unseal/meteor.ts）。依据：同上。 */
  tintFFD27A: '#FFD27A',
  /** 流星彩蛋击穿孔心（unseal/meteor.ts）。依据：同上。 */
  tintFFD08A: '#FFD08A',
  /** 流星彩蛋火花尾（unseal/meteor.ts）。依据：同上。 */
  tintFFB36B: '#FFB36B',
  /** 流星彩蛋头部内圈（unseal/meteor.ts）。依据：同上。 */
  tintD9CCFF: '#D9CCFF',
  /** 流星彩蛋环光（unseal/meteor.ts）。依据：同上。 */
  tintECE6FF: '#ECE6FF',
  /** 熔边橙（unseal/meteor.ts）。依据：同上。 */
  tintFF8A3A: '#FF8A3A',
  /** 熔边深橙（unseal/meteor.ts）。依据：同上。 */
  tintFF6A1F: '#FF6A1F',
  /** 熔边焦黑内圈（unseal/meteor.ts）。依据：同上。 */
  tint1E0804: '#1E0804',
  /** 熔边焦黑外圈（unseal/meteor.ts）。依据：同上。 */
  tint3C0E04: '#3C0E04',
  /** 数字灌光渐变起（unseal/NumeralFill.tsx）。依据：裁决保留「数字灌光」，设计稿的封印数字只有黄铜单色。 */
  tintE9CF9C: '#E9CF9C',
  /** 数字描金（unseal/NumeralFill.tsx、SingleSideCardCover.tsx 细边）。依据：同上。 */
  tintE8CC99: '#E8CC99',
  /** 数字灌光渐变中（unseal/NumeralFill.tsx）。依据：同上。 */
  tintF4E2BC: '#F4E2BC',
  /** 数字灌光高光（unseal/NumeralFill.tsx）。依据：同上。 */
  tintFFF6E2: '#FFF6E2',
  /** 阅读笔记「警示」笔色（data/readerNotes.ts）。依据：裁决保留为功能色；设计稿只有 --warn 一档，笔记需要三档区分。 */
  tintC0392B: '#C0392B',
  /** 阅读笔记「警示」笔色中档（data/readerNotes.ts）。依据：同上。 */
  tintD96B5A: '#D96B5A',
  /** 阅读笔记「警示」笔色淡档（data/readerNotes.ts）。依据：同上。 */
  tintE79A8B: '#E79A8B',
  /** 阅读笔记「黄铜」笔色（data/readerNotes.ts）。依据：同上。 */
  tintC49545: '#C49545',
  /** 阅读笔记「黄铜」笔色淡档（data/readerNotes.ts）。依据：同上。 */
  tintB48C50: '#B48C50',
  /** 依据：用户 2026-12-12 批准的线索页设计稿，夜间标题和光晕。 */
  clueAmber: '#E0B56D',
  clueLight: '#FFF3DA',
  clueHalo: '#E9BE76',
  /** 依据：用户 2026-12-12 批准的线索页设计稿，日间标题。 */
  clueRed: '#8E2B33',
  clueBrightRed: '#C4564A',
  // END APPROVED-EXCEPTIONS
} as const;

/** 玻璃/描边层次比例（见文件头说明）。 */
export const APP_GLASS = {
  /** 面板底色不透明度 */
  fill: 0.74,
  /** 描边 */
  border: 0.09,
  /** 顶部高光 */
  highlight: 0.08,
  /** 极淡填充（选中底、分隔处） */
  faint: 0.06,
  /** 阴影不透明度 */
  shadow: 0.55,
} as const;
