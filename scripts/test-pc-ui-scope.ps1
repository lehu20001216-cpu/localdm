# 仅验证当前功能分支相对 main 的路径范围；允许 src/LocalDm.App、UI 测试及本检查脚本；不得读取受保护目录内容。
$ErrorActionPreference = 'Stop'
$changed = @(git diff --name-only main...HEAD)
$disallowed = @($changed | Where-Object {
    $_ -match '^(stories/|\.appdata/|\.local/)' -or
    $_ -notmatch '^(src/LocalDm\.App/|tests/LocalDm\.UiTests/|scripts/test-pc-ui-scope\.ps1$|docs/)'
})
if ($disallowed.Count -gt 0) {
    throw "PC UI 重构越过改动边界: $($disallowed -join ', ')"
}
$removedTests = @(git diff --name-status main...HEAD -- tests/LocalDm.UiTests | Where-Object { $_ -match '^D\s' })
if ($removedTests.Count -gt 0) {
    throw "不允许删除界面测试: $($removedTests -join ', ')"
}
Write-Host "PC UI 修改路径与测试文件保护检查通过。"
