import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const PC_UI_ROOT = path.resolve(__dirname, '..');

describe('PC 端防退化机械守卫', () => {
  it('保留放映厅视觉基线锚点与字体令牌', () => {
    const css = fs.readFileSync(path.join(PC_UI_ROOT, 'src', 'styles.css'), 'utf8');
    expect(css).toContain('var(--bg)');
    expect(css).toContain('.fy-drawer');
    expect(css).toContain('.fy-glass');
    expect(css).toContain('zcool-xiaowei');
  });

  it('保留「退回上一环」二次确认弹窗契约，不允许直接无确认回退', () => {
    const shell = fs.readFileSync(path.join(PC_UI_ROOT, 'src', 'ProductionShell.tsx'), 'utf8');
    expect(shell).toContain('退回上一环');
    expect(shell).toContain('setConfirmRevertOpen');
  });
});
