# 树外审计产物、测试结果与孤立工作树缓存的 Retention Policy 清理脚本（按天数 + 总容量上限 LRU 淘汰）。
# 用法：pwsh -File scripts/prune-artifacts.ps1 [-MaxAgeDays 7] [-MaxTotalGB 5] [-DryRun]
param(
    [int]$MaxAgeDays = 7,
    [double]$MaxTotalGB = 5.0,
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\workspace-env.ps1"

$stateRoot = $env:LOCALDM_STATE_ROOT
if (-not (Test-Path $stateRoot)) {
    Write-Output "树外状态根目录尚不存在，无需清理：$stateRoot"
    exit 0
}

$cutoff = (Get-Date).AddDays(-$MaxAgeDays)
$maxBytes = [int64]($MaxTotalGB * 1GB)
$reclaimed = [int64]0
$removedCount = 0

function Get-DirSizeBytes([string]$Path) {
    if (-not (Test-Path $Path)) { return [int64]0 }
    $sum = (Get-ChildItem -Path $Path -Recurse -File -Force -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum
    if ($null -eq $sum) { return [int64]0 }
    return [int64]$sum
}

function Remove-ManagedDir([string]$Path, [string]$Reason) {
    $sz = Get-DirSizeBytes $Path
    if ($DryRun) {
        Write-Output ("[DryRun] 将清理 ({0}) {1:N1} MB: {2}" -f $Reason, ($sz / 1MB), $Path)
    } else {
        Remove-Item -Path $Path -Recurse -Force -ErrorAction SilentlyContinue
        Write-Output ("已清理 ({0}) {1:N1} MB: {2}" -f $Reason, ($sz / 1MB), $Path)
    }
    $script:reclaimed += $sz
    $script:removedCount++
}

# 1. 清理已不存在工作树对应的孤立树外产物（state / audits / test-results / artifacts）
$activeNames = @(
    git -C $env:LOCALDM_MAIN_ROOT worktree list --porcelain 2>$null |
    Select-String -Pattern '^worktree ' |
    ForEach-Object { Split-Path -Leaf $_.Line.Substring(9).Trim() }
)

foreach ($sub in @('state', 'cache\audits', 'cache\test-results', 'cache\artifacts')) {
    $dir = Join-Path $stateRoot $sub
    if (-not (Test-Path $dir)) { continue }
    foreach ($child in (Get-ChildItem -Path $dir -Directory -ErrorAction SilentlyContinue)) {
        if ($activeNames -notcontains $child.Name) {
            Remove-ManagedDir -Path $child.FullName -Reason '孤立工作树'
        }
    }
}

# 2. 对 audits 与 test-results 下的子目录按天数 + 总容量上限执行 LRU 淘汰
$entries = @()
foreach ($sub in @('cache\audits', 'cache\test-results')) {
    $base = Join-Path $stateRoot $sub
    if (-not (Test-Path $base)) { continue }
    foreach ($wtDir in (Get-ChildItem -Path $base -Directory -ErrorAction SilentlyContinue)) {
        $runs = @(Get-ChildItem -Path $wtDir.FullName -Directory -ErrorAction SilentlyContinue)
        $targets = if ($runs.Count -gt 0) { $runs } else { @($wtDir) }
        foreach ($t in $targets) {
            if (-not (Test-Path $t.FullName)) { continue }
            $entries += [pscustomobject]@{
                Path          = $t.FullName
                LastWriteTime = $t.LastWriteTime
                SizeBytes     = Get-DirSizeBytes $t.FullName
            }
        }
    }
}

# 先按时间过期淘汰
$kept = @()
foreach ($e in ($entries | Sort-Object LastWriteTime)) {
    if ($e.LastWriteTime -lt $cutoff) {
        Remove-ManagedDir -Path $e.Path -Reason "超过 ${MaxAgeDays} 天"
    } else {
        $kept += $e
    }
}

# 再按总容量上限从最旧开始 LRU 淘汰
$totalBytes = ($kept | Measure-Object SizeBytes -Sum).Sum
if ($null -eq $totalBytes) { $totalBytes = [int64]0 }
foreach ($e in ($kept | Sort-Object LastWriteTime)) {
    if ($totalBytes -le $maxBytes) { break }
    Remove-ManagedDir -Path $e.Path -Reason "超过总上限 ${MaxTotalGB} GB"
    $totalBytes -= $e.SizeBytes
}

Write-Output ("Retention 汇总：清理 {0} 项，释放 {1:N2} MB（保留剩余约 {2:N2} MB，上限 {3} GB / {4} 天）" -f $removedCount, ($reclaimed / 1MB), ($totalBytes / 1MB), $MaxTotalGB, $MaxAgeDays)
