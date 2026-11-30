# 历史 LocalDm.App 与 UI 测试范围保持不变；新增授权仅用于增量检查。
# 历史视觉改动和后续扩展分别检查；只读取 Git 路径及测试差异，不读取受保护数据。
$ErrorActionPreference = 'Stop'
$mainBaseline = 'd2f6312964334307979de85b5aa6ae7daf497ec5'
$visualBaseline = 'f0ea778c7fe4d91b1985cabc9ecd88901f3d4edd'
$continuationBaseline = '8f45166a6f17c2e3115f876cacdb241f5d6ddc45'
$acceptedBaseline = 'e04fa8525bb6953369a5266e402cc73346d1724b'

function Invoke-GitChecked {
    param([string[]]$GitArgs)
    $result = @(& git @GitArgs)
    if ($LASTEXITCODE -ne 0) { throw "Git 范围检查失败: $($GitArgs -join ' ')" }
    return $result
}

function Assert-AllowedPaths {
    param([string[]]$Paths, [string]$Allowed)
    $disallowed = @($Paths | Where-Object {
        $_ -match '(^|/)(stories/|\.appdata/|\.local/|stories$|\.appdata$|\.local$)' -or $_ -cnotmatch $Allowed
    })
    if ($disallowed.Count -gt 0) {
        throw "重构越过改动边界: $($disallowed -join ', ')"
    }
}

function Assert-TestChanges {
    param([string[]]$Range)
    $testPaths = @('tests','apps/tablet/test','apps/tablet/integration_test','apps/pc-ui/e2e','apps/pc-ui/src')
    # -M 开启改名识别：纯改名出 R 行，不再被当成删测试（2026-11-30 TabletBlazorSpikeTests→TabletShellTests 被误报）。
    $removed = @(Invoke-GitChecked -GitArgs (@('diff','--name-status','-M') + $Range + @('--') + $testPaths) | Where-Object { $_ -match '^D\s' })
    if ($removed.Count -gt 0) { throw "不允许删除测试: $($removed -join ', ')" }
    $diff = @(Invoke-GitChecked -GitArgs (@('diff','--no-ext-diff','--no-textconv','--unified=0') + $Range + @('--') + $testPaths))
    $skips = @($diff | Where-Object {
        $_ -match '^\+(?!\+\+)' -and $_ -match '\[\s*(Fact|Theory)\s*\([^\]]*\bSkip\s*=|\bskip\s*:\s*(true|[''"])'
    })
    if ($skips.Count -gt 0) { throw '不允许新增跳过测试的标记。' }
    $frontendSkips = @($diff | Where-Object { $_ -match '^\+(?!\+\+)' -and $_ -match '\b(test|it|describe)\s*\.\s*(skip|only|todo|fixme)\s*\(' })
    if ($frontendSkips.Count -gt 0) { throw '不允许跳过、独占或占位前端测试。' }
}

function Test-WorkingTreeScope {
    param([string]$Allowed)
    $staged = @(Invoke-GitChecked -GitArgs @('diff','--cached','--name-only','--no-renames'))
    $unstaged = @(Invoke-GitChecked -GitArgs @('diff','--name-only','--no-renames'))
    $untracked = @(Invoke-GitChecked -GitArgs @('ls-files','--others','--exclude-standard','--directory'))
    Assert-AllowedPaths -Paths ($staged + $unstaged + $untracked) -Allowed $Allowed
    if (@($untracked | Where-Object { $_ -match '^(tests/|apps/tablet/(test|integration_test)/|apps/pc-ui/e2e/)' }).Count -gt 0) {
        throw '新增测试须先暂存，才能进行测试保护检查。'
    }
    Assert-TestChanges -Range @('--cached')
    Assert-TestChanges -Range @()
}

