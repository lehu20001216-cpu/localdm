#!/usr/bin/env node
/**
 * 杠杆 4：把设计稿的 CSS `@keyframes` 原文转成 Reanimated 4 的 CSS 动画关键帧对象。
 *
 * 数据源（只读）：docs/ui-redesign/_work/all.src.html（78 条 @keyframes 原文）
 *               docs/ui-redesign/LocalDM-平板-界面改造.html（判断哪些属于平板场景）
 * 输出：src/theme/designKeyframes.generated.ts
 *
 * 转换口径（每条都有自测，见 --selftest）：
 *   - 选择器：`from`→`0%`、`to`→`100%`、`0%,100%` 拆成两条；Reanimated 只认 `xx%` 或 0–1 数字。
 *   - 长度：`12px`→12、`-16px`→-16；`50%` 保留字符串；`var(--h,16px)` 取逗号后的兜底值。
 *   - 数值：`.9`→0.9、`1`→1。
 *   - transform：函数序列按原顺序转 RN 数组；translate(a,b) 拆成 translateX/translateY；
 *     rotate/skew 带角度的按 RN 写法转（rotate 可用数字、skew 必须带 deg 字符串）；`none`→[]。
 *   - 独立的 `translate: 0 -9px` 转成 transform 里的 translateX/translateY（追加在原 transform 之后）。
 *   - 设计 token 颜色（`var(--brass)`、`color-mix(... N%, transparent)`）不进关键帧对象，
 *     而是单独记成 `tokenColors`（token + alpha），由运行时按当前主题换成具体颜色。
 *   - RN 无法表达的声明（box-shadow / filter / background-position / SVG 的 r / offset-distance）
 *     不静默丢弃：逐条记进 `unsupported`，守卫测试按白名单核对。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(HERE, '..');
const DESIGN_SRC = path.resolve(APP_ROOT, '../../docs/ui-redesign/_work/all.src.html');
const TABLET_SRC = path.resolve(APP_ROOT, '../../docs/ui-redesign/LocalDM-平板-界面改造.html');
const BOOK_SRC = path.resolve(APP_ROOT, '../../docs/ui-redesign/LocalDM-平板-书页与手册.html');
const OUT = path.join(APP_ROOT, 'src/theme/designKeyframes.generated.ts');

/**
 * RN 样式里能安全表达、且 Reanimated 能插值的属性。
 * 其余属性一律进 `unsupported`（守卫测试按这张表核对，新增属性要显式加进来）。
 */
const SUPPORTED_PROPS = new Set([
  'opacity',
  'transform',
  'height',
  'width',
  'top',
  'left',
  'right',
  'bottom',
  'translate',
]);

/** 设计 token 颜色：keyframes 里只记 token 与 alpha，运行时按主题换成具体色。 */
const COLOR_PROPS = new Set(['color', 'border-color', 'background', 'background-color', 'fill', 'stroke']);

/** ------------------------------------------------------------------ 解析 */

