param(
    [switch]$StagedOnly,
    [switch]$Quick,
    [switch]$Full,
    [switch]$Plan,
    [switch]$Branch,
    [ValidateSet('pc-ui', 'tablet-rn', 'dotnet')][string]$Frontend,
    [switch]$ForceCheck,
    [switch]$ExcludeHeavy,
    [string]$Since  # 复审：只按 <Since>..HEAD 改到的文件定向检查，规则同提交前检查
)
if ($Branch) {
    if ($Since) { throw '请选择 -Branch 或 -Since' }
    # 本地 main 常领先 origin/main 几十个提交，只认 origin 会把早已合入的改动全算进来。两个都给，取最近的共同祖先。
    $bases = @('main', 'origin/main' | Where-Object { git rev-parse --verify -q $_ 2>$null })
    if (!$bases.Count) { throw '缺少 main 基线，请用 -Since 指定基线' }
    $Since = git merge-base HEAD @bases
    if ($LASTEXITCODE -ne 0) { throw '找不到分支共同基线' }
    if ($Since -eq (git rev-parse HEAD)) { $Since = 'HEAD^' }
}
if ($Full -and ($StagedOnly -or $Since -or $Quick -or $Frontend)) { throw '-Full 不能与局部范围一起使用' }
if ($Since -and ($StagedOnly -or $Quick)) { throw '请选择 -Since 或 -StagedOnly' }
$working = -not ($Full -or $Since -or $StagedOnly -or $Quick)
$incremental = -not $Full

$ErrorActionPreference = "Stop"
$env:NO_COLOR = '1'  # 输出给人和 agent 读，不要 ANSI 颜色码
$repoRoot = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'workspace-env.ps1')
$failures = [System.Collections.Generic.List[string]]::new()

# 全量检查跑完所有步骤再汇总，免得前面一项失败就看不到后面的；提交前的暂存检查失败即停。
function Test-Step([string]$name) {
    if ($LASTEXITCODE -eq 0) { return }
    $script:failures.Add("$name（退出码 $LASTEXITCODE）")
    Write-Host "失败：$name"
    if ($incremental) { exit $LASTEXITCODE }
}

# 测试进程卡死（例如 UI 线程死锁）时按时限杀掉整棵进程树，记为失败而不是一直挂着。
function Invoke-TimedTest([string]$name, [int]$minutes, [string[]]$arguments) {
    $process = Start-Process dotnet -ArgumentList $arguments -NoNewWindow -PassThru
    $null = $process.Handle  # 先取句柄，进程结束后才读得到 ExitCode
    if ($process.WaitForExit($minutes * 60000)) {
        $global:LASTEXITCODE = $process.ExitCode
    }
    else {
        taskkill /F /T /PID $process.Id | Out-Null
        Write-Host "超时 $minutes 分钟：$name。定位卡住的测试：运行该测试项目 bin 下的 exe，加 -parallel none -longRunning 60"
        $global:LASTEXITCODE = 124
    }
    Test-Step $name
}

function Get-Filter([string[]]$names) {
    if ($names.Count -gt 0) { return ($names | ForEach-Object { "FullyQualifiedName~$_" }) -join '|' }
    return $null
}

