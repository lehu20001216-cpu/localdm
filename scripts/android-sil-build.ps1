<#
.SYNOPSIS
  CNG + 原生指纹按需构壳编排器（Android 平板开发壳）。

.DESCRIPTION
  - 保持 Expo CNG（apps/tablet-rn/android 不提交进 Git）。
  - 计算 apps/tablet-rn 原生指纹，与树外 LOCALDM_STATE_ROOT\android-sil\installed-fingerprint.txt
    及模拟器内 com.localdm.tablet 安装状态比对：
      * 指纹命中且包已安装：跳过 Gradle（0 编译耗时），直接提示走 Metro 热重载。
      * 指纹变化或未安装：自动执行 expo prebuild --platform android --clean + Gradle Debug + adb install -r，
        写入新指纹，并可按需刷新黄金快照。
#>

[CmdletBinding()]
param(
    [string]$Serial,
    [string]$PackageId = 'com.localdm.tablet',
    [string]$Snapshot = 'golden-dev-client',
    [switch]$ForceRebuild,
    [switch]$SaveGolden,
    [switch]$ParityEnabled,
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'workspace-env.ps1')

$tabletDir = Join-Path $repoRoot 'apps\tablet-rn'
$stateDir = Join-Path $env:LOCALDM_STATE_ROOT 'android-sil'
$fpFile = Join-Path $stateDir 'installed-fingerprint.txt'
New-Item -ItemType Directory -Force -Path $stateDir | Out-Null

function Resolve-AndroidSdk {
    $candidates = @($env:ANDROID_HOME, $env:ANDROID_SDK_ROOT, 'D:\Android\Sdk', (Join-Path $env:LOCALAPPDATA 'Android\Sdk')) |
        Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
    foreach ($c in $candidates) {
        if (Test-Path (Join-Path $c 'platform-tools\adb.exe') -PathType Leaf) { return $c }
    }
    return $null
}

