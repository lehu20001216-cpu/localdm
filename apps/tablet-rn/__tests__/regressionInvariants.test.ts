import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

/**
 * 平板端架构红线守卫（2026-11-29 / 2026-12-02 历史踩坑固化）。
 *
 * 1. 线索卡缩略条与选卡列表严禁使用虚拟化卸载组件（FlatList / VirtualizedList / SectionList），
 *    且 OfflineReaderCache 必须全量授权已发线索卡与角色本页面。
 * 2. Reanimated worklet / Gesture 回调严禁直接捕获 app. / readerCache. / readerNotes. / api. 实例。
 * 3. 原生画布（NativePencilCanvas / Flutter 原生视图）严禁被 opacity: 0 遮挡触摸。
 * 4. 角色本翻页与跳页必须受 openedPages 上限约束，同时手册 / 真相 / 已发线索全量可看。
 */

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const RN_SRC_ROOT = path.resolve(__dirname, '..', 'src');
const FLUTTER_LIB_ROOT = path.join(REPO_ROOT, 'apps', 'tablet', 'lib');
const SOURCE_EXT = new Set(['.ts', '.tsx']);
const BANNED_LIST_COMPONENTS = new Set(['FlatList', 'VirtualizedList', 'SectionList']);
const INSTANCE_ROOTS = new Set(['app', 'readerCache', 'readerNotes', 'api']);
const INSTANCE_FIELDS = new Set(['readerCache', 'readerNotes', 'api']);
const WORKLET_HOOKS = new Set(['useAnimatedStyle', 'useDerivedValue', 'useAnimatedReaction']);
const GESTURE_CALLBACKS = new Set(['onStart', 'onUpdate', 'onEnd', 'onFinalize', 'onChange', 'onBegin']);

type AstOffense = {
  file: string;
  line: number;
  detail: string;
};

type WorkletCallback = {
  trigger: string;
  node: ts.ArrowFunction | ts.FunctionExpression;
};

type WorkletOffense = {
  file: string;
  line: number;
  trigger: string;
  expression: string;
};

