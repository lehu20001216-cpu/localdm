param(
    [Parameter(Mandatory)]
    [string]$Title,
    [string]$Out = 'rehearsal-scorecard.md',
    [string]$Data
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
try {
    $project = Join-Path $PSScriptRoot '../tools/LocalDm.Probe/LocalDm.Probe.csproj'
    $probeArgs = @('--rehearsal', '--title', $Title, '--out', $Out)
    if ($Data) { $probeArgs += @('--data', $Data) }
    & dotnet run --project $project --no-restore -- @probeArgs 2>&1 | Out-Null
    $result = $LASTEXITCODE
}
catch {
    $result = 2
}

if ($result -eq 0) { Write-Output '通过' } else { Write-Output '不通过' }
exit $result
