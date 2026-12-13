import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 防手改：`src/theme/designSpec.generated.ts` 必须与生成器输出逐字节一致。
 *
 * 生成器在 docs/ui-redesign/parity/tools/spec/gen-tablet.mjs，数据源是 parity/spec/*.json
 * 加 tablet-map.json。改了 spec 或映射表之后必须重新生成，否则本测试失败。
 */
const designRoot: string = require('../scripts/design-source.cjs');
const APP_ROOT = path.resolve(__dirname, '..');
const OUT = path.join(APP_ROOT, 'src/theme/designSpec.generated.ts');
const GEN = path.join(designRoot, 'parity/tools/spec/gen-tablet.mjs');

describe('designSpec 生成结果同步', () => {
  it('生成器存在且能读到映射表', () => {
    expect(fs.existsSync(GEN)).toBe(true);
    expect(fs.existsSync(path.join(path.dirname(GEN), 'tablet-map.json'))).toBe(true);
  });

  it('designSpec.generated.ts 与生成器输出一字不差', () => {
    const raw = execFileSync(process.execPath, [GEN, '--stdout'], {
      cwd: APP_ROOT,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    });
    // Windows 上 stdout 会把 \n 变成 \r\n，比较前统一换行符
    const generated = raw.replace(/\r\n/g, '\n');
    const current = fs.readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n');
    // 逐行比较，失败时给出第一处差异，便于定位被手改的行
    const a = current.split('\n');
    const b = generated.split('\n');
    const limit = Math.max(a.length, b.length);
    let diff = '';
    for (let i = 0; i < limit; i += 1) {
      if (a[i] !== b[i]) {
        diff = `第 ${i + 1} 行：\n  文件里 = ${JSON.stringify(a[i])}\n  生成器 = ${JSON.stringify(b[i])}`;
        break;
      }
    }
    expect(diff).toBe('');
    expect(current).toBe(generated);
  });

  it('生成文件里带「自动生成，勿手改」标记', () => {
    const head = fs.readFileSync(OUT, 'utf8').slice(0, 200);
    expect(head).toContain('自动生成，勿手改');
  });
});
