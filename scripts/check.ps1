param(
    [switch]$StagedOnly,
    [switch]$ForceCheck
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $repoRoot
try {
    # 同一份代码全套通过过就不重跑：按树哈希认，记号放在各 worktree 共用的 .git 下；有未提交改动不复用
    $passFile = $null
    if (-not $StagedOnly -and -not (git status --porcelain)) {
        $passFile = Join-Path (git rev-parse --path-format=absolute --git-common-dir) "check-pass/$(git rev-parse 'HEAD^{tree}')"
        if (-not $ForceCheck -and (Test-Path $passFile)) {
            Write-Host "沿用全套检查通过记录：$((Get-Content $passFile -Raw).Trim())（加 -ForceCheck 强制重跑）"
            exit 0
        }
    }
    $runDotnetFull = -not $StagedOnly
    $runDotnetUnit = -not $StagedOnly
    $runDotnetUi = -not $StagedOnly
    $unitFilter = $null
    $uiFilter = $null
    $unitNames = @()
    $uiNames = @()
    $runFlutterAll = -not $StagedOnly
    $flutterTestFiles = @()
    $runFlutterAnalyze = -not $StagedOnly
    # 全量检查始终构建 Flutter Web；暂存检查仍按改动范围执行。
    $runFlutterWeb = -not $StagedOnly
    $runPcUi = -not $StagedOnly
    $runAndroidKotlin = $false

    if ($StagedOnly) {
        $staged = @(git diff --cached --name-only)
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        $runPcUi = [bool]($staged | Where-Object { $_ -match '^apps/pc-ui/|^design/tokens/|^apps/tablet/lib/generated/' })
        $changedCoreOrInfra = [bool]($staged | Where-Object { $_ -match '^src/(LocalDm\.Core|LocalDm\.Infrastructure|LocalDm\.Tablet)/' })
        $changedApp = [bool]($staged | Where-Object { $_ -match '^src/LocalDm\.App/' })
        $changedProbe = [bool]($staged | Where-Object { $_ -match '^tools/LocalDm\.Probe/' })
        $changedBuild = [bool]($staged | Where-Object { $_ -match '^LocalDm\.slnx$|^Directory\.(Build|Packages)\.props$|^global\.json$' })
        $changedUnitTests = @($staged | Where-Object { $_ -match '^tests/LocalDm\.Tests/.*\.cs$' })
        $changedUiTests = @($staged | Where-Object { $_ -match '^tests/LocalDm\.UiTests/.*\.cs$' })

        # 提交前只跑和改动有关的测试（用户 11-21 要求，小改动不跑全套）；全套在 Publish.ps1 出包前跑。
        # 有关 = 改到的测试文件 + 引用了改动源文件里所定义类型的测试文件（.xaml 等按文件名算）。
        # shortcut: 只按名字直接引用找，间接用到的测试漏掉由出包前的全套兜底。
        function Get-RelatedTests([string[]]$sourceFiles, [string[]]$testFiles, [string]$testDir) {
            $types = foreach ($file in $sourceFiles) {
                if ($file -match '\.cs$' -and (Test-Path $file)) {
                    [regex]::Matches((Get-Content $file -Raw), '\b(?:class|record|struct|interface|enum)\s+(\w+)') | ForEach-Object { $_.Groups[1].Value }
                }
                else {
                    [System.IO.Path]::GetFileNameWithoutExtension($file)
                }
            }
            $names = @($testFiles | ForEach-Object { [System.IO.Path]::GetFileNameWithoutExtension($_) })
            $types = @($types | Where-Object { $_ } | Select-Object -Unique)
            if ($types.Count -gt 0) {
                $pattern = '\b(' + ($types -join '|') + ')\b'
                $names += Get-ChildItem $testDir -Recurse -Filter *.cs |
                    Where-Object { $_.FullName -notmatch '[\\/](bin|obj)[\\/]' -and (Select-String -Path $_.FullName -Pattern $pattern -Quiet) } |
                    ForEach-Object { $_.BaseName }
            }
            return @($names | Select-Object -Unique)
        }

        function Get-Filter([string[]]$names) {
            if ($names.Count -gt 0) { return ($names | ForEach-Object { "FullyQualifiedName~$_" }) -join '|' }
            return $null
        }

        $changedSource = @($staged | Where-Object { $_ -match '^src/|^tools/LocalDm\.Probe/' })
        $runDotnetFull = $changedBuild -or $changedCoreOrInfra -or $changedApp -or $changedProbe
        if ($changedBuild) {
            $runDotnetUnit = $true
            $runDotnetUi = $true
        }
        else {
            $unitNames = Get-RelatedTests $changedSource $changedUnitTests 'tests/LocalDm.Tests'
            if ($unitNames.Count -gt 0) {
                $runDotnetUnit = $true
                $unitFilter = Get-Filter $unitNames
            }
            # WPF 界面测试只在改了界面或界面测试时才可能相关。
            $uiNames = if ($changedApp -or $changedUiTests.Count -gt 0) { Get-RelatedTests @($staged | Where-Object { $_ -match '^src/LocalDm\.App/' }) $changedUiTests 'tests/LocalDm.UiTests' } else { @() }
            if ($uiNames.Count -gt 0) {
                $runDotnetUi = $true
                $uiFilter = Get-Filter $uiNames
            }
        }

        $changedFlutterLib = [bool]($staged | Where-Object { $_ -match '^apps/tablet/lib/|^apps/tablet/pubspec\.|^apps/tablet/dart_test\.yaml$' })
        $changedFlutterTests = @($staged | Where-Object { $_ -match '^apps/tablet/test/.*_test\.dart$' })
        $changedIosNative = [bool]($staged | Where-Object { $_ -match '^apps/tablet/ios/' })
        if ($changedFlutterLib) {
            $runFlutterAnalyze = $true
            $runFlutterAll = $true
            $runFlutterWeb = $true
        }
        elseif ($changedFlutterTests.Count -gt 0 -or $changedIosNative) {
            $runFlutterAnalyze = $true
            $files = @($changedFlutterTests | ForEach-Object { $_ -replace '^apps/tablet/', '' })
            if ($changedIosNative -and -not ($files -contains 'test/ipad_native_parity_test.dart')) {
                $files += 'test/ipad_native_parity_test.dart'
            }
            $flutterTestFiles = $files
        }

        $runAndroidKotlin = [bool]($staged | Where-Object { $_ -match '^apps/tablet/android/' })

        if (-not $runDotnetFull -and -not $runDotnetUnit -and -not $runDotnetUi -and -not $runFlutterAnalyze -and -not $runAndroidKotlin -and -not $runPcUi) {
            Write-Host "仅改动文档或脚本，跳过构建与测试。"
            exit 0
        }
    }

    if (-not $StagedOnly) {
        & pwsh -NoProfile -File (Join-Path $PSScriptRoot "test-pc-ui-scope.ps1")
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }

    # UI 运行时门禁依赖真实前端产物，包括仅改动 C# 的暂存检查。
    if ($runDotnetUi) { $runPcUi = $true }
    if ($runPcUi) {
        # e2e 预览服务固定占 4173：多个 worktree 并行检查时在这里排队，避免抢端口
        $pcUiLock = [System.Threading.Mutex]::new($false, 'Global\LocalDm-check-pc-ui')
        try { [void]$pcUiLock.WaitOne() } catch [System.Threading.AbandonedMutexException] { }
        Push-Location (Join-Path $repoRoot "apps/pc-ui")
        try {
            npm ci
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
            npm run tokens:check
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
            if ($StagedOnly) {
                # 截图验收需要已提交的干净工作区；暂存检查不冒充全量门禁。
                foreach ($gate in @('typecheck', 'lint', 'test', 'build')) {
                    npm run $gate
                    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
                }
            }
            else {
                npm run check
                if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
            }
        }
        finally { Pop-Location; $pcUiLock.ReleaseMutex(); $pcUiLock.Dispose() }
        if (-not (Test-Path (Join-Path $repoRoot 'apps/pc-ui/dist/index.html') -PathType Leaf)) {
            throw 'PC 前端构建未生成 dist/index.html。'
        }
    }

    if ($runDotnetFull -or $runDotnetUnit -or $runDotnetUi) {
        # 只清本仓库目录下的残留：多个 worktree 并行跑测试时，按进程名全杀会误杀别人的测试
        $stale = Get-Process LocalDm.Tests, LocalDm.UiTests -ErrorAction SilentlyContinue |
            Where-Object { $_.Path -and $_.Path.StartsWith($repoRoot, [System.StringComparison]::OrdinalIgnoreCase) }
        if ($stale) {
            Write-Host "清理残留测试进程：$($stale.Id -join ', ')"
            $stale | Stop-Process -Force -ErrorAction SilentlyContinue
            Start-Sleep -Milliseconds 400
        }

        if ($runDotnetFull) {
            Write-Host "[dotnet] dotnet build LocalDm.slnx"
            dotnet build LocalDm.slnx --no-restore -v q
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        }
        else {
            if ($runDotnetUnit) {
                Write-Host "[dotnet] dotnet build tests/LocalDm.Tests"
                dotnet build tests/LocalDm.Tests --no-restore -v q
                if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
            }
            if ($runDotnetUi) {
                Write-Host "[dotnet] dotnet build tests/LocalDm.UiTests"
                dotnet build tests/LocalDm.UiTests --no-restore -v q
                if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
            }
        }

        if ($runDotnetUnit) {
            if ($unitFilter) {
                $unitSummary = if ($unitNames.Count -gt 5) { "共 $($unitNames.Count) 个测试类: $(($unitNames | Select-Object -First 5) -join ', ')..." } else { $unitFilter }
                Write-Host "[dotnet] 定向单测 LocalDm.Tests ($unitSummary)"
                dotnet test tests/LocalDm.Tests --no-build --filter $unitFilter -v q
            }
            else {
                Write-Host "[dotnet] dotnet test tests/LocalDm.Tests"
                dotnet test tests/LocalDm.Tests --no-build -v q
            }
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        }

        if ($runDotnetUi) {
            if ($uiFilter) {
                $uiSummary = if ($uiNames.Count -gt 5) { "共 $($uiNames.Count) 个测试类: $(($uiNames | Select-Object -First 5) -join ', ')..." } else { $uiFilter }
                Write-Host "[dotnet] 定向 UI 测试 LocalDm.UiTests ($uiSummary)"
                dotnet test tests/LocalDm.UiTests --no-build --filter $uiFilter -v q
            }
            else {
                Write-Host "[dotnet] dotnet test tests/LocalDm.UiTests"
                dotnet test tests/LocalDm.UiTests --no-build -v q
            }
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        }
    }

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
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

            if ($runFlutterAll) {
                Write-Host "[flutter] flutter test (apps/tablet)"
                & pwsh -NoProfile -File $flutterPs1 test
            }
            elseif ($flutterTestFiles.Count -gt 0) {
                Write-Host "[flutter] 定向测试 ($($flutterTestFiles -join ', '))"
                & pwsh -NoProfile -File $flutterPs1 test @flutterTestFiles
            }
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

            if ($runFlutterWeb) {
                Write-Host "[flutter] flutter build web (apps/tablet)"
                & pwsh -NoProfile -File $flutterPs1 build web --base-href=/app/
                if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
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
                if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
            }
            finally {
                Pop-Location
            }
        }
    }

    if ($passFile) {
        New-Item -ItemType Directory -Force (Split-Path $passFile) | Out-Null
        "$(Get-Date -Format 'yyyy-MM-dd HH:mm') 于 $repoRoot 通过" | Set-Content $passFile
    }
}
finally {
    Pop-Location
}
