<#
.SYNOPSIS
  启动横屏平板 Android Emulator (AVD) 并配置 adb reverse 端口映射，用于 SIL 校验原生手势与键盘布局。

.DESCRIPTION
  - 自动探测本机 Android SDK（ANDROID_HOME / ANDROID_SDK_ROOT / %LOCALAPPDATA%\Android\Sdk / .tools\android-sdk）。
  - 支持直接对已运行模拟器/真机做端口映射（-ReverseOnly），或按需拉起/创建横屏平板 AVD。
  - 默认映射：
      adb reverse tcp:<BackendPort> tcp:<BackendPort>   (.NET 平板服务，默认 5188)
      adb reverse tcp:<ExpoPort> tcp:<ExpoPort>         (Expo Metro，默认 8081)
      adb reverse tcp:<ProxyPort> tcp:<ProxyPort>       (SIL 反向代理，默认 8082)
#>

[CmdletBinding()]
param(
    [string]$AvdName = 'LocalDm_Tablet_Landscape',
    [string]$SystemImage = 'system-images;android-35;google_apis;x86_64',
    [string]$DeviceProfile = 'pixel_tablet',
    [int]$BackendPort = 5188,
    [int]$ExpoPort = 8081,
    [int]$ProxyPort = 8082,
    [string]$Serial,
    [switch]$CreateIfMissing,
    [switch]$ReverseOnly,
    [switch]$ColdBoot,
    [switch]$ForceLandscape,
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot

function Find-AndroidSdkRoot {
    $candidates = @(
        $env:ANDROID_HOME,
        $env:ANDROID_SDK_ROOT,
        (Join-Path $repoRoot '.tools\android-sdk'),
        (Join-Path $env:LOCALAPPDATA 'Android\Sdk'),
        'C:\Android\Sdk',
        'D:\Android\Sdk'
    ) | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }

    foreach ($dir in $candidates) {
        if (Test-Path $dir -PathType Container) {
            return $dir
        }
    }
    return $null
}

function Find-SdkTool([string]$sdkRoot, [string[]]$relativePaths, [string]$fallbackCmd) {
    if ($sdkRoot) {
        foreach ($rel in $relativePaths) {
            $full = Join-Path $sdkRoot $rel
            if (Test-Path $full -PathType Leaf) { return $full }
        }
    }
    $cmd = Get-Command $fallbackCmd -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    return $null
}

$sdkRoot = Find-AndroidSdkRoot
$adb = Find-SdkTool $sdkRoot @('platform-tools\adb.exe') 'adb'
$emulator = Find-SdkTool $sdkRoot @('emulator\emulator.exe') 'emulator'
$avdmanager = Find-SdkTool $sdkRoot @('cmdline-tools\latest\bin\avdmanager.bat', 'tools\bin\avdmanager.bat') 'avdmanager'

if ($DryRun) {
    Write-Host '[AVD DryRun] 工具探测结果：' -ForegroundColor Green
    Write-Host "  SDK Root   : $(if ($sdkRoot) { $sdkRoot } else { '未探测到' })"
    Write-Host "  adb        : $(if ($adb) { $adb } else { '未安装' })"
    Write-Host "  emulator   : $(if ($emulator) { $emulator } else { '未安装' })"
    Write-Host "  avdmanager : $(if ($avdmanager) { $avdmanager } else { '未安装' })"
    Write-Host "  目标映射   : tcp:$BackendPort, tcp:$ExpoPort, tcp:$ProxyPort"
    exit 0
}

if (-not $adb) {
    throw "未找到 adb.exe。请安装 Android SDK Platform-Tools，或设置 ANDROID_HOME 环境变量（常规路径：$env:LOCALAPPDATA\Android\Sdk）。"
}

function Get-OnlineAndroidDevices([string]$adbExe) {
    $lines = & $adbExe devices
    if ($LASTEXITCODE -ne 0) { throw "adb devices 执行失败。" }
    return @(
        $lines | ForEach-Object {
            if ($_ -match '^\s*(\S+)\s+device\s*$') { $Matches[1] }
        }
    )
}

function Wait-AndroidBoot([string]$adbExe, [string]$targetSerial, [int]$timeoutSec = 120) {
    & $adbExe -s $targetSerial wait-for-device | Out-Null
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        $boot = (& $adbExe -s $targetSerial shell getprop sys.boot_completed 2>$null | Out-String).Trim()
        if ($boot -eq '1') { return $true }
        Start-Sleep -Seconds 2
    }
    return $false
}

