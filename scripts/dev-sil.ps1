<#
.SYNOPSIS
  LocalDm 本机 SIL 全栈内环开发编排器（一键拉起 .NET 后端 + PC Vite HMR + 平板 Expo Web + 反向代理）。

.DESCRIPTION
  - 使用独立开发数据目录（默认 <repo>\.dev-data），绝不触碰 %LOCALAPPDATA%\LocalDm 正式剧本数据。
  - 同时拉起：
      1) PC 前端 Vite 开发服务器（HMR）
      2) 平板端 Expo Metro Web 开发服务器（Fast Refresh）
      3) SIL 反向代理（统一入口，负责 SSE 流式透传、Range 音频与多席位设备头注入）
      4) .NET 10 后端 + WPF WebView2 壳（dotnet watch 热重载，直连 Vite devUrl + 本机 WS Bridge）
  - 按 Ctrl+C 或退出时自动按进程树干净回收全部子进程。
#>

[CmdletBinding()]
param(
    [int]$BackendPort = 5188,
    [int]$PcVitePort = 4173,
    [int]$PcWsPort = 5189,
    [int]$ExpoPort = 8081,
    [int]$TabletProxyPort = 8082,
    [string]$DataRoot,
    [ValidateRange(1, 6)]
    [int]$Seats = 2,
    [switch]$NoWatch,
    [switch]$NoOpen,
    [switch]$LanBind,
    [switch]$Android,
    [string]$Story,
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'workspace-env.ps1')
if ([string]::IsNullOrWhiteSpace($DataRoot)) {
    $DataRoot = if ($Android) {
        Join-Path $env:LOCALDM_APPDATA_DIR 'android-sil'
    } else {
        Join-Path $repoRoot '.dev-data'
    }
}
$DataRoot = [System.IO.Path]::GetFullPath($DataRoot)
$logDir = Join-Path $DataRoot 'sil-logs'

$formalRoot = [System.IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'LocalDm'))
if ([string]::Equals($DataRoot.TrimEnd('\', '/'), $formalRoot.TrimEnd('\', '/'), [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "安全拦截：开发数据目录不能指向正式运行目录 $formalRoot。"
}

function Assert-Tool([string]$name) {
    if (-not (Get-Command $name -ErrorAction SilentlyContinue)) {
        throw "未找到命令 '$name'，请先安装并确保其在 PATH 中。"
    }
}

function Test-PortFree([int]$port) {
    $listener = $null
    try {
        $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $port)
        $listener.Start()
        return $true
    }
    catch {
        return $false
    }
    finally {
        if ($listener) { $listener.Stop() }
    }
}

function Wait-TcpPort([int]$port, [int]$timeoutSec, [System.Diagnostics.Process]$ownerProcess) {
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        if ($ownerProcess -and $ownerProcess.HasExited) {
            return $false
        }
        $client = $null
        try {
            $client = [System.Net.Sockets.TcpClient]::new()
            $iar = $client.BeginConnect('127.0.0.1', $port, $null, $null)
            if ($iar.AsyncWaitHandle.WaitOne(200) -and $client.Connected) {
                $client.EndConnect($iar)
                return $true
            }
        }
        catch {
            # 等待端口监听
        }
        finally {
            if ($client) { $client.Dispose() }
        }
        Start-Sleep -Milliseconds 250
    }
    return $false
}

function Stop-ProcessTree([System.Diagnostics.Process]$proc, [string]$label) {
    if (-not $proc) { return }
    try {
        if (-not $proc.HasExited) {
            Write-Host "  - 回收 $label (PID $($proc.Id))..." -ForegroundColor DarkGray
            & taskkill /F /T /PID $proc.Id 2>$null | Out-Null
        }
    }
    catch {
        # 尽力清理
    }
    finally {
        $proc.Dispose()
    }
}

Assert-Tool 'dotnet'
Assert-Tool 'node'
Assert-Tool 'npm'
Assert-Tool 'npx'

$pcUiDir = Join-Path $repoRoot 'apps\pc-ui'
$tabletRnDir = Join-Path $repoRoot 'apps\tablet-rn'
$proxyScript = Join-Path $repoRoot 'scripts\sil-dev-proxy.mjs'
$appProj = Join-Path $repoRoot 'src\LocalDm.App\LocalDm.App.csproj'

