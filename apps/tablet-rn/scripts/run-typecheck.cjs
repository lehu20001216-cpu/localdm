// Shared TypeScript typecheck runner for tablet-rn.
// Resolves typescript/bin/tsc cleanly whether hoisted to the workspace root
// node_modules or installed locally under apps/tablet-rn/node_modules.
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const TABLET_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(TABLET_ROOT, '..', '..');

const rawArgs = process.argv.slice(2);
const forwarded = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs.slice();
const tscArgs = forwarded.includes('--noEmit') ? forwarded : ['--noEmit', ...forwarded];

let tscBin;
try {
  tscBin = require.resolve('typescript/bin/tsc', { paths: [TABLET_ROOT, REPO_ROOT] });
} catch (err) {
  console.error(
    '[tablet-rn] ERROR: Unable to resolve typescript/bin/tsc in apps/tablet-rn or workspace root.'
  );
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}

const result = spawnSync(process.execPath, [tscBin, ...tscArgs], {
  cwd: TABLET_ROOT,
  stdio: 'inherit',
});

if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
