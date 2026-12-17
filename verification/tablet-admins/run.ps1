# 平板管理员授权 TLA+ 检查。用法：
#   pwsh -File verification/tablet-admins/run.ps1                 # 检查正常模型，应全部通过
#   pwsh -File verification/tablet-admins/run.ps1 -Broken all     # 三个改坏变体逐个跑，每个都必须报违反
#   pwsh -File verification/tablet-admins/run.ps1 -Broken BugSaveAfterGate
#   pwsh -File verification/tablet-admins/run.ps1 -Broken WriteCanFail   # 已知发现，两条后果都必须报违反
param([string]$Broken = '')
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
    # 已知发现（HANDOFF）：SaveAdmins 写盘失败只记日志，方法仍返回 true。两个后果分开检查——
    # cfg 里 FileMatchesMemoryWhenIdle 排在前面，会先把「授权丢失」那个反例撞出来，
    # 把 HANDOFF 记的「撤销重启后复活」挡住，所以给它单独一份不带该不变式的配置。
    $noFileInv = ($base -replace '(?m)^\s*FileMatchesMemoryWhenIdle\r?\n?', '')
    $rRevoke = Invoke-Tlc ($noFileInv -replace 'WriteCanFail = FALSE', 'WriteCanFail = TRUE') '写盘可能失败 → 撤销重启后复活'
    $rFile = Invoke-Tlc ($base -replace 'WriteCanFail = FALSE', 'WriteCanFail = TRUE') '写盘可能失败 → 文件与内存不一致'
    $okRevoke = $rRevoke.Output -match 'Invariant RevocationSurvivesRestart is violated'
    $okFile = $rFile.Output -match 'Invariant FileMatchesMemoryWhenIdle is violated'
    if (-not $okRevoke) {
        Write-Host "写盘失败不再让撤销复活：代码可能已修好。把 WriteCanFail 并入正常配置、更新技能与本脚本，再重跑 -Broken all。"
        Write-Host $rRevoke.Output
        exit 1
    }
    if (-not $okFile) {
        Write-Host "写盘失败不再造成文件与内存不一致：代码可能改了写盘路径。先查模型是不是被改松了，再更新技能。"
        Write-Host $rFile.Output
        exit 1
    }
    Write-Host "说明：两条后果都找到了反例，与 HANDOFF 的已知发现一致（代码未修）。修好后本模式应报「不通过」并提示更新模型。"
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
