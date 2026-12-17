// Shared Jest CI runner for tablet-rn.
// Validates committed generated design artifacts directly and fails hard if any are missing,
// while preserving per-project testPathIgnorePatterns in jest.config.js.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const TABLET_ROOT = path.resolve(__dirname, '..');
const REQUIRED_GENERATED_ARTIFACTS = [
  'src/theme/designKeyframes.generated.ts',
  'src/theme/designSpec.generated.ts',
  '__tests__/generated/motionCases.generated.ts',
];

for (const relPath of REQUIRED_GENERATED_ARTIFACTS) {
  const absPath = path.join(TABLET_ROOT, relPath);
  if (!fs.existsSync(absPath) || fs.statSync(absPath).size === 0) {
    console.error(
      `[tablet-rn] ERROR: Required generated artifact is missing or empty: ${relPath}`
    );
    process.exit(1);
  }
}

const rawArgs = process.argv.slice(2);
const forwarded = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs.slice();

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

  for (const arg of after) {
    if (arg.startsWith('-')) {
      remainingFlags.push(arg);
    } else {
      requestedPaths.push(arg);
    }
  }

  if (requestedPaths.length === 0) {
    console.error(
      '[tablet-rn] ERROR: --runTestsByPath was passed with no test paths; refusing to silently pass with 0 tests run.'
    );
    process.exit(1);
  }

  jestArgs.push(...before, '--runTestsByPath', ...remainingFlags, ...requestedPaths);
} else {
  jestArgs.push(...forwarded);
}

const jestBin = require.resolve('jest/bin/jest');
const result = spawnSync(process.execPath, [jestBin, ...jestArgs], {
  cwd: TABLET_ROOT,
  stdio: 'inherit',
});

if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
