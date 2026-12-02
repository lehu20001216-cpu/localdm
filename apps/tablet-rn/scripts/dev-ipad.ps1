# 独立启动 Metro（不随终端或 AI 会话退出），日志写 .expo/dev-ipad.log，打印 iPad 用的 exp:// 地址。
# 用法：pwsh -File scripts/dev-ipad.ps1          启动
#       pwsh -File scripts/dev-ipad.ps1 -Stop    停止
param([switch]$Stop)
$root = Split-Path $PSScriptRoot -Parent
$log = Join-Path $root '.expo/dev-ipad.log'
$pidFile = Join-Path $root '.expo/dev-ipad.pid'

if ($Stop) {
    if (Test-Path $pidFile) { taskkill /PID (Get-Content $pidFile) /T /F | Out-Null; Remove-Item $pidFile }
    exit
}
New-Item -ItemType Directory -Force (Split-Path $log) | Out-Null
# 令牌写入前开的终端（含 AI 会话）不带 EXPO_TOKEN，Expo Go 会报 CLI 未登录：从用户环境变量补上，并先核对身份
if (-not $env:EXPO_TOKEN) { $env:EXPO_TOKEN = [Environment]::GetEnvironmentVariable('EXPO_TOKEN', 'User') }
if (-not $env:EXPO_TOKEN) { throw '没有 EXPO_TOKEN：先把 Expo 令牌写进用户环境变量 EXPO_TOKEN' }
$who = (& npx expo whoami 2>&1 | Select-Object -Last 1)
if ("$who" -notmatch 'xburner') { throw "Expo CLI 登录身份不对（whoami：$who），令牌可能失效" }
"Expo CLI 已登录：$who"
$ip = (Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.InterfaceAlias -notmatch 'Tailscale|vEthernet|Loopback' } | Select-Object -First 1).IPv4Address.IPAddress
if (-not $ip) { $ip = (Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway } | Select-Object -First 1).IPv4Address.IPAddress }
$env:REACT_NATIVE_PACKAGER_HOSTNAME = $ip
$p = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', "set REACT_NATIVE_PACKAGER_HOSTNAME=$ip && npx expo start --lan > `"$log`" 2>&1" -WorkingDirectory $root -WindowStyle Hidden -PassThru
$p.Id | Set-Content $pidFile

$ready = $false
for ($i = 0; $i -lt 60; $i++) {
    try { if ((Invoke-WebRequest -UseBasicParsing "http://${ip}:8081/status" -TimeoutSec 2).StatusCode -eq 200) { $ready = $true; break } } catch {}
    Start-Sleep 1
}
if (-not $ready) { throw "Metro 未在 http://${ip}:8081/status 就绪（若在 AI 沙盒终端运行，请改用守护模式直接运行 npx expo start --lan）" }
"Metro 已启动（进程 $($p.Id)），日志 $log"
"iPad：系统相机扫码或 Safari 打开 exp://${ip}:8081"
