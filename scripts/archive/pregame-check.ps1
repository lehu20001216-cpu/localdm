# 开局前对已安装版本的平板服务跑多台平板模拟压测，并校验核心性能门槛。
param(
    [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'Programs\LocalDm'),
    [int]$Tablets = 6,
    [ValidateSet('old', 'main', 'gpt')][string]$Mode = 'main',
    [int]$DurationSeconds = 30,
    [int]$Port = 5310,
    [string]$PackagePath = $env:LOCALDM_TABLET_PACKAGE,
    [int]$MaxHbP99Ms = 1000
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$dllPath = Join-Path $InstallDir 'LocalDm.Tablet.dll'
$loadDir = Join-Path $repoRoot 'scripts\tablet-load'
$loadScript = Join-Path $loadDir 'load.mjs'
$nodeModulesDir = Join-Path $loadDir 'node_modules'

if (-not (Test-Path -LiteralPath $dllPath)) {
    throw "未找到已安装的平板服务端程序：$dllPath"
}
if (-not (Test-Path -LiteralPath $nodeModulesDir)) {
    throw "未找到压测依赖目录：$nodeModulesDir。请先在 scripts\tablet-load 目录执行 npm install。"
}
if (-not (Test-Path -LiteralPath $loadScript)) {
    throw "未找到压测脚本：$loadScript"
}

if ([string]::IsNullOrWhiteSpace($PackagePath)) {
    $packagesDir = Join-Path $env:LOCALAPPDATA 'LocalDm\packages'
    $preferredPkg = Join-Path $packagesDir 'pkg-40105da17fad-1.json'
    if (Test-Path -LiteralPath $preferredPkg) {
        $PackagePath = $preferredPkg
    } elseif (Test-Path -LiteralPath $packagesDir) {
        $latestPkg = Get-ChildItem -LiteralPath $packagesDir -Filter 'pkg-*.json' -File |
            Sort-Object LastWriteTime -Descending |
            Select-Object -First 1
        if ($latestPkg) {
            $PackagePath = $latestPkg.FullName
        }
    }
}

if ([string]::IsNullOrWhiteSpace($PackagePath) -or -not (Test-Path -LiteralPath $PackagePath)) {
    throw "未找到可用的剧本包文件（pkg-*.json）。请检查 %LOCALAPPDATA%\LocalDm\packages 或通过 -PackagePath 指定。"
}

$pkgFileName = [System.IO.Path]::GetFileName($PackagePath)
Write-Host "使用剧本包：$pkgFileName（仅输出文件名）"

$logPath = Join-Path $env:TEMP 'localdm-pregame-srv.log'
$baseUrl = "http://127.0.0.1:$Port"
$catalogUrl = "$baseUrl/tablet/catalog"

$psi = [System.Diagnostics.ProcessStartInfo]::new()
$psi.FileName = 'dotnet'
$psi.Arguments = "`"$dllPath`" --urls `"$baseUrl`""
$psi.UseShellExecute = $false
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
$psi.CreateNoWindow = $true
$psi.Environment['LOCALDM_TABLET_PACKAGE'] = $PackagePath

$proc = $null
$logWriter = $null
$outSub = $null
$errSub = $null
$httpClient = $null

try {
    $rawWriter = [System.IO.StreamWriter]::new($logPath, $false, [System.Text.UTF8Encoding]::new($false))
    $rawWriter.AutoFlush = $true
    $logWriter = [System.IO.TextWriter]::Synchronized($rawWriter)

    $proc = [System.Diagnostics.Process]::new()
    $proc.StartInfo = $psi
    $proc.EnableRaisingEvents = $true

    $outSub = Register-ObjectEvent -InputObject $proc -EventName OutputDataReceived -MessageData $logWriter -Action {
        if ($null -ne $EventArgs.Data) {
            $Event.MessageData.WriteLine($EventArgs.Data)
        }
    }
    $errSub = Register-ObjectEvent -InputObject $proc -EventName ErrorDataReceived -MessageData $logWriter -Action {
        if ($null -ne $EventArgs.Data) {
            $Event.MessageData.WriteLine($EventArgs.Data)
        }
    }

    if (-not $proc.Start()) {
        throw "启动 dotnet 平板服务端失败。"
    }
    $proc.BeginOutputReadLine()
    $proc.BeginErrorReadLine()

    Write-Host "正在等待压测服务端就绪（$baseUrl，最多 30 秒）..."
    $httpClient = [System.Net.Http.HttpClient]::new()
    $httpClient.Timeout = [TimeSpan]::FromSeconds(2)
    $httpClient.DefaultRequestHeaders.Add('X-LocalDm-Device', 'benchprobe000000001')

    $ready = $false
    $waitSw = [Diagnostics.Stopwatch]::StartNew()
    while ($waitSw.Elapsed.TotalSeconds -lt 30) {
        if ($proc.HasExited) {
            throw "平板服务端提前退出（退出码：$($proc.ExitCode)），请查看日志：$logPath"
        }
        try {
            $resp = $httpClient.GetAsync($catalogUrl).GetAwaiter().GetResult()
            if ($resp.IsSuccessStatusCode) {
                $ready = $true
                $resp.Dispose()
                break
            }
            $resp.Dispose()
        } catch {
            # 服务端尚未监听，继续轮询
        }
        Start-Sleep -Milliseconds 500
    }

    if (-not $ready) {
        throw "等待服务端就绪超时（30 秒），请查看日志：$logPath"
    }

    Write-Host "服务端已就绪，开始 $Tablets 台平板模拟压测（模式：$Mode，时长：$DurationSeconds 秒）..."
    $loadOutput = @(& node $loadScript $baseUrl $Tablets $Mode $DurationSeconds pregame par 2>&1)
    if ($LASTEXITCODE -ne 0) {
        throw "压测脚本 load.mjs 执行失败（退出码：$LASTEXITCODE）：`n$($loadOutput -join "`n")"
    }

    $lastLine = ($loadOutput | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | Select-Object -Last 1)
    if (-not $lastLine) {
        throw "压测脚本未输出有效的 JSON 结果。"
    }

    try {
        $res = $lastLine | ConvertFrom-Json
    } catch {
        throw "解析压测输出 JSON 失败：$lastLine"
    }

    $failures = [System.Collections.Generic.List[string]]::new()
    if ([int]$res.hb_fail -ne 0) {
        $failures.Add("心跳存在失败请求（hb_fail=$($res.hb_fail)，要求 0）")
    }
    if ([int]$res.img_total -le 0 -or [int]$res.img_ok -ne [int]$res.img_total) {
        $failures.Add("卡图加载未全部成功（img_ok=$($res.img_ok), img_total=$($res.img_total)）")
    }
    $hbP99Val = 0.0
    if (-not [double]::TryParse([string]$res.hb_p99, [ref]$hbP99Val)) {
        $failures.Add("心跳 p99 无效（hb_p99=$($res.hb_p99)）")
    } elseif ($hbP99Val -gt $MaxHbP99Ms) {
        $failures.Add("心跳 p99 超出上限（hb_p99=${hbP99Val}ms，上限 ${MaxHbP99Ms}ms）")
    }

    Write-Host ""
    Write-Host "=== 开局前压测汇总 ==="
    Write-Host "模拟台数：$($res.N) 台 | 卡数：$($res.cards) 张 | 耗时：$($res.wall_s) 秒"
    Write-Host "心跳延迟：p50=$($res.hb_p50) ms | p99=$($res.hb_p99) ms | 失败数：$($res.hb_fail)/$($res.hb_total)"
    Write-Host "卡图加载：成功 $($res.img_ok)/$($res.img_total) 张"

    if ($failures.Count -gt 0) {
        Write-Host "压测结果：未通过" -ForegroundColor Red
        foreach ($f in $failures) {
            Write-Host "  - $f" -ForegroundColor Red
        }
        exit 1
    }

    Write-Host "压测结果：全部达标通过" -ForegroundColor Green
    exit 0
}
finally {
    if ($httpClient) { $httpClient.Dispose() }
    if ($outSub) { Unregister-Event -SubscriptionId $outSub.Id -ErrorAction SilentlyContinue; Remove-Job -Id $outSub.Id -Force -ErrorAction SilentlyContinue }
    if ($errSub) { Unregister-Event -SubscriptionId $errSub.Id -ErrorAction SilentlyContinue; Remove-Job -Id $errSub.Id -Force -ErrorAction SilentlyContinue }
    if ($proc) {
        try {
            if (-not $proc.HasExited) {
                $proc.Kill($true)
                $proc.WaitForExit(3000) | Out-Null
            }
        } catch {
            try { $proc.Kill() } catch {}
        }
        $proc.Dispose()
    }
    if ($logWriter) { $logWriter.Dispose() }
}
