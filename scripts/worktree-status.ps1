# 每个 worktree 里还有没有没合并的工作：脏文件数、相对基准分支多出的提交、未提交改动规模。
# 用途：接手时先跑一条，别只看 git worktree list —— 它不显示脏不脏，派活的执行者常把改动留在那里没提交。
# 用法：pwsh -File scripts/worktree-status.ps1 [-Base main] [-PruneMerged] [-DryRun]
param(
    [string]$Base = 'main',
    [switch]$PruneMerged,
    [switch]$DryRun
)

$env:NO_COLOR = '1'  # 输出给人和 agent 读，不要 ANSI 颜色码
$PSStyle.OutputRendering = 'PlainText'
$repoRoot = Split-Path -Parent $PSScriptRoot
$baseSha = (git -C $repoRoot rev-parse --verify $Base 2>$null)
if ($LASTEXITCODE -ne 0 -or -not $baseSha) { throw "找不到基准分支 $Base" }

$rows = foreach ($line in (git -C $repoRoot worktree list --porcelain | Select-String -Pattern '^worktree ')) {
    $path = $line.Line.Substring(9).Trim()
    if (-not (Test-Path $path)) { continue }
    $branch = (git -C $path rev-parse --abbrev-ref HEAD 2>$null)
    if ($branch -eq 'HEAD') { $branch = '(分离)' }
    $dirty = @(git -C $path status --porcelain 2>$null).Count
    $ahead = 0
    $stat = ''
    if ($branch -ne '(分离)') {
        $ahead = [int](git -C $path rev-list --count "$baseSha..HEAD" 2>$null)
        if ($ahead -gt 0) {
            $nums = @(git -C $path diff --numstat "$baseSha...HEAD" 2>$null)
            $ins = 0
            $del = 0
            foreach ($n in $nums) {
                $parts = $n -split "`t"
                if ($parts.Count -ge 2 -and $parts[0] -match '^\d+$') { $ins += [int]$parts[0]; $del += [int]$parts[1] }
            }
            $stat = "$($nums.Count) 文件 +$ins/-$del"
        }
    }
    [pscustomobject]@{ 未提交 = $dirty; 未合并提交 = $ahead; 分支 = $branch; 路径 = $path; 未合并改动 = $stat }
}

# 一个 worktree 一行，不折行：宽度不受终端影响，agent 读起来也好判。
foreach ($row in ($rows | Sort-Object -Property @{ Expression = '未提交'; Descending = $true }, @{ Expression = '未合并提交'; Descending = $true })) {
    $mark = if ($row.未提交 -gt 0 -or $row.未合并提交 -gt 0) { '*' } else { ' ' }
    $detail = if ($row.未合并改动) { "  $($row.未合并改动)" } else { '' }
    Write-Host ("{0} 未提交 {1,-3} 未合并 {2,-3} {3,-34} {4}{5}" -f $mark, $row.未提交, $row.未合并提交, $row.分支, $row.路径, $detail)
}

$pending = @($rows | Where-Object { $_.未提交 -gt 0 -or $_.未合并提交 -gt 0 })
$normRoot = $repoRoot.Replace('/', '\').TrimEnd('\')
$mainRow = $rows | Where-Object { [string]::Equals($_.路径.Replace('/', '\').TrimEnd('\'), $normRoot, [System.StringComparison]::OrdinalIgnoreCase) } | Select-Object -First 1
if ($mainRow -and $mainRow.未提交 -gt 0) {
    Write-Host "警告：主检出（$($mainRow.路径)）当前有 $($mainRow.未提交) 项未提交改动；开新 worktree 或合并分支前，请先提交或暂存，避免回并时撞冲突。"
}
if ($pending.Count -eq 0) {
    Write-Host "没有待合并的工作；基准 $Base = $($baseSha.Trim())"
}
else {
    Write-Host "有 $($pending.Count) 个 worktree 还有工作：$(($pending | ForEach-Object { $_.路径 }) -join '、')"
    Write-Host '合并前先看 diff；确认已合入的用 git worktree remove <路径> + git branch -d <分支>，删前问用户。'
}

$emptyExtra = @($rows | Where-Object { $_.未提交 -eq 0 -and $_.未合并提交 -eq 0 -and -not [string]::Equals($_.路径, $repoRoot, [System.StringComparison]::OrdinalIgnoreCase) -and $_.路径 -notmatch '[/\\]\.t3-worktrees[/\\]' })
if ($emptyExtra.Count -gt 0) {
    if ($PruneMerged) {
        foreach ($e in $emptyExtra) {
            if ($DryRun) {
                Write-Host "[DryRun] 将安全回收已合入且无脏改动的 worktree：$($e.路径)（$($e.分支)）"
            } else {
                git -C $repoRoot worktree remove $e.路径 2>&1 | Out-Null
                if ($LASTEXITCODE -eq 0) {
                    Write-Host "已回收空/已合入 worktree：$($e.路径)"
                } else {
                    Write-Host "跳过无法自动移除的 worktree：$($e.路径)"
                }
            }
        }
        if (-not $DryRun) {
            git -C $repoRoot worktree prune
            if (Test-Path (Join-Path $PSScriptRoot 'prune-artifacts.ps1')) {
                & pwsh -NoProfile -File (Join-Path $PSScriptRoot 'prune-artifacts.ps1')
            }
        }
    } else {
        Write-Host "另有 $($emptyExtra.Count) 个无改动/已合入空 worktree，可运行 pwsh -File scripts/worktree-status.ps1 -PruneMerged 一键安全回收。"
    }
}

# 提醒 HANDOFF.md 相对基准分支的新鲜度
$handoffSha = (git -C $repoRoot log -n 1 --format=%H -- HANDOFF.md 2>$null)
if ($handoffSha) {
    $handoffBehind = [int](git -C $repoRoot rev-list --count "$($handoffSha.Trim())..$baseSha" 2>$null)
    if ($handoffBehind -ge 5) {
        Write-Host "提示：HANDOFF.md 已落后 $Base $handoffBehind 个提交，建议收尾时同步更新（或运行 /neat）。"
    }
}
