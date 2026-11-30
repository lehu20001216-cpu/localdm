# 平板专属卡授权 TLA+ 检查。用法：
#   pwsh -File verification/tablet-card-grants/run.ps1                 # 检查正常模型（含已知发现 NoStaleGenerationGrants）
#   pwsh -File verification/tablet-card-grants/run.ps1 -Broken all     # 四个改坏变体逐个跑，每个都必须报违反
#   pwsh -File verification/tablet-card-grants/run.ps1 -Broken WriteCanFail
#   pwsh -File verification/tablet-card-grants/run.ps1 -Broken BugSaveUnderClaim
param([string]$Broken = '')
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$repo = (Resolve-Path (Join-Path $here '../..')).Path
# TLC 固定 1.8.0；放在主仓库 .tools（被 .gitignore 忽略），各 worktree 共用。
$jarDir = Join-Path (git -C $repo rev-parse --path-format=absolute --git-common-dir | Split-Path) '.tools/tla'
$jar = Join-Path $jarDir 'tla2tools-1.8.0.jar'
$sha = 'DF7CEF5D37BCCA879817424C001696E07FD094D68A72690449AF3045FD972469'
if (-not (Test-Path $jar)) {
    New-Item -ItemType Directory -Force $jarDir | Out-Null
    Invoke-WebRequest 'https://github.com/tlaplus/tlaplus/releases/download/v1.8.0/tla2tools.jar' -OutFile $jar
}
if ((Get-FileHash $jar -Algorithm SHA256).Hash -ne $sha) { throw "tla2tools 校验和不符：$jar" }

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
    exit 0
}
if ($Broken -eq 'WriteCanFail') {
    # 已知发现：写盘或删盘失败时 SaveGrants / ForgetGrants 只记日志，方法照样返回 true。
    $r = Invoke-Tlc ($withoutGenCfg -replace 'WriteCanFail = FALSE', 'WriteCanFail = TRUE') '写盘/删盘可能失败'
    Write-Host $r.Output
    exit 0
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
