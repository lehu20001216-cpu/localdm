param(
    [switch]$StagedOnly
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $repoRoot
try {
    $runDotnet = $true
    $runFlutter = $true
    $runAndroidKotlin = $false

    if ($StagedOnly) {
        $staged = @(git diff --cached --name-only)
        $runDotnet = [bool]($staged | Where-Object { $_ -match '^(src|tests)/|^LocalDm\.slnx$|^Directory\.(Build|Packages)\.props$|^global\.json$' })
        $runFlutter = [bool]($staged | Where-Object { $_ -match '^apps/tablet/(lib|test)/|^apps/tablet/pubspec\.|^apps/tablet/dart_test\.yaml$' })
        $runAndroidKotlin = [bool]($staged | Where-Object { $_ -match '^apps/tablet/android/' })

        if (-not $runDotnet -and -not $runFlutter -and -not $runAndroidKotlin) {
            Write-Host "仅改动文档或脚本，跳过构建与测试。"
            exit 0
        }
    }

    if ($runDotnet) {
        # 清理可能残留并锁住测试 DLL 的僵尸测试进程，避免 MSB3026 重试 10 次。
        $stale = Get-Process LocalDm.Tests, LocalDm.UiTests -ErrorAction SilentlyContinue
        if ($stale) {
            Write-Host "清理残留测试进程：$($stale.Id -join ', ')"
            $stale | Stop-Process -Force -ErrorAction SilentlyContinue
            Start-Sleep -Milliseconds 400
        }

        Write-Host "[dotnet 1/3] dotnet build LocalDm.slnx"
        dotnet build LocalDm.slnx --no-restore -v q
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

        Write-Host "[dotnet 2/3] dotnet test tests/LocalDm.Tests"
        dotnet test tests/LocalDm.Tests --no-build -v q
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

        Write-Host "[dotnet 3/3] dotnet test tests/LocalDm.UiTests"
        dotnet test tests/LocalDm.UiTests --no-build -v q
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }

    $flutterPs1 = Join-Path $repoRoot "apps\tablet\tool\flutter.ps1"
    if ($runFlutter) {
        if (Test-Path (Join-Path $repoRoot ".tools\flutter\bin\flutter.bat")) {
            Write-Host "[flutter 1/2] flutter analyze (apps/tablet)"
            & pwsh -NoProfile -File $flutterPs1 analyze
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

            Write-Host "[flutter 2/2] flutter test (apps/tablet)"
            & pwsh -NoProfile -File $flutterPs1 test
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
