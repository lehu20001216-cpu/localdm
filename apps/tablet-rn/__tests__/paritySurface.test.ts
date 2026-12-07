import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/**
 * 演示模式只能注入数据，不能改外观与交互：
 * `?parity=` 驱动只允许通过真实 AppState / 快照 / 事件把 app 推到某个状态。
 * 因此除 `src/data/parityShowcase.ts` 外，任何组件、屏幕、状态文件都不得出现 `_parity` 字段。
 */
const APP_ROOT = join(__dirname, '..');
const SRC = join(APP_ROOT, 'src');
const ALLOWED = new Set(['src/data/parityShowcase.ts']);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function rel(full: string): string {
  return relative(APP_ROOT, full).split(sep).join('/');
}

test('除 parityShowcase.ts 外不得出现 _parity 演示字段', () => {
  const files = [
    ...walk(SRC).filter((f) => /\.(ts|tsx)$/.test(f)),
    join(APP_ROOT, 'App.tsx'),
  ];
  const offenders: string[] = [];
  for (const file of files) {
    const key = rel(file);
    if (ALLOWED.has(key)) continue;
    const text = readFileSync(file, 'utf8');
    if (text.includes('_parity')) offenders.push(key);
  }
  expect(offenders).toEqual([]);
});

test('parityShowcase 不对外声明演示专用的外观/交互开关', () => {
  const text = readFileSync(join(SRC, 'data/parityShowcase.ts'), 'utf8');
  // 外观/交互开关一律不允许再出现在场景驱动里（数据类状态走真实 AppState）。
  expect(text).not.toMatch(/_(parity)?(Hide|Compact|Force|Inline|VoteHold|AttachOnRight|MotionArmed)\w*\s*=/);
});
