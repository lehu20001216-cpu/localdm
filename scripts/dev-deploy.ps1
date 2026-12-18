# 开发期快速部署脚本：不出安装包，直接 dotnet publish + robocopy 同步进本机安装目录（带备份与一键回滚）。
#
# 用法：
#   pwsh -File scripts/dev-deploy.ps1
#   pwsh -File scripts/dev-deploy.ps1 -StopRunning -Launch
#   pwsh -File scripts/dev-deploy.ps1 -Rollback -StopRunning
#
# 说明：
#   - 仅同步程序文件到安装目录，绝不触碰 %LOCALAPPDATA%\LocalDm 运行数据目录。
#   - 同步前会自动备份当前安装目录到 $BackupDir，可随时用 -Rollback 还原。

[CmdletBinding()]
param(
    [string]$RepoRoot = (Split-Path -Parent $PSScriptRoot),
    [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'Programs\LocalDm'),
    [string]$BackupDir = (Join-Path $env:LOCALAPPDATA 'Programs\LocalDm.dev-backup'),
    [string]$Configuration = 'Release',
    [switch]$CheckPcUi,
    [switch]$RequireWalk,
    [switch]$RequireDesignOracle,
    [switch]$SkipDesignOracle,  # 仅在用户明确授权跳过界面真值签字检查时显式传入
    [switch]$SkipSsot,  # 仅应急跳过单一真相指针校验
    [switch]$AllowDirty,  # 显式允许脏工作区部署
    [switch]$AllowDrift,  # 仅应急跳过「HEAD 必须等于 origin/main」门禁
    [switch]$SkipChecks,  # 兼容旧调用，默认仅构建
    [switch]$SkipWalk,  # 兼容旧调用，默认不要求走查记录
    [switch]$StopRunning,
    [switch]$Rollback,
    [switch]$Launch
)

$ErrorActionPreference = 'Stop'
$repoRoot = $RepoRoot
$publishDir = Join-Path $repoRoot 'artifacts\publish\win-x64'

# 显式选择的检查在停止应用前完成，回滚不依赖走查与设计签字记录。
if (($CheckPcUi -and $SkipChecks) -or ($RequireWalk -and $SkipWalk) -or ($RequireDesignOracle -and $SkipDesignOracle)) { throw '检查选项互相冲突' }
if (!$Rollback -and !$SkipSsot) {
    $ssotArgs = @((Join-Path $repoRoot 'scripts\provenance.mjs'), '--check', '--platform', 'pc')
    if ($AllowDirty) { $ssotArgs += '--allow-dirty' }
    & node @ssotArgs
    if ($LASTEXITCODE -ne 0) { throw '当前工作树不符合 scripts/active-candidate.json 单一真相指针，禁止从散落工作树部署（请先切回候选分支/更新指针，或应急传 -SkipSsot）。' }
}
# 硬门禁：HEAD 必须与 origin/main 完全一致。云端合入的 PR 不会自己到本机，本机提交不推云端也会被下次同步冲掉
if (!$Rollback -and !$AllowDrift) {
    git -C $repoRoot fetch origin --quiet
    if ($LASTEXITCODE -ne 0) { throw '拉取 origin 失败，无法核对本机与云端是否一致。联网后重试，或应急传 -AllowDrift。' }
    $driftRaw = (git -C $repoRoot rev-list --left-right --count 'HEAD...origin/main' | Out-String).Trim()
    if ($driftRaw -notmatch '^(\d+)\s+(\d+)$') { throw "无法比较 HEAD 与 origin/main：$driftRaw" }
    if ($Matches[1] -ne '0' -or $Matches[2] -ne '0') {
        throw "当前 HEAD 相对 origin/main 领先 $($Matches[1]) 个未推送提交、落后 $($Matches[2]) 个云端提交，禁止部署。先合并 origin/main 并推送，或应急传 -AllowDrift。"
    }
}
if ($RequireWalk -and !$Rollback) {
    & node (Join-Path $repoRoot 'scripts\story-walk.mjs') --check
    if ($LASTEXITCODE -ne 0) { throw '找不到当前界面的走查通过记录。' }
}
if (!$Rollback -and !$SkipDesignOracle) {
    & node (Join-Path $repoRoot 'scripts\verify-design-oracle.mjs') --check-signoff --platform pc
    if ($LASTEXITCODE -ne 0) { throw '当前界面尚未通过外部设计真值门禁并登记用户看图签字（node scripts/verify-design-oracle.mjs），禁止覆盖正式安装目录（如确需跳过请显式传 -SkipDesignOracle）。' }
}

