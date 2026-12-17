# 平板专属卡授权 TLA+ 检查。用法：
#   pwsh -File verification/tablet-card-grants/run.ps1                 # 检查正常模型（含已知发现 NoStaleGenerationGrants）
#   pwsh -File verification/tablet-card-grants/run.ps1 -Broken all     # 四个改坏变体逐个跑，每个都必须报违反
#   pwsh -File verification/tablet-card-grants/run.ps1 -Broken WriteCanFail   # 已知发现：写盘/删盘失败（必须报违反）
#   pwsh -File verification/tablet-card-grants/run.ps1 -Broken BugSaveUnderClaim
#   pwsh -File verification/tablet-card-grants/run.ps1 -FixPreview     # 评估还没落地的修法能否满足全部 5 条承诺
param([string]$Broken = '', [switch]$FixPreview)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$repo = (Resolve-Path (Join-Path $here '../..')).Path
# TLC 固定 1.7.4（不可变正式版，避免 v1.8.0 滚动预发布包更新导致 SHA-256 漂移）；放在主仓库 .tools（被 .gitignore 忽略），各 worktree 共用。
$jarDir = Join-Path (git -C $repo rev-parse --path-format=absolute --git-common-dir | Split-Path) '.tools/tla'
$jar = Join-Path $jarDir 'tla2tools-1.7.4.jar'
$sha = '936A262061C914694DFD669A543BE24573C45D5AA0FF20A8B96B23D01E050E88'
if (-not (Test-Path $jar)) {
    New-Item -ItemType Directory -Force $jarDir | Out-Null
    Invoke-WebRequest 'https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar' -OutFile $jar
}
if ((Get-FileHash $jar -Algorithm SHA256).Hash -ne $sha) {
    Remove-Item -LiteralPath $jar -Force -ErrorAction SilentlyContinue
    throw "tla2tools 校验和不符：$jar"
}

function Invoke-Tlc([string]$cfg, [string]$label) {
    $work = Join-Path ([IO.Path]::GetTempPath()) ("tla-card-grants-" + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory $work | Out-Null
    Copy-Item (Join-Path $here 'TabletCardGrants.tla') $work
    Set-Content -Path (Join-Path $work 'run.cfg') -Value $cfg -Encoding utf8NoBOM
    Push-Location $work
    try {
        $out = & java -XX:+UseParallelGC -cp $jar tlc2.TLC -workers auto -deadlock -cleanup -config run.cfg TabletCardGrants.tla 2>&1 | Out-String
    } finally { Pop-Location; Remove-Item -Recurse -Force $work }
    $passed = $out -match 'No error has been found'
    Write-Host "==> $label：$(if ($passed) { '通过' } else { '违反' })"
    $out -split "`n" | Where-Object { $_ -match 'Invariant .* is violated|states generated|distinct states found|depth of the complete|Finished in' } | ForEach-Object { Write-Host "    $($_.Trim())" }
    return @{ Passed = $passed; Output = $out }
}

$base = Get-Content (Join-Path $here 'TabletCardGrants.cfg') -Raw
$withoutGenCfg = ($base -replace '(?m)^\s*NoStaleGenerationGrants\r?\n?', '')
$bugs = 'BugSaveAfterGate', 'BugSaveUnderClaim', 'BugReadIgnoresSession', 'BugSkipForgetOnStop'

if ($FixPreview) {
    # 验证「计划修法」本身：ResetAll 换代时清盘，并持 _grantPersistenceGate 与 SaveGrants / ForgetGrants 串行。
    # 两个开关默认 FALSE（描述当前代码），这里只用于评估还没落地的修法。
    $fixCfg = $base -replace 'ResetAllClearsDisk = FALSE', 'ResetAllClearsDisk = TRUE'
    $fixCfg = $fixCfg -replace 'ResetAllTakesGrantGate = FALSE', 'ResetAllTakesGrantGate = TRUE'
    $r = Invoke-Tlc $fixCfg '计划修法预览（ResetAll 清盘 + 持授权锁）'
    if ($r.Passed) { Write-Host "说明：这套修法能同时满足 5 条承诺（含 NoStaleGenerationGrants）。" ; exit 0 }
    Write-Host $r.Output
    exit 1
}
if ($Broken -eq '') {
    $rAll = Invoke-Tlc $base '正常模型（全部 5 条承诺）'
    $rCore = Invoke-Tlc $withoutGenCfg '正常模型（除 NoStaleGenerationGrants 外的 4 条核心承诺）'
    if (-not $rCore.Passed) { Write-Host $rCore.Output; exit 1 }
    if (-not $rAll.Passed) {
        if ($rAll.Output -match 'Invariant NoStaleGenerationGrants is violated') {
            Write-Host "说明：NoStaleGenerationGrants 为当前代码已知发现（ResetAll 换代后未清盘且 SavedGrants 不含代次）；其余 4 条承诺全量通过。"
            exit 0
        }
        Write-Host $rAll.Output
        exit 1
    }
    # 已知发现不见了：要么代码修好了，要么模型被改松了。两种都要人看一眼并更新技能。
    Write-Host "注意：NoStaleGenerationGrants 已不再违反。若代码已修好，把这条从「已知发现」移出并重跑 -Broken all；若代码没改，先查模型是不是被改松了。"
    exit 0
}
if ($Broken -eq 'WriteCanFail') {
    # 已知发现（HANDOFF）：SaveGrants / ForgetGrants 写盘或删盘失败时只记日志，方法照样返回 true。
    $r = Invoke-Tlc ($withoutGenCfg -replace 'WriteCanFail = FALSE', 'WriteCanFail = TRUE') '写盘/删盘可能失败'
    if ($r.Output -match 'Invariant RevocationSurvivesRestart is violated') {
        Write-Host "说明：写盘/删盘失败仍返回成功，是 HANDOFF 里的已知发现（撤销重启后复活）；这条不通过就说明代码或模型变了。"
        exit 0
    }
    Write-Host "写盘失败不再让撤销复活：代码可能已修好。把 WriteCanFail 并入正常配置、更新技能与本脚本，再重跑 -Broken all。"
    Write-Host $r.Output
    exit 1
}

$targets = if ($Broken -eq 'all') { $bugs } else { @($Broken) }
$missed = @()
foreach ($bug in $targets) {
    if ($bug -notin $bugs) { throw "没有这个变体：$bug（可选：$($bugs -join ', '), WriteCanFail, all）" }
    # 用不含已知发现的配置来检验该变体是否破坏了核心承诺之一（防止被已知发现提前截断）。
    $r = Invoke-Tlc ($withoutGenCfg -replace "$bug = FALSE", "$bug = TRUE") "改坏变体 $bug"
    if ($r.Passed) { $missed += $bug }
}
if ($missed) { Write-Host "这些改坏变体没被抓到，检查失效：$($missed -join ', ')"; exit 1 }
exit 0
