# 幂等的新 worktree 自动初始化脚本（替代旧的 NTFS Junction 联接方案）：
# 1. 校验 worktree 与 pnpm 全局 CAS 存储是否在同一盘符（保证硬链接零拷贝）。
# 2. 离线硬链接安装 pnpm workspace 依赖（每个 worktree 独立隔离，无共享写穿风险）。
# 3. 准备树外状态/缓存根目录（.localdm-state），源码树内零落盘大体积产物。
# 用法：pwsh -File scripts/provision-worktree.ps1 [-Here <目录>] [-SkipPnpm]
param(
    [string]$Here = (Get-Location).Path,
    [switch]$SkipPnpm
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\workspace-env.ps1"

$resolvedHere = (Resolve-Path $Here).Path
$wtName = Split-Path -Leaf $resolvedHere
$mainRoot = $env:LOCALDM_MAIN_ROOT

# 1. 准备树外目录（按工作树名隔离）
foreach ($dir in @(
    (Join-Path $env:LOCALDM_STATE_ROOT "state\$wtName\appdata"),
    (Join-Path $env:LOCALDM_STATE_ROOT "cache\audits\$wtName"),
    (Join-Path $env:LOCALDM_STATE_ROOT "cache\test-results\$wtName"),
    (Join-Path $env:LOCALDM_STATE_ROOT "cache\artifacts\$wtName"),
    $env:LOCALDM_TASK_CACHE_DIR
)) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
}

# 2. 同卷硬链接检查 + pnpm 离线物化依赖
if (-not $SkipPnpm -and (Test-Path (Join-Path $resolvedHere 'pnpm-workspace.yaml'))) {
    $pnpmCmd = Get-Command pnpm -ErrorAction SilentlyContinue
    if (-not $pnpmCmd) {
        Write-Warning '未找到 pnpm，跳过依赖物化。请先安装 pnpm 11+。'
    } else {
        $storePath = (pnpm store path 2>$null | Select-Object -Last 1)
        if ($storePath) {
            $wtDrive = [System.IO.Path]::GetPathRoot($resolvedHere).TrimEnd('\').ToUpperInvariant()
            $storeDrive = [System.IO.Path]::GetPathRoot($storePath).TrimEnd('\').ToUpperInvariant()
            if ($wtDrive -and $storeDrive -and $wtDrive -ne $storeDrive) {
                Write-Warning "跨盘符告警：当前 worktree 在 $wtDrive 而 pnpm store 在 $storeDrive，NTFS 硬链接无法跨卷生效、将退化为整份拷贝。建议将 worktree 建在 $storeDrive 上（如 D:\2\dev\...）。"
            }
        }
        $hasVite = (Test-Path (Join-Path $resolvedHere 'apps\pc-ui\node_modules\.bin\vite.cmd')) -or (Test-Path (Join-Path $resolvedHere 'node_modules\.bin\vite.cmd'))
        $hasJest = (Test-Path (Join-Path $resolvedHere 'apps\tablet-rn\node_modules\.bin\jest.cmd')) -or (Test-Path (Join-Path $resolvedHere 'node_modules\.bin\jest.cmd'))
        if (-not ($hasVite -and $hasJest)) {
            Write-Output "[provision] 离线硬链接物化前端依赖（pnpm install --frozen-lockfile --prefer-offline）..."
            pnpm --dir $resolvedHere install --frozen-lockfile --prefer-offline
            if ($LASTEXITCODE -ne 0) { throw "pnpm install 失败（退出码 $LASTEXITCODE）" }
        } else {
            Write-Output '[provision] 前端依赖已就绪，跳过安装。'
        }
    }
}

Write-Output "[provision] 工作区 $wtName 就绪 | 树外根目录：$env:LOCALDM_STATE_ROOT | 共享只读资产：$mainRoot"
