// 两页翻页的数学，照第三版设计稿 源/对照.js 的 book()。纯函数，手势在 UI 线程上直接调用。

/** 页角跟着手指：从 start 度抓起，手指横移 dx，页角就横移 dx。0 是没翻，180 是翻完。 */
export function dragAngle(start: number, dx: number, width: number) {
  'worklet';
  const from = width * (1 - Math.cos((start * Math.PI) / 180));
  const at = Math.max(0, Math.min(2 * width, from - dx));
  return (Math.acos(1 - at / width) * 180) / Math.PI;
}

/** 松手以后翻过去（180）还是弹回来（0）。velocity 是角速度，度每秒；direction 大于 0 是往后翻。 */
export function settleAngle(angle: number, velocity: number, direction: number) {
  'worklet';
  if (Math.abs(velocity) > 260) return velocity > 0 ? 180 : 0;
  return angle > (direction > 0 ? 50 : 130) ? 180 : 0;
}

/** 手指速度（点每秒）换成角速度，太快的截住。 */
export function angularVelocity(vx: number, angle: number, width: number) {
  'worklet';
  const lift = Math.max(0.35, Math.sin((angle * Math.PI) / 180));
  return Math.max(-900, Math.min(900, ((-vx / (width * lift)) * 180) / Math.PI));
}

/** 弹簧走一小步，到头或者停稳了 done 为真。 */
export function springStep(angle: number, velocity: number, to: number, dt: number) {
  'worklet';
  const v = velocity + ((to - angle) * 170 - velocity * 26) * dt;
  const a = angle + v * dt;
  const done = a < 0 || a > 180 || (Math.abs(to - a) < 0.3 && Math.abs(v) < 8);
  return { angle: done ? to : a, velocity: done ? 0 : v, done };
}

/** 两页并排时封面独占右边，之后 1|2、3|4……；一页时一张纸一页。 */
export const spreadOf = (page: number, two: boolean) => (two ? Math.ceil(page / 2) : page);
export const firstPageOf = (spread: number, two: boolean) => (two ? Math.max(0, spread * 2 - 1) : spread);

/** 正文框占原页的比例，0 到 1。 */
export interface ContentBox { x: number; y: number; width: number; height: number }

/** 裁掉白边后，整张原页该摆在纸面的哪里。正文框完整放进 w×h 并居中；笔迹跟着原页走，位置不变。 */
export function placePage(box: ContentBox | null | undefined, ratio: number, w: number, h: number) {
  const b = box && box.width > 0 && box.height > 0 ? box : { x: 0, y: 0, width: 1, height: 1 };
  const width = Math.min(w / b.width, (h / b.height) * ratio);
  const height = width / ratio;
  return { width, height, left: (w - b.width * width) / 2 - b.x * width, top: (h - b.height * height) / 2 - b.y * height };
}

const usable = (b: ContentBox | null | undefined): b is ContentBox => !!b && b.width > 0 && b.height > 0 && (b.width < 0.98 || b.height < 0.98);

/** 一本里各页正文框的中位矩形。没有一页测出来就是 null，按整页放。 */
export function bookBox(boxes: readonly (ContentBox | null | undefined)[]): ContentBox | null {
  const ok = boxes.filter(usable);
  if (!ok.length) return null;
  const mid = (of: (b: ContentBox) => number) => ok.map(of).sort((a, b) => a - b)[ok.length >> 1]!;
  const x = mid(b => b.x), y = mid(b => b.y);
  return { x, y, width: mid(b => b.x + b.width) - x, height: mid(b => b.y + b.height) - y };
}

/** 这一页实际用的框：整本共用一个，翻页时字不会忽大忽小；这一页的字超出去了就放宽到装得下。没测出来的页照旧整页。 */
export function pageBox(own: ContentBox | null | undefined, book: ContentBox | null): ContentBox | null {
  if (!book || !usable(own)) return null;
  const x = Math.min(own.x, book.x), y = Math.min(own.y, book.y);
  return { x, y, width: Math.max(own.x + own.width, book.x + book.width) - x, height: Math.max(own.y + own.height, book.y + book.height) - y };
}

/** 纸面上框出的一块换回原页坐标，都是 0 到 1。 */
export function toOriginal(rect: ContentBox, box: ContentBox | null, ratio: number, w: number, h: number): ContentBox {
  const p = placePage(box, ratio, w, h), clamp = (v: number) => Math.max(0, Math.min(1, v));
  const x = clamp((rect.x * w - p.left) / p.width), y = clamp((rect.y * h - p.top) / p.height);
  return { x, y, width: clamp(((rect.x + rect.width) * w - p.left) / p.width) - x, height: clamp(((rect.y + rect.height) * h - p.top) / p.height) - y };
}
