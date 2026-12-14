import {
  FONT_SIZES,
  FONT_WEIGHTS,
  MOTION,
  PERCENT_RADII,
  RADII,
  SURFACE_OPACITY,
} from './designSpec.generated';
import type { MotionName, SpecEasing, SpecMotion } from './designSpec.generated';

/**
 * 设计规格的唯一出口。产品颜色与尺度由 paletale.tokens.json 生成，其他值来自 `designSpec.generated.ts`（由
 * docs/ui-redesign/parity/tools/spec/gen-tablet.mjs 从 spec/*.json 生成）。
 * 组件里不要再写时长、延迟、贝塞尔四数或设计色字面量，一律走这里。
 */
export { COLORS, SPACE, TYPE_SCALE, SURFACE, LEADING } from './semantic.generated';
export { FONT_SIZES, FONT_WEIGHTS, MOTION, PERCENT_RADII, RADII, SURFACE_OPACITY };
export type { MotionName, SpecEasing, SpecMotion };

/** 语义名的完整参数（duration/delay/easing/iterations/at）。 */
export function spec(name: MotionName): SpecMotion {
  return MOTION[name];
}

/** 时长（ms）。 */
export function dur(name: MotionName): number {
  return MOTION[name].duration;
}

/** 延迟（ms）。 */
export function del(name: MotionName): number {
  return MOTION[name].delay;
}

/** 该动效在设计稿时间轴上的开始时刻（ms），用于场景内先后排序。 */
export function at(name: MotionName): number {
  return MOTION[name].at;
}

/** 设计稿色 + 透明度（设计稿里同一色带多层透明度时用它，避免再写 rgba 字面量）。 */
export function alpha(color: string, opacity: number): string {
  const hex = color.replace('#', '');
  const full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
  const r = Number.parseInt(full.slice(0, 2), 16);
  const g = Number.parseInt(full.slice(2, 4), 16);
  const b = Number.parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
}

/** 设计稿里元素自带的透明度（如背景光斑 0.55）。 */
export function surfaceOpacity(theme: 'night' | 'day', key: string): number {
  const table = SURFACE_OPACITY[theme] as Record<string, string | undefined>;
  return Number.parseFloat(table[key] ?? '1');
}
