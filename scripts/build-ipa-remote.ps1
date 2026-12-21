# 经由备用私有镜像仓库 xburner23412/localdm-ipa 触发云端 macOS 打包并拉回未签名 IPA。
# 用法：
#   pwsh -File scripts/build-ipa-remote.ps1                     # 默认打未签名 Release 候选包
#   pwsh -File scripts/build-ipa-remote.ps1 -Profile dev-client # 打开发调试壳（可连 Windows Metro 热更并跑全部 4 个原生 Swift 模块）
param(
    [string]$MirrorRepo = 'xburner23412/localdm-ipa',
    [string]$GhUser = 'xburner23412',
    [string]$Branch = 'main',
    [ValidateSet('release', 'dev-client')]
    [string]$Profile = 'release',
    [ValidateSet('macos-latest', 'macos-15', 'macos-15-intel')]
    [string]$Runner = 'macos-latest',
    [switch]$SkipDesignOracle,
    [switch]$SkipChecks
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path $PSScriptRoot -Parent
Push-Location $repoRoot
try {
    if ($Profile -eq 'release' -and -not $SkipDesignOracle) {
        & node (Join-Path $repoRoot 'scripts/verify-design-oracle.mjs') --check-signoff --platform rn
        if ($LASTEXITCODE -ne 0) {
            throw '当前前端界面代码尚未登记外部设计真值与用户看图签字记录，禁止触发云端 Release IPA 打包（如仅调试确需跳过请显式传 -SkipDesignOracle）。'
        }
    }
    $tok = (& gh auth token --user $GhUser).Trim()
    if (-not $tok) { throw "未获取到 $GhUser 的 gh 登录令牌，请先确认 gh auth status。" }
    $env:GH_TOKEN = $tok

    $b64 = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("x-access-token:$tok"))
    $remoteUrl = "https://github.com/$MirrorRepo.git"
    & git -c credential.helper= -c "http.https://github.com/.extraheader=AUTHORIZATION: basic $b64" push $remoteUrl "${Branch}:${Branch}"
    if ($LASTEXITCODE -ne 0) { throw "推送 $Branch 到 $MirrorRepo 失败。" }

    $wfArgs = @('workflow', 'run', 'tablet-ipa.yml', '--repo', $MirrorRepo, '--ref', $Branch, '-f', "profile=$Profile", '-f', "runner=$Runner", '-f', 'release_stage=candidate')
    if ($SkipChecks) { $wfArgs += @('-f', 'skip_checks=true') }
    $dispatch = & gh @wfArgs
    if ($LASTEXITCODE -ne 0) { throw "触发 tablet-ipa.yml (profile=$Profile, runner=$Runner) 失败。" }

    if (($dispatch -join ' ') -notmatch 'https://github\.com/[^/]+/[^/]+/actions/runs/(\d+)') {
        throw "触发请求未返回 CI run ID。请从 Actions 确认对应 run，避免下载到另一轮构建。"
    }
    $runId = $Matches[1]
    $commit = (& git rev-parse $Branch).Trim()

    Write-Host "正在等待云端打包完成 (Profile: $Profile, Run ID: $runId)..."
    & gh run watch $runId --repo $MirrorRepo --exit-status
    if ($LASTEXITCODE -ne 0) { throw "云端打包失败 (Run ID: $runId)。" }

    $isDevClient = ($Profile -eq 'dev-client')
    $artifactName = if ($isDevClient) { 'localdm-tablet-dev-ipa' } else { 'localdm-tablet-release-candidate' }
    $ipaFileName = if ($isDevClient) { 'localdm-tablet-dev-unsigned.ipa' } else { 'localdm-tablet-unsigned.ipa' }

    $dateTag = "$(Get-Date -Format 'yyyyMMdd')-$($commit.Substring(0, 8))-$runId"
    if ($isDevClient) { $dateTag = "$dateTag-dev" }
    $outDir = Join-Path $repoRoot "artifacts/ipa/candidates/$dateTag"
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

    if (-not $isDevClient) {
        $record = Get-Content (Join-Path $outDir 'build-record.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        $ipaHash = (Get-FileHash -LiteralPath $ipa -Algorithm SHA256).Hash
        if ($record.commit -ne $commit -or $record.run -ne "https://github.com/$MirrorRepo/actions/runs/$runId" -or $record.ipa_sha256 -ne $ipaHash) {
            throw '候选包、提交或 CI run 与构建记录不符。'
        }
        & gh run download $runId --repo $MirrorRepo -n localdm-tablet-symbols -D $outDir
        if ($LASTEXITCODE -ne 0) { throw "下载构建诊断文件失败 (Run ID: $runId)。" }
    }

    if (-not $isDevClient) {
        # 文件名直接写明状态，避免候选包没经过真机验收就发给所有人
        $ipa = (Rename-Item -LiteralPath $ipa -NewName 'localdm-tablet-未验收.ipa' -PassThru).FullName
    }

    $mb = [math]::Round((Get-Item -LiteralPath $ipa).Length / 1MB, 2)
    Write-Host "未签名候选 IPA ($Profile)：$ipa ($mb MB)"
    if ($isDevClient) {
        Write-Host "用 iloader 签名装上 iPad 后，运行以下命令即可热更新 JS 并测试全套原生模块："
        Write-Host "  pwsh -File apps/tablet-rn/scripts/dev-ipad.ps1 -DevClient"
    }
    else {
        Write-Host '等待签名包及 iPad 验收凭据。通过 validate-tablet-ipa.py --acceptance 后才进入分发目录。'
    }
}
finally {
    Pop-Location
}