function Test-Scope {
    param([string]$From, [string]$To, [string]$Allowed)
    $changed = @(Invoke-GitChecked -GitArgs @('diff','--name-only','--no-renames',$From,$To))
    Assert-AllowedPaths -Paths $changed -Allowed $Allowed
    $removedTests = @(Invoke-GitChecked -GitArgs @('diff','--name-status','-M',$From,$To,'--','tests','apps/tablet/test') | Where-Object { $_ -match '^D\s' })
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
Test-Scope $visualBaseline $acceptedBaseline '^(src/LocalDm\.App/|src/LocalDm\.Infrastructure/|apps/tablet/|tests/|tools/LocalDm\.Probe/|scripts/test-pc-ui-scope\.ps1$)'
$continuationAncestor = @(Invoke-GitChecked -GitArgs @('merge-base',$continuationBaseline,'HEAD'))
if ($continuationAncestor.Count -ne 1 -or $continuationAncestor[0] -ne $continuationBaseline) { throw '未完整继承本轮起点。' }
$continuationAllowed = '^(src/LocalDm\.App/|src/LocalDm\.Infrastructure/|apps/tablet/|tests/|tools/LocalDm\.Probe/|scripts/test-pc-ui-scope\.ps1$)'
Test-Scope $continuationBaseline $acceptedBaseline $continuationAllowed
Assert-TestChanges -Range @($continuationBaseline,$acceptedBaseline)
$acceptedAncestor = @(Invoke-GitChecked -GitArgs @('merge-base',$acceptedBaseline,'HEAD'))
if ($acceptedAncestor.Count -ne 1 -or $acceptedAncestor[0] -ne $acceptedBaseline) { throw '未完整继承已验收的上一轮提交。' }
# 原型阶段仍按原始规则检验，生产阶段只能从明确批准的准确版本开始。
$approvedPrototype = '03189ee2e6a1f460c5ab61061a946f125dab3fae'
$approval = Get-Content (Join-Path $PSScriptRoot '../apps/pc-ui/production-approval.json') -Raw | ConvertFrom-Json
if ($approval.prototypeHead -cne $approvedPrototype -or $approval.requestId -cne 'req-20261125-162534-011' -or $approval.approved -ne $true) { throw '缺少精确原型审批证据。' }
$approvedAncestor = @(Invoke-GitChecked -GitArgs @('merge-base',$approvedPrototype,'HEAD'))
if ($approvedAncestor.Count -ne 1 -or $approvedAncestor[0] -ne $approvedPrototype) { throw '生产改动未继承批准原型。' }
$prototypeAllowed = '^(apps/pc-ui/|tests/LocalDm\.UiTests/PcRebuild[^/]+\.cs$|scripts/test-pc-ui-scope\.ps1$)'
Test-Scope $acceptedBaseline $approvedPrototype $prototypeAllowed
Assert-TestChanges -Range @($acceptedBaseline,$approvedPrototype)
$historicalTestChanges = @(Invoke-GitChecked -GitArgs @('diff','--name-status','--no-renames',$acceptedBaseline,$approvedPrototype,'--','tests') | Where-Object { $_ -notmatch '^A\s' })
if ($historicalTestChanges.Count -gt 0) { throw '原型阶段不允许修改任何既有测试。' }
$productionAllowed = '^(apps/pc-ui/|src/LocalDm\.App/|src/LocalDm\.Infrastructure/(Voice/|NativeCli/|LocalDm\.Infrastructure\.csproj$|packages\.lock\.json$)|src/LocalDm\.Core/(Ports/(ExternalPorts|IDictationService)\.cs$|Hosting/(HostDirector|StreamingSentenceSplitter)\.cs$|LocalDm\.Core\.csproj$|packages\.lock\.json$)|tests/|Directory\.Packages\.props$|scripts/(check|dev-deploy|Publish|test-pc-ui-scope|pc-ui-visual|ui-shot)\.ps1$|scripts/visual/|packaging/windows/THIRD-PARTY-NOTICES\.txt$)'
Test-Scope $approvedPrototype '1751f3a32c8fa1f793bcb938d83627d59c61c284' $productionAllowed
Assert-TestChanges -Range @($approvedPrototype,'HEAD')
# 放映厅已验收合入（用户 11-28 同意），之后不再限制改动路径；受保护目录与测试保护仍然生效。
Test-WorkingTreeScope -Allowed '^'
$generated = @(Invoke-GitChecked -GitArgs @('diff','--name-only','--no-renames',$acceptedBaseline,'HEAD') | Where-Object { $_ -match '(^|/)(node_modules|dist|playwright-report|test-results|coverage)(/|$)' })
if ($generated.Count -gt 0) { throw '不允许提交前端依赖或生成产物。' }
Write-Host '历史范围、准确原型审批、生产增量范围及测试保护检查通过。'
