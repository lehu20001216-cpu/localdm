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
$p = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', "npx expo start --lan > `"$log`" 2>&1" -WorkingDirectory $root -WindowStyle Hidden -PassThru
$p.Id | Set-Content $pidFile

$ip = (Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway } | Select-Object -First 1).IPv4Address.IPAddress
for ($i = 0; $i -lt 60; $i++) {
    try { if ((Invoke-WebRequest -UseBasicParsing "http://localhost:8081/status" -TimeoutSec 2).StatusCode -eq 200) { break } } catch {}
    Start-Sleep 1
}
"Metro 已启动（进程 $($p.Id)），日志 $log"
"iPad：系统相机扫码或 Safari 打开 exp://${ip}:8081"
