// Shared Jest CI runner for tablet-rn.
// Skips the 3 untracked design-archive sync tests when docs/ui-redesign is absent,
// while preserving per-project testPathIgnorePatterns in jest.config.js.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const designRoot = require('./design-source.cjs');

const SYNC_TEST_RE = /(?:^|[\\/])(designKeyframesSync|designSpecSync|motionCasesSync)\.test\.ts$/;
const FULL_RUN_PATTERN = '^(?!.*(designKeyframesSync|designSpecSync|motionCasesSync)\\.test\\.ts$).+';

const rawArgs = process.argv.slice(2);
const forwarded = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs.slice();
const hasDesignArchive = fs.existsSync(designRoot);

const jestArgs = [];
if (!forwarded.includes('--ci')) {
  jestArgs.push('--ci');
}

const byPathIdx = forwarded.indexOf('--runTestsByPath');
if (byPathIdx !== -1) {
  const before = forwarded.slice(0, byPathIdx);
  const after = forwarded.slice(byPathIdx + 1);
  const remainingFlags = [];
  const requestedPaths = [];
  const keptPaths = [];
  const skippedPaths = [];

  for (const arg of after) {
    if (arg.startsWith('-')) {
      remainingFlags.push(arg);
    } else {
      requestedPaths.push(arg);
      if (!hasDesignArchive && SYNC_TEST_RE.test(arg)) {
        skippedPaths.push(arg);
      } else {
        keptPaths.push(arg);
      }
    }
  }

  if (requestedPaths.length === 0) {
    console.error(
      '[tablet-rn] ERROR: --runTestsByPath was passed with no test paths; refusing to silently pass with 0 tests run.'
    );
    process.exit(1);
  }

  if (skippedPaths.length > 0) {
    console.warn(
      `[tablet-rn] docs/ui-redesign absent; skipping design-archive sync test(s): ${skippedPaths.join(', ')}`
    );
  }

  if (keptPaths.length === 0) {
    console.error(
      '[tablet-rn] ERROR: All requested test path(s) require docs/ui-redesign which is absent; refusing to silently exit 0 with 0 tests run.'
    );
    process.exit(1);
  }

  jestArgs.push(...before, '--runTestsByPath', ...remainingFlags, ...keptPaths);
} else if (!hasDesignArchive) {
  console.warn(
    '[tablet-rn] docs/ui-redesign absent; excluding designKeyframesSync, designSpecSync, and motionCasesSync.'
  );
  jestArgs.push(...forwarded, FULL_RUN_PATTERN);
} else {
  jestArgs.push(...forwarded);
}

const jestBin = require.resolve('jest/bin/jest');
const result = spawnSync(process.execPath, [jestBin, ...jestArgs], {
  cwd: path.resolve(__dirname, '..'),
  stdio: 'inherit',
});

if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
