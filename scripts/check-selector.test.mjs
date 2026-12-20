import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolveScope } from './resolve-ci-scope.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..')
const checkPs1Path = path.join(repoRoot, 'scripts', 'check.ps1')
const reviewBranchPs1Path = path.join(repoRoot, 'scripts', 'review-branch.ps1')
const resolveScopePath = path.join(repoRoot, 'scripts', 'resolve-ci-scope.mjs')
const fullCheckYmlPath = path.join(repoRoot, '.github', 'workflows', 'full-check.yml')
const runJestCiPath = path.join(repoRoot, 'apps', 'tablet-rn', 'scripts', 'run-jest-ci.cjs')

function hasPwsh() {
  const probe = spawnSync('pwsh', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.ToString()'], {
    encoding: 'utf8',
  })
  return !probe.error && probe.status === 0
}

test('scripts/check.ps1 contract: CSS scope and zero-match full-suite fallback for frontend and dotnet', () => {
  const script = fs.readFileSync(checkPs1Path, 'utf8')

  // 1. Frontend scope tracks .css files and sets FullSuite on unmatched sources or style changes
  assert.match(script, /\$styles\s*=\s*@\(\$paths\s*\|\s*Where-Object\s*\{\s*\$_\s*-match\s*'\\\.css\$'\s*\}\)/)
  assert.match(script, /\$fullSuite\s*=\s*\(\$missing\.Count\s*-gt\s*0\)\s*-or\s*\(\$styles\.Count\s*-gt\s*0\)/)
  assert.match(script, /if\s*\(\$scope\.FullSuite\)\s*\{[\s\S]*?pnpm run test:ci[\s\S]*?pnpm run test/)

  // 2. Backend (.NET) falls back to full suite on zero-match sources and core projection/state directories
  assert.match(script, /src\/LocalDm\\\.Core\/\(Game\|Domain\|Tablet\|Hosting\)\//)
  assert.match(script, /Test-SourceHasRelatedTests\s+\$srcFile\s+\$searchDirs/)
  assert.match(script, /\$unmatchedDotnetSources\s*\+=\s*\$srcFile/)
})

test('scripts/check.ps1 contract: tablet-rn ESLint in incremental and -Full modes, and $allStaged selector check', () => {
  const script = fs.readFileSync(checkPs1Path, 'utf8')

  // 1. Selector contract check uses $allStaged so -Frontend runs do not strip scripts/ paths
  assert.match(
    script,
    /if\s*\(!\$Plan\s*-and\s*\(\$allStaged\s*-match\s*'\^\(scripts\/\(check\\\.ps1\|check-selector\\\.test\\\.mjs\|resolve-ci-scope\\\.mjs\)\|apps\/tablet-rn\/scripts\/run-jest-ci\\\.cjs\)\$'\)\)/,
  )

  // 2. Incremental mode runs pnpm run lint for both pc-ui and tablet-rn without a pc-ui-only guard
  assert.match(
    script,
    /if\s*\(\$scope\.Typecheck\s*-or\s*\$Frontend\)\s*\{\s*pnpm run typecheck\s*Test-Step\s*"\$app typecheck"\s*pnpm run lint\s*Test-Step\s*"\$app lint"\s*\}/,
  )
  assert.doesNotMatch(script, /if\s*\(\$app\s*-eq\s*'pc-ui'\)\s*\{\s*(?:npm|pnpm) run lint/)

  // 3. -Full mode runs tablet-rn pnpm run lint between pnpm run typecheck and pnpm run test:ci
  assert.match(
    script,
    /pnpm run typecheck[\s\S]*?Test-Step 'tablet-rn 类型检查'[\s\S]*?pnpm run lint[\s\S]*?Test-Step 'tablet-rn lint'[\s\S]*?pnpm run test:ci[\s\S]*?Test-Step 'tablet-rn jest'/,
  )

  // 4. -Full mode hard-fails if scripts/invariants/mutate.py is missing and never excludes anti-leak tests
  assert.match(script, /scripts\/invariants\/mutate\.py/)
  assert.match(script, /if\s*\(-not\s*\(Test-Path\s+-LiteralPath\s+\$mutateScript/)
  assert.doesNotMatch(script, /Public_readiness_view_hides_secret_phrases_from_expected_file/)
  assert.doesNotMatch(script, /docs\\ui-redesign/)
})

test('C# external-package tests use explicit Assert.Skip instead of silent early return', () => {
  const deterministic = fs.readFileSync(
    path.join(repoRoot, 'tests', 'LocalDm.Tests', 'DeterministicOrchestrationTests.cs'),
    'utf8',
  )
  const rehearsal = fs.readFileSync(
    path.join(repoRoot, 'tests', 'LocalDm.Tests', 'VerticalSliceRehearsalTests.cs'),
    'utf8',
  )

  assert.match(deterministic, /if\s*\(!File\.Exists\(pkgPath\)\)\s*\{\s*Assert\.Skip\(/)
  assert.doesNotMatch(deterministic, /if\s*\(!File\.Exists\(pkgPath\)\)\s*\{\s*return;\s*\}/)

  assert.match(rehearsal, /if\s*\(!File\.Exists\(realPkgPath\)\)\s*\{\s*Assert\.Skip\(/)
  assert.doesNotMatch(rehearsal, /if\s*\(!File\.Exists\(realPkgPath\)\)\s*\{[\s\S]*?return;\s*\}/)
})

test('run-jest-ci.cjs refuses silent-green exit 0 when --runTestsByPath has 0 runnable tests and has no docs/ui-redesign exclusion', () => {
  const runnerSrc = fs.readFileSync(runJestCiPath, 'utf8')
  assert.doesNotMatch(runnerSrc, /docs\/ui-redesign/, 'retired docs/ui-redesign exclusion backdoor must be removed')
  assert.match(runnerSrc, /designKeyframes\.generated\.ts/)
  assert.match(runnerSrc, /designSpec\.generated\.ts/)
  assert.match(runnerSrc, /motionCases\.generated\.ts/)

  const emptyPaths = spawnSync(process.execPath, [runJestCiPath, '--runTestsByPath'], {
    cwd: path.join(repoRoot, 'apps', 'tablet-rn'),
    encoding: 'utf8',
  })
  assert.notEqual(emptyPaths.status, 0, 'empty --runTestsByPath must fail loudly')
  assert.match(emptyPaths.stderr, /no test paths/i)
})

test('pwsh live -Plan verification: zero-match and CSS changes trigger full-suite fallback', t => {
  if (!hasPwsh()) {
    t.skip('pwsh is not installed in this environment')
    return
  }

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'localdm-check-selector-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))

  const write = (rel, content) => {
    const full = path.join(root, rel)
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, content, 'utf8')
  }

  // Copy check.ps1, resolve-ci-scope.mjs, and minimal workspace-env.ps1 stub
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true })
  fs.copyFileSync(checkPs1Path, path.join(root, 'scripts', 'check.ps1'))
  fs.copyFileSync(resolveScopePath, path.join(root, 'scripts', 'resolve-ci-scope.mjs'))
  write('scripts/workspace-env.ps1', '# stub for isolated selector test\n')

  // Minimal fixture tree mirroring pc-ui, tablet-rn, shared apps/ files, manifests, src/LocalDm.Core, and tests
  write('package.json', '{"name":"fixture-root","private":true}\n')
  write('pnpm-lock.yaml', 'lockfileVersion: 9.0\n')
  write('pnpm-workspace.yaml', 'packages:\n  - apps/*\n')
  write('apps/hostModelName.ts', 'export const hostModelName = "fixture"\n')
  write('apps/pc-ui/package.json', '{"name":"pc-ui","scripts":{"test":"vitest"}}\n')
  write('apps/tablet-rn/package.json', '{"name":"tablet-rn","scripts":{"test":"jest"}}\n')
  write('apps/pc-ui/src/orphan.ts', 'export const orphan = 1\n')
  write('apps/pc-ui/src/covered.ts', 'export const covered = 1\n')
  write('apps/pc-ui/src/covered.test.ts', "import { covered } from './covered'\nconsole.log(covered)\n")
  write('apps/pc-ui/src/styles/theme.css', ':root { --x: 1; }\n')
  write('apps/tablet-rn/src/unmatchedUtil.ts', 'export const u = 1\n')
  write('apps/tablet-rn/__tests__/other.test.ts', 'test("noop", () => {})\n')
  write('src/LocalDm.Core/Misc/OrphanService.cs', 'public sealed class OrphanService {}\n')
  write('src/LocalDm.Core/Game/PublicSessionProjector.cs', 'public sealed class PublicSessionProjector {}\n')
  write('tests/LocalDm.Core.Tests/ProjectorTests.cs', 'public class ProjectorTests { PublicSessionProjector? p; }\n')
  write('tests/LocalDm.Tests/UnitPlaceholderTests.cs', 'public class UnitPlaceholderTests {}\n')
  write('tests/LocalDm.UiTests/UiPlaceholderTests.cs', 'public class UiPlaceholderTests {}\n')

  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (/^GIT_/i.test(key)) delete env[key]
  }
  const git = (...args) => {
    const res = spawnSync('git', args, { cwd: root, encoding: 'utf8', env })
    assert.equal(res.status, 0, `git ${args.join(' ')} failed: ${res.stderr}`)
    return res.stdout.trim()
  }

  git('init', '-q')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.invalid')
  git('config', 'commit.gpgsign', 'false')
  git('add', '.')
  git('commit', '-qm', 'base')

  const plan = (...extraArgs) => {
    const res = spawnSync('pwsh', ['-NoProfile', '-File', 'scripts/check.ps1', '-Plan', ...extraArgs], {
      cwd: root,
      encoding: 'utf8',
      env,
    })
    assert.equal(res.status, 0, `check.ps1 -Plan ${extraArgs.join(' ')} failed: ${res.stderr}\n${res.stdout}`)
    return JSON.parse(res.stdout)
  }

  // Case 1: Unmatched pc-ui source -> pc.FullSuite = true
  write('apps/pc-ui/src/orphan.ts', 'export const orphan = 2\n')
  let p = plan()
  assert.equal(p.pc.FullSuite, true)
  assert.ok(p.pc.Unmatched.includes('src/orphan.ts'))
  git('checkout', '--', '.')

  // Case 2: pc-ui CSS file -> pc.FullSuite = true and Styles includes the CSS file
  write('apps/pc-ui/src/styles/theme.css', ':root { --x: 2; }\n')
  p = plan()
  assert.equal(p.pc.FullSuite, true)
  assert.ok(p.pc.Styles.includes('src/styles/theme.css'))
  git('checkout', '--', '.')

  // Case 3: Matched pc-ui source -> pc.FullSuite = false, targeted test selected
  write('apps/pc-ui/src/covered.ts', 'export const covered = 2\n')
  p = plan()
  assert.equal(p.pc.FullSuite, false)
  assert.ok(p.pc.Tests.includes('src/covered.test.ts'))
  git('checkout', '--', '.')

  // Case 4: Unmatched tablet-rn source -> rn.FullSuite = true
  write('apps/tablet-rn/src/unmatchedUtil.ts', 'export const u = 2\n')
  p = plan()
  assert.equal(p.rn.FullSuite, true)
  assert.ok(p.rn.Unmatched.includes('src/unmatchedUtil.ts'))
  git('checkout', '--', '.')

  // Case 5: Unmatched src/LocalDm.Core source -> dotnetCoreFull & dotnetUnitFull = true
  write('src/LocalDm.Core/Misc/OrphanService.cs', 'public sealed class OrphanService { public int X => 1; }\n')
  p = plan()
  assert.equal(p.dotnetCoreFull, true)
  assert.equal(p.dotnetUnitFull, true)
  assert.ok(p.dotnetUnmatched.includes('src/LocalDm.Core/Misc/OrphanService.cs'))
  git('checkout', '--', '.')

  // Case 6: Core projection directory (PublicSessionProjector.cs) -> dotnetCoreFull = true
  write('src/LocalDm.Core/Game/PublicSessionProjector.cs', 'public sealed class PublicSessionProjector { public int Y => 1; }\n')
  p = plan()
  assert.equal(p.dotnetCoreFull, true)
  git('checkout', '--', '.')

  // Case 7: Shared top-level frontend module (apps/hostModelName.ts) -> pc & rn FullSuite + Typecheck, even with -Frontend
  write('apps/hostModelName.ts', 'export const hostModelName = "updated"\n')
  p = plan()
  assert.equal(p.pc.FullSuite, true)
  assert.equal(p.pc.Typecheck, true)
  assert.equal(p.rn.FullSuite, true)
  assert.equal(p.rn.Typecheck, true)
  p = plan('-Frontend', 'pc-ui')
  assert.equal(p.pc.FullSuite, true)
  assert.equal(p.pc.Typecheck, true)
  assert.equal(p.rn.FullSuite, false)
  p = plan('-Frontend', 'tablet-rn')
  assert.equal(p.rn.FullSuite, true)
  assert.equal(p.rn.Typecheck, true)
  assert.equal(p.pc.FullSuite, false)
  git('checkout', '--', '.')

  // Case 8: Root workspace manifests (pnpm-lock.yaml, pnpm-workspace.yaml, root package.json) -> not stripped by -Frontend
  for (const [rel, next] of [
    ['pnpm-lock.yaml', 'lockfileVersion: 9.1\n'],
    ['pnpm-workspace.yaml', 'packages:\n  - apps/*\n  # updated\n'],
    ['package.json', '{"name":"fixture-root","private":true,"scripts":{"noop":"true"}}\n'],
  ]) {
    write(rel, next)
    p = plan('-Frontend', 'pc-ui')
    assert.equal(p.pc.FullSuite, true, `${rel} must trigger pc-ui FullSuite under -Frontend pc-ui`)
    assert.equal(p.pc.Typecheck, true, `${rel} must trigger pc-ui Typecheck under -Frontend pc-ui`)
    p = plan('-Frontend', 'tablet-rn')
    assert.equal(p.rn.FullSuite, true, `${rel} must trigger tablet-rn FullSuite under -Frontend tablet-rn`)
    assert.equal(p.rn.Typecheck, true, `${rel} must trigger tablet-rn Typecheck under -Frontend tablet-rn`)
    git('checkout', '--', '.')
  }

  // Case 9: App-level manifests (apps/pc-ui/package.json and apps/tablet-rn/package.json) -> FullSuite + Typecheck
  write('apps/pc-ui/package.json', '{"name":"pc-ui","scripts":{"test":"vitest","lint":"eslint ."}}\n')
  p = plan()
  assert.equal(p.pc.FullSuite, true)
  assert.equal(p.pc.Typecheck, true)
  assert.equal(p.rn.FullSuite, false)
  git('checkout', '--', '.')

  write('apps/tablet-rn/package.json', '{"name":"tablet-rn","scripts":{"test":"jest","lint":"eslint ."}}\n')
  p = plan()
  assert.equal(p.rn.FullSuite, true)
  assert.equal(p.rn.Typecheck, true)
  assert.equal(p.pc.FullSuite, false)
  git('checkout', '--', '.')
})

test('resolve-ci-scope.mjs: shared apps/ modules, workspace/app manifests, script tests, and event full-runs', t => {
  // 1. Shared top-level apps/*.ts(x) triggers pc, rn, dotnet_ui and full-suite fan-out for both frontends
  for (const sharedPath of ['apps/hostModelName.ts', 'apps/sharedFormat.tsx']) {
    const res = resolveScope([sharedPath])
    assert.equal(res.jobs.pc, true, `${sharedPath} must trigger pc`)
    assert.equal(res.jobs.rn, true, `${sharedPath} must trigger rn`)
    assert.equal(res.jobs.dotnet_ui, true, `${sharedPath} must trigger dotnet_ui`)
    assert.equal(res.frontend['pc-ui'].forceFullSuite, true)
    assert.equal(res.frontend['pc-ui'].forceTypecheck, true)
    assert.equal(res.frontend['tablet-rn'].forceFullSuite, true)
    assert.equal(res.frontend['tablet-rn'].forceTypecheck, true)
  }

  // 2. Root workspace manifests trigger pc and rn + full-suite fan-out for both frontends
  for (const manifest of ['pnpm-lock.yaml', 'pnpm-workspace.yaml', 'package.json']) {
    const res = resolveScope([manifest])
    assert.equal(res.jobs.pc, true, `${manifest} must trigger pc`)
    assert.equal(res.jobs.rn, true, `${manifest} must trigger rn`)
    assert.equal(res.frontend['pc-ui'].forceFullSuite, true)
    assert.equal(res.frontend['pc-ui'].forceTypecheck, true)
    assert.equal(res.frontend['tablet-rn'].forceFullSuite, true)
    assert.equal(res.frontend['tablet-rn'].forceTypecheck, true)
  }

  // 3. App-level package.json sets FullSuite + Typecheck for that app only
  const pcPkg = resolveScope(['apps/pc-ui/package.json'])
  assert.equal(pcPkg.jobs.pc, true)
  assert.equal(pcPkg.jobs.rn, false)
  assert.equal(pcPkg.frontend['pc-ui'].forceFullSuite, true)
  assert.equal(pcPkg.frontend['pc-ui'].forceTypecheck, true)
  assert.equal(pcPkg.frontend['tablet-rn'].forceFullSuite, false)

  const rnPkg = resolveScope(['apps/tablet-rn/package.json'])
  assert.equal(rnPkg.jobs.rn, true)
  assert.equal(rnPkg.jobs.pc, false)
  assert.equal(rnPkg.frontend['tablet-rn'].forceFullSuite, true)
  assert.equal(rnPkg.frontend['tablet-rn'].forceTypecheck, true)
  assert.equal(rnPkg.frontend['pc-ui'].forceFullSuite, false)

  // 4. Isolated app source edit preserves targeted selection (forceFullSuite stays false)
  const isolatedPc = resolveScope(['apps/pc-ui/src/covered.ts'])
  assert.equal(isolatedPc.jobs.pc, true)
  assert.equal(isolatedPc.jobs.rn, false)
  assert.equal(isolatedPc.frontend['pc-ui'].forceFullSuite, false)
  assert.equal(isolatedPc.frontend['pc-ui'].forceTypecheck, false)

  // 5. Script test targets trigger pc / rn jobs
  for (const scriptPath of [
    'scripts/validate-tablet-ipa.py',
    'scripts/test_validate_tablet_ipa.py',
    'scripts/build-blind-review-bundle.mjs',
    'scripts/build-blind-review-bundle.test.mjs',
    'scripts/resolve-ci-scope.mjs',
    'scripts/check-e2e-antigaming.mjs',
    'scripts/check-e2e-antigaming.test.mjs',
  ]) {
    const res = resolveScope([scriptPath])
    assert.equal(res.jobs.pc, true, `${scriptPath} must trigger pc`)
  }
  for (const rnTriggerPath of [
    '.github/workflows/full-check.yml',
    'scripts/check-e2e-antigaming.mjs',
    'scripts/check-e2e-antigaming.test.mjs',
    'scripts/validate-device-acceptance.mjs',
    'scripts/validate-device-acceptance.test.mjs',
  ]) {
    const res = resolveScope([rnTriggerPath])
    assert.equal(res.jobs.rn, true, `${rnTriggerPath} must trigger rn`)
  }

  // 6. workflow_dispatch, schedule, and push to main preserve full-run behavior
  for (const eventName of ['workflow_dispatch', 'schedule']) {
    const res = resolveScope([], { eventName })
    for (const [k, v] of Object.entries(res.jobs)) {
      assert.equal(v, true, `${eventName} must enable ${k}`)
    }
  }
  const mainPush = resolveScope(['README.md'], { eventName: 'push', ref: 'refs/heads/main' })
  assert.equal(mainPush.jobs.tla, true)
  assert.equal(mainPush.jobs.tla_broken, true)

  // 7. CLI mode writes GITHUB_OUTPUT and outputs JSON
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'localdm-scope-cli-'))
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }))
  const changedFile = path.join(tmpDir, 'changed.txt')
  const ghOut = path.join(tmpDir, 'github_output.txt')
  fs.writeFileSync(changedFile, 'apps/hostModelName.ts\n', 'utf8')
  const cli = spawnSync(
    process.execPath,
    [resolveScopePath, '--from-file', changedFile, '--github-output', ghOut],
    { encoding: 'utf8' },
  )
  assert.equal(cli.status, 0, cli.stderr)
  const out = fs.readFileSync(ghOut, 'utf8')
  assert.match(out, /^pc=true$/m)
  assert.match(out, /^rn=true$/m)
  assert.match(out, /^dotnet_ui=true$/m)
})

