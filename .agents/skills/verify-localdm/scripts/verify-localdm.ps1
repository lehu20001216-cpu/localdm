param(
    [Parameter(Position = 0, Mandatory)]
    [ValidateSet('launch', 'doctor', 'drive', 'cleanup')]
    [string]$Action,

    [ValidateSet('all', 'library', 'host', 'settings', 'tablet')]
    [string]$Feature = 'all',

    [switch]$Rebuild,
    [switch]$AllowParallel
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class VerifyWin {
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint processId);
}
'@

$RepoRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..\..'))
$VerifyRoot = Join-Path $RepoRoot 'artifacts\verify-localdm'
$DataRoot = Join-Path $VerifyRoot 'data'
$EvidenceRoot = Join-Path $VerifyRoot 'evidence'
$RuntimePath = Join-Path $VerifyRoot 'runtime.json'
$ShotScript = Join-Path $RepoRoot 'scripts\ui-shot.ps1'
$MkDemoCs = Join-Path $RepoRoot 'scripts\visual\mkdemo.cs'
$PcUiDir = Join-Path $RepoRoot 'apps\pc-ui'

function Find-LocalDmExe {
    $candidates = Get-ChildItem -Path (Join-Path $RepoRoot 'src\LocalDm.App\bin\Debug') -Filter 'LocalDm.exe' -Recurse -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending
    if ($candidates) { return $candidates[0].FullName }
    return $null
}

function Wait-ForMainWindow {
    param([int]$ProcessId, [int]$TimeoutMs = 20000)
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $condPid = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $ProcessId)
    while ($sw.ElapsedMilliseconds -lt $TimeoutMs) {
        try {
            $wins = [System.Windows.Automation.AutomationElement]::RootElement.FindAll(
                [System.Windows.Automation.TreeScope]::Children, $condPid)
            foreach ($win in $wins) {
                if ($win.Current.Name -like '*绘合*' -and $win.Current.NativeWindowHandle -ne 0) {
                    return [IntPtr]$win.Current.NativeWindowHandle
                }
            }
        } catch {}
        Start-Sleep -Milliseconds 200
    }
    return [IntPtr]::Zero
}

function Find-UiaElementByName {
    param([IntPtr]$Hwnd, [string]$Name, [int]$TimeoutMs = 15000)
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $cond = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::NameProperty, $Name)
    while ($sw.ElapsedMilliseconds -lt $TimeoutMs) {
        try {
            $root = [System.Windows.Automation.AutomationElement]::FromHandle($Hwnd)
            $el = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
            if ($el) { return $el }
        } catch {}
        Start-Sleep -Milliseconds 250
    }
    return $null
}

function Invoke-UiaByName {
    param([IntPtr]$Hwnd, [string]$Name, [int]$TimeoutMs = 15000)
    $el = Find-UiaElementByName -Hwnd $Hwnd -Name $Name -TimeoutMs $TimeoutMs
    if (-not $el) { throw "UIA element not found: $Name" }
    $pattern = $null
    if ($el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
        ([System.Windows.Automation.InvokePattern]$pattern).Invoke()
        return
    }
    if ($el.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pattern)) {
        ([System.Windows.Automation.SelectionItemPattern]$pattern).Select()
        return
    }
    if ($el.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) {
        ([System.Windows.Automation.TogglePattern]$pattern).Toggle()
        return
    }
    throw "UIA element '$Name' supports neither InvokePattern, SelectionItemPattern, nor TogglePattern"
}

function Save-UiaSnapshot {
    param([IntPtr]$Hwnd, [string]$OutPath)
    $dir = Split-Path -Parent $OutPath
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force $dir | Out-Null }
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($Hwnd)
    $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    $lines = New-Object System.Collections.Generic.List[string]
    foreach ($el in $all) {
        try {
            $ct = $el.Current.ControlType.ProgrammaticName -replace '^ControlType\.', ''
            $name = ($el.Current.Name -replace '[\r\n]+', ' ').Trim()
            $aid = $el.Current.AutomationId
            if ($name -or $aid) {
                $lines.Add("[$ct] name=`"$name`" id=`"$aid`"")
            }
        } catch {}
    }
    [IO.File]::WriteAllLines($OutPath, $lines, [Text.UTF8Encoding]::new($false))
}

