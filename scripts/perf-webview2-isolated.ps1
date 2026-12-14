param(
    [string]$PublishedRoot = 'D:\2\dev\dm\artifacts\publish\win-x64',
    [string]$OutputRoot = ''
)

$ErrorActionPreference = 'Stop'
$sourceExe = Join-Path $PublishedRoot 'LocalDm.exe'
if (-not (Test-Path -LiteralPath $sourceExe)) { throw "Published executable not found: $sourceExe" }

$runId = [Guid]::NewGuid().ToString('N')
$root = Join-Path $env:TEMP "LocalDm-WebView2-perf-$runId"
$appRoot = Join-Path $root 'app'
$dataRoot = Join-Path $root 'data'
if ([string]::IsNullOrWhiteSpace($OutputRoot)) { $OutputRoot = Join-Path $root 'results' }
New-Item -ItemType Directory -Path $appRoot,$dataRoot,$OutputRoot -Force | Out-Null
Copy-Item -Path (Join-Path $PublishedRoot '*') -Destination $appRoot -Recurse -Force

function Get-FreePort {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
    try { $listener.Start(); return ([System.Net.IPEndPoint]$listener.LocalEndpoint).Port }
    finally { $listener.Stop() }
}

function Invoke-Cdp {
    param([System.Net.WebSockets.ClientWebSocket]$Socket,[int]$Id,[string]$Expression,[int]$TimeoutMs=30000)
    $message = @{ id=$Id; method='Runtime.evaluate'; params=@{ expression=$Expression; awaitPromise=$true; returnByValue=$true } } | ConvertTo-Json -Depth 6 -Compress
    $token = [System.Threading.CancellationTokenSource]::new($TimeoutMs)
    try {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($message)
        $null = $Socket.SendAsync([System.ArraySegment[byte]]::new($bytes),[System.Net.WebSockets.WebSocketMessageType]::Text,$true,$token.Token).GetAwaiter().GetResult()
        $buffer = [byte[]]::new(65536)
        do {
            $stream = [System.IO.MemoryStream]::new()
            try {
                do { $r=$Socket.ReceiveAsync([System.ArraySegment[byte]]::new($buffer),$token.Token).GetAwaiter().GetResult(); $stream.Write($buffer,0,$r.Count) } while (-not $r.EndOfMessage)
                $reply = [System.Text.Encoding]::UTF8.GetString($stream.ToArray()) | ConvertFrom-Json
            } finally { $stream.Dispose() }
        } while (-not $reply.id -or [int]$reply.id -ne $Id)
        if ($reply.error) { throw $reply.error.message }
        if ($reply.result.exceptionDetails) { throw $reply.result.exceptionDetails.text }
        return $reply.result.result.value
    } finally { $token.Dispose() }
}

