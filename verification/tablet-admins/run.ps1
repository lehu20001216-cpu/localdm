# 平板管理员授权 TLA+ 检查。用法：
#   pwsh -File verification/tablet-admins/run.ps1                 # 检查正常模型，应全部通过
#   pwsh -File verification/tablet-admins/run.ps1 -Broken all     # 三个改坏变体逐个跑，每个都必须报违反
#   pwsh -File verification/tablet-admins/run.ps1 -Broken BugSaveAfterGate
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
    $work = Join-Path ([IO.Path]::GetTempPath()) ("tla-admins-" + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory $work | Out-Null
    Copy-Item (Join-Path $here 'TabletAdmins.tla') $work
    Set-Content -Path (Join-Path $work 'run.cfg') -Value $cfg -Encoding utf8NoBOM
    Push-Location $work
    try {
        $out = & java -XX:+UseParallelGC -cp $jar tlc2.TLC -workers auto -deadlock -cleanup -config run.cfg TabletAdmins.tla 2>&1 | Out-String
    } finally { Pop-Location; Remove-Item -Recurse -Force $work }
    $passed = $out -match 'No error has been found'
    Write-Host "==> $label：$(if ($passed) { '通过' } else { '违反' })"
    $out -split "`n" | Where-Object { $_ -match 'Invariant .* is violated|states generated|distinct states found|depth of the complete' } | ForEach-Object { Write-Host "    $($_.Trim())" }
    return @{ Passed = $passed; Output = $out }
}

$base = Get-Content (Join-Path $here 'TabletAdmins.cfg') -Raw
$bugs = 'BugSaveAfterGate', 'BugSaveUnderClaim', 'BugFirstCheckOutsideGate'
if ($Broken -eq '') {
    $r = Invoke-Tlc $base '正常模型（写盘总成功）'
    if (-not $r.Passed) { Write-Host $r.Output; exit 1 }
    exit 0
}
if ($Broken -eq 'WriteCanFail') {
    # 已知发现：写盘失败时 SaveAdmins 只记日志，撤销照样返回成功。预期「违反」，修好代码后应变成「通过」。
    $r = Invoke-Tlc ($base -replace 'WriteCanFail = FALSE', 'WriteCanFail = TRUE') '写盘可能失败'
    Write-Host $r.Output
    exit 0
}
$targets = if ($Broken -eq 'all') { $bugs } else { @($Broken) }
$missed = @()
foreach ($bug in $targets) {
    if ($bug -notin $bugs) { throw "没有这个变体：$bug（可选：$($bugs -join ', ')）" }
    $r = Invoke-Tlc ($base -replace "$bug = FALSE", "$bug = TRUE") "改坏变体 $bug"
    if ($r.Passed) { $missed += $bug }
}
if ($missed) { Write-Host "这些改坏变体没被抓到，检查失效：$($missed -join ', ')"; exit 1 }
exit 0
