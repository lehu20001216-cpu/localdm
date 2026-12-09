# 独立启动 Metro（不随终端或 AI 会话退出），日志写 .expo/dev-ipad.log，打印 iPad 用的连接地址。
# 用法：pwsh -File apps/tablet-rn/scripts/dev-ipad.ps1             Expo Go 模式启动
#       pwsh -File apps/tablet-rn/scripts/dev-ipad.ps1 -DevClient  自定义开发调试壳模式启动（可测全套 4 个原生 Swift 模块）
#       pwsh -File apps/tablet-rn/scripts/dev-ipad.ps1 -Stop       停止
param(
    [switch]$Stop,
    [switch]$DevClient
)
$root = Split-Path $PSScriptRoot -Parent
$log = Join-Path $root '.expo/dev-ipad.log'
$pidFile = Join-Path $root '.expo/dev-ipad.pid'

if ($Stop) {
    if (Test-Path $pidFile) { taskkill /PID (Get-Content $pidFile) /T /F | Out-Null; Remove-Item $pidFile }
    exit
}
New-Item -ItemType Directory -Force (Split-Path $log) | Out-Null
# Expo Go 需要登录态；Custom Dev Client 局域网直连可不依赖 EXPO_TOKEN，有则补齐
if (-not $env:EXPO_TOKEN) { $env:EXPO_TOKEN = [Environment]::GetEnvironmentVariable('EXPO_TOKEN', 'User') }
if (-not $DevClient) {
    if (-not $env:EXPO_TOKEN) { throw '没有 EXPO_TOKEN：先把 Expo 令牌写进用户环境变量 EXPO_TOKEN' }
    $who = (& npx expo whoami 2>&1 | Select-Object -Last 1)
    if ("$who" -notmatch 'xburner') { throw "Expo CLI 登录身份不对（whoami：$who），令牌可能失效" }
    "Expo CLI 已登录：$who"
}
$ip = (Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.InterfaceAlias -notmatch 'Tailscale|vEthernet|Loopback' } | Select-Object -First 1).IPv4Address.IPAddress
if (-not $ip) { $ip = (Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway } | Select-Object -First 1).IPv4Address.IPAddress }
$env:REACT_NATIVE_PACKAGER_HOSTNAME = $ip
$expoArgs = if ($DevClient) { 'npx expo start --dev-client --lan' } else { 'npx expo start --lan' }
$p = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', "set REACT_NATIVE_PACKAGER_HOSTNAME=$ip && $expoArgs > `"$log`" 2>&1" -WorkingDirectory $root -WindowStyle Hidden -PassThru
$p.Id | Set-Content $pidFile

$ready = $false
for ($i = 0; $i -lt 60; $i++) {
    try { if ((Invoke-WebRequest -UseBasicParsing "http://${ip}:8081/status" -TimeoutSec 2).StatusCode -eq 200) { $ready = $true; break } } catch {}
    Start-Sleep 1
}
if (-not $ready) { throw "Metro 未在 http://${ip}:8081/status 就绪（若在 AI 沙盒终端运行，请改用守护模式直接运行 $expoArgs）" }
$modeLabel = if ($DevClient) { 'Custom Dev Client（含全套原生模块）' } else { 'Expo Go' }
"Metro 已启动（$modeLabel，进程 $($p.Id)），日志 $log"
if ($DevClient) {
    $encoded = [Uri]::EscapeDataString("http://${ip}:8081")
    "iPad 开发壳直连：localdm://expo-development-client/?url=$encoded"
    "或在开发壳里手动输入服务器地址：http://${ip}:8081"
} else {
    "iPad：系统相机扫码或 Safari 打开 exp://${ip}:8081"
}
