# 经由备用私有镜像仓库 xburner23412/localdm-ipa 触发云端 macOS 打包并拉回未签名 IPA。
param(
    [string]$MirrorRepo = 'xburner23412/localdm-ipa',
    [string]$GhUser = 'xburner23412',
    [string]$Branch = 'main'
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path $PSScriptRoot -Parent
Push-Location $repoRoot
try {
    $tok = (& gh auth token --user $GhUser).Trim()
    if (-not $tok) { throw "未获取到 $GhUser 的 gh 登录令牌，请先确认 gh auth status。" }
    $env:GH_TOKEN = $tok

    $b64 = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("x-access-token:$tok"))
    $remoteUrl = "https://github.com/$MirrorRepo.git"
    & git -c credential.helper= -c "http.https://github.com/.extraheader=AUTHORIZATION: basic $b64" push $remoteUrl "${Branch}:${Branch}"
    if ($LASTEXITCODE -ne 0) { throw "推送 $Branch 到 $MirrorRepo 失败。" }

    & gh workflow run tablet-ipa.yml --repo $MirrorRepo --ref $Branch
    if ($LASTEXITCODE -ne 0) { throw "触发 tablet-ipa.yml 失败。" }

    $runId = $null
    for ($i = 0; $i -lt 10; $i++) {
        Start-Sleep -Seconds 2
        $runId = (& gh run list --repo $MirrorRepo --workflow=tablet-ipa.yml -L 1 --json databaseId --jq '.[0].databaseId').Trim()
        if ($runId) { break }
    }
    if (-not $runId) { throw "未查询到刚触发的运行记录。" }

    Write-Host "正在等待云端打包完成 (Run ID: $runId)..."
    & gh run watch $runId --repo $MirrorRepo --exit-status
    if ($LASTEXITCODE -ne 0) { throw "云端打包失败 (Run ID: $runId)。" }

    $dateTag = (Get-Date -Format 'yyyyMMdd') + '-' + (& git rev-parse --short $Branch).Trim() # 同一天打多次不撞名
    $outDir = Join-Path $repoRoot "artifacts/ipa/$dateTag"
    New-Item -ItemType Directory -Force -Path $outDir | Out-Null
    & gh run download $runId --repo $MirrorRepo -n localdm-tablet-ipa -D $outDir
    if ($LASTEXITCODE -ne 0) { throw "下载 localdm-tablet-ipa 产物失败。" }

    $ipa = Join-Path $outDir 'localdm-tablet-unsigned.ipa'
    if (-not (Test-Path -LiteralPath $ipa)) { throw "未找到解压后的 IPA：$ipa" }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($ipa)
    try {
        # RN 版 .app 名随工程名变，只认 Payload/<任意>.app；Release 包必须内嵌 JS 包，否则装上是白屏
        $hasPlist = $zip.Entries | Where-Object { $_.FullName -match '^Payload/[^/]+\.app/Info\.plist$' }
        $hasBundle = $zip.Entries | Where-Object { $_.FullName -match '^Payload/[^/]+\.app/main\.jsbundle$' }
        if (-not $hasPlist -or -not $hasBundle) { throw "IPA 校验失败：缺少 Payload/*.app 的 Info.plist 或 main.jsbundle。" }
    }
    finally {
        $zip.Dispose()
    }

    $mb = [math]::Round((Get-Item -LiteralPath $ipa).Length / 1MB, 2)
    Write-Host "IPA 已就绪：$ipa ($mb MB)"
}
finally {
    Pop-Location
}