$viteBinCandidates = @(
    (Join-Path $pcUiDir 'node_modules\.bin\vite.cmd'),
    (Join-Path $repoRoot 'node_modules\.bin\vite.cmd')
)
$expoBinCandidates = @(
    (Join-Path $tabletRnDir 'node_modules\.bin\expo.cmd'),
    (Join-Path $repoRoot 'node_modules\.bin\expo.cmd')
)
if (-not ($viteBinCandidates | Where-Object { Test-Path $_ -PathType Leaf })) {
    throw "缺少 PC 前端依赖（vite.cmd），请先在仓根执行：pnpm install"
}
if (-not ($expoBinCandidates | Where-Object { Test-Path $_ -PathType Leaf })) {
    throw "缺少平板端依赖（expo.cmd），请先在仓根执行：pnpm install"
}
if (-not (Test-Path $proxyScript -PathType Leaf)) {
    throw "缺少反向代理脚本：$proxyScript"
}

$ports = @{
    '后端平板端口' = $BackendPort
    'PC Vite 端口' = $PcVitePort
    'PC WS Bridge 端口' = $PcWsPort
    '平板 Expo Metro 端口' = $ExpoPort
    '平板 SIL 代理端口' = $TabletProxyPort
}
if ($ports.Values | Group-Object | Where-Object { $_.Count -gt 1 }) {
    throw "配置的端口存在重复：$($ports.Values -join ', ')"
}

foreach ($entry in $ports.GetEnumerator()) {
    if (-not (Test-PortFree $entry.Value)) {
        throw "$($entry.Key) $($entry.Value) 已被占用，请释放端口或通过参数调整。"
    }
}

$pcViteUrl = "http://127.0.0.1:$PcVitePort/"
$pcBrowserUrl = "http://127.0.0.1:$PcVitePort/?pcBridge=ws://127.0.0.1:$PcWsPort/pc-ws"
$pcWsUrl = "ws://127.0.0.1:$PcWsPort/pc-ws"
$backendUrl = "http://127.0.0.1:$BackendPort/"
$seatUrls = 1..$Seats | ForEach-Object { "http://127.0.0.1:$TabletProxyPort/?seat=$_" }

if ($DryRun) {
    Write-Host '[SIL DryRun] 参数与端口预检通过：' -ForegroundColor Green
    Write-Host "  运行模式     : $(if ($Android) { 'Android 原生开发壳 SIL (Metro --dev-client + adb reverse)' } else { 'Web SIL' })"
    Write-Host "  开发数据目录 : $DataRoot"
    if ($Story) { Write-Host "  隔离剧本副本 : $Story (只读复制到树外目录，不碰正式数据)" }
    Write-Host "  PC WebView2  : $pcViteUrl"
    Write-Host "  PC 浏览器    : $pcBrowserUrl"
    Write-Host "  PC WS Bridge : $pcWsUrl"
    Write-Host "  后端平板服务 : $backendUrl"
    1..$Seats | ForEach-Object { Write-Host "  平板席位 $_   : $($seatUrls[$_ - 1])" }
    exit 0
}

New-Item -ItemType Directory -Force -Path $DataRoot, $logDir | Out-Null

if ($Story) {
    $formalPkgDir = Join-Path $formalRoot 'packages'
    $formalAssetsDir = Join-Path $formalRoot 'assets'
    if (Test-Path $formalPkgDir -PathType Container) {
        $matchedPkg = Get-ChildItem $formalPkgDir -Filter 'pkg-*.json' |
            Where-Object { $_.Name -notlike '*.flow.json' } |
            Where-Object { (Get-Content $_.FullName -Raw -Encoding UTF8 | ConvertFrom-Json).Title -like "*$Story*" } |
            Select-Object -First 1
        if (-not $matchedPkg) {
            throw "正式剧本库里未找到包含「$Story」的已导入剧本包。"
        }
        $pkgObj = Get-Content $matchedPkg.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
        $isoPkgDir = Join-Path $DataRoot 'packages'
        $isoAssetsDir = Join-Path $DataRoot 'assets'
        New-Item -ItemType Directory -Force -Path $isoPkgDir, $isoAssetsDir | Out-Null
        Get-ChildItem $formalPkgDir -Filter "$($pkgObj.PackageId)*" | ForEach-Object {
            Copy-Item $_.FullName -Destination (Join-Path $isoPkgDir $_.Name) -Force
        }
        $fp = $pkgObj.Tablet.AssetRootFingerprint
        if ($fp -and (Test-Path (Join-Path $formalAssetsDir $fp) -PathType Container)) {
            $dstAsset = Join-Path $isoAssetsDir $fp
            if (-not (Test-Path $dstAsset)) {
                Copy-Item (Join-Path $formalAssetsDir $fp) -Destination $dstAsset -Recurse -Force
            }
        }
        Write-Host "==> 已将实本「$($pkgObj.Title)」只读复制到隔离目录：$DataRoot" -ForegroundColor DarkGray
    }
}

