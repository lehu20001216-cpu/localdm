# 兼容入口：已废弃旧的 NTFS Junction 共享 node_modules 方案（存在共享写穿风险），
# 统一转发到幂等的 pnpm CAS + 树外状态初始化脚本 scripts/provision-worktree.ps1。
param([string]$Main = 'D:\2\dev\dm', [string]$Here = (Get-Location).Path)
& pwsh -NoProfile -File (Join-Path $PSScriptRoot 'provision-worktree.ps1') -Here $Here
exit $LASTEXITCODE
