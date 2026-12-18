param(
    [switch]$NoOpen,
    [switch]$UnsignedDev
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path $PSScriptRoot -Parent
$appProject = Join-Path $repoRoot 'src/LocalDm.App/LocalDm.App.csproj'
$exe = Join-Path $repoRoot 'artifacts/publish/win-x64/LocalDm.exe'

if ($UnsignedDev) {
    Write-Host '使用本地未签名开发模式（-UnsignedDev，仅限本机开发测试，跳过正式签名发布）……'
    & dotnet build $appProject -c Debug
    if ($LASTEXITCODE -ne 0) { throw '本地未签名开发版构建失败。' }
    Start-Process -FilePath 'dotnet' -ArgumentList @('run', '--project', $appProject, '-c', 'Debug', '--no-build') -WorkingDirectory $repoRoot
    Write-Host '已打开本局主持（本地未签名开发版，仅限本机开发测试，不可对外分发）。'
    Write-Host '平板入口在剧本库页顶部：二维码和网址软件一打开就有。'
    return
}

# 发布版比源码旧（或还没有）就先重新发布，保证启动的永远是最新代码。
$newest = Get-ChildItem (Join-Path $repoRoot 'src') -Recurse -File -Include *.cs, *.xaml, *.razor, *.css, *.js, *.csproj, *.py |
    Where-Object { $_.FullName -notmatch '\\(bin|obj)\\' } |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not (Test-Path -LiteralPath $exe) -or ($newest -and $newest.LastWriteTime -gt (Get-Item -LiteralPath $exe).LastWriteTime)) {
    $hasSigningEnv = -not [string]::IsNullOrWhiteSpace($env:LOCALDM_SIGNING_CERT_THUMBPRINT) -and -not [string]::IsNullOrWhiteSpace($env:LOCALDM_TIMESTAMP_URL)
    if (-not $hasSigningEnv) {
        throw @"
本机未配置 Windows 代码签名证书（缺少 LOCALDM_SIGNING_CERT_THUMBPRINT 或 LOCALDM_TIMESTAMP_URL），正式发布校验已拦截未签名出包。
如仅需本机开发调试，请显式使用未签名开发模式：
  pwsh -NoProfile -File scripts/start-local-test.ps1 -UnsignedDev
或直接运行：
  dotnet run --project src/LocalDm.App/LocalDm.App.csproj
"@
    }

    Write-Host '发布版不是最新，正在重新发布（约 1–2 分钟）……'
    Get-Process LocalDm -ErrorAction SilentlyContinue | Where-Object Path -eq $exe | Stop-Process -Force
    & pwsh -NoProfile -File (Join-Path $repoRoot 'packaging/windows/Publish.ps1') -SkipInstaller | Out-Null
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $exe)) {
        throw @"
重新发布失败（若因本机签名证书不可用，请改用未签名本地开发模式）：
  pwsh -NoProfile -File scripts/start-local-test.ps1 -UnsignedDev
或直接运行：
  dotnet run --project src/LocalDm.App/LocalDm.App.csproj
"@
    }
}

if (-not (Get-Process LocalDm -ErrorAction SilentlyContinue | Where-Object Path -eq $exe)) {
    Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe -Parent)
}
Write-Host '已打开本局主持（最新发布版）。'
Write-Host '平板入口在剧本库页顶部：二维码和网址软件一打开就有。'