function Find-TabletPort {
    param([int]$ProcessId, [int]$TimeoutMs = 15000)
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    while ($sw.ElapsedMilliseconds -lt $TimeoutMs) {
        $conns = Get-NetTCPConnection -OwningProcess $ProcessId -State Listen -ErrorAction SilentlyContinue |
            Select-Object -ExpandProperty LocalPort -Unique
        foreach ($port in ($conns | Sort-Object { if ($_ -eq 5188) { 0 } else { 1 } }, { $_ })) {
            try {
                $resp = Invoke-RestMethod -Uri "http://127.0.0.1:$port/tablet/identify" -TimeoutSec 2
                if ($resp.app -eq 'localdm') { return [int]$port }
            } catch {}
        }
        Start-Sleep -Milliseconds 300
    }
    return 0
}

function Read-Runtime {
    if (-not (Test-Path $RuntimePath)) {
        throw "No active verification runtime found at $RuntimePath. Run 'launch' first."
    }
    return (Get-Content -Raw -Path $RuntimePath | ConvertFrom-Json)
}

function Do-Launch {
    if (Test-Path $RuntimePath) {
        $existing = Get-Content -Raw -Path $RuntimePath | ConvertFrom-Json
        $p = Get-Process -Id $existing.pid -ErrorAction SilentlyContinue
        if ($p) {
            throw "Verification instance already running (PID=$($existing.pid)). Run 'cleanup' first."
        }
    }
    $otherProcs = Get-Process -Name 'LocalDm' -ErrorAction SilentlyContinue
    if ($otherProcs -and -not $AllowParallel) {
        $ids = ($otherProcs | Select-Object -ExpandProperty Id) -join ','
        throw "Detected running LocalDm process(es) (PID: $ids). Refusing to double-drive; close existing instance or pass -AllowParallel."
    }

    $exe = Find-LocalDmExe
    $pcDist = Join-Path $PcUiDir 'dist\index.html'
    if ($Rebuild -or -not $exe -or -not (Test-Path $pcDist)) {
        Write-Host '[verify-localdm] Building apps/pc-ui...'
        Push-Location $PcUiDir
        try {
            npm run build
            if ($LASTEXITCODE -ne 0) { throw 'npm run build failed' }
        } finally { Pop-Location }

        Write-Host '[verify-localdm] Building src/LocalDm.App...'
        Push-Location $RepoRoot
        try {
            dotnet build src\LocalDm.App\LocalDm.App.csproj -c Debug
            if ($LASTEXITCODE -ne 0) { throw 'dotnet build LocalDm.App failed' }
        } finally { Pop-Location }

        $exe = Find-LocalDmExe
        if (-not $exe) { throw 'LocalDm.exe still not found after build' }
    }

    if (Test-Path $DataRoot) { Remove-Item -Recurse -Force $DataRoot }
    New-Item -ItemType Directory -Force $DataRoot | Out-Null

    Write-Host '[verify-localdm] Seeding synthetic demo data...'
    Push-Location $RepoRoot
    try {
        dotnet run $MkDemoCs -- $DataRoot
        if ($LASTEXITCODE -ne 0) { throw 'mkdemo.cs failed' }
    } finally { Pop-Location }

    $settingsObj = [ordered]@{
        ModelId = $null
        ModelProvider = $null
        MineruExecutable = $null
        OcrPythonPath = $null
        VoiceId = $null
        InputHint = '回车发送，Shift+Enter 换行；点右侧麦克风或按右 Alt 语音输入。'
        AutoRead = $false
        ContextWindowTokens = 1000000
        UiScale = 1.0
        ChatWidthMode = 0
        LightTheme = $false
    }
    [IO.File]::WriteAllText((Join-Path $DataRoot 'settings.json'), ($settingsObj | ConvertTo-Json -Depth 4), [Text.UTF8Encoding]::new($false))

    $origDataRoot = $env:LOCALDM_DATA_ROOT
    $env:LOCALDM_DATA_ROOT = $DataRoot
    try {
        $proc = Start-Process -FilePath $exe -WorkingDirectory (Split-Path -Parent $exe) -PassThru
    } finally {
        if ($null -eq $origDataRoot) { Remove-Item Env:LOCALDM_DATA_ROOT -ErrorAction SilentlyContinue }
        else { $env:LOCALDM_DATA_ROOT = $origDataRoot }
    }

    $hwnd = Wait-ForMainWindow -ProcessId $proc.Id -TimeoutMs 25000
    $proc.Refresh()
    if ($proc.HasExited) { throw "LocalDm.exe exited prematurely (ExitCode=$($proc.ExitCode))" }
    if ($hwnd -eq [IntPtr]::Zero) { throw 'Timed out waiting for main window (*绘合*)' }

    $startBtn = Find-UiaElementByName -Hwnd $hwnd -Name '开局' -TimeoutMs 25000
    if (-not $startBtn) { throw "WebView2 UI did not become ready (missing '开局' button)" }

    $tabletPort = Find-TabletPort -ProcessId $proc.Id -TimeoutMs 15000
    if ($tabletPort -eq 0) { throw 'Tablet HTTP endpoint (/tablet/identify) did not become ready' }

    New-Item -ItemType Directory -Force $VerifyRoot | Out-Null
    $runtime = [ordered]@{
        pid = $proc.Id
        hwnd = [long]$hwnd
        exe = $exe
        dataRoot = $DataRoot
        tabletPort = $tabletPort
        startedAt = (Get-Date).ToString('o')
    }
    [IO.File]::WriteAllText($RuntimePath, ($runtime | ConvertTo-Json -Depth 3), [Text.UTF8Encoding]::new($false))
    Write-Host "[verify-localdm] Launched PID=$($proc.Id) HWND=$([long]$hwnd) TabletPort=$tabletPort DataRoot=$DataRoot"
}