# 进程检查：同步或回滚前确保没有占用安装目录文件的进程
$running = @(Get-Process -Name 'LocalDm', 'LocalDm.Tablet' -ErrorAction SilentlyContinue)
if ($running.Count -gt 0) {
    $procDesc = ($running | ForEach-Object { "$($_.ProcessName) (PID: $($_.Id))" }) -join '、'
    if (-not $StopRunning) {
        throw "检测到以下进程正在运行，无法覆盖安装目录：$procDesc。请先关闭软件，或追加 -StopRunning 参数自动关闭。"
    }
    Write-Host "==> 正在关闭运行中的进程：$procDesc" -ForegroundColor Yellow
    $running | Stop-Process -Force -ErrorAction SilentlyContinue
    # 短暂等待文件锁释放
    Start-Sleep -Milliseconds 800
}

# 回滚分支：从备份目录还原到安装目录后直接退出
if ($Rollback) {
    if (-not (Test-Path $BackupDir)) {
        throw "未找到备份目录：$BackupDir，无法执行回滚。"
    }
    Write-Host "==> 正在从备份目录回滚到 $InstallDir ..." -ForegroundColor Cyan
    & robocopy $BackupDir $InstallDir /MIR /XF unins*.exe unins*.dat /NFL /NDL /NJH /NJS /NC /NS
    if ($LASTEXITCODE -ge 8) {
        throw "回滚失败，robocopy 退出码：$LASTEXITCODE"
    }
    Write-Host '==> 回滚完成！' -ForegroundColor Green
    if ($Launch) {
        Write-Host '==> 正在启动 LocalDm.exe ...' -ForegroundColor Cyan
        Start-Process (Join-Path $InstallDir 'LocalDm.exe')
    }
    exit 0
}

$sw = [Diagnostics.Stopwatch]::StartNew()

# 预检：提醒当前尚未合入 HEAD 的本地分支（排除审查资料分支 materials/*），避免漏合后误发旧版
$unmergedBranches = @(git -C $repoRoot for-each-ref --no-merged=HEAD --format='%(refname:short)' refs/heads 2>$null | Where-Object { $_ -and $_ -notmatch '^materials/' })
if ($unmergedBranches.Count -gt 0) {
    Write-Host "==> 注意：以下本地分支尚未合入当前分支（请确认是否需要先合并）：$($unmergedBranches -join ', ')" -ForegroundColor Yellow
}


# 保护 packages.lock.json：-r win-x64 还原会修改锁文件导致 git 工作树变脏，结束后无条件写回原始字节
# 只在已知 .NET 源码和测试目录查找锁文件，不遍历用户数据目录。
$locks = foreach ($lockRoot in @('src', 'tests', 'tools')) {
    $path = Join-Path $repoRoot $lockRoot
    if (Test-Path $path -PathType Container) {
        Get-ChildItem -Path $path -Recurse -Filter packages.lock.json |
            Where-Object { $_.FullName -notmatch '[\\/](bin|obj|node_modules)[\\/]' }
    }
}
$lockBytes = @{}
foreach ($l in $locks) {
    $lockBytes[$l.FullName] = [IO.File]::ReadAllBytes($l.FullName)
}

