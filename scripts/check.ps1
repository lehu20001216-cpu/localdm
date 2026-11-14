$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $repoRoot
try {
    Write-Host "[1/4] dotnet build LocalDm.slnx"
    dotnet build LocalDm.slnx --no-restore -v q
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "[2/4] dotnet test tests/LocalDm.Tests"
    dotnet test tests/LocalDm.Tests --no-build -v q
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "[3/4] dotnet test tests/LocalDm.UiTests"
    dotnet test tests/LocalDm.UiTests --no-build -v q
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    $flutterBat = Join-Path $repoRoot ".tools\flutter\bin\flutter.bat"
    if (Test-Path $flutterBat) {
        Write-Host "[4/4] flutter test (apps/tablet)"
        $env:PUB_CACHE = Join-Path $repoRoot ".tools\pub-cache"
        $env:PATH = "$(Join-Path $repoRoot '.tools\flutter\bin');$env:PATH"
        Push-Location (Join-Path $repoRoot "apps\tablet")
        try {
            & $flutterBat analyze
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
            & $flutterBat test
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        }
        finally {
            Pop-Location
        }
    }
    else {
        Write-Host "[4/4] 跳过 flutter test：未找到 .tools\flutter\bin\flutter.bat"
    }
}
finally {
    Pop-Location
}