Push-Location $repoRoot
try {
    # 发布只认完整检查过的干净树。旧记录混合了暂存与全量结果，不再读取。
    $passFile = $null
    if ($Full -and $Plan) { Write-Host '全量：源码规则、PC、.NET、Flutter、RN'; exit 0 }
    if ($Full) {
        $dirty = @(git status --porcelain --untracked-files=normal)
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        if (!$dirty.Count) {
            $tree = git rev-parse 'HEAD^{tree}'
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
            $passFile = Join-Path (git rev-parse --path-format=absolute --git-common-dir) "check-pass/full-$tree"
            if ($ForceCheck -and (Test-Path $passFile)) { Remove-Item -LiteralPath $passFile }
            if (Test-Path $passFile) {
                Write-Host '沿用全套检查通过记录（加 -ForceCheck 强制重跑）'
                exit 0
            }
        }
    }
    $runDotnetFull = $Full
    $runDotnetCore = $Full
    $runDotnetUnit = $Full
    $runDotnetUi = $Full
    $coreFilter = $null
    $unitFilter = $null
    $uiFilter = $null
    $coreNames = @()
    $unitNames = @()
    $uiNames = @()
    $unmatchedDotnetSources = @()
    $dotnetCoreFallback = $false
    $dotnetUnitFallback = $false
    $excludeHeavyTests = $ExcludeHeavy -or ($env:LOCALDM_EXCLUDE_HEAVY -eq '1')
    $flutterTestFiles = @()
    $runFlutterAnalyze = $Full
    $runFlutterFullTests = $false
    $runAndroidKotlin = $false

    if (!$Plan -and ((Test-Path '.dev-data/design-oracle/task.json') -or $env:DESIGN_PAGES)) {
        $scopeArgs = @('--check')
        if ($StagedOnly) { $scopeArgs += '--staged' }
        if ($Since) { $scopeArgs += @('--since', $Since) }
        node scripts/design-task.mjs @scopeArgs
        Test-Step '本工作树设计任务范围'
    }
    if ($Full) {
        node --test scripts/design-evidence.test.mjs scripts/check-selector.test.mjs
        Test-Step '验收证据、移植规则与选测回退契约'
        # 检查常用说明文件里的旧模型配置。
        $staleMagpie = @(Select-String -Path CLAUDE.md, docs/user-guide.md -Pattern 'Magpie' |
            Where-Object { $_.Line -notmatch '不再依赖 Magpie' })
        $staleMagpie | ForEach-Object { Write-Host "过时说明：$($_.Path):$($_.LineNumber) $($_.Line.Trim())" }
        $global:LASTEXITCODE = [int]($staleMagpie.Count -gt 0)
        Test-Step '说明文件里的 Magpie 残留'

        # 比对专用外观开关（?parity= 刷分）只准减不准增，登记表 scripts/parity-flags-allow.json。
        node scripts/check-app-source.mjs
        Test-Step 'app 源码机械规则（对号箭头、parity 开关、脚本换行）'

        # 25 条行为不变量探针只读校验（本机存在 .dev-data/invariants/mutate.py 时必跑，约 1 秒）。
        $mutateScript = Join-Path $repoRoot '.dev-data/invariants/mutate.py'
        if (Test-Path -LiteralPath $mutateScript) {
            python $mutateScript --check
            Test-Step '25 条行为不变量探针只读校验'
        }

        # 交接文件里的 main 指向必须是个真提交；落后 HEAD 只提示不拦，交接本来就是事后回填的。
        $handoffFile = Join-Path $repoRoot 'HANDOFF.md'
        if (Test-Path $handoffFile) {
            $shaMatch = Select-String -Path $handoffFile -Pattern 'main\s*=\s*[^`]*`([0-9a-f]{7,40})`' | Select-Object -First 1
            if ($shaMatch) {
                $recorded = $shaMatch.Matches[0].Groups[1].Value
                git cat-file -e "$recorded^{commit}" 2>$null
                if ($LASTEXITCODE -ne 0) {
                    Write-Host "过时交接：HANDOFF.md 写的 $recorded 不是已知提交"
                    $global:LASTEXITCODE = 1
                    Test-Step 'HANDOFF.md 指向的提交存在'
                }
                else {
                    $global:LASTEXITCODE = 0
                    $behind = [int](git rev-list "$recorded..HEAD" --count)
                    $handoffStaged = @(git diff --cached --name-only -- HANDOFF.md).Count -gt 0
                    if ($behind -gt 1 -and -not $handoffStaged -and $Full) {
                        # 落后 1 个不算：交接自己那个提交就落在被它记下的 sha 之后。
                        Write-Host "提示：HANDOFF.md 写的是 $recorded，HEAD 已前进 $behind 个提交，做完回填交接。"
                    }
                }
            }
        }

    }

    if ($incremental) {
        [string[]]$diffArgs = if ($Since) { @($Since, 'HEAD') } elseif ($working) { @('HEAD') } else { @('--cached') }
        $staged = @(git -c core.quotepath=false diff --name-only --no-renames @diffArgs --)
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        if ($working) {
            $staged += @(git -c core.quotepath=false ls-files --others --exclude-standard -- apps src tests tools design scripts)
        }
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        $allStaged = $staged
        if ($Frontend) {
            $staged = @($staged | Where-Object {
                if ($Frontend -eq 'dotnet') { $_ -notmatch '^(apps|design)/' }
                else { $_.StartsWith("apps/$Frontend/") -or ($Frontend -eq 'pc-ui' -and $_.StartsWith('design/tokens/')) }
            })
        }
        $pkgChanges = @($staged | Where-Object { $_ -match '^(apps/[^/]+/)?package\.json$' })
        $usePnpmLock = Test-Path (Join-Path $repoRoot 'pnpm-lock.yaml')
        foreach ($pkg in $pkgChanges) {
            $lock = if ($usePnpmLock) { 'pnpm-lock.yaml' } else { $pkg -replace 'package\.json$', 'package-lock.json' }
            # 只改 scripts 等字段时锁文件不会变；只有锁里记录的字段变了才要求一并提交。
            $lockFields = 'name', 'version', 'dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'overrides'
            $oldRev = if ($Since) { $Since } else { 'HEAD' }
            $newRef = if ($Since) { "HEAD:$pkg" } else { ":$pkg" }
            $oldJson = git show "${oldRev}:$pkg" 2>$null | Out-String | ConvertFrom-Json -ErrorAction SilentlyContinue
            $newJson = if ($working) {
                if (Test-Path -LiteralPath $pkg) { Get-Content -LiteralPath $pkg -Raw | ConvertFrom-Json }
            } else {
                $json = git show $newRef 2>$null
                if ($LASTEXITCODE -eq 0) { ($json -join "`n") | ConvertFrom-Json }
            }
            $lockRelevant = (-not $oldJson) -or (-not $newJson) -or (@($lockFields | Where-Object {
                ($oldJson.$_ | ConvertTo-Json -Depth 5 -Compress) -ne ($newJson.$_ | ConvertTo-Json -Depth 5 -Compress)
            }).Count -gt 0)
            if (!$lockRelevant -or !$newJson) { continue }
            $hasLock = if ($working) { Test-Path -LiteralPath $lock } else {
                $lockRef = if ($Since) { "HEAD:$lock" } else { ":$lock" }
                git cat-file -e $lockRef 2>$null
                $LASTEXITCODE -eq 0
            }
            if ($allStaged -notcontains $lock -or !$hasLock) {
                Write-Host "依赖锁未同步：$pkg 已修改但 $lock 未一并提交"
                $global:LASTEXITCODE = 1
                Test-Step "$lock 同步检查"
            }
        }
        if (!$Plan -and ($staged -match '^scripts/(design-.*|verify-design-oracle|prepare-blind-review)\.(mjs|ps1)$')) {
            node --test scripts/design-evidence.test.mjs
            Test-Step '验收证据与移植规则'
        }
        if (!$Plan -and ($allStaged -match '^(scripts/(check\.ps1|check-selector\.test\.mjs)|apps/tablet-rn/scripts/run-jest-ci\.cjs)$')) {
            node --test scripts/check-selector.test.mjs
            Test-Step '增量选测回退与跳过防护契约'
        }
        if ($Quick) {
            git diff --cached --check
            exit $LASTEXITCODE
        }

        # 增量选测：直接命中测试时只跑相关测试；若存在无直接匹配测试的源码文件、样式表(.css)改动
        # 或源码删除导致零测试匹配，自动回退执行该前端项目的全量单元测试，禁止零测试静默放行。
        function Get-FrontendScope([string]$root) {
            $paths = @($staged | Where-Object { $_.StartsWith("$root/") } |
                ForEach-Object { $_.Substring($root.Length + 1) })
            $code = @($paths | Where-Object { $_ -match '^(src/|__tests__/|App|index).*\.[jt]sx?$' })
            $styles = @($paths | Where-Object { $_ -match '\.css$' })
            $existing = @($code | Where-Object { Test-Path -LiteralPath "$root/$_" })
            $deletedSources = @($code | Where-Object { $_ -notmatch '\.(test|spec)\.[jt]sx?$' -and -not (Test-Path -LiteralPath "$root/$_") })
            $tests = @($existing -match '\.(test|spec)\.[jt]sx?$')
            $sources = @($existing -notmatch '\.(test|spec)\.[jt]sx?$')
            $missing = @()
            $typeOnly = $false
            if ($sources.Count) {
                # 间接依赖会把一个小工具的改动扩散到整套界面。优先选直接导入它的测试。
                $testRoot = if ($root -eq 'apps/pc-ui') { "$root/src" } else { "$root/__tests__" }
                $files = @(Get-ChildItem $testRoot -Recurse -File -Filter '*.test.*' | Where-Object { $_.Extension -in '.ts','.tsx','.js','.jsx' })
                foreach ($source in $sources) {
                    $stem = [IO.Path]::GetFileNameWithoutExtension($source)
                    # 平台变体（NumeralFill.web.tsx / *.native.tsx）文件名带后缀，但测试 import 的是
                    # 不带后缀的那个名字，按去后缀的基名一起匹配，免得明明有测试却报 Unmatched。
                    $base = $stem -replace '\.(web|native|ios|android)$', ''
                    $name = [regex]::Escape($stem)
                    $baseName = [regex]::Escape($base)
                    $pattern = '(?:\bfrom\s*|\b(?:require|import)\s*\(?\s*)[''"](?:[^''"]*/)?(?:' + $name + '|' + $baseName + ')(?:\.[jt]sx?)?[''"]'
                    $hits = @($files | Where-Object {
                        # 只 import type 的测试运行时碰不到这个文件，改由类型检查覆盖。
                        $lines = @(Select-String -LiteralPath $_.FullName -Pattern $pattern)
                        $runtime = @($lines | Where-Object { $_.Line -notmatch '^\s*import\s+type\b' })
                        if ($runtime.Count -lt $lines.Count) { $typeOnly = $true }
                        $_.Name -match "^($name|$baseName)\.test\." -or $runtime.Count -gt 0
                    })
                    if (!$hits.Count) { $missing += $source }
                    $tests += @($hits | ForEach-Object { [IO.Path]::GetRelativePath((Resolve-Path $root).Path, $_.FullName).Replace('\','/') })
                }
                if ($root -eq 'apps/tablet-rn' -and @($sources | Where-Object { $_ -match '^src/' }).Count -gt 0 -and (Test-Path -LiteralPath "$root/__tests__/regressionInvariants.test.ts")) {
                    $tests += '__tests__/regressionInvariants.test.ts'
                }
            }
            $fullSuite = ($missing.Count -gt 0) -or ($styles.Count -gt 0) -or ($deletedSources.Count -gt 0 -and $tests.Count -eq 0)
            [pscustomobject]@{
                Tests = @($tests | Sort-Object -Unique)
                Unmatched = $missing
                Styles = $styles
                FullSuite = $fullSuite
                Typecheck = ($typeOnly -or $missing.Count -gt 0 -or $styles.Count -gt 0 -or $existing.Count -ne $code.Count -or [bool]($paths -match '^(package(-lock)?\.json|tsconfig.*\.json|eslint\.config\.[cm]?[jt]s|.*\.d\.ts)$'))
            }
        }
        $rn = Get-FrontendScope 'apps/tablet-rn'
        $pc = Get-FrontendScope 'apps/pc-ui'
        $runTabletRn = $rn.Typecheck -or $rn.FullSuite -or $rn.Tests.Count
        $checkTokens = [bool]($staged -match '^design/tokens/|^apps/tablet/lib/generated/|^apps/pc-ui/tokens-build')
        $runPcUi = $checkTokens -or $pc.Typecheck -or $pc.FullSuite -or $pc.Tests.Count
        $changedApp = [bool]($staged -match '^src/LocalDm\.App/.+\.(cs|xaml|csproj|resx|json)$')
        $changedBuild = [bool]($staged | Where-Object { $_ -match '^LocalDm\.slnx$|^Directory\.(Build|Packages)\.(props|targets)$|^global\.json$' })
        $changedCoreTests = @($staged | Where-Object { $_ -match '^tests/LocalDm\.Core\.Tests/.*\.cs$' })
        $changedUnitTests = @($staged | Where-Object { $_ -match '^tests/LocalDm\.Tests/.*\.cs$' })
        $changedUiTests = @($staged | Where-Object { $_ -match '^tests/LocalDm\.UiTests/.*\.cs$' })

        # 局部检查只跑相关测试，正式出包使用 -Full。
        # 有关 = 改到的测试文件 + 引用了改动源文件里所定义类型的测试文件（.xaml 等按文件名算）。
        # 若改动源文件匹配不到任何测试，或改动落在核心投影/状态机目录，自动回退执行对应测试项目全量单测。
        function Get-SourceTypeNames([string]$file) {
            if ($file -match '\.cs$' -and (Test-Path -LiteralPath $file)) {
                return @([regex]::Matches((Get-Content -LiteralPath $file -Raw), '\b(?:class|record(?:\s+(?:class|struct))?|struct|interface|enum)\s+([A-Z]\w*)') |
                    ForEach-Object { $_.Groups[1].Value } |
                    Where-Object { $_ } |
                    Select-Object -Unique)
            }
            return @([System.IO.Path]::GetFileNameWithoutExtension($file))
        }

        function Get-RelatedTests([string[]]$sourceFiles, [string[]]$testFiles, [string]$testDir) {
            $types = foreach ($file in $sourceFiles) {
                Get-SourceTypeNames $file
            }
            $names = @($testFiles | ForEach-Object { [System.IO.Path]::GetFileNameWithoutExtension($_) })
            $types = @($types | Where-Object { $_ } | Select-Object -Unique)
            if ($types.Count -gt 0) {
                # 类型名 App 不能匹配命名空间 LocalDm.App，也不能匹配 apps 路径里的小写 app。
                $pattern = '(?<!\bLocalDm\.)\b(' + (($types | ForEach-Object { [regex]::Escape($_) }) -join '|') + ')\b'
                $names += Get-ChildItem $testDir -Recurse -Filter *.cs |
                    Where-Object { $_.FullName -notmatch '[\\/](bin|obj)[\\/]' -and (Select-String -Path $_.FullName -Pattern $pattern -CaseSensitive -Quiet) } |
                    ForEach-Object { $_.BaseName }
            }
            return @($names | Select-Object -Unique)
        }

        function Test-SourceHasRelatedTests([string]$file, [string[]]$testDirs) {
            $types = @(Get-SourceTypeNames $file | Where-Object { $_ })
            if ($types.Count -eq 0) { return $false }
            $pattern = '(?<!\bLocalDm\.)\b(' + (($types | ForEach-Object { [regex]::Escape($_) }) -join '|') + ')\b'
            foreach ($dir in $testDirs) {
                if (-not (Test-Path -LiteralPath $dir)) { continue }
                $hit = Get-ChildItem $dir -Recurse -Filter *.cs |
                    Where-Object { $_.FullName -notmatch '[\\/](bin|obj)[\\/]' -and (Select-String -Path $_.FullName -Pattern $pattern -CaseSensitive -Quiet) } |
                    Select-Object -First 1
                if ($hit) { return $true }
            }
            return $false
        }

        $changedSource = @($staged | Where-Object { $_ -match '^(src/|tools/LocalDm\.Probe/).+\.(cs|xaml|csproj|props|targets|resx|json)$' })
        $unmatchedDotnetSources = @()
        $dotnetCoreFallback = $false
        $dotnetUnitFallback = $false
        $runDotnetFull = $changedBuild
        if ($changedBuild) {
            $runDotnetCore = $true
            $runDotnetUnit = $true
            $runDotnetUi = $true
        }
        else {
            $coreNames = @(Get-RelatedTests $changedSource $changedCoreTests 'tests/LocalDm.Core.Tests')
            if ($coreNames.Count -gt 0) {
                $runDotnetCore = $true
                $coreFilter = Get-Filter $coreNames
            }
            $unitNames = @(Get-RelatedTests $changedSource $changedUnitTests 'tests/LocalDm.Tests')
            if ($unitNames.Count -gt 0) {
                $runDotnetUnit = $true
                $unitFilter = Get-Filter $unitNames
            }
            # WPF 界面测试只在改了界面或界面测试时才可能相关。
            if ($changedApp -or $changedUiTests.Count) { $uiNames = @(Get-RelatedTests @($changedSource -match '^src/LocalDm\.App/') $changedUiTests 'tests/LocalDm.UiTests') }
            if ($uiNames.Count -gt 0) {
                $runDotnetUi = $true
                $uiFilter = Get-Filter $uiNames
            }

            # 核心投影、会话状态机与跨端边界目录改动自动跑全量 Core 单测，防止漏掉间接测试（如 TabletUiProjectionTests）。
            if (@($changedSource | Where-Object { $_ -match '^src/LocalDm\.Core/(Game|Domain|Tablet|Hosting)/' }).Count -gt 0) {
                $runDotnetCore = $true
                $coreFilter = $null
                $dotnetCoreFallback = $true
            }

            # 零匹配兜底：改动了 src/ 或 Probe 源码但匹配不到任何测试时，回退执行对应测试项目全量单测。
            foreach ($srcFile in $changedSource) {
                $isCoreLayer = $srcFile -match '^src/LocalDm\.(Core|Infrastructure|Tablet)/'
                $searchDirs = if ($isCoreLayer) {
                    @('tests/LocalDm.Core.Tests', 'tests/LocalDm.Tests')
                } elseif ($srcFile -match '^src/LocalDm\.App/') {
                    @('tests/LocalDm.Tests', 'tests/LocalDm.UiTests')
                } else {
                    @('tests/LocalDm.Tests')
                }
                if (-not (Test-SourceHasRelatedTests $srcFile $searchDirs)) {
                    $unmatchedDotnetSources += $srcFile
                    if ($isCoreLayer) {
                        $runDotnetCore = $true
                        $coreFilter = $null
                        $dotnetCoreFallback = $true
                    }
                    $runDotnetUnit = $true
                    $unitFilter = $null
                    $dotnetUnitFallback = $true
                }
            }
        }

        # 有定向测试时，构建测试项目会一并构建它依赖的源码。
        $buildTargets = @()
        if (!$runDotnetFull -and !$runDotnetCore -and !$runDotnetUnit -and !$runDotnetUi) {
            $buildTargets = @($changedSource | ForEach-Object {
                if ($_ -match '^((src|tools)/[^/]+)/') { $Matches[1] }
            } | Sort-Object -Unique)
        }
        $changedFlutterLib = [bool]($staged | Where-Object { $_ -match '^apps/tablet/lib/|^apps/tablet/pubspec\.|^apps/tablet/dart_test\.yaml$' })
        $changedFlutterTests = @($staged | Where-Object { $_ -match '^apps/tablet/test/.*_test\.dart$' })
        $changedIosNative = [bool]($staged | Where-Object { $_ -match '^apps/tablet/ios/' })
        $runFlutterAnalyze = $changedFlutterLib -or $changedFlutterTests.Count -gt 0 -or $changedIosNative
        $flutterTestFiles = @($changedFlutterTests | Where-Object { Test-Path -LiteralPath $_ } |
            ForEach-Object { $_ -replace '^apps/tablet/', '' })
        if ($changedIosNative -and $flutterTestFiles -notcontains 'test/ipad_native_parity_test.dart') {
            $flutterTestFiles += 'test/ipad_native_parity_test.dart'
        }
        $dartNames = @($staged -match '^apps/tablet/lib/.*\.dart$' | ForEach-Object { [IO.Path]::GetFileName($_) })
        if ($dartNames.Count) {
            $flutterTestFiles += @(Get-ChildItem apps/tablet/test -Recurse -Filter '*_test.dart' |
                Where-Object { Select-String -LiteralPath $_.FullName -SimpleMatch -Pattern $dartNames -Quiet } |
                ForEach-Object { [IO.Path]::GetRelativePath((Resolve-Path apps/tablet).Path, $_.FullName).Replace('\', '/') })
            $flutterTestFiles = @($flutterTestFiles | Sort-Object -Unique)
        }

        $runFlutterFullTests = $changedFlutterLib -and $flutterTestFiles.Count -eq 0
        $runAndroidKotlin = [bool]($staged | Where-Object { $_ -match '^apps/tablet/android/' })

        if ($Plan) {
            [ordered]@{ pc = $pc; rn = $rn; tokens = $checkTokens; dotnetBuild = $buildTargets
                dotnetFull = $runDotnetFull; dotnetCoreFull = ($runDotnetCore -and -not $coreFilter)
                dotnetUnitFull = ($runDotnetUnit -and -not $unitFilter); dotnetUnmatched = $unmatchedDotnetSources
                core = $coreNames; unit = $unitNames; ui = $uiNames
                flutterAnalyze = $runFlutterAnalyze; flutterTests = $flutterTestFiles; flutterFull = $runFlutterFullTests; kotlin = $runAndroidKotlin
            } | ConvertTo-Json -Depth 4
            exit 0
        }
        if (!$buildTargets.Count -and -not $runDotnetFull -and -not $runDotnetCore -and -not $runDotnetUnit -and -not $runDotnetUi -and -not $runFlutterAnalyze -and -not $runAndroidKotlin -and -not $runPcUi -and -not $runTabletRn) {
            Write-Host "未匹配自动检查，按改动内容决定是否需要专项验证。"
            exit 0
        }
    }


    # 局部检查不启动浏览器或打包。完整检查和发布才需要完整前端产物。
    if ($incremental) {
        foreach ($app in 'pc-ui', 'tablet-rn') {
            if (($app -eq 'pc-ui' -and !$runPcUi) -or ($app -eq 'tablet-rn' -and !$runTabletRn)) { continue }
            $scope = if ($app -eq 'pc-ui') { $pc } else { $rn }
            Push-Location "apps/$app"
            try {
                $runner = if ($app -eq 'pc-ui') { 'vitest' } else { 'jest' }
                # pnpm may hoist each dependency to the workspace root independently.
                $missingTools = @($runner, 'typescript', 'eslint' | Where-Object {
                    $manifest = "node_modules/$_/package.json"
                    !(Test-Path $manifest -PathType Leaf) -and !(Test-Path (Join-Path $repoRoot $manifest) -PathType Leaf)
                })
                if ($missingTools.Count) {
                    pnpm --dir $repoRoot install --frozen-lockfile --prefer-offline
                    Test-Step "$app pnpm install"
                }
                if ($app -eq 'pc-ui' -and $checkTokens) {
                    pnpm run tokens:check
                    Test-Step 'pc-ui tokens:check'
                }
                if ($scope.FullSuite) {
                    $reasons = @()
                    if ($scope.Unmatched.Count) { $reasons += "无直接测试 ($($scope.Unmatched -join ', '))" }
                    if ($scope.Styles.Count) { $reasons += "样式表改动 ($($scope.Styles -join ', '))" }
                    if (-not $reasons.Count) { $reasons += '源码删除且无直接测试' }
                    Write-Host "[$app] 增量选测未覆盖全部改动（$($reasons -join '；')），自动回退执行全量单元测试"
                }
                if ($scope.Typecheck -or $Frontend) {
                    pnpm run typecheck
                    Test-Step "$app typecheck"
                    pnpm run lint
                    Test-Step "$app lint"
                }
                $tests = $scope.Tests
                if ($scope.FullSuite) {
                    if ($app -eq 'tablet-rn') { pnpm run test:ci }
                    else { pnpm run test }
                    Test-Step "$app 全量单元测试（零匹配回退）"
                }
                elseif ($tests.Count) {
                    if ($app -eq 'tablet-rn') { pnpm run test:ci -- --runInBand --runTestsByPath @tests }
                    else { pnpm run test @tests }
                    Test-Step "$app 定向测试"
                }
            } finally { Pop-Location }
        }
        foreach ($target in $buildTargets) {
            dotnet build $target -v q
            Test-Step "构建 $target"
        }
    }
    if ($Full) {
        # e2e 预览服务固定占 4173：多个 worktree 并行检查时在这里排队，避免抢端口
        $pcUiLock = [System.Threading.Mutex]::new($false, 'Global\LocalDm-check-pc-ui')
        try { [void]$pcUiLock.WaitOne() } catch [System.Threading.AbandonedMutexException] { }
        Push-Location (Join-Path $repoRoot "apps/pc-ui")
        try {
            if (-not (Test-Path 'node_modules/.bin/vite.cmd' -PathType Leaf) -and -not (Test-Path (Join-Path $repoRoot 'node_modules/.bin/vite.cmd') -PathType Leaf)) {
                pnpm --dir $repoRoot install --frozen-lockfile --prefer-offline
                Test-Step 'pc-ui pnpm install'
            }
            npm run tokens:check
            Test-Step 'pc-ui tokens:check'
            npm run check
            Test-Step 'pc-ui check'
        }
        finally { Pop-Location; $pcUiLock.ReleaseMutex(); $pcUiLock.Dispose() }
        if (-not (Test-Path (Join-Path $repoRoot 'apps/pc-ui/dist/index.html') -PathType Leaf)) {
            $global:LASTEXITCODE = 1
            Test-Step 'PC 前端构建未生成 dist/index.html'
        }
    }

    if ($runDotnetFull -or $runDotnetCore -or $runDotnetUnit -or $runDotnetUi) {
        # 只清本仓库目录下的残留：多个 worktree 并行跑测试时，按进程名全杀会误杀别人的测试
        $stale = Get-Process LocalDm.Core.Tests, LocalDm.Tests, LocalDm.UiTests -ErrorAction SilentlyContinue |
            Where-Object { $_.Path -and $_.Path.StartsWith($repoRoot, [System.StringComparison]::OrdinalIgnoreCase) }
        if ($stale) {
            Write-Host "清理残留测试进程：$($stale.Id -join ', ')"
            $stale | Stop-Process -Force -ErrorAction SilentlyContinue
            Start-Sleep -Milliseconds 400
        }

        # 下面一律 --no-restore 求快；兼容 UseArtifactsOutput（树内 artifacts/obj 或树外 LOCALDM_ARTIFACTS_ROOT）。
        $wtLeaf = Split-Path -Leaf $repoRoot
        $artifactsBase = if ($env:LOCALDM_ARTIFACTS_ROOT) { Join-Path $env:LOCALDM_ARTIFACTS_ROOT $wtLeaf } else { Join-Path $repoRoot 'artifacts' }
        $unrestored = @(Get-ChildItem src, tests, tools -Recurse -Filter *.csproj |
            Where-Object {
                $projName = [System.IO.Path]::GetFileNameWithoutExtension($_.Name)
                -not (Test-Path (Join-Path $_.DirectoryName 'obj/project.assets.json')) -and
                -not (Test-Path (Join-Path $artifactsBase "obj\$projName\project.assets.json"))
            })
        if ($unrestored.Count) {
            Write-Host "[dotnet] 还原 $($unrestored.Count) 个未还原项目：dotnet restore LocalDm.slnx"
            dotnet restore LocalDm.slnx -v q
            Test-Step 'dotnet restore LocalDm.slnx'
        }

        $skipPcUiCopy = ($env:LOCALDM_SKIP_PC_UI_COPY -eq '1')
        $skipCoreTests = ($env:LOCALDM_SKIP_CORE_TESTS -eq '1') -and (-not $Full)

        if ($runDotnetFull) {
            Write-Host "[dotnet] dotnet build LocalDm.slnx"
            $buildArgs = @('build', 'LocalDm.slnx', '--no-restore', '-v', 'q', "-p:SkipPcUiBuild=$($Full -or $skipPcUiCopy)")
            if ($skipPcUiCopy) { $buildArgs += '-p:SkipPcUiCopy=true' }
            & dotnet @buildArgs
            Test-Step 'dotnet build LocalDm.slnx'
        }
        else {
            if ($runDotnetCore -and -not $skipCoreTests) {
                Write-Host "[dotnet] dotnet build tests/LocalDm.Core.Tests"
                dotnet build tests/LocalDm.Core.Tests --no-restore -v q
                Test-Step 'dotnet build LocalDm.Core.Tests'
            }
            if ($runDotnetUnit) {
                Write-Host "[dotnet] dotnet build tests/LocalDm.Tests"
                $unitBuildArgs = @('build', 'tests/LocalDm.Tests', '--no-restore', '-v', 'q')
                if ($skipPcUiCopy) { $unitBuildArgs += @('-p:SkipPcUiBuild=true', '-p:SkipPcUiCopy=true') }
                & dotnet @unitBuildArgs
                Test-Step 'dotnet build LocalDm.Tests'
            }
            if ($runDotnetUi) {
                Write-Host "[dotnet] dotnet build tests/LocalDm.UiTests"
                dotnet build tests/LocalDm.UiTests --no-restore -v q "-p:SkipPcUiBuild=$runDotnetUnit"
                Test-Step 'dotnet build LocalDm.UiTests'
            }
        }

        if ($dotnetCoreFallback -or $dotnetUnitFallback) {
            $fallbackMsg = if ($unmatchedDotnetSources.Count) { "无直接匹配测试 ($($unmatchedDotnetSources -join ', '))" } else { '核心投影/状态机目录改动' }
            Write-Host "[dotnet] 触发全量单测回退（$fallbackMsg）"
        }

        if ($runDotnetCore -and -not $skipCoreTests) {
            $coreArgs = @('test', 'tests/LocalDm.Core.Tests', '--no-build', '-v', 'q')
            if ($coreFilter) {
                $coreSummary = if ($coreNames.Count -gt 5) { "共 $($coreNames.Count) 个测试类: $(($coreNames | Select-Object -First 5) -join ', ')..." } else { $coreFilter }
                Write-Host "[dotnet] 定向跨平台单测 LocalDm.Core.Tests ($coreSummary)"
                $effectiveCoreFilter = "($coreFilter)"
                if ($env:GITHUB_ACTIONS) { $effectiveCoreFilter += '&FullyQualifiedName!~Public_readiness_view_hides_secret_phrases_from_expected_file' }
                if ($excludeHeavyTests) { $effectiveCoreFilter += '&Category!=Heavy' }
                $coreArgs += @('--filter', $effectiveCoreFilter)
            }
            else {
                Write-Host "[dotnet] dotnet test tests/LocalDm.Core.Tests"
                if ($env:GITHUB_ACTIONS) { $coreArgs += @('--filter-not-method', 'LocalDm.Tests.ImportCoverageTests.Public_readiness_view_hides_secret_phrases_from_expected_file') }
                if ($excludeHeavyTests) { $coreArgs += @('--filter-not-trait', 'Category=Heavy') }
            }
            Invoke-TimedTest 'LocalDm.Core.Tests' 10 $coreArgs
        }

        if ($runDotnetUnit) {
            if (-not $unitFilter) {
                $unitNames = @(Get-ChildItem 'tests/LocalDm.Tests' -Recurse -Filter *.cs |
                    Where-Object {
                        $_.FullName -notmatch '[\\/](bin|obj)[\\/]' -and
                        (Select-String -Path $_.FullName -Pattern '\[(Fact|Theory|WpfFact|WpfTheory)\b' -Quiet)
                    } |
                    ForEach-Object { $_.BaseName -replace '\..*$', '' } |
                    Sort-Object -Unique)
                $unitFilter = Get-Filter $unitNames
            }
            $unitExtraArgs = if ($env:GITHUB_ACTIONS) { @('--max-threads', '2') } else { @() }
            if ($unitFilter) {
                $batchSize = 10
                if ($unitNames.Count -gt $batchSize) {
                    $orderedUnitNames = @($unitNames | Sort-Object)
                    $batchCount = [int][Math]::Ceiling($orderedUnitNames.Count / $batchSize)
                    Write-Host "[dotnet] 单测 LocalDm.Tests（共 $($orderedUnitNames.Count) 个测试类，分 $batchCount 批顺序执行，每批最多 $batchSize 个）"
                    for ($b = 0; $b -lt $batchCount; $b++) {
                        $start = $b * $batchSize
                        $end = [Math]::Min($start + $batchSize - 1, $orderedUnitNames.Count - 1)
                        $batchNames = @($orderedUnitNames[$start..$end])
                        $batchIndex = $b + 1
                        $batchFilter = Get-Filter $batchNames
                        # 云端缺中文系统音色，这条只在本机跑（用户 11-29 授权）。
                        if ($env:GITHUB_ACTIONS) { $batchFilter = "($batchFilter)&FullyQualifiedName!~Enumerates_installed_chinese_voices_on_this_machine" }
                        if ($excludeHeavyTests) { $batchFilter = "($batchFilter)&Category!=Heavy" }
                        Write-Host "[dotnet] 单测 LocalDm.Tests (第 $batchIndex/$batchCount 批，共 $($batchNames.Count) 个测试类: $($batchNames[0]) .. $($batchNames[-1]))"
                        Invoke-TimedTest "LocalDm.Tests (第 $batchIndex/$batchCount 批)" 10 (@('test', 'tests/LocalDm.Tests', '--no-build', '--filter', $batchFilter, '-v', 'q') + $unitExtraArgs)
                    }
                }
                else {
                    $unitSummary = if ($unitNames.Count -gt 5) { "共 $($unitNames.Count) 个测试类: $(($unitNames | Select-Object -First 5) -join ', ')..." } else { $unitFilter }
                    Write-Host "[dotnet] 定向单测 LocalDm.Tests ($unitSummary)"
                    # 云端缺中文系统音色，这条只在本机跑（用户 11-29 授权）。
                    if ($env:GITHUB_ACTIONS) { $unitFilter = "($unitFilter)&FullyQualifiedName!~Enumerates_installed_chinese_voices_on_this_machine" }
                    if ($excludeHeavyTests) { $unitFilter = "($unitFilter)&Category!=Heavy" }
                    Invoke-TimedTest 'LocalDm.Tests' 10 (@('test', 'tests/LocalDm.Tests', '--no-build', '--filter', $unitFilter, '-v', 'q') + $unitExtraArgs)
                }
            }
            else {
                Write-Host "[dotnet] dotnet test tests/LocalDm.Tests"
                $unitFullArgs = @('test', 'tests/LocalDm.Tests', '--no-build', '-v', 'q') + $unitExtraArgs
                if ($env:GITHUB_ACTIONS) { $unitFullArgs += @('--filter-not-method', 'LocalDm.Tests.TtsServiceTests.Enumerates_installed_chinese_voices_on_this_machine') }
                if ($excludeHeavyTests) { $unitFullArgs += @('--filter-not-trait', 'Category=Heavy') }
                Invoke-TimedTest 'LocalDm.Tests' 10 $unitFullArgs
            }
        }

        if ($runDotnetUi) {
            if ($uiFilter) {
                $uiSummary = if ($uiNames.Count -gt 5) { "共 $($uiNames.Count) 个测试类: $(($uiNames | Select-Object -First 5) -join ', ')..." } else { $uiFilter }
                Write-Host "[dotnet] 定向 UI 测试 LocalDm.UiTests ($uiSummary)"
                Invoke-TimedTest 'LocalDm.UiTests' 10 @('test', 'tests/LocalDm.UiTests', '--no-build', '--filter', $uiFilter, '-v', 'q')
            }
            else {
                Write-Host "[dotnet] dotnet test tests/LocalDm.UiTests"
                Invoke-TimedTest 'LocalDm.UiTests' 10 @('test', 'tests/LocalDm.UiTests', '--no-build', '-v', 'q')
            }
        }
    }

    if ($runFlutterAnalyze -or $runAndroidKotlin) {
        $toolsRoot = Join-Path $repoRoot ".tools"
        if (-not (Test-Path (Join-Path $toolsRoot "flutter\bin\flutter.bat"))) {
            $mainWtLine = git worktree list --porcelain 2>$null | Select-String -Pattern '^worktree ' | Select-Object -First 1
            if ($mainWtLine) {
                $mainRoot = $mainWtLine.Line.Substring(9).Trim()
                $fallbackTools = Join-Path $mainRoot ".tools"
                if (Test-Path (Join-Path $fallbackTools "flutter\bin\flutter.bat")) {
                    $toolsRoot = $fallbackTools
                }
            }
        }

        $flutterPs1 = Join-Path $repoRoot "apps\tablet\tool\flutter.ps1"
        if ($runFlutterAnalyze) {
            if (Test-Path (Join-Path $toolsRoot "flutter\bin\flutter.bat")) {
                $env:FLUTTER_ROOT = Join-Path $toolsRoot "flutter"
                Write-Host "[flutter] flutter analyze (apps/tablet)"
                & pwsh -NoProfile -File $flutterPs1 analyze
                Test-Step 'flutter analyze'

                if ($Full -or $runFlutterFullTests) {
                    if (-not $Full) { Write-Host "[flutter] 增量选测无直接匹配，回退执行全量 flutter test (apps/tablet)" }
                    else { Write-Host "[flutter] flutter test (apps/tablet)" }
                    & pwsh -NoProfile -File $flutterPs1 test
                }
                elseif ($flutterTestFiles.Count -gt 0) {
                    Write-Host "[flutter] 定向测试 ($($flutterTestFiles -join ', '))"
                    & pwsh -NoProfile -File $flutterPs1 test @flutterTestFiles
                }
                Test-Step 'flutter test'

                if ($Full) {
                    Write-Host "[flutter] flutter build web (apps/tablet)"
                    & pwsh -NoProfile -File $flutterPs1 build web --base-href=/app/
                    Test-Step 'flutter build web'
                }
            }
            else {
                throw "缺少 Flutter SDK：未找到项目要求的 Flutter 可执行文件"
            }
        }

        if ($runAndroidKotlin) {
            $gradlew = Join-Path $repoRoot "apps\tablet\android\gradlew.bat"
            if (Test-Path $gradlew) {
                Write-Host "[android] gradlew :app:compileDebugKotlin"
                $tools = $toolsRoot
                $env:ANDROID_HOME = Join-Path $tools "android-sdk"
                $env:ANDROID_USER_HOME = Join-Path $tools "android-home"
                $env:GRADLE_USER_HOME = Join-Path $tools "gradle"
                Push-Location (Join-Path $repoRoot "apps\tablet\android")
                try {
                    & $gradlew :app:compileDebugKotlin --quiet
                    Test-Step 'android Kotlin 编译'
                }
                finally {
                    Pop-Location
                }
            }
        }
    }

    # 主力平板 App（Expo / React Native）。
    if ($Full) {
        # 新 worktree 里未跟踪的 docs/ui-redesign 缺失会导致 designSpecSync/motionCasesSync 报错；
        # 若主检出存在该目录，自动联接一次，保证隔离 worktree 也能直接通过预提交检查。
        $designDir = Join-Path $repoRoot 'docs\ui-redesign'
        if (-not (Test-Path $designDir)) {
            $mainWtLine = git worktree list --porcelain 2>$null | Select-String -Pattern '^worktree ' | Select-Object -First 1
            if ($mainWtLine) {
                $mainRoot = $mainWtLine.Line.Substring(9).Trim()
                $mainDesignDir = Join-Path $mainRoot 'docs\ui-redesign'
                if (-not [string]::Equals($mainRoot, $repoRoot, [System.StringComparison]::OrdinalIgnoreCase) -and (Test-Path $mainDesignDir)) {
                    New-Item -ItemType Directory -Force -Path (Split-Path $designDir) | Out-Null
                    New-Item -ItemType Junction -Path $designDir -Target $mainDesignDir | Out-Null
                    Write-Host "[tablet-rn] 已自动联接主检出 docs/ui-redesign"
                }
            }
        }
        Push-Location (Join-Path $repoRoot "apps/tablet-rn")
        try {
            $missingTools = @('jest', 'eslint' | Where-Object {
                $manifest = "node_modules/$_/package.json"
                !(Test-Path $manifest -PathType Leaf) -and !(Test-Path (Join-Path $repoRoot $manifest) -PathType Leaf)
            })
            if ($missingTools.Count) {
                pnpm --dir $repoRoot install --frozen-lockfile --prefer-offline
                Test-Step 'tablet-rn pnpm install'
            }
            Write-Host "[tablet-rn] tsc --noEmit"
            npx tsc --noEmit
            Test-Step 'tablet-rn 类型检查'
            Write-Host "[tablet-rn] lint"
            pnpm run lint
            Test-Step 'tablet-rn lint'
            Write-Host "[tablet-rn] jest"
            pnpm run test:ci
            Test-Step 'tablet-rn jest'
        }
        finally { Pop-Location }
    }

    if ($failures.Count -gt 0) {
        Write-Host "检查未通过，共 $($failures.Count) 项失败："
        $failures | ForEach-Object { Write-Host "  - $_" }
        exit 1
    }

    if ($passFile -and !(git status --porcelain --untracked-files=normal) -and $LASTEXITCODE -eq 0 -and $tree -eq (git rev-parse 'HEAD^{tree}')) {
        New-Item -ItemType Directory -Force (Split-Path $passFile) | Out-Null
        "$(Get-Date -Format 'yyyy-MM-dd HH:mm') 于 $repoRoot 全量通过" | Set-Content $passFile
    }
    Write-Host $(if ($incremental) { '定向检查完成' } else { '全套检查通过' })
}
finally {
    Pop-Location
}
