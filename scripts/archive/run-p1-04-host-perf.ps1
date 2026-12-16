$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$evidencePath = Join-Path $repo 'docs\evidence\p1-04-webview2-host-perf-20261210.json'
$previousEvidencePath = $env:LOCALDM_P1_04_EVIDENCE_PATH

Push-Location $repo
try {
    $env:LOCALDM_P1_04_EVIDENCE_PATH = $evidencePath
    npm --prefix apps/pc-ui run build
    if ($LASTEXITCODE -ne 0) { throw "PC UI build failed with exit code $LASTEXITCODE." }

    dotnet test tests/LocalDm.UiTests --filter 'FullyQualifiedName~P1_04_ProductionHostReplayUsesRealIpcAndUpdatesSubtitle' --no-restore
    if ($LASTEXITCODE -ne 0) { throw "P1-04 UI test failed with exit code $LASTEXITCODE." }
}
finally {
    if ($null -eq $previousEvidencePath) {
        Remove-Item Env:LOCALDM_P1_04_EVIDENCE_PATH -ErrorAction SilentlyContinue
    }
    else {
        $env:LOCALDM_P1_04_EVIDENCE_PATH = $previousEvidencePath
    }
    Pop-Location
}
