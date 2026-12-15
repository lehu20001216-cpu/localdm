# 生成 LocalDm 的 Windows 发布物：自包含便携目录 + ZIP +（可选）安装器。
#
# 用法：
#   pwsh -File packaging/windows/Publish.ps1
#   pwsh -File packaging/windows/Publish.ps1 -SkipInstaller
#
# 明确不包含：stories/ 真实剧本、任何 caller key、运行数据库、日志。
# 运行数据在 %LOCALAPPDATA%\LocalDm，不在安装目录。

[CmdletBinding()]
param(
    [switch]$SkipInstaller,
    [switch]$ForceCheck,
    [string]$Configuration = 'Release'
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$publishDir = Join-Path $repo 'artifacts\publish\win-x64'
$artifacts = Join-Path $repo 'artifacts'
$zipPath = Join-Path $artifacts 'LocalDm-win-x64.zip'
$signingScript = Join-Path $repo 'scripts\sign-windows-artifacts.ps1'

# Formal publication is signed. Developer builds remain available through dotnet build/run.
$signToolPath = & pwsh -NoProfile -File $signingScript -Action Validate
if ($LASTEXITCODE -ne 0) { throw 'Trusted Windows code-signing configuration is missing or invalid; refusing to publish unsigned artifacts.' }
$signToolPath = [string]$signToolPath
$signingThumbprint = $env:LOCALDM_SIGNING_CERT_THUMBPRINT.Replace(' ', '').ToUpperInvariant()
$timestampUrl = $env:LOCALDM_TIMESTAMP_URL.Trim()

# 正式出包显式要求全量检查，局部检查的结果不能替代。
pwsh -NoProfile -File (Join-Path $repo 'scripts\check.ps1') -Full -ForceCheck:$ForceCheck
if ($LASTEXITCODE -ne 0) { throw "全套检查没过（scripts/check.ps1），不出包。" }

& node (Join-Path $repo 'scripts/verify-design-oracle.mjs') --check-signoff --platform pc
if ($LASTEXITCODE -ne 0) { throw '缺少当前 Windows 界面完整验收凭据，停止正式出包。' }

# -r win-x64 会往 packages.lock.json 加一个 target 弄脏主树，发布后还原。
$locks = Get-ChildItem -Path $repo -Recurse -Filter packages.lock.json | Where-Object { $_.FullName -notmatch '[\\/](bin|obj|node_modules)[\\/]' }
$lockBytes = @{}
foreach ($l in $locks) { $lockBytes[$l.FullName] = [IO.File]::ReadAllBytes($l.FullName) }
Write-Host "==> flutter build web (tablet backup web app)" -ForegroundColor Cyan
& pwsh -NoProfile -File (Join-Path $repo 'apps\tablet\tool\flutter.ps1') build web --release --no-web-resources-cdn --base-href /app/ | Out-Host
if ($LASTEXITCODE -ne 0) { throw "flutter build web failed with exit code $LASTEXITCODE" }
# 普通 dotnet build 会把 assets 还原成不带 win-x64 的版本，WPF 的 wpftmp 内层构建随后报 NETSDK1047：先显式按 RID 还原。
Write-Host "==> dotnet restore (win-x64)" -ForegroundColor Cyan
dotnet restore (Join-Path $repo 'src\LocalDm.App\LocalDm.App.csproj') -r win-x64 | Out-Host
if ($LASTEXITCODE -ne 0) {
    foreach ($k in $lockBytes.Keys) { [IO.File]::WriteAllBytes($k, $lockBytes[$k]) }
    throw "dotnet restore failed with exit code $LASTEXITCODE"
}
Write-Host "==> dotnet publish (self-contained win-x64)" -ForegroundColor Cyan
dotnet publish (Join-Path $repo 'src\LocalDm.App\LocalDm.App.csproj') `
    -c $Configuration `
    -r win-x64 `
    --self-contained true `
    -p:PublishProfile=WinX64 `
    -p:PublishDir="$publishDir\" | Out-Host

foreach ($k in $lockBytes.Keys) { [IO.File]::WriteAllBytes($k, $lockBytes[$k]) }
if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed with exit code $LASTEXITCODE" }
if (-not (Test-Path (Join-Path $publishDir 'LocalDm.exe'))) { throw 'LocalDm.exe missing from publish output' }
if (-not (Test-Path (Join-Path $publishDir 'wwwroot\app\index.html'))) { throw 'wwwroot\app\index.html missing from publish output' }

Write-Host '==> signing portable executables' -ForegroundColor Cyan
$executables = Get-ChildItem -Path $publishDir -Recurse -File -Filter '*.exe'
if (-not $executables) { throw 'No executable artifacts were found to sign.' }
& pwsh -NoProfile -File $signingScript -Action Sign -Path $executables.FullName
if ($LASTEXITCODE -ne 0) { throw "Windows executable signing failed with exit code $LASTEXITCODE" }

# 明确清掉任何可能混入的私有内容
$forbidden = @('stories', '.appdata', 'sessions.db', 'settings.json', 'secrets')
foreach ($name in $forbidden) {
    Get-ChildItem -Path $publishDir -Recurse -Force -Filter $name -ErrorAction SilentlyContinue |
        ForEach-Object {
            Write-Host "removing forbidden item: $($_.FullName)" -ForegroundColor Yellow
            Remove-Item $_.FullName -Recurse -Force
        }
}

Write-Host "==> portable zip" -ForegroundColor Cyan
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
Compress-Archive -Path (Join-Path $publishDir '*') -DestinationPath $zipPath -CompressionLevel Optimal
Write-Host "zip: $zipPath ($([math]::Round((Get-Item $zipPath).Length / 1MB, 1)) MB)"

# 安装器：只有在本机装有 Inno Setup 时才构建，不自动下载
$iscc = @(
    'C:\Program Files (x86)\Inno Setup 6\ISCC.exe',
    'C:\Program Files\Inno Setup 6\ISCC.exe',
    (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe')
) | Where-Object { Test-Path $_ } | Select-Object -First 1

$setupPath = Join-Path $artifacts 'LocalDm-Setup-x64.exe'
$builtInstaller = $false
if ($SkipInstaller) {
    Write-Host '==> installer skipped (-SkipInstaller)' -ForegroundColor Yellow
}
elseif (-not $iscc) {
    Write-Host '==> Inno Setup (ISCC.exe) not found; installer NOT built. Portable ZIP is available.' -ForegroundColor Yellow
    Write-Host '    Install Inno Setup 6 and re-run this script to produce LocalDm-Setup-x64.exe.'
}
else {
    Write-Host "==> building installer with $iscc" -ForegroundColor Cyan
    $signedUninstallerDir = Join-Path $artifacts 'signed-uninstaller'
    New-Item -ItemType Directory -Force -Path $signedUninstallerDir | Out-Null
    $signToolCommand = '"{0}" sign /sha1 {1} /fd SHA256 /tr "{2}" /td SHA256 $f' -f $signToolPath, $signingThumbprint, $timestampUrl
    $signToolArgument = "--signtool=LocalDmSign=$signToolCommand"
    & $iscc $signToolArgument "/DSourceDir=$publishDir" "/DOutputDir=$artifacts" "/DSignedUninstallerDir=$signedUninstallerDir" (Join-Path $PSScriptRoot 'LocalDm.iss')
    if ($LASTEXITCODE -ne 0) { throw "ISCC failed with exit code $LASTEXITCODE" }
    $uninstallerCopies = Get-ChildItem -LiteralPath $signedUninstallerDir -File -Filter '*.exe' | Select-Object -ExpandProperty FullName
    if (-not $uninstallerCopies) { throw 'Inno Setup did not emit a signed uninstaller verification artifact.' }
    & pwsh -NoProfile -File $signingScript -Action Verify -Path (@($setupPath) + $uninstallerCopies)
    if ($LASTEXITCODE -ne 0) { throw "Installer or uninstaller signature verification failed with exit code $LASTEXITCODE" }
    $builtInstaller = $true
    Write-Host "installer: $setupPath"
}

Write-Host '==> writing SHA256SUMS.txt and windows-build-record.json' -ForegroundColor Cyan
$releaseFiles = [System.Collections.Generic.List[string]]::new()
$releaseFiles.Add($zipPath)
if ($builtInstaller -and (Test-Path $setupPath)) {
    $releaseFiles.Add($setupPath)
}

$checksumLines = [System.Collections.Generic.List[string]]::new()
$artifactRecords = [System.Collections.Generic.List[object]]::new()
foreach ($filePath in $releaseFiles) {
    $item = Get-Item -LiteralPath $filePath
    $hash = (Get-FileHash -LiteralPath $filePath -Algorithm SHA256).Hash.ToLowerInvariant()
    $checksumLines.Add(('{0}  {1}' -f $hash, $item.Name))
    $artifactRecords.Add([ordered]@{
        name = $item.Name
        size_bytes = [int64]$item.Length
        sha256 = $hash
    })
}

$utf8NoBom = [System.Text.UTF8Encoding]::new($false)
$sha256Path = Join-Path $artifacts 'SHA256SUMS.txt'
[System.IO.File]::WriteAllText($sha256Path, (($checksumLines -join "`n") + "`n"), $utf8NoBom)

$gitCommit = (& git -C $repo rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0) { throw "git rev-parse HEAD failed with exit code $LASTEXITCODE" }
$gitDirty = [bool]((& git -C $repo status --porcelain --untracked-files=normal) -join '')
if ($LASTEXITCODE -ne 0) { throw "git status failed with exit code $LASTEXITCODE" }

$buildRecord = [ordered]@{
    commit = $gitCommit
    dirty = $gitDirty
    configuration = $Configuration
    built_at_utc = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    artifacts = $artifactRecords
}
$buildRecordPath = Join-Path $artifacts 'windows-build-record.json'
$buildRecordJson = ($buildRecord | ConvertTo-Json -Depth 5).Replace("`r`n", "`n") + "`n"
[System.IO.File]::WriteAllText($buildRecordPath, $buildRecordJson, $utf8NoBom)

Write-Host ''
Write-Host '=== 发布物清单 ===' -ForegroundColor Green
Get-ChildItem $artifacts -File | Select-Object Name, @{N = 'MB'; E = { [math]::Round($_.Length / 1MB, 1) } } | Format-Table -AutoSize | Out-Host
Get-ChildItem $publishDir -File | Measure-Object -Property Length -Sum |
    ForEach-Object { Write-Host ("publish dir: {0} files, {1:N1} MB" -f $_.Count, ($_.Sum / 1MB)) }
