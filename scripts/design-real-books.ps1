param(
    [string]$Source = (Join-Path $env:LOCALAPPDATA 'LocalDm'),
    [string]$Book = '请将我深埋',
    [string]$Pages = 'pc/library,pc/detail',
    [string]$Out = ''
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$run = [guid]::NewGuid().ToString('N')
$data = Join-Path $env:TEMP "localdm-oracle-$run"
if (!$Out) { $Out = Join-Path $root ".dev-data/design-oracle/books-$run" }
$build = Join-Path $root '.dev-data/oracle-build'
$exe = Join-Path $build 'bin/LocalDm.App/debug/LocalDm.exe'
function Get-OraclePort {
    $tcp = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
    try { $tcp.Start(); return $tcp.LocalEndpoint.Port } finally { $tcp.Stop() }
}
Push-Location $root
$hostApp = $null
$created = $false
try {
    $pkgSource = Join-Path $Source 'packages'
    if (!(Test-Path $pkgSource -PathType Container)) {
        throw "实本硬门禁阻断：找不到真实剧本包目录 $pkgSource（禁止静默回退到合成数据）"
    }
    $hasAssets = (Test-Path (Join-Path $Source 'assets') -PathType Container) -or (Test-Path (Join-Path $Source 'public-covers') -PathType Container)
    if (!$hasAssets) {
        throw "实本硬门禁阻断：找不到真实素材目录 ($Source\assets 或 $Source\public-covers)，禁止降级为纯色块/字母圆圈占位"
    }
    if (Test-Path $data) { throw '临时数据路径已存在' }
    New-Item -ItemType Directory -Path $data | Out-Null
    $created = $true
    pnpm --dir apps/pc-ui run build
    if ($LASTEXITCODE) { throw '前端构建失败' }
    dotnet build src/LocalDm.App -p:SkipPcUiBuild=true "-p:ArtifactsPath=$build" -v:q
    if ($LASTEXITCODE) { throw '宿主构建失败' }
    foreach ($name in 'packages','assets','public-covers','cover-choices') {
        $from = Join-Path $Source $name
        if (!(Test-Path $from -PathType Container)) { continue }
        robocopy $from (Join-Path $data $name) /E /XJ /R:0 /W:0 /NFL /NDL /NJH /NJS /NP | Out-Null
        if ($LASTEXITCODE -ge 8) { throw "隔离复制失败 $name" }
    }
    $port = Get-OraclePort
    $info = [Diagnostics.ProcessStartInfo]::new($exe)
    $info.WorkingDirectory = Split-Path $exe
    $info.UseShellExecute = $false
    $info.WindowStyle = 'Hidden'
    $info.Environment['LOCALDM_DATA_ROOT'] = $data
    $info.Environment['LOCALDM_TABLET_BIND'] = '127.0.0.1'
    $info.Environment['LOCALDM_TABLET_PORT'] = [string](Get-OraclePort)
    $info.Environment['LOCALDM_PC_WS_PORT'] = [string](Get-OraclePort)
    $info.Environment['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'] = "--remote-debugging-port=$port --disable-backgrounding-occluded-windows"
    $hostApp = [Diagnostics.Process]::Start($info)
    $url = "http://127.0.0.1:$port"
    $ready = $false
    for ($i=0; $i -lt 120; $i++) {
        if ($hostApp.HasExited) { throw '隔离宿主提前退出' }
        try {
            $targets = Invoke-RestMethod "$url/json/list" -NoProxy -TimeoutSec 2
            if ($targets.url -contains 'https://paletale.local/index.html') { $ready=$true; break }
        } catch { }
        Start-Sleep -Milliseconds 250
    }
    if (!$ready) { throw '隔离宿主未就绪' }
    if ($hostApp.HasExited) { throw '隔离宿主已经退出' }
    node scripts/verify-design-oracle.mjs --live --cdp $url --books-root $data --book $Book --pages $Pages --out $Out
    if ($LASTEXITCODE) { throw "实本检查未通过，输出目录 $Out" }
} finally {
    if ($hostApp -and !$hostApp.HasExited) {
        $null = $hostApp.CloseMainWindow()
        if (!$hostApp.WaitForExit(5000)) { $hostApp.Kill($true); $hostApp.WaitForExit() }
    }
    Pop-Location
    if ($created -and (Test-Path -LiteralPath $data) -and (Resolve-Path -LiteralPath $data).Path -eq (Join-Path ([IO.Path]::GetFullPath($env:TEMP)) "localdm-oracle-$run")) {
        Remove-Item -LiteralPath $data -Recurse -Force
    }
}
