param(
    [switch]$StagedOnly
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $repoRoot
try {
    $runDotnetFull = -not $StagedOnly
    $runDotnetUnit = -not $StagedOnly
    $runDotnetUi = -not $StagedOnly
    $unitFilter = $null
    $uiFilter = $null
    $runFlutterAll = -not $StagedOnly
    $flutterTestFiles = @()
    $runFlutterAnalyze = -not $StagedOnly
    $runAndroidKotlin = $false

    if ($StagedOnly) {
        $staged = @(git diff --cached --name-only)
        $changedCoreOrInfra = [bool]($staged | Where-Object { $_ -match '^src/(LocalDm\.Core|LocalDm\.Infrastructure|LocalDm\.Tablet)/' })
        $changedApp = [bool]($staged | Where-Object { $_ -match '^src/LocalDm\.App/' })
        $changedProbe = [bool]($staged | Where-Object { $_ -match '^tools/LocalDm\.Probe/' })
        $changedBuild = [bool]($staged | Where-Object { $_ -match '^LocalDm\.slnx$|^Directory\.(Build|Packages)\.props$|^global\.json$' })
        $changedUnitTests = @($staged | Where-Object { $_ -match '^tests/LocalDm\.Tests/.*\.cs$' })
        $changedUiTests = @($staged | Where-Object { $_ -match '^tests/LocalDm\.UiTests/.*\.cs$' })

        if ($changedBuild -or $changedApp) {
            $runDotnetFull = $true
            $runDotnetUnit = $true
            $runDotnetUi = $true
        }
        elseif ($changedCoreOrInfra) {
            $runDotnetFull = $true
            $runDotnetUnit = $true
            # 仅改后端/平板服务未改 WPF App 时，提交前跳过 1 分钟的 WPF UI 测试（全量 check.ps1 仍会覆盖）。
            $runDotnetUi = $false
        }
        elseif ($changedProbe) {
            $runDotnetFull = $true
        }
        else {
            if ($changedUnitTests.Count -gt 0) {
                $runDotnetUnit = $true
                $names = @($changedUnitTests | ForEach-Object { [System.IO.Path]::GetFileNameWithoutExtension($_) } | Select-Object -Unique)
                if ($names.Count -gt 0 -and $names.Count -le 6) {
                    $unitFilter = ($names | ForEach-Object { "FullyQualifiedName~$_" }) -join '|'
                }
            }
            if ($changedUiTests.Count -gt 0) {
                $runDotnetUi = $true
                $names = @($changedUiTests | ForEach-Object { [System.IO.Path]::GetFileNameWithoutExtension($_) } | Select-Object -Unique)
                if ($names.Count -gt 0 -and $names.Count -le 6) {
                    $uiFilter = ($names | ForEach-Object { "FullyQualifiedName~$_" }) -join '|'
                }
            }
        }

        $changedFlutterLib = [bool]($staged | Where-Object { $_ -match '^apps/tablet/lib/|^apps/tablet/pubspec\.|^apps/tablet/dart_test\.yaml$' })
        $changedFlutterTests = @($staged | Where-Object { $_ -match '^apps/tablet/test/.*_test\.dart$' })
        $changedIosNative = [bool]($staged | Where-Object { $_ -match '^apps/tablet/ios/' })
        if ($changedFlutterLib) {
            $runFlutterAnalyze = $true
            $runFlutterAll = $true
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

        if (-not $runDotnetFull -and -not $runDotnetUnit -and -not $runDotnetUi -and -not $runFlutterAnalyze -and -not $runAndroidKotlin) {
            Write-Host "仅改动文档或脚本，跳过构建与测试。"
            exit 0
        }
    }

    if ($runDotnetFull -or $runDotnetUnit -or $runDotnetUi) {
        $stale = Get-Process LocalDm.Tests, LocalDm.UiTests -ErrorAction SilentlyContinue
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
                Write-Host "[dotnet] 定向单测 LocalDm.Tests ($unitFilter)"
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
                Write-Host "[dotnet] 定向 UI 测试 LocalDm.UiTests ($uiFilter)"
                dotnet test tests/LocalDm.UiTests --no-build --filter $uiFilter -v q
            }
            else {
                Write-Host "[dotnet] dotnet test tests/LocalDm.UiTests"
                dotnet test tests/LocalDm.UiTests --no-build -v q
            }
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        }
    }

    $flutterPs1 = Join-Path $repoRoot "apps\tablet\tool\flutter.ps1"
    if ($runFlutterAnalyze) {
        if (Test-Path (Join-Path $repoRoot ".tools\flutter\bin\flutter.bat")) {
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
        }
        else {
            Write-Host "[flutter] 跳过：未找到 .tools\flutter\bin\flutter.bat"
        }
    }

    if ($runAndroidKotlin) {
        $gradlew = Join-Path $repoRoot "apps\tablet\android\gradlew.bat"
        if (Test-Path $gradlew) {
            Write-Host "[android] gradlew :app:compileDebugKotlin"
            $tools = Join-Path $repoRoot ".tools"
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
}
finally {
    Pop-Location
}
