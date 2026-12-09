# 经由备用私有镜像仓库 xburner23412/localdm-ipa 触发云端 macOS 打包并拉回未签名 IPA。
# 用法：
#   pwsh -File scripts/build-ipa-remote.ps1                     # 默认打 Release 正式离线包
#   pwsh -File scripts/build-ipa-remote.ps1 -Profile dev-client # 打开发调试壳（可连 Windows Metro 热更并跑全部 4 个原生 Swift 模块）
param(
    [string]$MirrorRepo = 'xburner23412/localdm-ipa',
    [string]$GhUser = 'xburner23412',
    [string]$Branch = 'main',
    [ValidateSet('release', 'dev-client')]
    [string]$Profile = 'release',
    [ValidateSet('macos-26-intel', 'macos-15-intel', 'macos-latest', 'macos-15')]
    [string]$Runner = 'macos-26-intel'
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

    & gh workflow run tablet-ipa.yml --repo $MirrorRepo --ref $Branch -f "profile=$Profile" -f "runner=$Runner"
    if ($LASTEXITCODE -ne 0) { throw "触发 tablet-ipa.yml (profile=$Profile, runner=$Runner) 失败。" }

    $runId = $null
    for ($i = 0; $i -lt 10; $i++) {
        Start-Sleep -Seconds 2
        $runId = (& gh run list --repo $MirrorRepo --workflow=tablet-ipa.yml -L 1 --json databaseId --jq '.[0].databaseId').Trim()
        if ($runId) { break }
    }
    if (-not $runId) { throw "未查询到刚触发的运行记录。" }

    Write-Host "正在等待云端打包完成 (Profile: $Profile, Run ID: $runId)..."
    & gh run watch $runId --repo $MirrorRepo --exit-status
    if ($LASTEXITCODE -ne 0) { throw "云端打包失败 (Run ID: $runId)。" }

    $isDevClient = ($Profile -eq 'dev-client')
    $artifactName = if ($isDevClient) { 'localdm-tablet-dev-ipa' } else { 'localdm-tablet-ipa' }
    $ipaFileName = if ($isDevClient) { 'localdm-tablet-dev-unsigned.ipa' } else { 'localdm-tablet-unsigned.ipa' }

    $dateTag = (Get-Date -Format 'yyyyMMdd') + '-' + (& git rev-parse --short $Branch).Trim() # 同一天打多次不撞名
    if ($isDevClient) { $dateTag = "$dateTag-dev" }
    $outDir = Join-Path $repoRoot "artifacts/ipa/$dateTag"
    New-Item -ItemType Directory -Force -Path $outDir | Out-Null
    & gh run download $runId --repo $MirrorRepo -n $artifactName -D $outDir
    if ($LASTEXITCODE -ne 0) { throw "下载 $artifactName 产物失败。" }

    $ipa = Join-Path $outDir $ipaFileName
    if (-not (Test-Path -LiteralPath $ipa)) { throw "未找到解压后的 IPA：$ipa" }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($ipa)
    try {
        # RN 版 .app 名随工程名变，只认 Payload/<任意>.app
        $hasPlist = $zip.Entries | Where-Object { $_.FullName -match '^Payload/[^/]+\.app/Info\.plist$' }
        if (-not $hasPlist) { throw "IPA 校验失败：缺少 Payload/*.app/Info.plist。" }
        if (-not $isDevClient) {
            # Release 包必须内嵌 JS 包，否则装上是白屏；dev-client 调试壳走局域网 Metro 热更新
            $hasBundle = $zip.Entries | Where-Object { $_.FullName -match '^Payload/[^/]+\.app/main\.jsbundle$' }
            if (-not $hasBundle) { throw "IPA 校验失败：Release 包缺少 Payload/*.app/main.jsbundle。" }
        }
    }
    finally {
        $zip.Dispose()
    }

    $mb = [math]::Round((Get-Item -LiteralPath $ipa).Length / 1MB, 2)
    Write-Host "IPA 已就绪 ($Profile)：$ipa ($mb MB)"
    if ($isDevClient) {
        Write-Host "用 iloader 签名装上 iPad 后，运行以下命令即可热更新 JS 并测试全套原生模块："
        Write-Host "  pwsh -File apps/tablet-rn/scripts/dev-ipad.ps1 -DevClient"
    }
}
finally {
    Pop-Location
}
