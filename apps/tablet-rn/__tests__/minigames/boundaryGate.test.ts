import fs from 'node:fs';
import path from 'node:path';

const TABLET_ROOT = path.resolve(__dirname, '../..');
const MINIGAMES_ROOT = path.join(TABLET_ROOT, 'src/features/minigames');

interface BoundaryViolation {
  file: string;
  rule: string;
  detail: string;
}

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listTsFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function extractImportSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  const staticRe = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  const requireRe = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = staticRe.exec(source)) !== null) {
    if (m[1]) specifiers.push(m[1]);
  }
  while ((m = requireRe.exec(source)) !== null) {
    if (m[1]) specifiers.push(m[1]);
  }
  return specifiers;
}

export function validateMinigameSource(relativePath: string, source: string): BoundaryViolation[] {
  const rel = relativePath.replace(/\\/g, '/');
  const violations: BoundaryViolation[] = [];
  const imports = extractImportSpecifiers(source);

  // 1. 零外链 URL 扫描（严禁 http:// 或 https://）
  if (/https?:\/\//i.test(source)) {
    violations.push({
      file: rel,
      rule: 'no-external-url',
      detail: '发现禁止的外网 URL（http:// 或 https://）',
    });
  }

  // 2. games/*/core/** 严禁导入 React / RN / Expo / host/* / 主应用模块
  if (/^games\/[^/]+\/core\//.test(rel)) {
    for (const spec of imports) {
      if (
        spec === 'react' ||
        spec === 'react-native' ||
        spec.startsWith('react-native-') ||
        spec === 'expo' ||
        spec.startsWith('expo-') ||
        spec.startsWith('@expo/') ||
        spec.startsWith('@/data') ||
        /(?:^|\/)data\/(appState|AppStateContext|api|liveEvents)(?:$|\/)/.test(spec) ||
        (spec.includes('/data/') && !spec.startsWith('../data/')) ||
        spec.includes('/screens/') ||
        /(?:^|\/)host(?:$|\/)/.test(spec) ||
        spec.startsWith('../../../..')
      ) {
        violations.push({
          file: rel,
          rule: 'core-pure-ts',
          detail: `core/ 禁止导入 ${spec}`,
        });
      }
    }
  }

  // 3. games/、lobby/、shared/ 严禁导入主应用状态/API/SSE/屏幕，也禁止直接导入 host/bridge
  if (/^(games|lobby|shared)\//.test(rel)) {
    for (const spec of imports) {
      if (
        /(?:^|\/)data\/(appState|AppStateContext|api|liveEvents)(?:$|\/)/.test(spec) ||
        /(?:^|\/)screens\//.test(spec) ||
        /(?:^|\/)host\/bridge(?:$|[./])/.test(spec)
      ) {
        violations.push({
          file: rel,
          rule: 'ui-no-main-app-store',
          detail: `games/lobby/shared 禁止导入主应用模块或 host/bridge：${spec}`,
        });
      }
    }
  }

  // 4. 仅 host/bridge.ts 允许读取 AppStateContext，且禁止调用主应用写操作方法
  if (rel !== 'host/bridge.ts') {
    for (const spec of imports) {
      if (/(?:^|\/)data\/(appState|AppStateContext|api|liveEvents)(?:$|\/)/.test(spec)) {
        violations.push({
          file: rel,
          rule: 'only-bridge-reads-app-state',
          detail: `仅 host/bridge.ts 允许读取主应用状态，发现违规导入 ${spec}`,
        });
      }
    }
  } else {
    const forbiddenWriteCall =
      /\bapp\.(disconnect|claim|say|whisper|adminAction|setOnline|enterRolePick|notify|loadLocalPrefs|stopSpeaking|restartReaderDownload)\s*\(/;
    const m = forbiddenWriteCall.exec(source);
    if (m) {
      violations.push({
        file: rel,
        rule: 'bridge-read-only',
        detail: `host/bridge.ts 禁止调用主应用写方法 ${m[0]}`,
      });
    }
  }

  return violations;
}

describe('minigames boundary & isolation gate', () => {
  it('all files under src/features/minigames pass strict isolation and zero-URL checks', () => {
    const files = listTsFiles(MINIGAMES_ROOT);
    expect(files.length).toBeGreaterThanOrEqual(10);

    const allViolations: BoundaryViolation[] = [];
    for (const file of files) {
      const rel = path.relative(MINIGAMES_ROOT, file).replace(/\\/g, '/');
      const source = fs.readFileSync(file, 'utf8');
      allViolations.push(...validateMinigameSource(rel, source));
    }

    expect(allViolations).toEqual([]);
  });

  it('adds zero new runtime npm dependencies and forbids WebView/Skia usage in minigames', () => {
    const pkgPath = path.join(TABLET_ROOT, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
      dependencies: Record<string, string>;
    };
    const depNames = Object.keys(pkg.dependencies);
    expect(depNames).not.toContain('react-native-webview');
    expect(depNames).not.toContain('sudoku-gen');

    const files = listTsFiles(MINIGAMES_ROOT);
    for (const file of files) {
      const source = fs.readFileSync(file, 'utf8');
      expect(source).not.toMatch(/@shopify\/react-native-skia|react-native-webview|expo-audio/);
    }
  });

  describe('counter-example tests (反证测试：违规导入与外链必须被拦截)', () => {
    it('rejects core/ importing react or react-native or expo', () => {
      const v1 = validateMinigameSource(
        'games/minesweeper/core/board.ts',
        "import React from 'react';\nexport const x = 1;",
      );
      expect(v1.map((v) => v.rule)).toContain('core-pure-ts');

      const v2 = validateMinigameSource(
        'games/minesweeper/core/board.ts',
        "import * as Haptics from 'expo-haptics';\nexport const x = 1;",
      );
      expect(v2.map((v) => v.rule)).toContain('core-pure-ts');
    });

    it('rejects games/lobby/shared importing main app store or screens', () => {
      const v1 = validateMinigameSource(
        'games/_devDummy/DevDummyGame.tsx',
        "import { useAppState } from '../../../data/AppStateContext';",
      );
      expect(v1.map((v) => v.rule)).toContain('ui-no-main-app-store');

      const v2 = validateMinigameSource(
        'lobby/MiniGameLobby.tsx',
        "import { Shell } from '../../../screens/Shell';",
      );
      expect(v2.map((v) => v.rule)).toContain('ui-no-main-app-store');
    });

    it('rejects external URLs in minigame source files', () => {
      const v = validateMinigameSource(
        'lobby/ThirdPartyNoticesModal.tsx',
        "const link = 'https://example.com/license';",
      );
      expect(v.map((x) => x.rule)).toContain('no-external-url');
    });

    it('rejects bridge calling main app write methods', () => {
      const v = validateMinigameSource(
        'host/bridge.ts',
        'function bad(app: any) { app.disconnect(); }',
      );
      expect(v.map((x) => x.rule)).toContain('bridge-read-only');
    });

    it('rejects core/ importing host/* modules', () => {
      const v1 = validateMinigameSource(
        'games/minesweeper/core/board.ts',
        "import { minigameStorage } from '../../../host/storage';",
      );
      expect(v1.map((x) => x.rule)).toContain('core-pure-ts');

      const v2 = validateMinigameSource(
        'games/minesweeper/core/board.ts',
        "import { MinigameTimer } from '../../host/timer';",
      );
      expect(v2.map((x) => x.rule)).toContain('core-pure-ts');
    });

    it('rejects games/lobby/shared importing host/bridge directly', () => {
      const v1 = validateMinigameSource(
        'games/_devDummy/DevDummyGame.tsx',
        "import { useMinigameBridge } from '../../host/bridge';",
      );
      expect(v1.map((x) => x.rule)).toContain('ui-no-main-app-store');

      const v2 = validateMinigameSource(
        'lobby/MiniGameLobby.tsx',
        "import { useMinigameBridge } from '../host/bridge';",
      );
      expect(v2.map((x) => x.rule)).toContain('ui-no-main-app-store');

      const v3 = validateMinigameSource(
        'shared/GameShellHeader.tsx',
        "import { resolveMinigameRoomId } from '../host/bridge';",
      );
      expect(v3.map((x) => x.rule)).toContain('ui-no-main-app-store');
    });
  });
});
