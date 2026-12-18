# 审查别人交回的分支或 PR：拉取 → 独立 worktree + 隔离运行数据目录 → 按差异检查（-Full 才全量）→ 可疑测试连跑 → 删 worktree → 输出汇总。
# 用法：
#   pwsh -File scripts/review-branch.ps1 -Ref <分支或提交> [-Flaky <测试类名>] [-Times 3] [-Keep] [-Full] [-Since <提交>] [-Blind] [-BlindOutDir <目录>]
#   pwsh -File scripts/review-branch.ps1 -Pr <PR编号> [-Full] [-Keep] [-Blind]
#   pwsh -File scripts/review-branch.ps1 -Ref pr/<PR编号> [-Full] [-Keep] [-Blind]
#   -Flaky 例：ReleaseSmokeTests（在 LocalDm.UiTests 里连跑 -Times 次，判断是不是间歇性卡死/失败）
#   -Keep  保留 worktree 方便继续排查；不加则结束后无论成功或失败均自动清理
#   -Since <上次审过的提交>  复审修复：只按两次之间改到的文件定向检查，不跑全量（交回小修复时必用）
#   -Blind 开启匿名盲审模式：隐藏原始分支名/PR号/SHA，使用中性 worktree 名称并在检查后生成匿名代码差异盲审包
param(
    [string]$Ref,
    [int]$Pr,
    [string]$Flaky,
    [int]$Times = 3,
    [switch]$Keep,
    [switch]$Full,
    [string]$Since,
    [switch]$Blind,
    [string]$BlindOutDir
)

$ErrorActionPreference = "Stop"
$totalWatch = [System.Diagnostics.Stopwatch]::StartNew()

if ($Pr -gt 0 -and -not [string]::IsNullOrWhiteSpace($Ref)) {
    throw '请只指定 -Pr 或 -Ref 其中之一，不要同时传入。'
}
if ($Pr -le 0 -and [string]::IsNullOrWhiteSpace($Ref)) {
    throw '请指定要审查的目标：-Ref <分支/提交/pr/编号> 或 -Pr <编号>'
}

$prNumber = $Pr
if ($prNumber -le 0 -and $Ref -match '^(?:pr/|#)(\d+)$') {
    $prNumber = [int]$Matches[1]
}

$repoRoot = Split-Path -Parent $PSScriptRoot
$worktree = $null
$blindToken = if ($Blind) { "BLIND-" + ([guid]::NewGuid().ToString('N').Substring(0, 8).ToUpperInvariant()) } else { $null }
$targetLabel = if ($Blind) { $blindToken } elseif ($prNumber -gt 0) { "PR #$prNumber" } else { $Ref }
$sha = 'unknown'
$scopeLabel = if ($Full) { '全量检查 (-Full)' } elseif ($Since) { if ($Blind) { '定向复审 (-Since)' } else { "定向复审 (-Since $Since)" } } else { '按分支差异定向检查' }
$checkExit = 1
$errorNote = $null
$blindPacketDir = $null