function walk(dir: string, exts: Set<string>, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      walk(full, exts, out);
    } else if (exts.has(path.extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

function readRel(relFromRnSrc: string): string {
  return fs.readFileSync(path.join(RN_SRC_ROOT, relFromRnSrc), 'utf8');
}

function parseSourceFile(filePath: string, code: string): ts.SourceFile {
  const kind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true, kind);
}

function lineOf(sourceFile: ts.SourceFile, node: ts.Node): number {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

function unwrapExpression(expr: ts.Expression): ts.Expression {
  let current = expr;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isTypeAssertionExpression(current) ||
    ts.isNonNullExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function isRunOnJsCall(node: ts.Node): boolean {
  if (!ts.isCallExpression(node)) return false;
  const expr = unwrapExpression(node.expression);
  if (ts.isIdentifier(expr) && expr.text === 'runOnJS') return true;
  if (ts.isCallExpression(expr)) {
    const inner = unwrapExpression(expr.expression);
    if (ts.isIdentifier(inner) && inner.text === 'runOnJS') return true;
  }
  return false;
}

/**
 * 收集源码中指向类实例（app / readerCache / readerNotes / api）的局部别名；
 * 仅在变量持有实例本身时纳入，安全解构标量（如 const x = app.bookViewOpen）不视为别名。
 */
function findAliasBindings(sourceFile: ts.SourceFile): Set<string> {
  const aliases = new Set<string>(INSTANCE_ROOTS);
  const declarations: ts.VariableDeclaration[] = [];

  const collectDecls = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      declarations.push(node);
    }
    ts.forEachChild(node, collectDecls);
  };
  collectDecls(sourceFile);

  let changed = true;
  while (changed) {
    changed = false;
    for (const decl of declarations) {
      if (!decl.initializer) continue;
      const init = unwrapExpression(decl.initializer);

      const isUseAppStateCall =
        ts.isCallExpression(init) &&
        (() => {
          const callee = unwrapExpression(init.expression);
          return (
            (ts.isIdentifier(callee) && callee.text === 'useAppState') ||
            (ts.isPropertyAccessExpression(callee) && callee.name.text === 'useAppState')
          );
        })();

      const isAliasRef = ts.isIdentifier(init) && aliases.has(init.text);

      const isInstanceFieldAccess =
        ts.isPropertyAccessExpression(init) &&
        INSTANCE_FIELDS.has(init.name.text) &&
        (() => {
          const base = unwrapExpression(init.expression);
          return (ts.isIdentifier(base) && aliases.has(base.text)) || base.kind === ts.SyntaxKind.ThisKeyword;
        })();

      if (ts.isIdentifier(decl.name)) {
        if ((isUseAppStateCall || isAliasRef || isInstanceFieldAccess) && !aliases.has(decl.name.text)) {
          aliases.add(decl.name.text);
          changed = true;
        }
      } else if (ts.isObjectBindingPattern(decl.name) && (isUseAppStateCall || isAliasRef)) {
        for (const el of decl.name.elements) {
          const propName = el.propertyName && ts.isIdentifier(el.propertyName)
            ? el.propertyName.text
            : ts.isIdentifier(el.name)
              ? el.name.text
              : '';
          if (INSTANCE_FIELDS.has(propName) && ts.isIdentifier(el.name) && !aliases.has(el.name.text)) {
            aliases.add(el.name.text);
            changed = true;
          }
        }
      }
    }
  }

  return aliases;
}

function collectWorkletCallbacks(sourceFile: ts.SourceFile): WorkletCallback[] {
  const callbacks: WorkletCallback[] = [];

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = unwrapExpression(node.expression);
      let trigger: string | null = null;

      if (ts.isIdentifier(callee) && WORKLET_HOOKS.has(callee.text)) {
        trigger = callee.text;
      } else if (ts.isPropertyAccessExpression(callee)) {
        const name = callee.name.text;
        if (WORKLET_HOOKS.has(name) || GESTURE_CALLBACKS.has(name)) {
          trigger = name;
        }
      }

      if (trigger) {
        for (const arg of node.arguments) {
          const fn = unwrapExpression(arg);
          if (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) {
            callbacks.push({ trigger, node: fn });
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return callbacks;
}

function findCapturedInstances(
  callbackNode: ts.Node,
  aliasNames: Set<string>,
  sourceFile: ts.SourceFile,
): Array<{ line: number; expression: string }> {
  const hits: Array<{ line: number; expression: string }> = [];

  const visit = (node: ts.Node): void => {
    // runOnJS(...)(...) 调度回 JS 线程执行，内部访问实例属于合法用法
    if (isRunOnJsCall(node)) return;

    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const target = unwrapExpression(node.expression);
      if (ts.isIdentifier(target) && aliasNames.has(target.text)) {
        hits.push({
          line: lineOf(sourceFile, node),
          expression: node.getText(sourceFile),
        });
        return;
      }
    } else if (ts.isCallExpression(node)) {
      const callee = unwrapExpression(node.expression);
      if (ts.isIdentifier(callee) && aliasNames.has(callee.text)) {
        hits.push({
          line: lineOf(sourceFile, node),
          expression: node.getText(sourceFile),
        });
        return;
      }
    }

    ts.forEachChild(node, visit);
  };

  ts.forEachChild(callbackNode, visit);
  return hits;
}

function findBannedListUsages(relPath: string, sourceFile: ts.SourceFile): AstOffense[] {
  const offenses: AstOffense[] = [];

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && node.importClause) {
      const { name, namedBindings } = node.importClause;
      if (name && BANNED_LIST_COMPONENTS.has(name.text)) {
        offenses.push({
          file: `src/${relPath}`,
          line: lineOf(sourceFile, name),
          detail: `导入了 ${name.text}`,
        });
      }
      if (namedBindings && ts.isNamedImports(namedBindings)) {
        for (const el of namedBindings.elements) {
          const importedName = el.propertyName ? el.propertyName.text : el.name.text;
          if (BANNED_LIST_COMPONENTS.has(importedName) || BANNED_LIST_COMPONENTS.has(el.name.text)) {
            offenses.push({
              file: `src/${relPath}`,
              line: lineOf(sourceFile, el),
              detail: `导入了 ${importedName}`,
            });
          }
        }
      }
    } else if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName;
      const tagName = ts.isIdentifier(tag)
        ? tag.text
        : ts.isPropertyAccessExpression(tag)
          ? tag.name.text
          : null;
      if (tagName && BANNED_LIST_COMPONENTS.has(tagName)) {
        offenses.push({
          file: `src/${relPath}`,
          line: lineOf(sourceFile, node),
          detail: `使用了 <${tag.getText(sourceFile)}>`,
        });
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return offenses;
}

describe('平板端防退化机械守卫', () => {
  it('守卫 1：线索卡缩略条与选卡列表禁止使用虚拟化卸载组件，且全量预下载授权完整', () => {
    const targets = [
      'screens/CardsScreen.tsx',
      'screens/CardStage.tsx',
      'screens/CardScene.tsx',
      'components/ClueAttachmentControl.tsx',
      'screens/LobbyScreen.tsx',
    ];
    const offenses: AstOffense[] = [];

    for (const rel of targets) {
      const full = path.join(RN_SRC_ROOT, rel);
      const sourceFile = parseSourceFile(full, fs.readFileSync(full, 'utf8'));
      offenses.push(...findBannedListUsages(rel, sourceFile));
    }

    expect(
      offenses.length === 0
        ? ''
        : [
            '线索卡列表引入了虚拟化卸载组件：',
            ...offenses.map((o) => `  ${o.file}:${o.line} ${o.detail}`),
            '历史原因（2026-11-29 / 2026-12-02）：63 卡剧本使用 FlatList 等虚拟化组件会在快速拖滑时卸载节点、触发重新解码闪白。',
            '改法：本地已缓存小图应使用 ScrollView 全量挂载，严禁换回 FlatList。',
          ].join('\n'),
    ).toBe('');

    const appState = readRel('data/appState.ts');
    const authIdx = appState.indexOf('authorizedReaderPaths(');
    expect(authIdx).toBeGreaterThan(-1);
    const authBlock = appState.slice(authIdx, authIdx + 1200);
    expect(authBlock).toContain('const opened = source;');
    expect(authBlock).toContain('/tablet/role/source/');
    expect(authBlock).toContain('/tablet/handbook/source/');
    expect(authBlock).toContain('/tablet/truth/source/');
    expect(authBlock).toContain('/tablet/cards/');
  });

  it('守卫 2：Reanimated worklet 与 Gesture 回调禁止直接捕获类实例属性', () => {
    const offenses: WorkletOffense[] = [];

    for (const full of walk(RN_SRC_ROOT, SOURCE_EXT)) {
      const rel = path.relative(RN_SRC_ROOT, full).split(path.sep).join('/');
      const raw = fs.readFileSync(full, 'utf8');
      const sourceFile = parseSourceFile(full, raw);
      const aliasNames = findAliasBindings(sourceFile);
      const callbacks = collectWorkletCallbacks(sourceFile);

      for (const cb of callbacks) {
        for (const hit of findCapturedInstances(cb.node, aliasNames, sourceFile)) {
          offenses.push({
            file: `src/${rel}`,
            line: hit.line,
            trigger: cb.trigger,
            expression: hit.expression,
          });
        }
      }
    }

    expect(
      offenses.length === 0
        ? ''
        : [
            'Reanimated worklet / Gesture 回调直接捕获了类实例：',
            ...offenses.map((o) => `  ${o.file}:${o.line} (${o.trigger}) 捕获了 ${o.expression}`),
            '历史原因（2026-11-29 第 6① 条）：UI 线程 worklet 捕获 app/readerCache 等类实例会触发 [Worklets] Cannot copy value of type AppState 报错或卡顿。',
            '改法：在组件渲染体内先解构出原始标量（如 const bookViewOpen = app.bookViewOpen）或 SharedValue，再传进 worklet。',
          ].join('\n'),
    ).toBe('');
  });

  it('守卫 3：RN 与 Flutter 原生画布禁止使用 opacity: 0 遮挡触摸', () => {
    const offenses: string[] = [];
    const zeroOpacity = /\bopacity\s*:\s*0(?:\.0+)?\b/;

    for (const full of walk(RN_SRC_ROOT, SOURCE_EXT)) {
      const rel = path.relative(RN_SRC_ROOT, full).split(path.sep).join('/');
      const raw = fs.readFileSync(full, 'utf8');
      const lines = raw.split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (!line.includes('<NativePencilCanvas')) return;
        const windowText = lines.slice(Math.max(0, idx - 6), Math.min(lines.length, idx + 8)).join('\n');
        if (zeroOpacity.test(windowText)) {
          offenses.push(`  src/${rel}:${idx + 1} NativePencilCanvas 附近存在 opacity: 0`);
        }
      });
    }

    for (const full of walk(FLUTTER_LIB_ROOT, new Set(['.dart']))) {
      const rel = path.relative(REPO_ROOT, full).split(path.sep).join('/');
      const raw = fs.readFileSync(full, 'utf8');
      const lines = raw.split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (!/(PencilKit|UiKitView|AndroidView|NativePencilCanvas)/.test(line)) return;
        const windowText = lines.slice(Math.max(0, idx - 6), Math.min(lines.length, idx + 6)).join('\n');
        if (/\bOpacity\s*\(\s*opacity\s*:\s*0(?:\.0+)?\b/.test(windowText)) {
          offenses.push(`  ${rel}:${idx + 1} 原生画布附近存在 Opacity(opacity: 0)`);
        }
      });
    }

    expect(
      offenses.length === 0
        ? ''
        : [
            '原生画布外层出现 opacity: 0 隐藏写法：',
            ...offenses,
            '历史原因：用 opacity: 0 隐藏原生画布视图仍会拦截触摸事件，导致页面滑不动或点不到。',
            '改法：需要隐藏时直接条件卸载或设为 pointerEvents="none"，严禁包 opacity: 0。',
          ].join('\n'),
    ).toBe('');
  });

  it('守卫 4：角色本翻页与跳页必须受 openedPages 上限约束，且手册与线索不设额外门槛', () => {
    const reader = readRel('screens/ReaderScreen.tsx');
    expect(reader).toContain('openedPages');
    expect(reader).toMatch(/target\s*>\s*openedPages/);
    expect(reader).toMatch(/p\s*>\s*openedPages/);

    const bookView = readRel('screens/BookView.tsx');
    expect(bookView).toContain('limitBookPage');
    expect(bookView).toContain('opened');

    const appState = readRel('data/appState.ts');
    const authIdx = appState.indexOf('authorizedReaderPaths(');
    const authBlock = appState.slice(authIdx, authIdx + 1200);
    expect(authBlock).not.toMatch(/handbook[\s\S]{0,120}openedPages/);
    expect(authBlock).not.toMatch(/cards[\s\S]{0,120}openedPages/);
  });

  it('守卫 5：线索网格必须使用缩略图分级入口且图片组件统一开启 memory-disk、transition={0} 与 recyclingKey', () => {
    const cardsScreen = readRel('screens/CardStage.tsx');
    expect(cardsScreen).toContain('cardThumbImageSource');
    const gridCellStart = cardsScreen.indexOf('const GridCardCell');
    expect(gridCellStart).toBeGreaterThan(-1);
    const gridCellEnd = cardsScreen.indexOf('const FlipFace', gridCellStart);
    const gridCellBlock = cardsScreen.slice(gridCellStart, gridCellEnd);
    expect(gridCellBlock).toContain('cachePolicy="memory-disk"');
    expect(gridCellBlock).toContain('transition={0}');
    expect(gridCellBlock).toContain('recyclingKey=');

    const nightFilter = readRel('components/NightFilterImage.tsx');
    expect(nightFilter).toContain('cachePolicy="memory-disk"');
    expect(nightFilter).toContain('transition={0}');
    expect(nightFilter).toContain('recyclingKey=');

    for (const thumbRel of [
      'components/ChatMessageBlocks.tsx',
      'components/ClueAttachmentControl.tsx',
      'components/ChatFanGalleryOverlay.tsx',
    ]) {
      const text = readRel(thumbRel);
      expect(text).toContain('cardThumbImageSource');
      expect(text).not.toContain('cardImageSource(');
    }
    expect(readRel('screens/ChatPort.tsx')).toContain('cardThumbImageSource');
    expect(readRel('screens/Shell.tsx')).not.toContain('cardImageSource(');

    for (const imgRel of ['v2/PickView.tsx', 'components/ReadingSheet.tsx']) {
      expect(readRel(imgRel)).toContain('cachePolicy="memory-disk"');
    }
  });
});
