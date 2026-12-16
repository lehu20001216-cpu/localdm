# 审查别人交回的分支：拉取 → 独立 worktree → 按分支差异检查（-Full 才全量）→ 可疑测试连跑 → 删 worktree。
# 用法：pwsh -File scripts/review-branch.ps1 -Ref <分支或提交> [-Flaky <测试类名>] [-Times 3] [-Keep] [-Blind] [-BlindOutDir <目录>]
#   -Flaky 例：ReleaseSmokeTests（在 LocalDm.UiTests 里连跑 -Times 次，判断是不是间歇性卡死/失败）
#   -Keep  保留 worktree 方便继续排查；不加则结束后删除
#   -Since <上次审过的提交>  复审修复：只按两次之间改到的文件定向检查，不跑全量（交回小修复时必用）
#   -Blind 盲审模式：隐藏原始分支名与提交 SHA，使用中性 worktree 名，检查完成后生成脱敏代码盲审包
param(
    [Parameter(Mandatory)][string]$Ref,
    [string]$Flaky,
    [int]$Times = 3,
    [switch]$Keep,
    [switch]$Full,
    [string]$Since,
    [switch]$Blind,
    [string]$BlindOutDir
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $repoRoot
try {
    git fetch -q origin
    $target = if (git rev-parse -q --verify "origin/$Ref" 2>$null) { "origin/$Ref" } else { $Ref }
    $sha = git rev-parse --short $target
    if ($LASTEXITCODE -ne 0) { throw "找不到 $Ref" }

    $reviewToken = if ($Blind) { "blind-" + ([guid]::NewGuid().ToString('N').Substring(0, 8)) } else { "" }
    $worktreeName = if ($Blind) { "dm-review-$reviewToken" } else { "dm-review-$sha" }
    $worktree = Join-Path (Split-Path $repoRoot) $worktreeName
    if (Test-Path $worktree) { git worktree remove --force $worktree 2>$null }
    git worktree add -q --detach $worktree $target
    if ($Blind) {
        Write-Host "==> 盲审任务 $reviewToken（已隐藏分支名与提交标识），worktree：$worktree"
    } else {
        Write-Host "==> 审查 $target（$sha），worktree：$worktree"
    }

    Push-Location $worktree
    try {
        $base = if ($Since) { $Since } else { git merge-base HEAD main origin/main }
        if ($base -eq (git rev-parse HEAD) -and !$Since) { $base = 'HEAD^' }
        if ($Full -or $Flaky -or (git diff --name-only $base HEAD -- src tests tools/LocalDm.Probe)) {
            pwsh -NoProfile -File scripts/sync-local-fixtures.ps1
            if ($LASTEXITCODE -ne 0) { throw '同步测试数据失败' }
        }
        # 用主仓库当前的 check.ps1，不用分支自带的：分支拉得早就会缺后来加的检查（11-29 两条分支漏查 RN）
        Copy-Item (Join-Path $repoRoot 'scripts/check.ps1') scripts/check.ps1 -Force
        if ($Blind) {
            Write-Host "==> 检查脚本来自主仓库（盲审模式）"
        } else {
            Write-Host "==> 检查脚本来自主仓库 $(git -C $repoRoot rev-parse --short HEAD)"
        }
        if ($Full) { pwsh -NoProfile -File scripts/check.ps1 -Full }
        else { pwsh -NoProfile -File scripts/check.ps1 -Since $base }
        $checkExit = $LASTEXITCODE

        if ($Flaky -and $checkExit -eq 0) {
            if (!$Full) { dotnet build tests/LocalDm.UiTests -v q; if ($LASTEXITCODE) { throw "UI 测试构建失败" } }
            for ($i = 1; $i -le $Times; $i++) {
                $start = Get-Date
                dotnet test tests/LocalDm.UiTests --no-build --filter "FullyQualifiedName~$Flaky" -v q | Out-Null
                Write-Host ("==> {0} 第 {1}/{2} 次：{3}，{4:N0} 秒" -f $Flaky, $i, $Times, $(if ($LASTEXITCODE -eq 0) { '通过' } else { '失败' }), ((Get-Date) - $start).TotalSeconds)
            }
        }

        if ($Blind) {
            $outDir = if ($BlindOutDir) { $BlindOutDir } else { Join-Path $repoRoot (".dev-data/blind-review-code/$reviewToken") }
            $prepScript = Join-Path $repoRoot 'scripts/prepare-blind-review.mjs'
            node $prepScript --code --repo-root $worktree --base $base --head HEAD --out-dir $outDir
            if ($LASTEXITCODE -ne 0 -and $checkExit -eq 0) { $checkExit = $LASTEXITCODE }
        }
    }
    finally { Pop-Location }

    if (-not $Keep) {
        # node_modules 路径太深，git worktree remove 会报 Filename too long，用 \\?\ 前缀删
        cmd /c "rd /s /q \\?\$worktree"
        git worktree prune
        Write-Host "==> 已删除 worktree"
    }
    Write-Host "==> $(if ($Full) { "全量检查" } else { "定向检查" })退出码：$checkExit"
    exit $checkExit
}
finally { Pop-Location }