function Do-Doctor {
    $rt = Read-Runtime
    $proc = Get-Process -Id $rt.pid -ErrorAction SilentlyContinue
    if (-not $proc -or $proc.HasExited) { throw "Doctor failed: PID $($rt.pid) is not running" }

    $hwnd = [IntPtr][long]$rt.hwnd
    if (-not [VerifyWin]::IsWindow($hwnd)) { throw "Doctor failed: HWND $($rt.hwnd) is no longer a valid window" }
    [uint32]$ownerPid = 0
    [void][VerifyWin]::GetWindowThreadProcessId($hwnd, [ref]$ownerPid)
    if ($ownerPid -ne [uint32]$rt.pid) { throw "Doctor failed: HWND owner ($ownerPid) != runtime pid ($($rt.pid))" }

    $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
    if (-not $root) { throw 'Doctor failed: UIA root unavailable' }

    $idResp = Invoke-RestMethod -Uri "http://127.0.0.1:$($rt.tabletPort)/tablet/identify" -TimeoutSec 3
    if ($idResp.app -ne 'localdm') { throw "Doctor failed: /tablet/identify returned unexpected app '$($idResp.app)'" }

    Write-Host "[verify-localdm] Doctor OK: PID=$($rt.pid), HWND=$($rt.hwnd), TabletPort=$($rt.tabletPort), DataRoot=$($rt.dataRoot)"
}

