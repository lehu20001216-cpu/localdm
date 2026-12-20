param(
    [string]$Source = (Join-Path $env:LOCALAPPDATA 'LocalDm'),
    [string]$Book = '请将我深埋',
    [string]$Pages = 'pc/library,pc/detail',
    [string]$Out = '',
    [string]$Commit = '',
    [ValidateSet('oracle', 'capture')]
    [string]$Mode = 'oracle',
    [string]$Viewports = '1920x1032,1536x816',
    [string]$Branch = ''
)
$ErrorActionPreference = 'Stop'
$scriptRoot = Split-Path $PSScriptRoot -Parent
$root = $scriptRoot
$tempWorktree = ''
$worktreeCreated = $false
$run = [guid]::NewGuid().ToString('N')
$data = Join-Path $env:TEMP "localdm-oracle-$run"
if (!$Out) { $Out = Join-Path $scriptRoot ".dev-data/design-oracle/books-$run" }
$build = Join-Path $scriptRoot '.dev-data/oracle-build'
$exe = Join-Path $build 'bin/LocalDm.App/debug/LocalDm.exe'
function Get-OraclePort {
    $tcp = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
    try { $tcp.Start(); return $tcp.LocalEndpoint.Port } finally { $tcp.Stop() }
}
$hostApp = $null
$created = $false
$pushed = $false
$createdJunction = ''
try {
    if ($Commit) {
        $resolvedCommit = (git -C $scriptRoot rev-parse --verify "$Commit^{commit}" 2>$null)
        if ($LASTEXITCODE -ne 0 -or !$resolvedCommit) {
            throw "无法解析指定提交：$Commit"
        }
        $resolvedCommit = $resolvedCommit.Trim()
        $shortSha = $resolvedCommit.Substring(0, 8)
        $wtBase = if ($env:LOCALDM_STATE_ROOT) { Join-Path $env:LOCALDM_STATE_ROOT 'pr-shots\_worktrees' } else { Join-Path $env:TEMP 'localdm-oracle-wt' }
        New-Item -ItemType Directory -Path $wtBase -Force | Out-Null
        $tempWorktree = Join-Path $wtBase "pc-$shortSha-$($run.Substring(0, 8))"
        git -C $scriptRoot worktree add --detach $tempWorktree $resolvedCommit | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "git worktree add 失败：$resolvedCommit" }
        $worktreeCreated = $true
        $root = $tempWorktree
        $build = Join-Path $root '.dev-data/oracle-build'
        $exe = Join-Path $build 'bin/LocalDm.App/debug/LocalDm.exe'
        $srcNm = Join-Path $scriptRoot 'node_modules'
        $dstNm = Join-Path $root 'node_modules'
        if ((Test-Path $srcNm -PathType Container) -and !(Test-Path $dstNm)) {
            cmd /c mklink /J "`"$dstNm`"" "`"$srcNm`"" | Out-Null
            if ($LASTEXITCODE -eq 0) { $createdJunction = $dstNm }
        }
    }
    Push-Location $root
    $pushed = $true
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
    if ($Mode -eq 'capture') {
        $captureScript = Join-Path $scriptRoot 'scripts/pr-shots-capture.mjs'
        $distDir = Join-Path $root 'apps/pc-ui/dist'
        $captureArgs = @($captureScript, 'capture-pc', '--cdp', $url, '--books-root', $data, '--book', $Book, '--pages', $Pages, '--viewports', $Viewports, '--dist-dir', $distDir, '--out', $Out)
        if ($Commit) { $captureArgs += @('--commit', $resolvedCommit) }
        if ($Branch) { $captureArgs += @('--branch', $Branch) }
        node @captureArgs
        if ($LASTEXITCODE) { throw "PC 截图采集未通过，输出目录 $Out" }
    } else {
        node scripts/verify-design-oracle.mjs --live --cdp $url --books-root $data --book $Book --pages $Pages --out $Out
        if ($LASTEXITCODE) { throw "实本检查未通过，输出目录 $Out" }
    }
} finally {
    if ($hostApp -and !$hostApp.HasExited) {
        $null = $hostApp.CloseMainWindow()
        if (!$hostApp.WaitForExit(5000)) { $hostApp.Kill($true); $hostApp.WaitForExit() }
    }
    if ($pushed) { Pop-Location }
    if ($createdJunction -and (Test-Path -LiteralPath $createdJunction)) {
        cmd /c rmdir "`"$createdJunction`"" | Out-Null
    }
    if ($worktreeCreated -and (Test-Path -LiteralPath $tempWorktree)) {
        git -C $scriptRoot -c core.longpaths=true worktree remove --force $tempWorktree 2>$null | Out-Null
        if (Test-Path -LiteralPath $tempWorktree) {
            Remove-Item -LiteralPath "\\?\$tempWorktree" -Recurse -Force -ErrorAction SilentlyContinue
            git -C $scriptRoot worktree prune 2>$null | Out-Null
        }
    }
    if ($created -and (Test-Path -LiteralPath $data) -and (Resolve-Path -LiteralPath $data).Path -eq (Join-Path ([IO.Path]::GetFullPath($env:TEMP)) "localdm-oracle-$run")) {
        Remove-Item -LiteralPath $data -Recurse -Force
    }
}
