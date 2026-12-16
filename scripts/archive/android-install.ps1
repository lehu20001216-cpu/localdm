# 通过本机 adb 无线配对/连接 vivo pad 并覆盖安装 Android APK。
param(
    [string]$Address,
    [string]$Pair,
    [string]$PairCode,
    [string]$Serial,
    [string]$ApkPath,
    [switch]$Build
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$adb = Join-Path $repoRoot '.tools\android-sdk\platform-tools\adb.exe'
$flutterScript = Join-Path $repoRoot 'apps\tablet\tool\flutter.ps1'
$defaultApk = Join-Path $repoRoot 'apps\tablet\build\app\outputs\flutter-apk\app-release.apk'

if (-not (Test-Path -LiteralPath $adb)) {
    throw "未找到 adb.exe：$adb。请先确认 .tools\android-sdk\platform-tools 已就位。"
}

$sw = [Diagnostics.Stopwatch]::StartNew()

$resolvedApk = if ($ApkPath) {
    if ([System.IO.Path]::IsPathRooted($ApkPath)) { $ApkPath } else { Join-Path (Get-Location) $ApkPath }
} else {
    $defaultApk
}

if ($Build -or (-not $ApkPath -and -not (Test-Path -LiteralPath $resolvedApk))) {
    if (-not (Test-Path -LiteralPath $flutterScript)) {
        throw "未找到 Flutter 构建包装脚本：$flutterScript"
    }
    Write-Host "正在构建 Release APK..."
    & pwsh -NoProfile -File $flutterScript build apk --release
    if ($LASTEXITCODE -ne 0) {
        throw "Flutter 构建 APK 失败（退出码：$LASTEXITCODE）。"
    }
}

if (-not (Test-Path -LiteralPath $resolvedApk)) {
    throw "未找到目标 APK 文件：$resolvedApk"
}

if ($Pair) {
    if ([string]::IsNullOrWhiteSpace($PairCode)) {
        throw "使用 -Pair 时必须同时提供 6 位无线配对码 -PairCode。"
    }
    Write-Host "正在无线配对设备 $Pair ..."
    & $adb pair $Pair $PairCode
    if ($LASTEXITCODE -ne 0) {
        throw "adb pair 失败（退出码：$LASTEXITCODE）。请确认配对地址与 6 位配对码是否正确。"
    }
}

if ($Address) {
    Write-Host "正在无线连接设备 $Address ..."
    & $adb connect $Address
    if ($LASTEXITCODE -ne 0) {
        throw "adb connect 失败（退出码：$LASTEXITCODE）。请确认平板与电脑在同一局域网且端口正确。"
    }
}

$devicesOutput = & $adb devices
if ($LASTEXITCODE -ne 0) {
    throw "执行 adb devices 失败（退出码：$LASTEXITCODE）。"
}

$onlineDevices = @(
    $devicesOutput | ForEach-Object {
        if ($_ -match '^\s*(\S+)\s+device\s*$') {
            $Matches[1]
        }
    }
)

$target = $null
if ($Serial) {
    if ($onlineDevices -contains $Serial) {
        $target = $Serial
    } else {
        $listText = if ($onlineDevices.Count -gt 0) { $onlineDevices -join ', ' } else { '无' }
        throw "指定的设备 Serial '$Serial' 未在线。当前在线设备：$listText"
    }
} elseif ($Address -and ($onlineDevices -contains $Address)) {
    $target = $Address
} elseif ($onlineDevices.Count -eq 1) {
    $target = $onlineDevices[0]
} else {
    $guide = @(
        "请在 vivo pad 上开启无线调试：设置 -> 系统管理 -> 开发者选项 -> 无线调试（打开后查看 IP 与端口）。",
        "首次配对请传 -Pair <IP:配对端口> -PairCode <6位配对码> -Address <IP:连接端口>；",
        "已配对可直接传 -Address <IP:连接端口>；多台设备同时在线时请传 -Serial <设备ID>。"
    ) -join "`n"

    if ($onlineDevices.Count -eq 0) {
        throw "当前没有在线的 Android 设备。`n$guide"
    } else {
        throw "检测到多台在线设备（$($onlineDevices -join ', ')），无法自动确定目标。`n$guide"
    }
}

Write-Host "正在覆盖安装 APK 到设备 $target ..."
& $adb -s $target install -r $resolvedApk
if ($LASTEXITCODE -ne 0) {
    throw "adb install 失败（退出码：$LASTEXITCODE）。"
}

$sw.Stop()
$elapsedSec = [math]::Round($sw.Elapsed.TotalSeconds, 1)
Write-Host "安装成功！目标设备：$target，APK：$resolvedApk，耗时：$elapsedSec 秒。"