function Drive-Library {
    param($rt)
    $hwnd = [IntPtr][long]$rt.hwnd
    $dir = Join-Path $EvidenceRoot 'library'
    New-Item -ItemType Directory -Force $dir | Out-Null

    Invoke-UiaByName -Hwnd $hwnd -Name '剧本库'
    $null = Find-UiaElementByName -Hwnd $hwnd -Name '开局' -TimeoutMs 10000
    Start-Sleep -Milliseconds 500
    & $ShotScript -Hwnd ([long]$hwnd) -ProcessId $rt.pid -Out (Join-Path $dir '01-library.png')
    Save-UiaSnapshot -Hwnd $hwnd -OutPath (Join-Path $dir '01-library.uia.txt')

    Invoke-UiaByName -Hwnd $hwnd -Name '开局'
    $logBtn = Find-UiaElementByName -Hwnd $hwnd -Name '记录' -TimeoutMs 20000
    if (-not $logBtn) { throw "Clicking '开局' did not transition to Host workspace (missing '记录' button)" }
    Start-Sleep -Milliseconds 700
    & $ShotScript -Hwnd ([long]$hwnd) -ProcessId $rt.pid -Out (Join-Path $dir '02-host-started.png')
    Save-UiaSnapshot -Hwnd $hwnd -OutPath (Join-Path $dir '02-host-started.uia.txt')
    Write-Host '[verify-localdm] Feature library: PASS'
}

function Drive-Host {
    param($rt)
    $hwnd = [IntPtr][long]$rt.hwnd
    $dir = Join-Path $EvidenceRoot 'host'
    New-Item -ItemType Directory -Force $dir | Out-Null

    Invoke-UiaByName -Hwnd $hwnd -Name '主持'
    $logBtn = Find-UiaElementByName -Hwnd $hwnd -Name '记录' -TimeoutMs 10000
    if (-not $logBtn) {
        Invoke-UiaByName -Hwnd $hwnd -Name '剧本库'
        Invoke-UiaByName -Hwnd $hwnd -Name '开局'
        $logBtn = Find-UiaElementByName -Hwnd $hwnd -Name '记录' -TimeoutMs 20000
        if (-not $logBtn) { throw 'Unable to enter active Host workspace' }
    }
    Start-Sleep -Milliseconds 500
    & $ShotScript -Hwnd ([long]$hwnd) -ProcessId $rt.pid -Out (Join-Path $dir '01-host-before.png')
    Save-UiaSnapshot -Hwnd $hwnd -OutPath (Join-Path $dir '01-host-before.uia.txt')

    Invoke-UiaByName -Hwnd $hwnd -Name '记录'
    Start-Sleep -Milliseconds 500
    & $ShotScript -Hwnd ([long]$hwnd) -ProcessId $rt.pid -Out (Join-Path $dir '02-host-log-toggled.png')
    Save-UiaSnapshot -Hwnd $hwnd -OutPath (Join-Path $dir '02-host-log-toggled.uia.txt')
    Write-Host '[verify-localdm] Feature host: PASS'
}

function Drive-Settings {
    param($rt)
    $hwnd = [IntPtr][long]$rt.hwnd
    $dir = Join-Path $EvidenceRoot 'settings'
    New-Item -ItemType Directory -Force $dir | Out-Null

    Invoke-UiaByName -Hwnd $hwnd -Name '设置'
    $ctx = Find-UiaElementByName -Hwnd $hwnd -Name '上下文长度' -TimeoutMs 10000
    if (-not $ctx) { throw "Settings page did not render ('上下文长度' not found)" }
    Start-Sleep -Milliseconds 500
    & $ShotScript -Hwnd ([long]$hwnd) -ProcessId $rt.pid -Out (Join-Path $dir '01-settings.png')
    Save-UiaSnapshot -Hwnd $hwnd -OutPath (Join-Path $dir '01-settings.uia.txt')

    $settingsFile = Join-Path $rt.dataRoot 'settings.json'
    if (Test-Path $settingsFile) {
        Copy-Item -Force $settingsFile (Join-Path $dir 'settings.json')
    }
    Write-Host '[verify-localdm] Feature settings: PASS'
}

