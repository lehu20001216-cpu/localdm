param(
    [Parameter(Mandatory)][string]$Title,
    [string]$Exe = ''
)

# 启动发布版 LocalDm.exe，经 WebView2 CDP 驱动新版 React 界面打开指定剧本、确认平板服务端口，
# 再调用平板 HTTP 接口核验角色本、手册、真相页数与状态码。
# 严格无剧透：只打印页数与状态码，绝不输出剧本正文、角色名或卡名；完成后自动关闭进程。
$ErrorActionPreference = 'Stop'

$repo = Split-Path $PSScriptRoot -Parent
if ([string]::IsNullOrWhiteSpace($Exe)) {
    $Exe = Join-Path $repo 'artifacts\publish\win-x64\LocalDm.exe'
}
if (-not (Test-Path $Exe)) {
    throw "未找到发布版：$Exe，请先运行 packaging/windows/Publish.ps1 -SkipInstaller"
}

function Stop-LocalDmProcesses {
    param([System.Diagnostics.Process]$PrimaryProcess)
    if ($PrimaryProcess -and -not $PrimaryProcess.HasExited) {
        try { $null = $PrimaryProcess.CloseMainWindow() } catch {}
        if (-not $PrimaryProcess.WaitForExit(2500)) {
            try { $PrimaryProcess | Stop-Process -Force -ErrorAction SilentlyContinue } catch {}
            $null = $PrimaryProcess.WaitForExit(5000)
        }
    }
    $procs = Get-Process LocalDm -ErrorAction SilentlyContinue
    if ($procs) {
        $procs | Stop-Process -Force -ErrorAction SilentlyContinue
        for ($i = 0; $i -lt 40; $i++) {
            Start-Sleep -Milliseconds 100
            if (-not (Get-Process LocalDm -ErrorAction SilentlyContinue)) { break }
        }
    }
}

Stop-LocalDmProcesses -PrimaryProcess $null

function Get-FreeLoopbackPort {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
    try {
        $listener.Start()
        return ([System.Net.IPEndPoint]$listener.LocalEndpoint).Port
    }
    finally {
        $listener.Stop()
    }
}

$script:CdpCmdId = 0
function Invoke-CdpEvaluate {
    param(
        [Parameter(Mandatory)][System.Net.WebSockets.ClientWebSocket]$Socket,
        [Parameter(Mandatory)][string]$Expression,
        [int]$TimeoutMs = 15000
    )

    $script:CdpCmdId++
    $cmdId = $script:CdpCmdId
    $payload = @{
        id     = $cmdId
        method = 'Runtime.evaluate'
        params = @{
            expression    = $Expression
            returnByValue = $true
            awaitPromise  = $true
        }
    } | ConvertTo-Json -Depth 5 -Compress

    $cts = [System.Threading.CancellationTokenSource]::new($TimeoutMs)
    try {
        $sendBytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
        $sendSeg = [System.ArraySegment[byte]]::new($sendBytes)
        $null = $Socket.SendAsync($sendSeg, [System.Net.WebSockets.WebSocketMessageType]::Text, $true, $cts.Token).GetAwaiter().GetResult()

        $buffer = [byte[]]::new(65536)
        while ($true) {
            $ms = [System.IO.MemoryStream]::new()
            try {
                do {
                    $seg = [System.ArraySegment[byte]]::new($buffer)
                    $recv = $Socket.ReceiveAsync($seg, $cts.Token).GetAwaiter().GetResult()
                    if ($recv.MessageType -eq [System.Net.WebSockets.WebSocketMessageType]::Close) {
                        throw 'CDP WebSocket 连接已关闭。'
                    }
                    if ($recv.Count -gt 0) {
                        $ms.Write($buffer, 0, $recv.Count)
                    }
                } while (-not $recv.EndOfMessage)

                $text = [System.Text.Encoding]::UTF8.GetString($ms.ToArray())
            }
            finally {
                $ms.Dispose()
            }

            if ([string]::IsNullOrWhiteSpace($text)) { continue }
            $msg = $text | ConvertFrom-Json
            if ($msg.PSObject.Properties['id'] -and [int]$msg.id -eq $cmdId) {
                if ($msg.PSObject.Properties['error']) {
                    throw "CDP 调用失败：$($msg.error.message)"
                }
                if ($msg.result.PSObject.Properties['exceptionDetails']) {
                    $desc = $msg.result.exceptionDetails.exception.description
                    if (-not $desc) { $desc = $msg.result.exceptionDetails.text }
                    throw "页面脚本异常：$desc"
                }
                return $msg.result.result.value
            }
        }
    }
    finally {
        $cts.Dispose()
    }
}

