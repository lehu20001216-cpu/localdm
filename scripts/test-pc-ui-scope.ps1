# 历史 LocalDm.App 与 UI 测试范围保持不变；新增授权仅用于增量检查。
# 历史视觉改动和后续扩展分别检查；只读取 Git 路径及测试差异，不读取受保护数据。
$ErrorActionPreference = 'Stop'
$mainBaseline = 'd2f6312964334307979de85b5aa6ae7daf497ec5'
$visualBaseline = 'f0ea778c7fe4d91b1985cabc9ecd88901f3d4edd'

function Invoke-GitChecked {
    param([string[]]$GitArgs)
    $result = @(& git @GitArgs)
    if ($LASTEXITCODE -ne 0) { throw "Git 范围检查失败: $($GitArgs -join ' ')" }
    return $result
}

function Test-Scope {
    param([string]$From, [string]$To, [string]$Allowed)
    $changed = @(Invoke-GitChecked -GitArgs @('diff','--name-only','--no-renames',$From,$To))
    $disallowed = @($changed | Where-Object {
        $_ -match '(^|/)(stories/|\.appdata/|\.local/)' -or $_ -notmatch $Allowed
    })
    if ($disallowed.Count -gt 0) {
        throw "重构越过改动边界: $($disallowed -join ', ')"
    }
    $removedTests = @(Invoke-GitChecked -GitArgs @('diff','--name-status','--no-renames',$From,$To,'--','tests','apps/tablet/test') | Where-Object { $_ -match '^D\s' })
    if ($removedTests.Count -gt 0) { throw "不允许删除测试: $($removedTests -join ', ')" }
    $diff = @(Invoke-GitChecked -GitArgs @('diff','--unified=0',$From,$To,'--','tests','apps/tablet/test'))
    $skips = @($diff | Where-Object {
        $_ -match '^\+(?!\+\+)' -and $_ -match '\[\s*(Fact|Theory)\s*\([^\]]*\bSkip\s*=|\bskip\s*:\s*(true|[''"])'
    })
    if ($skips.Count -gt 0) { throw '不允许新增跳过测试的标记。' }
}
$ancestor = @(Invoke-GitChecked -GitArgs @('merge-base',$visualBaseline,'HEAD'))
if ($ancestor.Count -ne 1 -or $ancestor[0] -ne $visualBaseline) { throw '未完整继承上一轮视觉基线。' }
Test-Scope $mainBaseline $visualBaseline '^(src/LocalDm\.App/|tests/LocalDm\.UiTests/|scripts/test-pc-ui-scope\.ps1$|docs/)'
Test-Scope $visualBaseline 'HEAD' '^(src/LocalDm\.App/|src/LocalDm\.Infrastructure/|apps/tablet/|tests/|tools/LocalDm\.Probe/|scripts/test-pc-ui-scope\.ps1$)'
Write-Host '历史视觉范围、本轮增量及测试保护检查通过。'