function Compute-NativeFingerprint([string]$appDir) {
    # 1) 优先尝试 @expo/fingerprint（如已解析到 CLI）
    $fpBin = Join-Path $appDir 'node_modules\.bin\fingerprint.cmd'
    if (Test-Path $fpBin -PathType Leaf) {
        try {
            $json = & $fpBin fingerprint:generate $appDir --platform android 2>$null | Out-String
            if ($LASTEXITCODE -eq 0 -and $json) {
                $parsed = $json | ConvertFrom-Json -ErrorAction SilentlyContinue
                if ($parsed.hash) { return "expo-fp:$($parsed.hash)" }
            }
        } catch {
            # 回落到确定性原生输入哈希
        }
    }

    # 2) 确定性原生输入哈希：app.json + package.json(dependencies) + modules/** (android/expo-module.config.json)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $sb = [System.Text.StringBuilder]::new()
    $inputs = @(
        (Join-Path $appDir 'app.json'),
        (Join-Path $appDir 'package.json')
    )
    $modulesDir = Join-Path $appDir 'modules'
    if (Test-Path $modulesDir -PathType Container) {
        Get-ChildItem $modulesDir -Recurse -File |
            Where-Object { $_.FullName -match 'expo-module\.config\.json$|\\android\\|/android/' } |
            Sort-Object FullName |
            ForEach-Object { $inputs += $_.FullName }
    }
    foreach ($file in $inputs) {
        if (Test-Path $file -PathType Leaf) {
            $rel = [System.IO.Path]::GetRelativePath($appDir, $file).Replace('\', '/')
            $bytes = [System.IO.File]::ReadAllBytes($file)
            $hashHex = ([System.BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-', '').ToLowerInvariant()
            [void]$sb.AppendLine("$rel=$hashHex")
        }
    }
    [void]$sb.AppendLine("parity=$(if ($ParityEnabled) { '1' } else { '0' })")
    $finalBytes = [System.Text.Encoding]::UTF8.GetBytes($sb.ToString())
    $finalHex = ([System.BitConverter]::ToString($sha.ComputeHash($finalBytes))).Replace('-', '').ToLowerInvariant()
    return "native-sha256:$finalHex"
}

$sdkRoot = Resolve-AndroidSdk
if (-not $sdkRoot) {
    throw '未找到 Android SDK（adb.exe）。请先安装 SDK 或设置 ANDROID_HOME。'
}
$adb = Join-Path $sdkRoot 'platform-tools\adb.exe'
$env:ANDROID_HOME = $sdkRoot
$env:ANDROID_SDK_ROOT = $sdkRoot
$env:PATH = "$(Join-Path $sdkRoot 'platform-tools');$env:PATH"

$currentFp = Compute-NativeFingerprint $tabletDir
$cachedFp = if (Test-Path $fpFile -PathType Leaf) { (Get-Content $fpFile -Raw).Trim() } else { '' }

$targetSerial = $Serial
if (-not $targetSerial) {
    $lines = & $adb devices 2>$null
    $targetSerial = ($lines | ForEach-Object { if ($_ -match '^\s*(\S+)\s+device\s*$') { $Matches[1] } } | Select-Object -First 1)
}

$pkgInstalled = $false
if ($targetSerial) {
    $pmOut = (& $adb -s $targetSerial shell pm path $PackageId 2>$null | Out-String).Trim()
    $pkgInstalled = $pmOut -like 'package:*'
}

$needsBuild = $ForceRebuild -or (-not $pkgInstalled) -or ($currentFp -ne $cachedFp)

if ($DryRun) {
    Write-Host '[Android SIL Build DryRun]' -ForegroundColor Green
    Write-Host "  SDK Root       : $sdkRoot"
    Write-Host "  目标设备       : $(if ($targetSerial) { $targetSerial } else { '未在线' })"
    Write-Host "  目标包已安装   : $pkgInstalled ($PackageId)"
    Write-Host "  当前原生指纹   : $currentFp"
    Write-Host "  缓存原生指纹   : $(if ($cachedFp) { $cachedFp } else { '<无>' })"
    Write-Host "  决策           : $(if ($needsBuild) { 'REBUILD (将执行 CNG prebuild + Gradle Debug + adb install)' } else { 'SKIP_BUILD (指纹命中，0 Gradle，直接 Metro 热更)' })"
    exit 0
}

if (-not $targetSerial) {
    throw '没有在线的 Android 模拟器或设备，请先运行 dev-android-avd.ps1 或通过 T3 device_open 启动模拟器。'
}

if (-not $needsBuild) {
    Write-Host "==> [SKIP_BUILD] 原生指纹命中（$currentFp）且 $PackageId 已安装在 $targetSerial，跳过 Gradle（0 编译耗时）。" -ForegroundColor Green
    Write-Host '    直接起 Metro 热重载即可预览最新界面：pnpm --filter localdm-tablet exec expo start --dev-client --localhost --port 8081' -ForegroundColor DarkGray
    exit 0
}

$sw = [System.Diagnostics.Stopwatch]::StartNew()
Write-Host "==> [REBUILD] 触发按需构壳（原因：$(if ($ForceRebuild) { 'ForceRebuild' } elseif (-not $pkgInstalled) { '未安装开发壳' } else { '原生指纹变化' })）..." -ForegroundColor Cyan

Push-Location $tabletDir
try {
    if ($ParityEnabled) { $env:EXPO_PUBLIC_PARITY = '1' } else { Remove-Item Env:EXPO_PUBLIC_PARITY -ErrorAction SilentlyContinue }
    Write-Host '  [1/3] 执行 Expo CNG prebuild (--platform android --clean)...'
    & pnpm exec expo prebuild --platform android --clean --no-install
    if ($LASTEXITCODE -ne 0) { throw "expo prebuild 失败（exit=$LASTEXITCODE）。" }

    # 只编目标设备的 ABI（默认四种全编，C++ 编译量 4 倍，16 核全开会吃满 15 GB 内存）；prebuild --clean 会重写 gradle.properties，所以从命令行传。
    $abi = (& $adb -s $targetSerial shell getprop ro.product.cpu.abi 2>$null | Out-String).Trim()
    if (-not $abi) { $abi = 'x86_64' }
    Write-Host "  [2/3] 编译 Android Debug APK (gradlew assembleDebug，ABI=$abi，并行 4)..."
    Push-Location (Join-Path $tabletDir 'android')
    try {
        & .\gradlew.bat assembleDebug "-PreactNativeArchitectures=$abi" --max-workers=4
        if ($LASTEXITCODE -ne 0) { throw "Gradle assembleDebug 失败（exit=$LASTEXITCODE）。" }
    } finally {
        Pop-Location
    }

    $apkPath = Join-Path $tabletDir 'android\app\build\outputs\apk\debug\app-debug.apk'
    if (-not (Test-Path $apkPath -PathType Leaf)) {
        throw "未找到构建产物：$apkPath"
    }

    Write-Host "  [3/3] 安装开发壳到 $targetSerial..."
    & $adb -s $targetSerial install -r $apkPath
    if ($LASTEXITCODE -ne 0) { throw "adb install 失败（exit=$LASTEXITCODE）。" }

    [System.IO.File]::WriteAllText($fpFile, "$currentFp`n", [System.Text.UTF8Encoding]::new($false))
    $sw.Stop()
    Write-Host ("==> 构壳并安装完成，耗时 {0:N1} 秒；已写入指纹缓存：$fpFile" -f $sw.Elapsed.TotalSeconds) -ForegroundColor Green

    if ($SaveGolden) {
        & pwsh -File (Join-Path $PSScriptRoot 'dev-android-avd.ps1') -ReverseOnly -Serial $targetSerial -ForceLandscape -SaveGolden -Snapshot $Snapshot
    }
} finally {
    Pop-Location
}
