# 在 xburner23412/localdm-ipa 镜像上跑云端全量检查（kyrieove 的 Actions 被禁用）。
# 用法：pwsh -File scripts/ci-mirror.ps1 [-Ref <分支或提交>]   默认检查本地 main
# 工作流用本地 main 的版本（推到镜像 ci/runner），被检查的代码推到 ci/target，分支拉得早也按最新检查跑。
# shortcut: ci/runner、ci/target 是固定分支，同一时间只能跑一个；要并行再按 SHA 起分支名。
param(
    [string]$Ref = 'main',
    [string]$MirrorRepo = 'xburner23412/localdm-ipa',
    [string]$GhUser = 'xburner23412'
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path $PSScriptRoot -Parent
Push-Location $repoRoot
try {
    git fetch -q origin
    $target = if (git rev-parse -q --verify "origin/$Ref" 2>$null) { "origin/$Ref" } else { $Ref }
    $sha = (git rev-parse $target).Trim()
    if ($LASTEXITCODE -ne 0) { throw "找不到 $Ref" }

    $tok = (& gh auth token --user $GhUser).Trim()
    if (-not $tok) { throw "未获取到 $GhUser 的 gh 登录令牌，请先确认 gh auth status。" }
    $env:GH_TOKEN = $tok
    $b64 = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("x-access-token:$tok"))
    # ci/* 不在工作流的 push 触发名单里，推送本身不会多跑一次
    & git -c credential.helper= -c "http.https://github.com/.extraheader=AUTHORIZATION: basic $b64" push -f "https://github.com/$MirrorRepo.git" "main:refs/heads/ci/runner" "${sha}:refs/heads/ci/target"
    if ($LASTEXITCODE -ne 0) { throw "推送到 $MirrorRepo 失败。" }

    $since = (Get-Date).ToUniversalTime().AddSeconds(-5)
    & gh workflow run full-check.yml --repo $MirrorRepo --ref ci/runner -f "ref=$sha"
    if ($LASTEXITCODE -ne 0) { throw "触发 full-check.yml 失败。" }

    $runId = $null
    for ($i = 0; $i -lt 15 -and -not $runId; $i++) {
        Start-Sleep -Seconds 3
        $runs = & gh run list --repo $MirrorRepo --workflow full-check.yml --branch ci/runner -L 3 --json databaseId,createdAt | ConvertFrom-Json
        $runId = ($runs | Where-Object { ([datetime]$_.createdAt).ToUniversalTime() -ge $since } | Select-Object -First 1).databaseId
    }
    if (-not $runId) { throw "没查到刚触发的运行记录。" }

    Write-Host "==> 云端检查 $target（$($sha.Substring(0,7))），运行 $runId：https://github.com/$MirrorRepo/actions/runs/$runId"
    & gh run watch $runId --repo $MirrorRepo --exit-status --interval 30 | Out-Null
    $exit = $LASTEXITCODE
    & gh run view $runId --repo $MirrorRepo
    if ($exit -ne 0) {
        Write-Host '==> 失败项：'
        # 日志里的颜色码夹在 failed 和测试名之间，先去掉再匹配
        & gh run view $runId --repo $MirrorRepo --log-failed |
            ForEach-Object { $_ -replace '\x1b\[[0-9;]*m', '' } |
            Select-String -Pattern 'failed [A-Z]|error [A-Z]+\d+|error TS\d+|● |npm error' |
            Select-Object -First 40 | ForEach-Object { $_.Line }
    }
    Write-Host "==> 云端全量检查退出码：$exit"
    exit $exit
}
finally { Pop-Location }