# 仅在当前进程块生效的 SIL 开发环境变量，不写入系统级环境
$prevEnv = @{}
$silEnv = @{
    LOCALDM_DATA_ROOT          = $DataRoot
    LOCALDM_TABLET_BIND        = if ($LanBind) { '0.0.0.0' } else { '127.0.0.1' }
    LOCALDM_TABLET_PORT        = "$BackendPort"
    LOCALDM_DEV_CORS           = '1'
    ASPNETCORE_ENVIRONMENT     = 'Development'
    LOCALDM_PC_DEV_URL         = $pcViteUrl
    LOCALDM_PC_WS_PORT         = "$PcWsPort"
    DOTNET_WATCH_SUPPRESS_EMOJIS = '1'
    BROWSER                    = 'none'
    EXPO_NO_TELEMETRY          = '1'
}
foreach ($k in $silEnv.Keys) {
    $prevEnv[$k] = [Environment]::GetEnvironmentVariable($k, 'Process')
    [Environment]::SetEnvironmentVariable($k, $silEnv[$k], 'Process')
}

$managed = [System.Collections.Generic.List[hashtable]]::new()

try {
    Write-Host '==> 启动 LocalDm SIL 全栈内环开发模式...' -ForegroundColor Cyan
    Write-Host "    开发数据目录：$DataRoot（正式目录 %LOCALAPPDATA%\\LocalDm 完全隔离）" -ForegroundColor DarkGray

    # 1) PC 前端 Vite HMR
    $viteProc = Start-Process -FilePath 'cmd.exe' `
        -ArgumentList '/c', "npx vite --host 127.0.0.1 --port $PcVitePort --strictPort" `
        -WorkingDirectory $pcUiDir `
        -NoNewWindow -PassThru `
        -RedirectStandardOutput (Join-Path $logDir 'pc-vite.out.log') `
        -RedirectStandardError (Join-Path $logDir 'pc-vite.err.log')
    $managed.Add(@{ Name = 'PC Vite HMR'; Proc = $viteProc })

    Write-Host "  [1/4] 等待 PC Vite HMR 就绪 (127.0.0.1:$PcVitePort)..."
    if (-not (Wait-TcpPort $PcVitePort 30 $viteProc)) {
        throw "PC Vite 启动失败或超时，请查看日志：$(Join-Path $logDir 'pc-vite.err.log')"
    }

    # 2) 平板端 Expo Metro（Android 模式用 --dev-client，Web 模式用 --web）
    $expoCmd = if ($Android) {
        "npx expo start --dev-client --localhost --port $ExpoPort"
    } else {
        "npx expo start --web --localhost --port $ExpoPort"
    }
    $expoProc = Start-Process -FilePath 'cmd.exe' `
        -ArgumentList '/c', $expoCmd `
        -WorkingDirectory $tabletRnDir `
        -NoNewWindow -PassThru `
        -RedirectStandardOutput (Join-Path $logDir 'tablet-expo.out.log') `
        -RedirectStandardError (Join-Path $logDir 'tablet-expo.err.log')
    $managed.Add(@{ Name = $(if ($Android) { '平板 Expo Metro (Android Dev Client)' } else { '平板 Expo Web' }); Proc = $expoProc })

    Write-Host "  [2/4] 等待平板 Expo Metro 就绪 (127.0.0.1:$ExpoPort)..."
    if (-not (Wait-TcpPort $ExpoPort 45 $expoProc)) {
        throw "Expo Metro 启动失败或超时，请查看日志：$(Join-Path $logDir 'tablet-expo.err.log')"
    }

    # 3) SIL Dev Reverse Proxy
    $proxyProc = Start-Process -FilePath 'node' `
        -ArgumentList $proxyScript, '--port', "$TabletProxyPort", '--backend', "http://127.0.0.1:$BackendPort", '--expo', "http://127.0.0.1:$ExpoPort" `
        -WorkingDirectory $repoRoot `
        -NoNewWindow -PassThru `
        -RedirectStandardOutput (Join-Path $logDir 'sil-proxy.out.log') `
        -RedirectStandardError (Join-Path $logDir 'sil-proxy.err.log')
    $managed.Add(@{ Name = 'SIL 反向代理'; Proc = $proxyProc })

    Write-Host "  [3/4] 等待平板 SIL 反向代理就绪 (127.0.0.1:$TabletProxyPort)..."
    if (-not (Wait-TcpPort $TabletProxyPort 15 $proxyProc)) {
        throw "SIL 反向代理启动失败，请查看日志：$(Join-Path $logDir 'sil-proxy.err.log')"
    }

    # 4) .NET 后端 + WPF WebView2 壳
    $dotnetArgs = if ($NoWatch) {
        @('run', '--no-launch-profile', '--project', $appProj, '-c', 'Debug', '--property:SkipPcUiBuild=true')
    } else {
        @('watch', '--non-interactive', '--project', $appProj, 'run', '--no-launch-profile', '-c', 'Debug', '--property:SkipPcUiBuild=true')
    }
    $dotnetProc = Start-Process -FilePath 'dotnet' `
        -ArgumentList $dotnetArgs `
        -WorkingDirectory $repoRoot `
        -NoNewWindow -PassThru `
        -RedirectStandardOutput (Join-Path $logDir 'dotnet-backend.out.log') `
        -RedirectStandardError (Join-Path $logDir 'dotnet-backend.err.log')
    $managed.Add(@{ Name = '.NET 后端与桌面壳'; Proc = $dotnetProc })

    Write-Host "  [4/4] 等待 .NET 后端与 WebSocket Bridge 就绪 (127.0.0.1:$BackendPort / $PcWsPort)..."
    $backendReady = Wait-TcpPort $BackendPort 90 $dotnetProc
    $wsReady = Wait-TcpPort $PcWsPort 30 $dotnetProc

    Write-Host ''
    Write-Host '================ LocalDm SIL 预览入口 ================' -ForegroundColor Green
    Write-Host "  开发数据目录   : $DataRoot"
    Write-Host "  桌面壳 WebView2: 已直连 $pcViteUrl (HMR)"
    Write-Host "  PC 浏览器主持台: $pcBrowserUrl"
    Write-Host "  PC WS Bridge   : $pcWsUrl $(if ($wsReady) { '[就绪]' } else { '[仍在启动]' })"
    Write-Host "  平板后端服务   : $backendUrl $(if ($backendReady) { '[就绪]' } else { '[仍在启动]' })"
    for ($i = 1; $i -le $Seats; $i++) {
        Write-Host "  平板玩家席位 $i : $($seatUrls[$i - 1])"
    }
    Write-Host "  运行日志目录   : $logDir"
    Write-Host '========================================================' -ForegroundColor Green
    Write-Host '按 Ctrl+C 结束全部子进程并退出。' -ForegroundColor Yellow

    if ($Android) {
        Write-Host '==> 正在为在线 Android 模拟器补挂 adb reverse...' -ForegroundColor Cyan
        try {
            & pwsh -File (Join-Path $PSScriptRoot 'dev-android-avd.ps1') -ReverseOnly -BackendPort $BackendPort -ExpoPort $ExpoPort -ProxyPort $TabletProxyPort -CheckHealth
        } catch {
            Write-Host "    [提示] 尚未检测到在线 Android 模拟器（$($_.Exception.Message)），启动模拟器后可随时补跑 dev-android-avd.ps1 -ReverseOnly。" -ForegroundColor Yellow
        }
    } elseif (-not $NoOpen) {
        Start-Process $seatUrls[0] | Out-Null
    }

    while ($true) {
        Start-Sleep -Milliseconds 600
        foreach ($item in $managed) {
            if ($item.Proc.HasExited) {
                $code = $item.Proc.ExitCode
                Write-Host "检测到子进程已退出：$($item.Name)（退出码 $code），正在回收其余进程..." -ForegroundColor Yellow
                return
            }
        }
    }
}
finally {
    Write-Host ''
    Write-Host '==> 正在清理全部 SIL 子进程...' -ForegroundColor Cyan
    for ($i = $managed.Count - 1; $i -ge 0; $i--) {
        Stop-ProcessTree $managed[$i].Proc $managed[$i].Name
    }
    foreach ($k in $prevEnv.Keys) {
        [Environment]::SetEnvironmentVariable($k, $prevEnv[$k], 'Process')
    }
    Write-Host '==> 全部 SIL 进程已回收。' -ForegroundColor Green
}
