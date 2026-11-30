import * as fs from 'fs';
import * as path from 'path';

/**
 * 守卫：剧本图片只能走统一取图入口。
 *
 * 为什么要有这条：2026-11-29 那轮，新加的看图界面各写各的取图
 * （开本 `BookView` 直接 `app.imageSource` 走网络、线索连网时只认 `cardStore`），
 * 把已下载到平板的本地图绕过去，平板又变慢。当时 `0ca222a^` 里散落 12 处。
 * 之后 `0ca222a` 收敛成 `src/data/pageImages.ts` 一个入口，但没有任何检查拦回归。
 *
 * 规则：`imageSource(` 只允许出现在下面两个文件里。
 * - `src/data/api.ts`：`TabletApi.imageSource` 的定义处，它就是网络那一层。
 * - `src/data/pageImages.ts`：统一取图入口内部调用它（先本地再网络）。
 * 其他地方要图，一律调 `pageImages.ts` 导出的函数，不要自己拼路径。
 */

const SRC_ROOT = path.resolve(__dirname, '..', 'src');

/** 允许出现 `imageSource(` 的文件（相对 `src/`，正斜杠）。 */
const ALLOWED = new Set(['data/pageImages.ts', 'data/api.ts']);

/** 统一入口必须仍然导出这些函数；删掉入口等于把规则放空。 */
const REQUIRED_EXPORTS = [
  'pageImageSource',
  'cardImageSource',
  'roleIntroImageSource',
  'pageImageUri',
];

const SOURCE_EXT = new Set(['.ts', '.tsx']);

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      walk(full, out);
    } else if (SOURCE_EXT.has(path.extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

interface Offense {
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

function findOffenses(): Offense[] {
  const offenses: Offense[] = [];
  for (const full of walk(SRC_ROOT)) {
    const rel = path.relative(SRC_ROOT, full).split(path.sep).join('/');
    if (ALLOWED.has(rel)) continue;
    const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/);
    lines.forEach((text, i) => {
      // 注意是大小写敏感的 `imageSource(`：`pageImageSource(` 等入口函数不含它。
      if (text.includes('imageSource(')) {
        offenses.push({ file: rel, line: i + 1, text: text.trim() });
      }
    });
  }
  return offenses;
}

function explain(offenses: Offense[]): string {
  const list = offenses.map((o) => `  src/${o.file}:${o.line}  ${o.text}`).join('\n');
  return [
    `平板取图绕开了统一入口：${offenses.length} 处 imageSource( 出现在 src/data/pageImages.ts 之外。`,
    list,
    '',
    '改法：不要自己拼 /tablet/... 路径、也不要直接调 client.imageSource。',
    '  页面（角色本 / 手册 / 真相页）→ pageImageSource(app, kind, page, { full })',
    '  只要 URI 字符串（原生画布底图等）→ pageImageUri(app, kind, page)',
    '  线索卡正反面                    → cardImageSource(app, cardId, side)',
    '  选角页公开人物图                → roleIntroImageSource(app, roleId, publicImageUrl)',
    '都在 src/data/pageImages.ts，顺序固定为「本地已下载 → 网络」。',
    '确实需要新增取图种类时，把函数加进 pageImages.ts，不要在界面里另开一份。',
  ].join('\n');
}

describe('平板取图只有一个入口', () => {
  it('src/data/pageImages.ts 仍然导出统一入口的四个函数', () => {
    const entry = path.join(SRC_ROOT, 'data', 'pageImages.ts');
    expect(fs.existsSync(entry)).toBe(true);
    const text = fs.readFileSync(entry, 'utf8');
    const missing = REQUIRED_EXPORTS.filter((name) => !text.includes(`export function ${name}`));
    expect(missing).toEqual([]);
  });

  it('pageImages.ts 之外不出现 imageSource(', () => {
    const offenses = findOffenses();
    expect(offenses.length === 0 ? '' : explain(offenses)).toBe('');
  });
});
