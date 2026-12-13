# Windows 一键 iPad 真机调试脚本（基于 pymobiledevice3，无需 Mac 即可查连接、抓崩溃日志、看实时原生日志、查装包状态）。
# 用法：
#   pwsh -File scripts/ipad-device.ps1 status                         # 检查苹果 USB 驱动与已连接的 iPad
#   pwsh -File scripts/ipad-device.ps1 crashes                        # 拉取并展示最新的 LocalDm 原生崩溃日志 (.ips)
#   pwsh -File scripts/ipad-device.ps1 logs                           # 实时过滤抓取 LocalDm / PencilKit / Speech 原生日志
#   pwsh -File scripts/ipad-device.ps1 logs -Filter ""                # 查看全量真机系统日志
#   pwsh -File scripts/ipad-device.ps1 apps                           # 查看 iPad 上已安装的本应用信息
#   pwsh -File scripts/ipad-device.ps1 install -IpaPath <已签名ipa>   # 通过 USB 安装已签名的 IPA
#   pwsh -File scripts/ipad-device.ps1 tunnel                         # 启动 iOS 17+ 远程设备隧道（需管理员权限）
param(
    [ValidateSet('status', 'crashes', 'logs', 'apps', 'install', 'tunnel')]
    [string]$Action = 'status',
    [string]$Udid = '',
    [string]$Filter = 'Paletale|LocalDm|localdm|PencilKit|AppleSpeech|SpeechAnalyzer|SFSpeech|ReactNative|Expo',
    [string]$IpaPath = '',
    [string]$BundleId = 'com.localdm.tablet'
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path $PSScriptRoot -Parent

function Resolve-PmdRunner {
    $pmd = Get-Command pymobiledevice3 -ErrorAction SilentlyContinue
    if ($pmd) {
        return @{ Exe = $pmd.Source; Prefix = @() }
    }
    $uvx = Get-Command uvx -ErrorAction SilentlyContinue
    if ($uvx) {
        return @{ Exe = $uvx.Source; Prefix = @('--from', 'pymobiledevice3', 'pymobiledevice3') }
    }
    throw "未找到 pymobiledevice3 或 uvx。请先安装 uv（https://docs.astral.sh/uv/）或执行 pip install pymobiledevice3。"
}

function Invoke-Pmd {
    param(
        [string[]]$Arguments,
        [switch]$CaptureOutput
    )
    $runner = Resolve-PmdRunner
    $allArgs = @($runner.Prefix) + @($Arguments)
    if ($CaptureOutput) {
        $out = & $runner.Exe @allArgs 2>&1
        return @{ Code = $LASTEXITCODE; Output = ($out | Out-String) }
    }
    & $runner.Exe @allArgs
    return @{ Code = $LASTEXITCODE; Output = '' }
}

function Check-AppleUsbService {
    $svc = Get-Service -Name 'Apple Mobile Device Service' -ErrorAction SilentlyContinue
    # 商店版「Apple 设备」没有系统服务，只有这个进程
    if (-not $svc -and (Get-Process -Name 'AppleMobileDeviceProcess' -ErrorAction SilentlyContinue)) { return $true }
    if (-not $svc) {
        Write-Warning "未检测到 Apple Mobile Device Service。若要通过 USB 连接 iPad，请先安装 Apple Devices（Microsoft Store）或 iTunes 桌面版。"
        return $false
    }
    if ($svc.Status -ne 'Running') {
        Write-Warning "Apple Mobile Device Service 当前状态为 $($svc.Status)。请以管理员身份执行：Start-Service 'Apple Mobile Device Service'"
        return $false
    }
    Write-Host "Apple Mobile Device Service：Running"
    return $true
}

function Test-IsAdmin {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = [Security.Principal.WindowsPrincipal]$identity
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Add-UdidArg {
    param([string[]]$BaseArgs)
    if ($Udid) {
        return @($BaseArgs) + @('--udid', $Udid)
    }
    return $BaseArgs
}

switch ($Action) {
    'status' {
        $null = Check-AppleUsbService
        $res = Invoke-Pmd -Arguments @('usbmux', 'list') -CaptureOutput
        if ($res.Code -ne 0) {
            if ($res.Output -match 'usbmuxd') {
                Write-Host "苹果 USB 服务尚未运行：请先以管理员 PowerShell 执行 Start-Service 'Apple Mobile Device Service'，再插上 iPad 重试。"
                exit 0
            }
            Write-Warning "查询 USB 设备列表失败（退出码 $($res.Code)）："
            Write-Host $res.Output.Trim()
            exit $res.Code
        }
        $trimmed = $res.Output.Trim()
        if (-not $trimmed -or $trimmed -eq '[]') {
            Write-Host "当前未检测到通过 USB 连接的 iPad/iPhone。请插上数据线、解锁 iPad 并点击「信任此电脑」后重试。"
            exit 0
        }
        Write-Host "已检测到以下 iOS 设备："
        Write-Host $trimmed
    }

    'crashes' {
        $null = Check-AppleUsbService
        $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
        $outDir = Join-Path $repoRoot "artifacts/ipad-crashes/$stamp"
        New-Item -ItemType Directory -Force -Path $outDir | Out-Null
        $argsList = Add-UdidArg -BaseArgs @('crash', 'pull', $outDir, '-m', '(Paletale|LocalDm|Expo).*')
        Write-Host "正在从 iPad 拉取崩溃日志到 $outDir ..."
        $res = Invoke-Pmd -Arguments $argsList -CaptureOutput
        if ($res.Code -ne 0) {
            Write-Warning "拉取崩溃日志失败（退出码 $($res.Code)）："
            Write-Host $res.Output.Trim()
            exit $res.Code
        }
        $allFiles = @(Get-ChildItem -Path $outDir -Recurse -File -ErrorAction SilentlyContinue)
        $matched = @($allFiles | Where-Object { $_.Extension -eq '.ips' } | Sort-Object Name -Descending)
        Write-Host "本应用崩溃记录 $($matched.Count) 个。"
        if ($matched.Count -eq 0) {
            Write-Host "未发现本应用的原生崩溃日志。"
            exit 0
        }
        $latest = $matched[0]
        Write-Host "最新匹配日志：$($latest.FullName)"
        # .ips 第一行是摘要，其余是一份 JSON；只打印出错调用链
        $report = (Get-Content -LiteralPath $latest.FullName -Encoding UTF8 | Select-Object -Skip 1) -join "`n" | ConvertFrom-Json
        Write-Host "$($report.captureTime)  $($report.exception.type) $($report.termination.indicator)"
        $frames = if ($report.lastExceptionBacktrace) { $report.lastExceptionBacktrace } else { $report.threads[$report.faultingThread].frames }
        $frames | Select-Object -First 30 | ForEach-Object { Write-Host "  $($report.usedImages[$_.imageIndex].name)  $($_.symbol)" }
    }

    'logs' {
        $null = Check-AppleUsbService
        $argsList = Add-UdidArg -BaseArgs @('syslog', 'live')
        if ($Filter) {
            $argsList += @('-m', $Filter)
            Write-Host "开始抓取 iPad 实时原生日志（过滤：$Filter），按 Ctrl+C 停止..."
        } else {
            Write-Host "开始抓取 iPad 全量实时系统日志，按 Ctrl+C 停止..."
        }
        $res = Invoke-Pmd -Arguments $argsList
        if ($res.Code -ne 0) {
            Write-Warning "实时日志抓取退出（退出码 $($res.Code)）。若是 iOS 17+ 设备提示缺少 tunnel，请先另开管理员终端执行：pwsh -File scripts/ipad-device.ps1 tunnel"
            exit $res.Code
        }
    }

    'apps' {
        $null = Check-AppleUsbService
        $argsList = Add-UdidArg -BaseArgs @('apps', 'list', '--user')
        $res = Invoke-Pmd -Arguments $argsList -CaptureOutput
        if ($res.Code -ne 0) {
            Write-Warning "查询应用列表失败（退出码 $($res.Code)）："
            Write-Host $res.Output.Trim()
            exit $res.Code
        }
        try {
            $parsed = $res.Output | ConvertFrom-Json
            $prop = $parsed.PSObject.Properties[$BundleId]
            if ($prop) {
                Write-Host "已安装 $BundleId："
                $prop.Value | ConvertTo-Json -Depth 4
            } else {
                Write-Host "未在 iPad 上找到 $BundleId（当前已装用户应用数：$($parsed.PSObject.Properties.Count)）。"
            }
        } catch {
            Write-Host $res.Output.Trim()
        }
    }

    'install' {
        if (-not $IpaPath -or -not (Test-Path -LiteralPath $IpaPath)) {
            throw "请通过 -IpaPath 传入有效的已签名 .ipa 文件路径。"
        }
        $null = Check-AppleUsbService
        $argsList = Add-UdidArg -BaseArgs @('apps', 'install', (Resolve-Path -LiteralPath $IpaPath).Path)
        Write-Host "正在通过 USB 安装 $IpaPath ..."
        $res = Invoke-Pmd -Arguments $argsList
        if ($res.Code -ne 0) {
            Write-Warning "安装失败（退出码 $($res.Code)）。请确认该 .ipa 已使用有效 Apple ID / 证书签名，且设备已信任本机。"
            exit $res.Code
        }
        Write-Host "安装完成。"
    }

    'tunnel' {
        if (-not (Test-IsAdmin)) {
            Write-Warning "启动 iOS 17+ remote tunneld 需要 Windows 管理员权限。"
            Write-Host "请右键用「管理员身份」打开 PowerShell，然后执行："
            Write-Host "  pwsh -File `"$PSCommandPath`" tunnel"
            exit 1
        }
        $null = Check-AppleUsbService
        Write-Host "正在启动 iOS 17+ 设备隧道服务（保持此窗口运行，按 Ctrl+C 退出）..."
        $res = Invoke-Pmd -Arguments @('remote', 'tunneld')
        exit $res.Code
    }
}