/** 从源码里抽出所有 `@keyframes <name>{...}`，返回原文（去掉多余空白）与块体。 */
export function parseKeyframes(source) {
  const out = new Map();
  const re = /@keyframes\s+([A-Za-z0-9_-]+)\s*\{/g;
  let match;
  while ((match = re.exec(source))) {
    const name = match[1];
    const open = match.index + match[0].length - 1;
    let depth = 0;
    let end = open;
    for (let i = open; i < source.length; i += 1) {
      if (source[i] === '{') depth += 1;
      else if (source[i] === '}') {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    const body = source.slice(open + 1, end);
    const cssText = `@keyframes ${name}{${body}}`.replace(/\s*\n\s*/g, '');
    out.set(name, { name, body, cssText });
    re.lastIndex = end;
  }
  return out;
}

/** 把 `a{...}b{...}` 拆成 [{selectors:[...], declarations:[{property,value}]}]，顺序保留。 */
export function parseBlocks(body) {
  const blocks = [];
  let i = 0;
  while (i < body.length) {
    const open = body.indexOf('{', i);
    if (open < 0) break;
    const close = body.indexOf('}', open);
    if (close < 0) break;
    const selectorText = body.slice(i, open).trim();
    const declText = body.slice(open + 1, close);
    const declarations = declText
      .split(';')
      .map((chunk) => chunk.trim())
      .filter(Boolean)
      .map((chunk) => {
        const colon = chunk.indexOf(':');
        return { property: chunk.slice(0, colon).trim(), value: chunk.slice(colon + 1).trim() };
      });
    const selectors = selectorText
      .split(',')
      .map((s) => normalizeSelector(s))
      .filter((s) => s !== null);
    blocks.push({ selectors, declarations });
    i = close + 1;
  }
  return blocks;
}

/** `from`/`to`/`45%`/`0` → Reanimated 认的 `0%`/`100%`/`45%`。 */
export function normalizeSelector(raw) {
  const text = String(raw).trim().toLowerCase();
  if (!text) return null;
  if (text === 'from') return '0%';
  if (text === 'to') return '100%';
  if (text.endsWith('%')) return `${Number.parseFloat(text)}%`;
  const numeric = Number.parseFloat(text);
  if (Number.isNaN(numeric)) return null;
  // 无单位的关键帧选择器按 CSS 语义是 0–1 的比例
  return `${Math.round(numeric * 100 * 1000) / 1000}%`;
}

/** 长度/角度/数值的字面量转换。返回 { value } 或 { unsupported: 原因 }。 */
export function convertLength(raw) {
  const text = String(raw).trim();
  const varMatch = /^var\(\s*--[A-Za-z0-9_-]+\s*(?:,\s*(.+?))?\s*\)$/.exec(text);
  if (varMatch) {
    // 设计稿里 var(--h,16px) 这类：没有兜底值就表达不了
    if (!varMatch[1]) return { unsupported: 'var() 无兜底值' };
    return convertLength(varMatch[1]);
  }
  if (text.endsWith('%')) return { value: `${Number.parseFloat(text)}%` };
  if (text.endsWith('px')) return { value: Number.parseFloat(text) };
  if (text.endsWith('em') || text.endsWith('rem') || text.endsWith('vw') || text.endsWith('vh')) {
    return { unsupported: `相对单位 ${text}` };
  }
  const numeric = Number.parseFloat(text);
  if (Number.isNaN(numeric)) return { unsupported: text };
  return { value: numeric };
}

/** `rotate(360deg)` 这类角度参数 → RN 的写法（rotate 用数字，skew 用带 deg 字符串）。 */
function convertAngle(raw) {
  const text = String(raw).trim();
  const numeric = Number.parseFloat(text);
  if (Number.isNaN(numeric)) return { unsupported: text };
  return { value: numeric };
}

/** CSS transform 字符串 → RN transform 数组（顺序保持）。 */
export function convertTransform(raw) {
  const text = String(raw).trim();
  if (text === 'none' || text === '') return { value: [] };
  const out = [];
  const re = /([A-Za-z0-9]+)\(([^)]*)\)/g;
  let match;
  while ((match = re.exec(text))) {
    const fn = match[1];
    const args = match[2].split(',').map((a) => a.trim()).filter(Boolean);
    if (fn === 'translate') {
      const x = convertLength(args[0] ?? '0');
      const y = convertLength(args[1] ?? '0');
      if ('unsupported' in x) return { unsupported: `${fn} ${x.unsupported}` };
      if ('unsupported' in y) return { unsupported: `${fn} ${y.unsupported}` };
      out.push({ translateX: x.value }, { translateY: y.value });
    } else if (fn === 'translateX' || fn === 'translateY' || fn === 'translateZ') {
      const v = convertLength(args[0] ?? '0');
      if ('unsupported' in v) return { unsupported: `${fn} ${v.unsupported}` };
      out.push({ [fn]: v.value });
    } else if (fn === 'scale' || fn === 'scaleX' || fn === 'scaleY') {
      const values = (args.length ? args : ['1']).map((a) => Number.parseFloat(a));
      if (values.some((n) => Number.isNaN(n))) return { unsupported: text };
      if (fn === 'scale' && values.length === 2) {
        out.push({ scaleX: values[0] }, { scaleY: values[1] });
      } else {
        out.push({ [fn]: values[0] });
      }
    } else if (fn === 'rotate') {
      const v = convertAngle(args[0] ?? '0');
      if ('unsupported' in v) return { unsupported: `${fn} ${v.unsupported}` };
      out.push({ rotate: v.value });
    } else if (fn === 'skewX' || fn === 'skewY') {
      const v = convertAngle(args[0] ?? '0');
      if ('unsupported' in v) return { unsupported: `${fn} ${v.unsupported}` };
      out.push({ [fn]: `${v.value}deg` });
    } else {
      return { unsupported: `transform 函数 ${fn}` };
    }
  }
  return { value: out };
}

/** `color-mix(in srgb, var(--brass) 45%, transparent)` / `var(--brass)` → { token, alpha } */
export function convertColor(raw) {
  const text = String(raw).trim();
  const varOnly = /^var\(\s*--([A-Za-z0-9_-]+)\s*\)$/.exec(text);
  if (varOnly) return { value: { token: varOnly[1], alpha: 1 } };
  const mix = /^color-mix\(\s*in srgb\s*,\s*var\(\s*--([A-Za-z0-9_-]+)\s*\)\s*([\d.]+)%\s*,\s*transparent\s*\)$/.exec(
    text,
  );
  if (mix) {
    return { value: { token: mix[1], alpha: Math.round(Number.parseFloat(mix[2]) * 1000) / 100000 } };
  }
  if (/^#[0-9a-fA-F]{3,8}$/.test(text)) return { value: { literal: text } };
  if (/^rgba?\(/.test(text)) return { value: { literal: text } };
  return { unsupported: `颜色 ${text}` };
}

/** `translate: 0 -9px`（独立属性）→ transform 数组片段。 */
export function convertTranslateProperty(raw) {
  const parts = String(raw).trim().split(/\s+/);
  if (parts.length > 2) return { unsupported: `translate ${raw}` };
  const x = convertLength(parts[0] ?? '0');
  const y = convertLength(parts[1] ?? '0');
  if ('unsupported' in x || 'unsupported' in y) return { unsupported: `translate ${raw}` };
  return { value: [{ translateX: x.value }, { translateY: y.value }] };
}

/**
 * 一组声明 → { style, tokenColors, unsupported }。
 * tokenColors 按属性名归到当前关键帧偏移下，运行时由 adapter 换成具体颜色。
 */
export function convertDeclarations(declarations, offset) {
  const style = {};
  const tokenColors = {};
  const unsupported = [];
  let transform = null;
  let hasTransform = false;
  let extraTranslate = null;
  for (const { property, value } of declarations) {
    const prop = property.trim();
    if (prop === 'transform') {
      const converted = convertTransform(value);
      if ('unsupported' in converted) unsupported.push({ offset, property: prop, value, reason: converted.unsupported });
      else {
        transform = converted.value;
        // `transform:none` 是显式的「回到恒等」，必须保留空数组，
        // 否则 CSS 会按「该关键帧没写这个属性」处理，中间值就不再插值。
        hasTransform = true;
      }
    } else if (prop === 'translate') {
      const converted = convertTranslateProperty(value);
      if ('unsupported' in converted) unsupported.push({ offset, property: prop, value, reason: converted.unsupported });
      else extraTranslate = converted.value;
    } else if (prop === 'opacity') {
      const numeric = Number.parseFloat(value);
      if (Number.isNaN(numeric)) unsupported.push({ offset, property: prop, value, reason: 'opacity 非数值' });
      else style.opacity = numeric;
    } else if (COLOR_PROPS.has(prop)) {
      const converted = convertColor(value);
      if ('unsupported' in converted) unsupported.push({ offset, property: prop, value, reason: converted.unsupported });
      else {
        tokenColors[offset] = tokenColors[offset] ?? {};
        tokenColors[offset][toRNPropName(prop)] = converted.value;
      }
    } else if (SUPPORTED_PROPS.has(prop)) {
      const converted = convertLength(value);
      if ('unsupported' in converted) unsupported.push({ offset, property: prop, value, reason: converted.unsupported });
      else style[toRNPropName(prop)] = converted.value;
    } else {
      unsupported.push({ offset, property: prop, value, reason: 'RN 无法表达' });
    }
  }
  const merged = [...(transform ?? []), ...(extraTranslate ?? [])];
  if (hasTransform || merged.length) style.transform = merged;
  return { style, tokenColors, unsupported };
}

function toRNPropName(prop) {
  if (prop === 'border-color') return 'borderColor';
  if (prop === 'background-color') return 'backgroundColor';
  if (prop === 'background') return 'backgroundColor';
  return prop;
}

/** 整条 @keyframes → 关键帧对象 + tokenColors + unsupported。 */
export function convertKeyframe(name, body) {
  const blocks = parseBlocks(body);
  const keyframes = {};
  const tokenColors = {};
  const unsupported = [];
  const transitions = [];
  for (const block of blocks) {
    for (const selector of block.selectors) {
      const converted = convertDeclarations(block.declarations, selector);
      keyframes[selector] = { ...(keyframes[selector] ?? {}), ...converted.style };
      for (const [offset, map] of Object.entries(converted.tokenColors)) {
        tokenColors[offset] = { ...(tokenColors[offset] ?? {}), ...map };
      }
      unsupported.push(...converted.unsupported);
      // `animation-timing-function` 写在关键帧里：用来表达逐段缓动
      const timing = block.declarations.find((d) => d.property === 'animation-timing-function');
      if (timing) transitions.push({ offset: selector, timingFunction: timing.value });
    }
  }
  return { name, keyframes, tokenColors, unsupported, keyframeEasings: transitions };
}

/** ------------------------------------------------------------------ 动画规则 */

const CSS_EASING_KEYWORDS = new Set([
  'linear',
  'ease',
  'ease-in',
  'ease-out',
  'ease-in-out',
  'step-start',
  'step-end',
]);


/** `22s` / `200ms` → 毫秒；读不出来返回 null（调用方保留原值）。 */
export function parseTimeToken(raw) {
  const time = /^(-?\d*\.?\d+)(ms|s)$/.exec(String(raw).trim().toLowerCase());
  if (!time) return null;
  return time[2] === 's' ? Number.parseFloat(time[1]) * 1000 : Number.parseFloat(time[1]);
}

function parseIterationToken(raw) {
  const text = String(raw).trim().toLowerCase();
  if (text === 'infinite') return 'infinite';
  const n = Number.parseFloat(text);
  return Number.isFinite(n) ? n : null;
}

function isDirection(raw) {
  return ['normal', 'reverse', 'alternate', 'alternate-reverse'].includes(String(raw).trim().toLowerCase());
}

function isFillMode(raw) {
  return ['none', 'forwards', 'backwards', 'both'].includes(String(raw).trim().toLowerCase());
}

/** 覆盖用的 timing-function：关键字或 cubic-bezier 四数。 */
export function parseTimingToken(raw) {
  const text = String(raw).trim().toLowerCase().replace(/\s+/g, '');
  if (text.startsWith('cubic-bezier(')) {
    const nums = text.replace(/^cubic-bezier\(|\)$/g, '').split(',').map((n) => Number.parseFloat(n));
    return nums.length === 4 ? nums : null;
  }
  if (CSS_EASING_KEYWORDS.has(text)) return text;
  return null;
}

/** `animation:<name> .6s cubic-bezier(.3,1.6,.5,1) 200ms 2 alternate both` 的解析。 */
export function parseAnimationValue(ruleName, value) {
  // 先把 `cubic-bezier(0.3, 1.6, 0.5, 1)` 括号内的空格去掉，避免被按空格切断
  const compact = String(value)
    .trim()
    .replace(/\(\s*/g, '(')
    .replace(/\s*\)/g, ')')
    .replace(/\s*,\s*/g, ',')
    .replace(/\s+/g, ' ');
  const tokens = compact.split(' ');
  const result = {
    selector: ruleName,
    name: null,
    duration: 0,
    delay: 0,
    easing: 'ease',
    iterations: 1,
    direction: 'normal',
    fillMode: 'none',
    css: String(value).trim(),
  };
  const iterRe = /^(infinity|infinite|\d+(?:\.\d+)?)$/;
  let sawTime = false;
  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (token.startsWith('cubic-bezier(')) {
      const nums = token
        .replace(/^cubic-bezier\(|\)$/g, '')
        .split(',')
        .map((n) => Number.parseFloat(n));
      result.easing = nums.length === 4 ? nums : 'ease';
      continue;
    }
    if (CSS_EASING_KEYWORDS.has(lower)) {
      result.easing = lower;
      continue;
    }
    if (lower === 'infinite') {
      result.iterations = 'infinite';
      continue;
    }
    if (lower === 'normal' || lower === 'reverse' || lower === 'alternate' || lower === 'alternate-reverse') {
      result.direction = lower;
      continue;
    }
    if (lower === 'forwards' || lower === 'backwards' || lower === 'both') {
      result.fillMode = lower;
      continue;
    }
    const time = /^(-?\d*\.?\d+)(ms|s)$/.exec(lower);
    if (time) {
      const ms = time[2] === 's' ? Number.parseFloat(time[1]) * 1000 : Number.parseFloat(time[1]);
      if (!sawTime) {
        result.duration = ms;
        sawTime = true;
      } else {
        result.delay = ms;
      }
      continue;
    }
    if (iterRe.test(lower) && lower !== 'infinite') {
      result.iterations = Number.parseFloat(lower);
      continue;
    }
    // `none` 当 fill-mode 会被前面的分支吃掉，这里不再处理
    if (lower === 'none') continue;
    if (result.name === null) result.name = token;
  }
  return result;
}

/**
 * 取某条 animation 规则对应元素的基础样式（transform/opacity/宽高这类非动画声明）。
 * 用途：CSS 关键帧缺 `0%` / `100%` 时，浏览器拿元素当前样式当隐式端点；
 * 生成数据要把这份基础值一起带上，Reanimated 才不会把元素拉回恒等。
 */
export function collectBaseStyle(selectorText, styleBlocks) {
  const wanted = String(selectorText).split(',').map((part) => part.trim()).filter(Boolean);
  const merged = {};
  for (const block of styleBlocks) {
    if (!wanted.includes(block.selector)) continue;
    for (const { property, value } of block.declarations) {
      if (property === 'transform') {
        const converted = convertTransform(value);
        if (!('unsupported' in converted)) merged.transform = converted.value;
      } else if (property === 'opacity') {
        const numeric = Number.parseFloat(value);
        if (!Number.isNaN(numeric)) merged.opacity = numeric;
      } else if (SUPPORTED_PROPS.has(property) && property !== 'translate') {
        const converted = convertLength(value);
        if (!('unsupported' in converted)) merged[toRNPropName(property)] = converted.value;
      }
    }
  }
  return merged;
}

/** 从样式块里抽出所有 `animation:` / `animation-name:` 声明，带上选择器。 */
export function parseAnimationRules(source) {
  const rules = [];
  const overrides = [];
  /** 所有样式块：选择器 → 声明（用来取元素的基础样式，补齐隐式关键帧端点）。 */
  const styleBlocks = [];
  // 先剥注释，避免把注释里的 prototype 写法当规则
  const cleaned = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const re = /([^{}@;]+)\{([^{}]*)\}/g;
  let match;
  while ((match = re.exec(cleaned))) {
    const selectorsText = match[1]
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .join(' ')
      .trim();
    const body = match[2];
    // 同一规则块里的 animation-duration / -delay / -iteration-count / -direction /
    // -fill-mode / -timing-function 会覆盖简写里的同名部分（设计稿用它们做 22s / 26s 变体）。
    const override = (name) => {
      const re = new RegExp(`(?:^|;)\\s*animation-${name}\\s*:\\s*([^;]+)`);
      const found = re.exec(body);
      return found ? found[1].trim() : null;
    };
    const durationOverride = override('duration');
    const delayOverride = override('delay');
    const iterationsOverride = override('iteration-count');
    const directionOverride = override('direction');
    const fillOverride = override('fill-mode');
    const timingOverride = override('timing-function');
    // 只有 animation-duration 之类、没有 animation 简写的块：记成覆盖，稍后套到同前缀的规则上
    if (!/(?:^|;)\s*animation\s*:/.test(body) && /animation-(duration|delay|iteration-count|direction|fill-mode|timing-function)\s*:/.test(body)) {
      overrides.push({
        selector: selectorsText,
        duration: durationOverride,
        delay: delayOverride,
        iterations: iterationsOverride,
        direction: directionOverride,
        fillMode: fillOverride,
        timing: timingOverride,
      });
      continue;
    }
    const blockSelectors = selectorsText.split(',').map((part) => part.trim()).filter(Boolean);
    const baseDeclarations = [];
    for (const chunk of body.split(';')) {
      const text = chunk.trim();
      if (!text || text.startsWith('animation')) continue;
      const colon = text.indexOf(':');
      if (colon < 0) continue;
      baseDeclarations.push({ property: text.slice(0, colon).trim(), value: text.slice(colon + 1).trim() });
    }
    for (const selector of blockSelectors) styleBlocks.push({ selector, declarations: baseDeclarations });
    const declRe = /(?:^|;)\s*animation(?:-name)?\s*:\s*([^;]+)/g;
    let decl;
    while ((decl = declRe.exec(body))) {
      const value = decl[1].trim();
      if (!value || value === 'none') continue;
      // 一条声明里可能有多个逗号分隔的动画
      for (const piece of splitTopLevel(value)) {
        const parsed = parseAnimationValue(selectorsText, piece);
        if (!parsed.name) continue;
        if (durationOverride) parsed.duration = parseTimeToken(durationOverride) ?? parsed.duration;
        if (delayOverride) parsed.delay = parseTimeToken(delayOverride) ?? parsed.delay;
        if (iterationsOverride) parsed.iterations = parseIterationToken(iterationsOverride) ?? parsed.iterations;
        if (directionOverride && isDirection(directionOverride)) parsed.direction = directionOverride;
        if (fillOverride && isFillMode(fillOverride)) parsed.fillMode = fillOverride;
        if (timingOverride) parsed.easing = parseTimingToken(timingOverride) ?? parsed.easing;
        parsed.base = collectBaseStyle(selectorsText, styleBlocks);
        rules.push(parsed);
      }
    }
  }
  // 把「只管 animation-duration 的块」套到同前缀的简写规则上（设计稿用它做 22s / 26s 变体）
  for (const item of overrides) {
    const bases = rules.filter(
      (rule) => item.selector.startsWith(rule.selector) && rule.selector !== item.selector,
    );
    for (const base of bases) {
      const clone = { ...base, selector: item.selector };
      if (item.duration) clone.duration = parseTimeToken(item.duration) ?? clone.duration;
      if (item.delay) clone.delay = parseTimeToken(item.delay) ?? clone.delay;
      if (item.iterations) clone.iterations = parseIterationToken(item.iterations) ?? clone.iterations;
      if (item.direction && isDirection(item.direction)) clone.direction = item.direction;
      if (item.fillMode && isFillMode(item.fillMode)) clone.fillMode = item.fillMode;
      if (item.timing) clone.easing = parseTimingToken(item.timing) ?? clone.easing;
      clone.css = `${clone.name} ${clone.duration / 1000}s (由 ${item.selector} 覆盖)`;
      // 覆盖块只写了 animation-*，元素基础样式继承自被覆盖的那条规则
      clone.base = { ...(base.base ?? {}), ...collectBaseStyle(item.selector, styleBlocks) };
      rules.push(clone);
    }
  }
  return rules;
}

function splitTopLevel(text) {
  const out = [];
  let depth = 0;
  let buffer = '';
  for (const ch of text) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      out.push(buffer.trim());
      buffer = '';
      continue;
    }
    buffer += ch;
  }
  if (buffer.trim()) out.push(buffer.trim());
  return out;
}

/** ------------------------------------------------------------------ 输出 */

/** 只取 `<style>` 块：设计稿整页里还有几 MB 的演示脚本，正则扫全文会被脚本里的括号拖死。 */
export function extractStyleText(html) {
  const out = [];
  const re = /<style[^>]*>([\s\S]*?)<\/style>/gi;
  let match;
  while ((match = re.exec(html))) out.push(match[1]);
  return out.join('\n');
}

function emit() {
  const designSource = extractStyleText(fs.readFileSync(DESIGN_SRC, 'utf8'));
  const tabletSource =
    extractStyleText(fs.readFileSync(TABLET_SRC, 'utf8')) + '\n' + extractStyleText(fs.readFileSync(BOOK_SRC, 'utf8'));
  const all = parseKeyframes(designSource);
  const tabletNames = new Set(parseKeyframes(tabletSource).keys());
  // 两个平板设计稿里同名同值的声明会重复出现（drift / pulse 等公共动效），按声明去重
  const seenRules = new Set();
  const rules = parseAnimationRules(tabletSource)
    .filter((rule) => all.has(rule.name))
    .filter((rule) => {
      const key = `${rule.selector}|${rule.name}|${rule.css}`;
      if (seenRules.has(key)) return false;
      seenRules.add(key);
      return true;
    });

  const entries = [];
  for (const [name, { body, cssText }] of all) {
    const converted = convertKeyframe(name, body);
    entries.push({ name, cssText, tablet: tabletNames.has(name), ...converted });
  }
  // 稳定排序：名字升序，避免生成结果随 HashMap 顺序漂移
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  rules.sort((a, b) => (a.selector + a.name < b.selector + b.name ? -1 : 1));

  const unsupportedProps = new Map();
  for (const entry of entries) {
    for (const item of entry.unsupported) {
      const key = `${item.property}`;
      const record = unsupportedProps.get(key) ?? { property: item.property, reasons: new Set(), count: 0 };
      record.reasons.add(item.reason);
      record.count += 1;
      unsupportedProps.set(key, record);
    }
  }
  const unsupportedList = [...unsupportedProps.values()].sort((a, b) => (a.property < b.property ? -1 : 1));

  const lines = [];
  lines.push('// 自动生成，勿手改。生成器：apps/tablet-rn/scripts/gen-design-keyframes.mjs');
  lines.push('// 数据来源：docs/ui-redesign/_work/all.src.html 的 @keyframes 原文，');
  lines.push('// 以及 docs/ui-redesign/LocalDM-平板-界面改造.html / LocalDM-平板-书页与手册.html');
  lines.push('// 里的 animation 声明（时长/延迟/缓动/迭代/方向/fill）。');
  lines.push('// 改动请改设计稿或生成器，然后 `node scripts/gen-design-keyframes.mjs` 重新生成。');
  lines.push('');
  lines.push('export type DesignEasingSpec = string | readonly [number, number, number, number];');
  lines.push('');
  lines.push('/** 设计 token 颜色：运行时按当前主题换成具体色值。 */');
  lines.push('export interface DesignColorRef {');
  lines.push('  readonly token?: string;');
  lines.push('  readonly alpha?: number;');
  lines.push('  readonly literal?: string;');
  lines.push('}');
  lines.push('');
  lines.push('export interface DesignKeyframeUnsupported {');
  lines.push('  readonly offset: string;');
  lines.push('  readonly property: string;');
  lines.push('  readonly value: string;');
  lines.push('  readonly reason: string;');
  lines.push('}');
  lines.push('');
  lines.push('export interface DesignKeyframeEntry {');
  lines.push('  /** 设计稿 @keyframes 原文（去掉换行与缩进），守卫测试逐字比对 */');
  lines.push('  readonly css: string;');
  lines.push('  /** 转成 Reanimated 关键帧对象的部分（只含 RN 可表达属性） */');
  lines.push('  readonly keyframes: Record<string, Record<string, unknown>>;');
  lines.push('  /** 关键帧里的设计 token 颜色：按偏移 → 属性 → token/alpha */');
  lines.push('  readonly tokenColors: Record<string, Record<string, DesignColorRef>>;');
  lines.push('  /** 关键帧里写明的逐段缓动 */');
  lines.push('  readonly keyframeEasings: readonly { readonly offset: string; readonly timingFunction: string }[];');
  lines.push('  /** RN 无法表达的声明（逐条留证，不静默丢弃） */');
  lines.push('  readonly unsupported: readonly DesignKeyframeUnsupported[];');
  lines.push('  /** 是否属于平板设计稿（平板场景才允许被平板代码引用） */');
  lines.push('  readonly tablet: boolean;');
  lines.push('}');
  lines.push('');
  lines.push('export interface DesignAnimationRule {');
  lines.push('  readonly selector: string;');
  lines.push('  readonly name: string;');
  lines.push('  readonly duration: number;');
  lines.push('  readonly delay: number;');
  lines.push('  readonly easing: DesignEasingSpec;');
  lines.push('  readonly iterations: number | \'infinite\';');
  lines.push('  readonly direction: \'normal\' | \'reverse\' | \'alternate\' | \'alternate-reverse\';');
  lines.push('  readonly fillMode: \'none\' | \'forwards\' | \'backwards\' | \'both\';');
  lines.push('  readonly css: string;');
  lines.push('  /** 元素在设计稿里的基础样式：CSS 关键帧缺端点时，浏览器用它当隐式端点 */');
  lines.push('  readonly base: Record<string, unknown>;');
  lines.push('}');
  lines.push('');
  lines.push('/** 设计稿里 RN 无法表达的 CSS 属性总表（守卫测试按此核对，新增必须显式登记）。 */');
  lines.push('export const DESIGN_UNSUPPORTED_PROPERTIES = [');
  for (const item of unsupportedList) {
    lines.push(`  { property: ${JSON.stringify(item.property)}, count: ${item.count}, reasons: ${JSON.stringify([...item.reasons])} },`);
  }
  lines.push('] as const;');
  lines.push('');
  lines.push('export const DESIGN_KEYFRAMES = {');
  for (const entry of entries) {
    lines.push(`  ${JSON.stringify(entry.name)}: {`);
    lines.push(`    css: ${JSON.stringify(entry.cssText)},`);
    lines.push('    keyframes: {');
    for (const [offset, style] of Object.entries(entry.keyframes)) {
      lines.push(`      ${JSON.stringify(offset)}: ${JSON.stringify(style)},`);
    }
    lines.push('    },');
    lines.push('    tokenColors: {');
    for (const [offset, map] of Object.entries(entry.tokenColors)) {
      lines.push(`      ${JSON.stringify(offset)}: ${JSON.stringify(map)},`);
    }
    lines.push('    },');
    // 空数组在 `as const` 下会退化成 `readonly []`，导致调用方遍历时元素被推成 never，
    // 因此统一显式标注元素类型。
    const easings = (entry.keyframeEasings ?? []).map(
      (item) => `{ offset: ${JSON.stringify(item.offset)}, timingFunction: ${JSON.stringify(item.timingFunction)} }`,
    );
    lines.push(
      `    keyframeEasings: [${easings.join(', ')}] as readonly { readonly offset: string; readonly timingFunction: string }[],`,
    );
    lines.push('    unsupported: [');
    for (const item of entry.unsupported) {
      lines.push(`      ${JSON.stringify(item)},`);
    }
    lines.push('    ] as readonly DesignKeyframeUnsupported[],');
    lines.push(`    tablet: ${entry.tablet ? 'true' : 'false'},`);
    lines.push('  },');
  }
  lines.push('} as const;');
  lines.push('');
  lines.push('export type DesignKeyframeName = keyof typeof DESIGN_KEYFRAMES;');
  lines.push('');
  lines.push('export const DESIGN_ANIMATION_RULES: readonly DesignAnimationRule[] = [');
  for (const rule of rules) {
    lines.push(
      `  { selector: ${JSON.stringify(rule.selector)}, name: ${JSON.stringify(rule.name)}, duration: ${rule.duration}, delay: ${rule.delay}, easing: ${JSON.stringify(rule.easing)}, iterations: ${JSON.stringify(rule.iterations)}, direction: ${JSON.stringify(rule.direction)}, fillMode: ${JSON.stringify(rule.fillMode)}, css: ${JSON.stringify(rule.css)}, base: ${JSON.stringify(rule.base ?? {})} },`,
    );
  }
  lines.push('] as const;');
  lines.push('');
  lines.push('/** 平板设计稿里出现的全部关键帧名（其余是 PC 场景专用）。 */');
  lines.push(`export const DESIGN_TABLET_KEYFRAME_NAMES = [`);
  for (const entry of entries.filter((e) => e.tablet)) {
    lines.push(`  ${JSON.stringify(entry.name)},`);
  }
  lines.push('] as const;');
  lines.push('');
  return lines.join('\n');
}

/** ------------------------------------------------------------------ 自测 */

function assert(condition, message) {
  if (!condition) throw new Error(`自测失败：${message}`);
}

function selftest() {
  // 选择器
  assert(normalizeSelector('from') === '0%', 'from → 0%');
  assert(normalizeSelector('to') === '100%', 'to → 100%');
  assert(normalizeSelector(' 45% ') === '45%', '百分比选择器');
  assert(normalizeSelector('0.5') === '50%', '小数选择器 → 百分比');
  // 长度
  assert(convertLength('12px').value === 12, 'px → 数字');
  assert(convertLength('-16px').value === -16, '负 px');
  assert(convertLength('50%').value === '50%', '百分比保留字符串');
  assert(convertLength('0').value === 0, '0 → 0');
  assert(convertLength('var(--h,16px)').value === 16, 'var() 取兜底值');
  assert('unsupported' in convertLength('var(--h)'), 'var() 无兜底 → unsupported');
  assert('unsupported' in convertLength('2em'), 'em 不静默换算');
  // 数值
  assert(convertDeclarations([{ property: 'opacity', value: '.9' }], '0%').style.opacity === 0.9, '.9 → 0.9');
  // transform
  const single = convertTransform('translateY(6px)');
  assert(JSON.stringify(single.value) === JSON.stringify([{ translateY: 6 }]), 'translateY');
  const multi = convertTransform('translate(60px,40px) scale(1.12)');
  assert(
    JSON.stringify(multi.value) ===
      JSON.stringify([{ translateX: 60 }, { translateY: 40 }, { scale: 1.12 }]),
    'translate 拆轴 + 顺序',
  );
  const scaleAxis = convertTransform('scaleX(0)');
  assert(JSON.stringify(scaleAxis.value) === JSON.stringify([{ scaleX: 0 }]), 'scaleX');
  const rot = convertTransform('rotate(360deg)');
  assert(JSON.stringify(rot.value) === JSON.stringify([{ rotate: 360 }]), 'rotate → 数字');
  const skew = convertTransform('translateX(-120%) skewX(-18deg)');
  assert(
    JSON.stringify(skew.value) ===
      JSON.stringify([{ translateX: '-120%' }, { skewX: '-18deg' }]),
    'skew 保留 deg 字符串',
  );
  assert(JSON.stringify(convertTransform('none').value) === '[]', 'none → 空数组');
  assert('unsupported' in convertTransform('matrix(1,0,0,1,0,0)'), '未知函数不静默');
  // 独立 translate 属性
  const translateProp = convertTranslateProperty('0 -9px');
  assert(
    JSON.stringify(translateProp.value) === JSON.stringify([{ translateX: 0 }, { translateY: -9 }]),
    'translate 属性 → transform',
  );
  // 颜色
  assert(JSON.stringify(convertColor('var(--brass)').value) === JSON.stringify({ token: 'brass', alpha: 1 }), 'token 颜色');
  assert(
    JSON.stringify(convertColor('color-mix(in srgb, var(--ink) 20%, transparent)').value) ===
      JSON.stringify({ token: 'ink', alpha: 0.2 }),
    'color-mix → token + alpha',
  );
  assert('unsupported' in convertColor('currentColor'), '未知颜色不静默');
  // 动画规则
  const rule = parseAnimationValue('#sG .th.new', 'b1tab_land .9s cubic-bezier(.25,1.4,.4,1) both');
  assert(rule.name === 'b1tab_land', '规则名');
  assert(rule.duration === 900, '秒 → 毫秒');
  assert(JSON.stringify(rule.easing) === JSON.stringify([0.25, 1.4, 0.4, 1]), '贝塞尔四数');
  assert(rule.fillMode === 'both', 'fill-mode both');
  const infiniteRule = parseAnimationValue('.x', 'drift 18s ease-in-out infinite alternate');
  assert(infiniteRule.iterations === 'infinite', '无限迭代');
  assert(infiniteRule.direction === 'alternate', '方向 alternate');
  assert(infiniteRule.easing === 'ease-in-out', '关键字缓动');
  const blink = parseAnimationValue('.x', 't4s3blink .9s step-end infinite');
  assert(blink.easing === 'step-end', 'step-end 缓动');
  const withDelay = parseAnimationValue('.x', 'fadeIn .4s ease-out 120ms both');
  assert(withDelay.duration === 400 && withDelay.delay === 120, '时长与延迟分开');
  // 端到端：真实设计稿里的一条
  const blocks = parseBlocks('0%,100%{height:4px}50%{height:var(--h,16px)}');
  assert(blocks.length === 2, '两个块');
  assert(blocks[0].selectors.length === 2, '0%,100% 拆成两条');
  const converted = convertKeyframe('probe', 'from{transform:scale(.82)}to{transform:none}');
  assert(converted.keyframes['0%'].transform[0].scale === 0.82, 'from 块转换');
  assert(converted.keyframes['100%'].transform.length === 0, 'to:none → 空 transform');
  // 守卫：不支持的声明必须留证而不是消失
  const unsupported = convertKeyframe('probe2', '50%{box-shadow:0 0 0 8px red}');
  assert(unsupported.unsupported.length === 1, 'box-shadow 记入 unsupported');
  assert(Object.keys(unsupported.keyframes['50%']).length === 0, '不支持属性不进 keyframes');
  console.log('gen-design-keyframes 自测通过');
}

/** ------------------------------------------------------------------ 入口 */

const args = process.argv.slice(2);
const IS_CLI = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (!IS_CLI) {
  // 被测试 import 时不执行 CLI
} else if (args.includes('--selftest')) {
  selftest();
} else if (args.includes('--stdout')) {
  process.stdout.write(emit());
} else {
  const content = emit();
  fs.writeFileSync(OUT, content, 'utf8');
  console.log(`已生成 ${path.relative(APP_ROOT, OUT)}（${content.split('\n').length} 行）`);
}