$port = Get-FreePort
$oldRoot = $env:LOCALDM_DATA_ROOT
$oldBrowserArgs = $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
$env:LOCALDM_DATA_ROOT = $dataRoot
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$port --disable-backgrounding-occluded-windows --disable-renderer-backgrounding"
$process = $null
$socket = $null
try {
    $process = Start-Process -FilePath (Join-Path $appRoot 'LocalDm.exe') -WorkingDirectory $appRoot -WindowStyle Hidden -PassThru
    $env:LOCALDM_DATA_ROOT = $oldRoot
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $oldBrowserArgs

    $target = $null
    for ($i=0; $i -lt 100 -and -not $target; $i++) {
        if ($process.HasExited) { throw "Isolated LocalDm exited early with code $($process.ExitCode)." }
        try { $target = Invoke-RestMethod "http://127.0.0.1:$port/json/list" -NoProxy -TimeoutSec 2 | Where-Object { $_.type -eq 'page' -and $_.url -like 'https://paletale.local/*' } | Select-Object -First 1 } catch {}
        if (-not $target) { Start-Sleep -Milliseconds 250 }
    }
    if (-not $target) { throw 'Isolated WebView2 page was not discovered through CDP.' }

    $socket = [System.Net.WebSockets.ClientWebSocket]::new()
    $socket.ConnectAsync([Uri]$target.webSocketDebuggerUrl,[System.Threading.CancellationToken]::None).GetAwaiter().GetResult()
    Start-Sleep -Seconds 2
    $startCapture = @'
(() => {
  window.__dmPerfStart = (label, durationMs) => new Promise(resolve => {
    const gaps = []; const tasks = []; let last = 0;
    const observer = 'PerformanceObserver' in window ? new PerformanceObserver(list => {
      for (const e of list.getEntries()) tasks.push({startTime:+e.startTime.toFixed(2),duration:+e.duration.toFixed(2)});
    }) : null;
    try { observer?.observe({entryTypes:['longtask']}); } catch {}
    const end = performance.now() + durationMs;
    const frame = now => {
      if (last) gaps.push(now - last); last = now;
      if (now < end) requestAnimationFrame(frame);
      else {
        observer?.disconnect();
        const sorted = gaps.slice().sort((a,b)=>a-b), pct = p => sorted[Math.min(sorted.length-1,Math.floor(sorted.length*p))] || 0;
        resolve({label,durationMs,frames:gaps.length,viewport:[innerWidth,innerHeight],dpr:devicePixelRatio,
          frameGapMs:{p50:+pct(.50).toFixed(2),p95:+pct(.95).toFixed(2),p99:+pct(.99).toFixed(2),max:+(sorted.at(-1)||0).toFixed(2)},
          longTasks:tasks.length,longTaskMs:+tasks.reduce((sum,e)=>sum+e.duration,0).toFixed(2),frameGapsMs:gaps,longTaskDetails:tasks});
      }
    };
    requestAnimationFrame(frame);
  });
  window.__dmPerfEnsureScene = () => {
    let panel=document.getElementById('__dm-perf-fixture');
    if(!panel){panel=document.createElement('section'); panel.id='__dm-perf-fixture';
      panel.style.cssText='position:fixed;z-index:2147483647;inset:auto 8% 8% 8%;padding:24px;background:#101820;color:#fff;border:1px solid #aa8b50;font:28px/1.5 sans-serif';
      panel.innerHTML='<div id="__dm-perf-text">这是隔离性能采样用的合成字幕。文本逐段更新，音频进度与波形同步变化；内容不来自用户剧本。</div><div style="display:flex;gap:4px;height:20px;margin-top:12px">'+Array.from({length:12},(_,i)=>`<i data-i="${i}" style="display:block;width:6px;height:8px;background:#d9b274"></i>`).join('')+'</div>'; document.body.append(panel); }
    return true;
  };
  window.__dmPerfFlow = async durationMs => {
    const panel=document.getElementById('__dm-perf-fixture');
    const text='这是隔离性能采样用的合成字幕。文本逐段更新，音频进度与波形同步变化；内容不来自用户剧本。';
    const until=performance.now()+durationMs; let n=0;
    while(performance.now()<until){ document.getElementById('__dm-perf-text').textContent=text.slice(0,++n%text.length+1);
      for(const [i,bar] of [...panel.querySelectorAll('i')].entries()) bar.style.height=`${4+Math.abs(Math.sin(n/5+i))*16}px`;
      await new Promise(r=>setTimeout(r,40)); }
    panel.remove(); return true;
  };
  return true;
})()
'@
    $instrumented = $false
    for ($i=0; $i -lt 10 -and -not $instrumented; $i++) {
        try { $null = Invoke-Cdp -Socket $socket -Id (10+$i) -Expression $startCapture; $instrumented = $true }
        catch { Start-Sleep -Milliseconds 500 }
    }
    if (-not $instrumented) { throw 'Could not install the frame and long-task recorder after page startup.' }
    $null = Invoke-Cdp -Socket $socket -Id 2 -Expression 'window.__dmPerfEnsureScene()'
    $idle = Invoke-Cdp -Socket $socket -Id 3 -Expression 'window.__dmPerfStart("idle",15000)'
    $flow = Invoke-Cdp -Socket $socket -Id 4 -Expression 'Promise.all([window.__dmPerfStart("synthetic-subtitle-voice",15000),window.__dmPerfFlow(15000)]).then(([metrics])=>metrics)'
    $result = [ordered]@{ createdAt=(Get-Date).ToString('o'); exeVersion=(Get-Item (Join-Path $appRoot 'LocalDm.exe')).VersionInfo.ProductVersion; dataRoot=$dataRoot; cdpPort=$port; idle=$idle; syntheticFlow=$flow }
    $result | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $OutputRoot 'webview2-perf.json') -Encoding utf8
    [pscustomobject]@{ idleFrames=$idle.frames; idleP95Ms=$idle.frameGapMs.p95; idleLongTasks=$idle.longTasks; flowFrames=$flow.frames; flowP95Ms=$flow.frameGapMs.p95; flowLongTasks=$flow.longTasks; rawRecord=(Join-Path $OutputRoot 'webview2-perf.json') } | Format-List
}
finally {
    if ($socket) { $socket.Dispose() }
    if ($process -and -not $process.HasExited) {
        try { $process.CloseMainWindow() | Out-Null } catch {}
        if (-not $process.WaitForExit(2500)) { Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue }
    }
    if ($null -eq $oldRoot) { Remove-Item Env:LOCALDM_DATA_ROOT -ErrorAction SilentlyContinue } else { $env:LOCALDM_DATA_ROOT=$oldRoot }
    if ($null -eq $oldBrowserArgs) { Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -ErrorAction SilentlyContinue } else { $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$oldBrowserArgs }
    Write-Host "Isolated fixture kept at $root"
}