$cdpPort = Get-FreeLoopbackPort
$prevBrowserArgs = $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$cdpPort"

$process = $null
$ws = $null
try {
    $process = Start-Process -FilePath $Exe -WorkingDirectory (Split-Path $Exe -Parent) -PassThru
    # 子进程已继承环境变量，立即还原当前进程环境避免外泄。
    if ($null -eq $prevBrowserArgs) {
        Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -ErrorAction SilentlyContinue
    } else {
        $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $prevBrowserArgs
    }

    $wsUri = $null
    for ($i = 0; $i -lt 120; $i++) {
        if ($process.HasExited) { throw "LocalDm 提前退出（ExitCode=$($process.ExitCode)）。" }
        try {
            $targets = Invoke-RestMethod "http://127.0.0.1:$cdpPort/json/list" -NoProxy -TimeoutSec 2
            $pageTarget = $targets | Where-Object {
                $_.type -eq 'page' -and $_.url -like 'https://paletale.local/*' -and $_.webSocketDebuggerUrl
            } | Select-Object -First 1
            if ($pageTarget) {
                $wsUri = [string]$pageTarget.webSocketDebuggerUrl
                break
            }
        }
        catch {
            # WebView2 CDP 端口仍在启动中，继续等待
        }
        Start-Sleep -Milliseconds 250
    }
    if (-not $wsUri) { throw '未检测到 WebView2 CDP 页面目标。' }

    $ws = [System.Net.WebSockets.ClientWebSocket]::new()
    $connectCts = [System.Threading.CancellationTokenSource]::new(10000)
    try {
        $null = $ws.ConnectAsync([Uri]$wsUri, $connectCts.Token).GetAwaiter().GetResult()
    }
    finally {
        $connectCts.Dispose()
    }

    # 1. 等待前端壳与导航栏就绪，必要时切回剧本库页
    $shellReady = $false
    for ($i = 0; $i -lt 80; $i++) {
        if ($process.HasExited) { throw 'LocalDm 提前退出。' }
        $navState = Invoke-CdpEvaluate -Socket $ws -Expression @'
(() => {
  const btns = [...document.querySelectorAll('.app-nav button')];
  const libBtn = btns.find(b => b.textContent?.trim() === '剧本库');
  if (!libBtn) return 'loading';
  if (libBtn.getAttribute('aria-current') !== 'page') {
    libBtn.click();
    return 'navigating';
  }
  return 'ready';
})()
'@
        if ($navState -eq 'ready') {
            $shellReady = $true
            break
        }
        Start-Sleep -Milliseconds 250
    }
    if (-not $shellReady) { throw 'PC 网页界面导航栏未就绪。' }

    # 2. 等待剧本库列表渲染并打开指定剧本
    $titleJson = $Title | ConvertTo-Json -Compress
    $opened = $false
    for ($i = 0; $i -lt 80; $i++) {
        if ($process.HasExited) { throw 'LocalDm 提前退出。' }
        $libResult = Invoke-CdpEvaluate -Socket $ws -Expression @"
(() => {
  if (document.querySelector('.fy-poster-empty')) return { status: 'empty', count: 0 };
  const books = [...document.querySelectorAll('.fy-book')];
  if (books.length === 0) return { status: 'loading', count: 0 };
  const targetTitle = $titleJson;
  const book = books.find(p => p.querySelector('.fy-book-t')?.textContent?.trim() === targetTitle);
  if (!book) return { status: 'missing', count: books.length };
  if (book.getAttribute('aria-pressed') !== 'true') {
    book.click();
    return { status: 'selecting', count: books.length };
  }
  const acts = document.querySelector('.fy-shelf-detail-acts');
  const openBtn = acts ? [...acts.querySelectorAll('button')].find(b => b.textContent?.trim() === '开局') : null;
  if (!openBtn) return { status: 'selecting', count: books.length };
  if (openBtn.disabled) return { status: 'not_ready', count: books.length };
  openBtn.click();
  return { status: 'clicked', count: posters.length };
})()
"@
        switch ($libResult.status) {
            'empty' { throw "剧本库为空，未找到《$Title》。" }
            'missing' { throw "剧本库里没有《$Title》（共 $($libResult.count) 本）。" }
            'not_ready' { throw "剧本《$Title》准备未完成，无法开局。" }
            'clicked' { $opened = $true }
        }
        if ($opened) { break }
        Start-Sleep -Milliseconds 250
    }
    if (-not $opened) { throw "未能在剧本库中打开《$Title》。" }

    # 3. 等待宿主完成开局跳转（导航栏切到“主持”）
    $inHost = $false
    for ($i = 0; $i -lt 80; $i++) {
        if ($process.HasExited) { throw 'LocalDm 提前退出。' }
        $isHost = Invoke-CdpEvaluate -Socket $ws -Expression @'
(() => {
  const hostBtn = [...document.querySelectorAll('.app-nav button')].find(b => b.textContent?.trim() === '主持');
  return hostBtn?.getAttribute('aria-current') === 'page';
})()
'@
        if ($isHost -eq $true) {
            $inHost = $true
            break
        }
        Start-Sleep -Milliseconds 250
    }
    if (-not $inHost) { throw '打开剧本后未进入主持界面。' }

    # 4. 切换到设置页并确保平板服务开启，获取本局端口
    $tabletPort = $null
    for ($i = 0; $i -lt 120; $i++) {
        if ($process.HasExited) { throw 'LocalDm 提前退出。' }
        $tabletState = Invoke-CdpEvaluate -Socket $ws -Expression @'
(() => {
  const settingsBtn = [...document.querySelectorAll('.app-nav button')].find(b => b.textContent?.trim() === '设置');
  if (!settingsBtn) return { status: 'no_nav' };
  if (settingsBtn.getAttribute('aria-current') !== 'page') {
    settingsBtn.click();
    return { status: 'navigating' };
  }
  const tabletSec = [...document.querySelectorAll('section.fy-grp')].find(s => s.querySelector('h2')?.textContent?.trim() === '平板');
  if (!tabletSec) return { status: 'loading' };
  const toggleBtn = [...tabletSec.querySelectorAll('button')].find(b => {
    const t = b.textContent?.trim();
    return t === '开启服务' || t === '关闭服务';
  });
  if (!toggleBtn) return { status: 'loading' };
  if (toggleBtn.disabled) return { status: 'disabled' };
  if (toggleBtn.textContent?.trim() === '开启服务') {
    toggleBtn.click();
    return { status: 'starting' };
  }
  const statusSpan = [...tabletSec.querySelectorAll('span')].find(el => /^已开\s*·\s*/.test(el.textContent?.trim() || ''));
  const m = statusSpan?.textContent?.trim().match(/:(\d+)\/?$/);
  if (m) return { status: 'running', port: Number(m[1]) };
  return { status: 'waiting_url' };
})()
'@
        if ($tabletState.status -eq 'running' -and $tabletState.port) {
            $tabletPort = [int]$tabletState.port
            break
        }
        Start-Sleep -Milliseconds 250
    }
    if (-not $tabletPort) { throw '平板服务未就绪或未获取到端口号。' }

    # 仅保留 127.0.0.1 环回访问，避免触发防火墙
    $localUrl = "http://127.0.0.1:$tabletPort/"

    # 合规 32 位十六进制设备编号与随机凭据（每次全新配对，避免撞历史管理员凭据）
    $headers = @{
        'X-LocalDm-Device' = [guid]::NewGuid().ToString('N')
        'X-LocalDm-Secret' = [guid]::NewGuid().ToString('N')
    }

    $catalog = $null
    for ($i = 0; $i -lt 240; $i++) {
        $resp = Invoke-WebRequest ($localUrl + 'tablet/catalog') -Headers $headers -NoProxy -UseBasicParsing -TimeoutSec 10
        $catalog = $resp.Content | ConvertFrom-Json
        if ($catalog.storyState -eq 'Ready') { break }
        Start-Sleep -Milliseconds 500
    }
    if ($catalog.storyState -ne 'Ready') { throw "平板内容未就绪：storyState=$($catalog.storyState)" }
    if (-not $catalog.roles -or $catalog.roles.Count -eq 0) { throw '平板目录中没有可认领角色。' }

    $claimedSet = @{}
    if ($catalog.claimedRoles) {
        foreach ($cr in $catalog.claimedRoles) {
            $claimedSet[[string]$cr] = $true
        }
    }
    $roleObj = $catalog.roles | Where-Object { -not $claimedSet.ContainsKey([string]$_.roleId) } | Select-Object -First 1
    if (-not $roleObj) { $roleObj = $catalog.roles[0] }
    $roleId = [string]$roleObj.roleId

    $claim = Invoke-WebRequest ($localUrl + 'tablet/claim?roleId=' + [uri]::EscapeDataString($roleId)) -Method Post -Headers $headers -NoProxy -UseBasicParsing -TimeoutSec 10
    $bookResp = Invoke-WebRequest ($localUrl + 'tablet/role/book') -Headers $headers -NoProxy -UseBasicParsing -TimeoutSec 10
    $book = $bookResp.Content | ConvertFrom-Json

    $roleTotal = [int]$book.sourcePageCount
    $hbTotal = [int]$book.handbookPageCount
    $pubHbTotal = [int]$book.publicHandbookPageCount
    $truthTotal = [int]$book.truthPageCount
    $openedPages = [int]$book.openedPages

    $rFirst = if ($roleTotal -gt 0) { (Invoke-WebRequest ($localUrl + 'tablet/role/source/1') -Headers $headers -NoProxy -UseBasicParsing -TimeoutSec 10).StatusCode } else { 0 }
    $rLast = if ($roleTotal -gt 0) { (Invoke-WebRequest ($localUrl + "tablet/role/source/$roleTotal") -Headers $headers -NoProxy -UseBasicParsing -TimeoutSec 10).StatusCode } else { 0 }
    # ADR 0015：角色本只能逐页翻开（跳页应 409，翻下一页 1 应 200）。
    $openJump = if ($roleTotal -gt 1) {
        (Invoke-WebRequest ($localUrl + "tablet/role/open/$roleTotal") -Method Post -Headers $headers -NoProxy -UseBasicParsing -TimeoutSec 10 -SkipHttpErrorCheck).StatusCode
    } else { 0 }
    $openNext = if ($roleTotal -gt 0) {
        (Invoke-WebRequest ($localUrl + 'tablet/role/open/1') -Method Post -Headers $headers -NoProxy -UseBasicParsing -TimeoutSec 10).StatusCode
    } else { 0 }
    $hbFirst = if ($hbTotal -gt 0) { (Invoke-WebRequest ($localUrl + 'tablet/handbook/source/1') -Headers $headers -NoProxy -UseBasicParsing -TimeoutSec 10).StatusCode } else { 0 }
    $hbLast = if ($hbTotal -gt 0) { (Invoke-WebRequest ($localUrl + "tablet/handbook/source/$hbTotal") -Headers $headers -NoProxy -UseBasicParsing -TimeoutSec 10).StatusCode } else { 0 }
    $trFirst = if ($truthTotal -gt 0) { (Invoke-WebRequest ($localUrl + 'tablet/truth/source/1') -Headers $headers -NoProxy -UseBasicParsing -TimeoutSec 10).StatusCode } else { 0 }
    $trLast = if ($truthTotal -gt 0) { (Invoke-WebRequest ($localUrl + "tablet/truth/source/$truthTotal") -Headers $headers -NoProxy -UseBasicParsing -TimeoutSec 10).StatusCode } else { 0 }

    $null = Invoke-WebRequest ($localUrl + 'tablet/release') -Method Post -Headers $headers -NoProxy -UseBasicParsing -TimeoutSec 10

    [PSCustomObject]@{
        roleCount               = $catalog.roles.Count
        cardCount               = $catalog.cards.Count
        claimStatus             = $claim.StatusCode
        bookStatus              = $bookResp.StatusCode
        sourcePageCount         = $roleTotal
        openedPages             = $openedPages
        handbookPageCount       = $hbTotal
        publicHandbookPageCount = $pubHbTotal
        truthUnlocked           = [bool]$book.truthUnlocked
        truthPageCount          = $truthTotal
        roleFirstPageStatus     = $rFirst
        roleLastPageStatus      = $rLast
        openNextStatus          = $openNext
        openJumpStatus          = $openJump
        handbookFirstStatus     = $hbFirst
        handbookLastStatus      = $hbLast
        truthFirstStatus        = $trFirst
        truthLastStatus         = $trLast
    } | ConvertTo-Json
}
finally {
    if ($null -eq $prevBrowserArgs) {
        Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -ErrorAction SilentlyContinue
    } else {
        $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $prevBrowserArgs
    }
    if ($ws) {
        $ws.Dispose()
    }
    Stop-LocalDmProcesses -PrimaryProcess $process
}