$targetSerial = $Serial
if (-not $ReverseOnly) {
    $online = Get-OnlineAndroidDevices $adb
    if (-not $targetSerial) {
        $targetSerial = $online | Where-Object { $_ -like 'emulator-*' } | Select-Object -First 1
    }

    if (-not $targetSerial) {
        if (-not $emulator) {
            throw "未找到 Android Emulator (emulator.exe)。请在 Android Studio SDK Manager 安装 Android Emulator 及平板系统镜像，并重跑本脚本。"
        }
        $avds = @(& $emulator -list-avds 2>$null | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
        if ($avds -notcontains $AvdName) {
            if (-not $CreateIfMissing) {
                $existing = if ($avds.Count -gt 0) { $avds -join ', ' } else { '无' }
                throw "未找到 AVD '$AvdName'（当前已有：$existing）。请先在 Android Studio 创建横屏平板 AVD，或追加 -CreateIfMissing 自动创建。"
            }
            if (-not $avdmanager) {
                throw "未找到 avdmanager.bat，无法自动创建 AVD。请安装 Android SDK Command-line Tools。"
            }
            Write-Host "==> 正在创建横屏平板 AVD：$AvdName ($DeviceProfile / $SystemImage)..." -ForegroundColor Cyan
            'no' | & $avdmanager create avd --force --name $AvdName --package $SystemImage --device $DeviceProfile
            if ($LASTEXITCODE -ne 0) {
                throw "创建 AVD 失败，请确认已通过 sdkmanager 安装 '$SystemImage'。"
            }
            $avdIni = Join-Path $env:USERPROFILE ".android\avd\$AvdName.avd\config.ini"
            if (Test-Path $avdIni -PathType Leaf) {
                $content = Get-Content $avdIni -Raw
                $overrides = @(
                    'hw.initialOrientation=landscape',
                    'hw.lcd.width=2560',
                    'hw.lcd.height=1600',
                    'hw.lcd.density=320',
                    'hw.keyboard=yes'
                )
                foreach ($line in $overrides) {
                    $key = ($line -split '=', 2)[0]
                    $escaped = [regex]::Escape($key)
                    if ($content -match "(?m)^$escaped=.*$") {
                        $content = [regex]::Replace($content, "(?m)^$escaped=.*$", $line)
                    } else {
                        $content += "`n$line"
                    }
                }
                [System.IO.File]::WriteAllText($avdIni, $content, [System.Text.UTF8Encoding]::new($false))
            }
        }

        Write-Host "==> 正在启动横屏平板模拟器：$AvdName ..." -ForegroundColor Cyan
        $emuArgs = @('-avd', $AvdName, '-netdelay', 'none', '-netspeed', 'full')
        if ($ColdBoot) { $emuArgs += '-no-snapshot-load' }
        Start-Process -FilePath $emulator -ArgumentList $emuArgs | Out-Null

        $waitDeadline = (Get-Date).AddSeconds(60)
        while ((Get-Date) -lt $waitDeadline) {
            $online = Get-OnlineAndroidDevices $adb
            $targetSerial = $online | Where-Object { $_ -like 'emulator-*' } | Select-Object -First 1
            if ($targetSerial) { break }
            Start-Sleep -Seconds 2
        }
        if (-not $targetSerial) {
            throw '等待模拟器上线超时，请检查硬件加速（WHPX/AEHD）配置。'
        }
    }

    Write-Host "==> 等待模拟器 $targetSerial 系统启动完成..." -ForegroundColor DarkGray
    if (-not (Wait-AndroidBoot $adb $targetSerial 120)) {
        throw "模拟器 $targetSerial 启动超时。"
    }
} else {
    $online = Get-OnlineAndroidDevices $adb
    if (-not $targetSerial) {
        if ($online.Count -eq 1) {
            $targetSerial = $online[0]
        } elseif ($online.Count -eq 0) {
            throw '当前没有在线的 Android 设备或模拟器。'
        } else {
            throw "检测到多台在线设备（$($online -join ', ')），请通过 -Serial 指定目标。"
        }
    }
}

Write-Host "==> 配置 adb reverse 端口映射（设备：$targetSerial）..." -ForegroundColor Cyan
foreach ($port in @($BackendPort, $ExpoPort, $ProxyPort) | Select-Object -Unique) {
    & $adb -s $targetSerial reverse "tcp:$port" "tcp:$port"
    if ($LASTEXITCODE -ne 0) {
        throw "adb reverse tcp:$port 失败。"
    }
}

if ($ForceLandscape) {
    & $adb -s $targetSerial shell settings put system accelerometer_rotation 0
    & $adb -s $targetSerial shell settings put system user_rotation 1
}

Write-Host ''
Write-Host '================ Android 平板 SIL 就绪 ================' -ForegroundColor Green
Write-Host "  目标设备       : $targetSerial"
Write-Host "  反向映射端口   : tcp:$BackendPort (后端), tcp:$ExpoPort (Expo), tcp:$ProxyPort (代理)"
Write-Host "  App 内填地址   : 127.0.0.1:$BackendPort"
Write-Host "  Expo 联调命令  : npm --prefix apps/tablet-rn run android"
Write-Host '=========================================================' -ForegroundColor Green