Push-Location $repoRoot
try {
    if ($prNumber -gt 0) {
        $prRef = "refs/remotes/origin/pr-$prNumber"
        if ($Blind) { Write-Host "==> 拉取待盲审目标（$blindToken）..." }
        else { Write-Host "==> 拉取 PR #$prNumber ..." }
        git fetch -q origin "pull/${prNumber}/head:${prRef}"
        if ($LASTEXITCODE -ne 0) { throw "拉取待审 PR 失败，请确认 PR 编号存在且远端可访问" }
        $target = $prRef
    }
    else {
        git fetch -q origin
        $target = if (git rev-parse -q --verify "origin/$Ref" 2>$null) { "origin/$Ref" } else { $Ref }
    }

    $sha = (git rev-parse --short $target 2>$null)
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($sha)) {
        throw "找不到目标引用：$targetLabel"
    }

    $worktreeLeaf = if ($Blind) { "dm-review-$blindToken" } elseif ($prNumber -gt 0) { "dm-review-pr$prNumber-$sha" } else { "dm-review-$sha" }
    $worktree = Join-Path (Split-Path $repoRoot) $worktreeLeaf
    if (Test-Path $worktree) {
        git worktree remove --force $worktree 2>$null
        if (Test-Path $worktree) {
            if ($IsWindows -or $env:OS -eq 'Windows_NT') { cmd /c "rd /s /q \\?\$worktree" }
            else { Remove-Item -Recurse -Force $worktree }
        }
        git worktree prune
    }

    git worktree add -q --detach $worktree $target
    if ($LASTEXITCODE -ne 0) { throw "创建隔离 worktree 失败：$worktree" }
    if ($Blind) { Write-Host "==> 盲审令牌 $blindToken，隔离 worktree：$worktree" }
    else { Write-Host "==> 审查 $targetLabel（$sha），隔离 worktree：$worktree" }

    # 严格隔离运行态与用户数据目录，同时保留 NuGet / pnpm / Android SDK 等本机工具链缓存
    $origLocalAppData = [Environment]::GetEnvironmentVariable('LOCALAPPDATA', 'Process')
    $origAppData = [Environment]::GetEnvironmentVariable('APPDATA', 'Process')
    $origUserProfile = [Environment]::GetEnvironmentVariable('USERPROFILE', 'Process')

    $isoRoot = Join-Path $worktree '.review-isolated-env'
    $isoDirs = @{
        LOCALAPPDATA              = Join-Path $isoRoot 'localappdata'
        APPDATA                   = Join-Path $isoRoot 'appdata'
        TEMP                      = Join-Path $isoRoot 'temp'
        TMP                       = Join-Path $isoRoot 'temp'
        LOCALDM_DATA_ROOT         = Join-Path $isoRoot 'data'
        WEBVIEW2_USER_DATA_FOLDER = Join-Path $isoRoot 'webview2'
    }

    $preservedCaches = @{}
    if (-not [string]::IsNullOrWhiteSpace($origUserProfile)) {
        $preservedCaches['NUGET_PACKAGES'] = Join-Path $origUserProfile '.nuget\packages'
    }
    if (-not [string]::IsNullOrWhiteSpace($origLocalAppData)) {
        $preservedCaches['NUGET_HTTP_CACHE_PATH'] = Join-Path $origLocalAppData 'NuGet\v3-cache'
        $preservedCaches['PNPM_HOME'] = Join-Path $origLocalAppData 'pnpm'
        $preservedCaches['npm_config_store_dir'] = Join-Path $origLocalAppData 'pnpm\store'
        $defaultAndroidSdk = Join-Path $origLocalAppData 'Android\Sdk'
        if (Test-Path $defaultAndroidSdk) {
            $preservedCaches['ANDROID_HOME'] = $defaultAndroidSdk
            $preservedCaches['ANDROID_SDK_ROOT'] = $defaultAndroidSdk
        }
    }

    $savedEnv = @{}
    foreach ($key in $preservedCaches.Keys) {
        $existing = [Environment]::GetEnvironmentVariable($key, 'Process')
        if ([string]::IsNullOrWhiteSpace($existing)) {
            $savedEnv[$key] = $existing
            [Environment]::SetEnvironmentVariable($key, $preservedCaches[$key], 'Process')
        }
    }
    foreach ($key in $isoDirs.Keys) {
        $savedEnv[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
        New-Item -ItemType Directory -Force -Path $isoDirs[$key] | Out-Null
        [Environment]::SetEnvironmentVariable($key, $isoDirs[$key], 'Process')
    }
    if (-not [string]::IsNullOrWhiteSpace($origAppData)) {
        $origNuGetConfig = Join-Path $origAppData 'NuGet\NuGet.Config'
        if (Test-Path $origNuGetConfig) {
            $isoNuGetDir = Join-Path $isoDirs['APPDATA'] 'NuGet'
            New-Item -ItemType Directory -Force -Path $isoNuGetDir | Out-Null
            Copy-Item $origNuGetConfig (Join-Path $isoNuGetDir 'NuGet.Config') -Force
        }
    }
    Write-Host "==> 已隔离运行数据环境（保留本机工具链缓存）：$isoRoot"

    Push-Location $worktree
    try {
        $base = if ($Since) { $Since } else { git merge-base HEAD main origin/main }
        if ($base -eq (git rev-parse HEAD) -and !$Since) { $base = 'HEAD^' }
        if (-not $Full -and -not $Since) {
            $scopeLabel = if ($Blind) { '按分支差异定向检查（盲审模式）' } else { "按分支差异定向检查（基线 $(git rev-parse --short $base)）" }
        }

        if ($Full -or $Flaky -or (git diff --name-only $base HEAD -- src tests tools/LocalDm.Probe)) {
            $syncScript = Join-Path $worktree 'scripts/sync-local-fixtures.ps1'
            if (Test-Path $syncScript) {
                pwsh -NoProfile -File $syncScript
                if ($LASTEXITCODE -ne 0) { throw '同步测试数据失败' }
            }
        }

        # 用主仓库当前的 check.ps1 与 resolve-ci-scope.mjs，不用分支自带的：分支拉得早就会缺后来加的检查（11-29 两条分支漏查 RN）
        Copy-Item (Join-Path $repoRoot 'scripts/check.ps1') (Join-Path $worktree 'scripts/check.ps1') -Force
        Copy-Item (Join-Path $repoRoot 'scripts/resolve-ci-scope.mjs') (Join-Path $worktree 'scripts/resolve-ci-scope.mjs') -Force
        if ($Blind) { Write-Host "==> 检查脚本来自主仓库（盲审模式）" }
        else { Write-Host "==> 检查脚本来自主仓库 $(git -C $repoRoot rev-parse --short HEAD)" }

        if ($Full) { pwsh -NoProfile -File scripts/check.ps1 -Full }
        else { pwsh -NoProfile -File scripts/check.ps1 -Since $base }
        $checkExit = $LASTEXITCODE

        if ($Blind) {
            $blindPacketDir = if (-not [string]::IsNullOrWhiteSpace($BlindOutDir)) {
                $BlindOutDir
            } else {
                Join-Path $repoRoot ".dev-data/blind-review/$blindToken"
            }
            $blindScript = Join-Path $repoRoot 'scripts/prepare-blind-review.mjs'
            $blindArgs = @($blindScript, '--code', '--repo-root', $worktree, '--base', $base, '--head', 'HEAD', '--out-dir', $blindPacketDir)
            if (-not [string]::IsNullOrWhiteSpace($Ref)) {
                $blindArgs += @('--redact-branch', $Ref)
            }
            if (-not [string]::IsNullOrWhiteSpace($target) -and $target -ne $Ref) {
                $blindArgs += @('--redact-branch', $target)
            }
            Write-Host "==> 生成 Clean-Room IV&V 匿名代码盲审包：$blindPacketDir"
            node @blindArgs | Out-Null
            if ($LASTEXITCODE -ne 0) {
                $checkExit = $LASTEXITCODE
                throw "生成匿名代码盲审包失败（退出码 $LASTEXITCODE）"
            }
        }

        if ($Flaky -and $checkExit -eq 0) {
            if (!$Full) {
                dotnet build tests/LocalDm.UiTests -v q
                if ($LASTEXITCODE -ne 0) { throw "UI 测试构建失败" }
            }
            for ($i = 1; $i -le $Times; $i++) {
                $start = Get-Date
                dotnet test tests/LocalDm.UiTests --no-build --filter "FullyQualifiedName~$Flaky" -v q | Out-Null
                $flakyExit = $LASTEXITCODE
                Write-Host ("==> {0} 第 {1}/{2} 次：{3}，{4:N0} 秒" -f $Flaky, $i, $Times, $(if ($flakyExit -eq 0) { '通过' } else { '失败' }), ((Get-Date) - $start).TotalSeconds)
                if ($flakyExit -ne 0) { $checkExit = $flakyExit }
            }
        }
    }
    finally {
        Pop-Location
        foreach ($key in $savedEnv.Keys) {
            [Environment]::SetEnvironmentVariable($key, $savedEnv[$key], 'Process')
        }
    }
}
catch {
    $errorNote = $_.Exception.Message
    if ($checkExit -eq 0) { $checkExit = 1 }
    Write-Host "==> 执行异常：$errorNote"
}
finally {
    if ($worktree -and (Test-Path $worktree)) {
        if (-not $Keep) {
            # node_modules 路径太深，git worktree remove 在 Windows 上会报 Filename too long，用 \\?\ 前缀删
            if ($IsWindows -or $env:OS -eq 'Windows_NT') {
                cmd /c "rd /s /q \\?\$worktree"
            }
            else {
                Remove-Item -Recurse -Force $worktree -ErrorAction SilentlyContinue
            }
            git -C $repoRoot worktree prune
            Write-Host "==> 已清理隔离 worktree：$worktree"
        }
        else {
            Write-Host "==> 已按 -Keep 保留隔离 worktree：$worktree"
        }
    }
    Pop-Location

    $totalWatch.Stop()
    $elapsedSec = [Math]::Round($totalWatch.Elapsed.TotalSeconds, 1)
    $statusText = if ($checkExit -eq 0) { '通过 (PASS)' } else { "失败 (FAIL, 退出码 $checkExit)" }
    $nextStep = if ($checkExit -eq 0) {
        '检查全部通过，可继续审阅代码或合入主分支。'
    }
    elseif ($Keep -and $worktree) {
        "已保留隔离工作树 $worktree，请进入排查失败日志后手动清理。"
    }
    else {
        "请根据上方失败日志定位问题；如需保留现场调试，可附加 -Keep 参数重跑。"
    }

    Write-Host ""
    Write-Host "================ 隔离分支复测汇总 ================"
    if ($Blind) {
        Write-Host "盲审令牌  ：$blindToken"
        if ($blindPacketDir) {
            Write-Host "盲审数据包：$blindPacketDir"
        }
    }
    else {
        Write-Host "目标分支/PR：$targetLabel（$sha）"
    }
    Write-Host "执行范围  ：$scopeLabel"
    Write-Host "总耗时    ：${elapsedSec} 秒"
    Write-Host "检查结果  ：$statusText"
    if ($errorNote) {
        Write-Host "异常说明  ：$errorNote"
    }
    Write-Host "下一步建议：$nextStep"
    Write-Host "=================================================="
}

exit $checkExit
