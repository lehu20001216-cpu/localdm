# 跨局 ContentGeneration 隔离 + 角色认领/409 乐观锁 + 单席掉线活性 TLA+ 检查。用法：
#   pwsh -File verification/session-generation-isolation/run.ps1
#   pwsh -File verification/session-generation-isolation/run.ps1 -Broken all
param([string]$Broken = '')
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$repo = (Resolve-Path (Join-Path $here '../..')).Path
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
    $work = Join-Path ([IO.Path]::GetTempPath()) ("tla-session-gen-" + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory $work | Out-Null
    Copy-Item (Join-Path $here 'SessionGenerationIsolation.tla') $work
    Set-Content -Path (Join-Path $work 'run.cfg') -Value $cfg -Encoding utf8NoBOM
    Push-Location $work
    try {
        $out = & java -XX:+UseParallelGC -cp $jar tlc2.TLC -workers auto -deadlock -cleanup -config run.cfg SessionGenerationIsolation.tla 2>&1 | Out-String
    } finally { Pop-Location; Remove-Item -Recurse -Force $work }
    $passed = $out -match 'No error has been found'
    Write-Host "==> $label：$(if ($passed) { '通过' } else { '违反' })"
    $out -split "`n" | Where-Object { $_ -match 'Invariant .* is violated|Temporal properties were violated|states generated|distinct states found|depth of the complete|Finished in' } | ForEach-Object { Write-Host "    $($_.Trim())" }
    return @{ Passed = $passed; Output = $out }
}

$base = Get-Content (Join-Path $here 'SessionGenerationIsolation.cfg') -Raw
$bugs = 'BugSkipGenCheckOnWrite', 'BugAllowDuplicateRoleClaim', 'BugDoubleVoteAggregation', 'BugOfflineSeatBlocksTable'

if ($Broken -eq '') {
    $r = Invoke-Tlc $base '正常模型（3 条 Safety + 2 条 Liveness）'
    if (-not $r.Passed) { Write-Host $r.Output; exit 1 }
    exit 0
}

$targets = if ($Broken -eq 'all') { $bugs } else { @($Broken) }
$missed = @()
foreach ($bug in $targets) {
    if ($bug -notin $bugs) { throw "没有这个变体：$bug（可选：$($bugs -join ', '), all）" }
    $r = Invoke-Tlc ($base -replace "$bug = FALSE", "$bug = TRUE") "改坏变体 $bug"
    if ($r.Passed) { $missed += $bug }
}
if ($missed) { Write-Host "这些改坏变体没被抓到，检查失效：$($missed -join ', ')"; exit 1 }
exit 0