test('CI workflow, scripts/check.ps1, and scripts/review-branch.ps1 wire shared scope resolver and both script test suites', () => {
  const workflow = fs.readFileSync(fullCheckYmlPath, 'utf8')
  const checkPs1Bytes = fs.readFileSync(checkPs1Path)
  const checkPs1 = checkPs1Bytes.toString('utf8')
  const reviewBranchPs1 = fs.readFileSync(reviewBranchPs1Path, 'utf8')

  // Windows PowerShell 5.1 needs UTF-8 BOM to parse Chinese string literals in check.ps1
  assert.equal(checkPs1Bytes[0], 0xef, 'scripts/check.ps1 must start with UTF-8 BOM')
  assert.equal(checkPs1Bytes[1], 0xbb, 'scripts/check.ps1 must start with UTF-8 BOM')
  assert.equal(checkPs1Bytes[2], 0xbf, 'scripts/check.ps1 must start with UTF-8 BOM')

  assert.match(workflow, /node scripts\/resolve-ci-scope\.mjs/)
  assert.match(workflow, /python3 -m unittest scripts\/test_validate_tablet_ipa\.py -v/)
  assert.match(workflow, /scripts\/build-blind-review-bundle\.test\.mjs/)

  assert.match(checkPs1, /scripts\/resolve-ci-scope\.mjs/)
  assert.match(checkPs1, /Resolve-PythonCommand/)
  assert.match(checkPs1, /Get-Command python3, python -All -ErrorAction SilentlyContinue/)
  assert.match(checkPs1, /& \$candidate\.Source --version \*>\$null/)
  assert.match(checkPs1, /\$global:LASTEXITCODE = 0\s+return \$null/)
  assert.match(checkPs1, /scripts\/build-blind-review-bundle\.test\.mjs/)
  assert.match(checkPs1, /scripts\/test_validate_tablet_ipa\.py/)

  // review-branch.ps1 must copy resolve-ci-scope.mjs alongside check.ps1 into the isolated worktree
  assert.match(
    reviewBranchPs1,
    /Copy-Item\s+\(Join-Path\s+\$repoRoot\s+'scripts\/check\.ps1'\)\s+\(Join-Path\s+\$worktree\s+'scripts\/check\.ps1'\)\s+-Force/,
  )
  assert.match(
    reviewBranchPs1,
    /Copy-Item\s+\(Join-Path\s+\$repoRoot\s+'scripts\/resolve-ci-scope\.mjs'\)\s+\(Join-Path\s+\$worktree\s+'scripts\/resolve-ci-scope\.mjs'\)\s+-Force/,
  )
})

test('scripts/check.ps1 -Quick branch wires check-app-source.mjs and -Full uses pnpm', () => {
  const checkPs1 = fs.readFileSync(checkPs1Path, 'utf8')
  const checkAppSource = fs.readFileSync(path.join(repoRoot, 'scripts', 'check-app-source.mjs'), 'utf8')

  // -Quick must run check-app-source.mjs when staged files touch apps/, scripts/, CLAUDE.md, docs/, etc.
  assert.match(
    checkPs1,
    /if\s*\(\$Quick\)\s*\{[\s\S]*?node scripts\/check-app-source\.mjs[\s\S]*?Test-Step 'app 源码与文档机械规则'[\s\S]*?git diff --cached --check/,
  )
  // -Full pc-ui checks must use pnpm, not legacy npm
  assert.doesNotMatch(checkPs1, /\bnpm run (?:tokens:check|check)\b/)
  assert.match(checkPs1, /pnpm run tokens:check/)
  assert.match(checkPs1, /pnpm run check/)

  // check-app-source.mjs must guard active docs against stale npm --prefix apps/ commands
  assert.match(checkAppSource, /npm\\s\+--prefix\\s\+apps/)
})