function Drive-Tablet {
    param($rt)
    $hwnd = [IntPtr][long]$rt.hwnd
    $dir = Join-Path $EvidenceRoot 'tablet'
    New-Item -ItemType Directory -Force $dir | Out-Null

    $baseUrl = "http://127.0.0.1:$($rt.tabletPort)"
    $deviceId = "verifyLocalDmDevice01"
    $tabletHeaders = @{ 'X-LocalDm-Device' = $deviceId }
    $identify = Invoke-RestMethod -Uri "$baseUrl/tablet/identify" -TimeoutSec 3
    $identify | ConvertTo-Json -Depth 4 | Out-File -FilePath (Join-Path $dir 'identify.json') -Encoding utf8

    $catalog = Invoke-RestMethod -Uri "$baseUrl/tablet/catalog" -Headers $tabletHeaders -TimeoutSec 3
    $catalog | ConvertTo-Json -Depth 6 | Out-File -FilePath (Join-Path $dir 'catalog.json') -Encoding utf8

    if ($catalog.roles -and $catalog.roles.Count -gt 0) {
        $roleName = $catalog.roles[0].name
        $encoded = [Uri]::EscapeDataString($roleName)
        $handler = [System.Net.Http.HttpClientHandler]::new()
        $handler.CookieContainer = [System.Net.CookieContainer]::new()
        $client = [System.Net.Http.HttpClient]::new($handler)
        $client.DefaultRequestHeaders.Add('X-LocalDm-Device', $deviceId)
        try {
            $resp = $client.PostAsync("$baseUrl/tablet/claim?roleId=$encoded", $null).GetAwaiter().GetResult()
            $body = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
            [IO.File]::WriteAllText((Join-Path $dir 'claim.txt'), "HTTP $([int]$resp.StatusCode)`n$body", [Text.UTF8Encoding]::new($false))
            if (-not $resp.IsSuccessStatusCode) { throw "Tablet claim failed: HTTP $([int]$resp.StatusCode)" }
        } finally {
            $client.Dispose()
            $handler.Dispose()
        }
    }
    Start-Sleep -Milliseconds 500
    & $ShotScript -Hwnd ([long]$hwnd) -ProcessId $rt.pid -Out (Join-Path $dir '01-tablet-sync.png')
    Write-Host '[verify-localdm] Feature tablet: PASS'
}

function Do-Drive {
    $rt = Read-Runtime
    Do-Doctor
    if ($Feature -eq 'all' -or $Feature -eq 'library') { Drive-Library -rt $rt }
    if ($Feature -eq 'all' -or $Feature -eq 'host') { Drive-Host -rt $rt }
    if ($Feature -eq 'all' -or $Feature -eq 'settings') { Drive-Settings -rt $rt }
    if ($Feature -eq 'all' -or $Feature -eq 'tablet') { Drive-Tablet -rt $rt }
}

function Do-Cleanup {
    if (Test-Path $RuntimePath) {
        $rt = Get-Content -Raw -Path $RuntimePath | ConvertFrom-Json
        $proc = Get-Process -Id $rt.pid -ErrorAction SilentlyContinue
        if ($proc -and -not $proc.HasExited) {
            try { [void]$proc.CloseMainWindow() } catch {}
            if (-not $proc.WaitForExit(3000)) {
                Stop-Process -Id $rt.pid -Force -ErrorAction SilentlyContinue
                $proc.WaitForExit(3000) | Out-Null
            }
        }
        Remove-Item -Force $RuntimePath -ErrorAction SilentlyContinue
    }
    if (Test-Path $DataRoot) {
        Remove-Item -Recurse -Force $DataRoot -ErrorAction SilentlyContinue
    }
    Write-Host "[verify-localdm] Cleanup done. Evidence preserved at: $EvidenceRoot"
}

switch ($Action) {
    'launch'  { Do-Launch }
    'doctor'  { Do-Doctor }
    'drive'   { Do-Drive }
    'cleanup' { Do-Cleanup }
}
