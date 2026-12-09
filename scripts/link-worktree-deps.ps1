# 在新 worktree 里把主检出已下载好的依赖用目录联接（junction）接进来，不重复下载。
# 用法：在 worktree 根目录运行  pwsh -File D:\2\dev\dm\scripts\link-worktree-deps.ps1
# 联接是共享的：在 worktree 里 npm install 会改到主检出的依赖，所以 worktree 里不要装包。
param([string]$Main = 'D:\2\dev\dm', [string]$Here = (Get-Location).Path)
if ((Resolve-Path $Here).Path -eq (Resolve-Path $Main).Path) { Write-Output '这是主检出，不用联接'; exit 0 }
$targets = @(Get-ChildItem "$Main\apps" -Directory | Where-Object { Test-Path "$_\node_modules" } | ForEach-Object { "apps\$($_.Name)\node_modules" })
$targets += @('node_modules', '.tools', 'docs\ui-redesign') | Where-Object { Test-Path "$Main\$_" }
foreach ($rel in $targets) {
  $dst = Join-Path $Here $rel
  if (Test-Path $dst) { Write-Output "已存在，跳过：$rel"; continue }
  $parent = Split-Path $dst
  if (-not (Test-Path $parent)) {
    if ($rel -eq 'docs\ui-redesign') {
      New-Item -ItemType Directory -Force -Path $parent | Out-Null
    } else {
      Write-Output "worktree 里没有 $(Split-Path $rel)，跳过"; continue
    }
  }
  New-Item -ItemType Junction -Path $dst -Target (Join-Path $Main $rel) | Out-Null
  Write-Output "已联接：$rel"
}