try {
    Push-Location (Join-Path $repoRoot 'apps/pc-ui')
    try {
        if (-not (Test-Path 'node_modules/.bin/vite.cmd' -PathType Leaf) -and -not (Test-Path (Join-Path $repoRoot 'node_modules/.bin/vite.cmd') -PathType Leaf)) {
            & pnpm --dir $repoRoot install --frozen-lockfile --prefer-offline | Out-Host
            if ($LASTEXITCODE -ne 0) { throw 'PC 前端锁定依赖安装失败。' }
        }
        if ($CheckPcUi) {
            # 部署不是正式发布，只测当前改动影响到的部分。
            & pwsh -NoProfile -File (Join-Path $repoRoot 'scripts/check.ps1') -Frontend pc-ui | Out-Host
            if ($LASTEXITCODE -ne 0) { throw 'PC 前端检查失败。' }
        }
        & npm run build | Out-Host
        if ($LASTEXITCODE -ne 0) { throw 'PC 前端构建失败。' }
        if (-not (Test-Path 'dist/index.html' -PathType Leaf)) { throw 'PC 前端构建产物缺失。' }
    }
    finally { Pop-Location }

    # 普通 dotnet build 不带 win-x64 RID，先显式按 win-x64 还原再发布
    Write-Host '==> 还原 win-x64 依赖 (dotnet restore)...' -ForegroundColor Cyan
    & dotnet restore (Join-Path $repoRoot 'src\LocalDm.App\LocalDm.App.csproj') -r win-x64 | Out-Host
    if ($LASTEXITCODE -ne 0) {
        throw "dotnet restore 失败，退出码：$LASTEXITCODE"
    }

    Write-Host "==> 发布自包含应用 (dotnet publish -c $Configuration)..." -ForegroundColor Cyan
    & dotnet publish (Join-Path $repoRoot 'src\LocalDm.App\LocalDm.App.csproj') `
        -c $Configuration `
        -r win-x64 `
        --self-contained true `
        -p:PublishProfile=WinX64 `
        -p:SkipPcUiBuild=true `
        -p:PublishDir="$publishDir\" | Out-Host
    if ($LASTEXITCODE -ne 0) {
        throw "dotnet publish 失败，退出码：$LASTEXITCODE"
    }
}
finally {
    foreach ($k in $lockBytes.Keys) {
        [IO.File]::WriteAllBytes($k, $lockBytes[$k])
    }
}

$exePath = Join-Path $publishDir 'LocalDm.exe'
if (-not (Test-Path $exePath)) {
    throw "发布输出中缺少 LocalDm.exe：$publishDir"
}

# 清理发布目录中可能混入的私有目录或文件
$forbidden = @('stories', '.appdata', 'sessions.db', 'settings.json', 'secrets')
foreach ($name in $forbidden) {
    Get-ChildItem -Path $publishDir -Recurse -Force -Filter $name -ErrorAction SilentlyContinue |
        ForEach-Object {
            Write-Host "清理混入的私有项：$($_.FullName)" -ForegroundColor Yellow
            Remove-Item $_.FullName -Recurse -Force
        }
}

# 若安装目录已存在，先镜像备份到 $BackupDir
if (Test-Path $InstallDir) {
    Write-Host "==> 备份当前安装目录到 $BackupDir ..." -ForegroundColor Cyan
    & robocopy $InstallDir $BackupDir /MIR /XF unins*.exe unins*.dat /NFL /NDL /NJH /NJS /NC /NS
    if ($LASTEXITCODE -ge 8) {
        throw "备份安装目录失败，robocopy 退出码：$LASTEXITCODE"
    }
}

# 同步发布产物到安装目录（绝不触碰 %LOCALAPPDATA%\LocalDm 运行数据）
Write-Host "==> 同步发布产物到 $InstallDir ..." -ForegroundColor Cyan
& robocopy $publishDir $InstallDir /MIR /XF unins*.exe unins*.dat /NFL /NDL /NJH /NJS /NC /NS
if ($LASTEXITCODE -ge 8) {
    throw "同步到安装目录失败，robocopy 退出码：$LASTEXITCODE"
}

$sw.Stop()
$elapsedSec = [math]::Round($sw.Elapsed.TotalSeconds, 1)
Write-Host ''
Write-Host "==> 快速部署完成！耗时：$elapsedSec 秒" -ForegroundColor Green
Write-Host "    安装目录：$InstallDir"
Write-Host '    一键回滚：pwsh -File scripts/dev-deploy.ps1 -Rollback' -ForegroundColor Yellow

if ($Launch) {
    Write-Host '==> 正在启动 LocalDm.exe ...' -ForegroundColor Cyan
    Start-Process (Join-Path $InstallDir 'LocalDm.exe')
}

# 避免 robocopy 正常退出码（1~7）被当作脚本失败退出码传出
exit 0
