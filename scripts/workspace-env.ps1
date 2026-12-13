# 统一工作区树外状态/缓存与共享只读资产路径解析器。
# 用法（dot-source）：. "$PSScriptRoot\workspace-env.ps1"
# 导出变量：
#   LOCALDM_MAIN_ROOT          主检出根目录（通过 git worktree common-dir 自动解析）
#   LOCALDM_WORKTREE_NAME      当前工作树目录名（用于按工作树隔离树外产物）
#   LOCALDM_STATE_ROOT         树外统一根目录（默认与主库同卷：<主库父目录>\.localdm-state）
#   LOCALDM_APPDATA_DIR        当前工作树独立运行态目录（替代 .appdata / .dev-data）
#   LOCALDM_AUDITS_DIR         当前工作树审计产物目录（替代 .local\test-audits）
#   LOCALDM_TEST_RESULTS_DIR   当前工作树测试结果目录（替代 TestResults）
#   LOCALDM_ARTIFACTS_ROOT     .NET UseArtifactsOutput 树外根目录
#   LOCALDM_TASK_CACHE_DIR     跨工作树共享的前端内容感知任务缓存目录
#   LOCALDM_STORIES_DIR        共享只读剧本原件目录（环境变量可覆写）
#   LOCALDM_TOOLS_DIR          共享只读工具链目录（环境变量可覆写）

function Resolve-LocalDmMainRoot {
    param([string]$StartDir = (Split-Path -Parent $PSScriptRoot))
    $common = (git -C $StartDir rev-parse --git-common-dir 2>$null)
    if ($LASTEXITCODE -eq 0 -and $common) {
        $resolved = if ([System.IO.Path]::IsPathRooted($common)) { $common } else { Join-Path $StartDir $common }
        return (Resolve-Path (Split-Path -Parent $resolved)).Path
    }
    return (Resolve-Path $StartDir).Path
}

$script:HereRoot = (Resolve-Path (Split-Path -Parent $PSScriptRoot)).Path
$script:MainRoot = Resolve-LocalDmMainRoot -StartDir $script:HereRoot
$script:WorktreeName = Split-Path -Leaf $script:HereRoot

if (-not $env:LOCALDM_MAIN_ROOT) { $env:LOCALDM_MAIN_ROOT = $script:MainRoot }
if (-not $env:LOCALDM_WORKTREE_NAME) { $env:LOCALDM_WORKTREE_NAME = $script:WorktreeName }

if (-not $env:LOCALDM_STATE_ROOT) {
    $env:LOCALDM_STATE_ROOT = Join-Path (Split-Path -Parent $script:MainRoot) '.localdm-state'
}

if (-not $env:LOCALDM_APPDATA_DIR) {
    $env:LOCALDM_APPDATA_DIR = Join-Path $env:LOCALDM_STATE_ROOT "state\$script:WorktreeName\appdata"
}
if (-not $env:LOCALDM_AUDITS_DIR) {
    $env:LOCALDM_AUDITS_DIR = Join-Path $env:LOCALDM_STATE_ROOT "cache\audits\$script:WorktreeName"
}
if (-not $env:LOCALDM_TEST_RESULTS_DIR) {
    $env:LOCALDM_TEST_RESULTS_DIR = Join-Path $env:LOCALDM_STATE_ROOT "cache\test-results\$script:WorktreeName"
}
if (-not $env:LOCALDM_ARTIFACTS_ROOT) {
    $env:LOCALDM_ARTIFACTS_ROOT = Join-Path $env:LOCALDM_STATE_ROOT 'cache\artifacts'
}
if (-not $env:LOCALDM_TASK_CACHE_DIR) {
    $env:LOCALDM_TASK_CACHE_DIR = Join-Path $env:LOCALDM_STATE_ROOT 'cache\tasks'
}

$sharedRoot = if ($env:LOCALDM_SHARED_ASSETS_ROOT) { $env:LOCALDM_SHARED_ASSETS_ROOT } else { $script:MainRoot }
if (-not $env:LOCALDM_STORIES_DIR) {
    $env:LOCALDM_STORIES_DIR = Join-Path $sharedRoot 'stories'
}
if (-not $env:LOCALDM_TOOLS_DIR) {
    $env:LOCALDM_TOOLS_DIR = Join-Path $sharedRoot '.tools'
}
