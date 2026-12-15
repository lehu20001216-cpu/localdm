# 给已在运行的 LocalDm 窗口截图；可先按名字点一个按钮（UIA Invoke）。
#   pwsh -File scripts/ui-shot.ps1 -Out artifacts\ui\x.png
#   pwsh -File scripts/ui-shot.ps1 -Click "继续这一局" -Out artifacts\ui\x.png
# 截图用 PrintWindow（窗口自己画，不受遮挡影响），保存整幅窗口含边框。
param(
    [string]$Click,
    [Parameter(Mandatory)][string]$Out,
    [string]$Process = 'LocalDm',
    [int]$WaitMs = 1000,
    [long]$Hwnd = 0,
    [int]$ProcessId = 0
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ShotWin {
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint processId);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
}
'@

function Assert-TargetWindow {
    param(
        [IntPtr]$Handle,
        [uint32]$ExpectedPid = 0,
        [string]$ExpectedProcessName = ''
    )
    if ($Handle -eq [IntPtr]::Zero -or -not [ShotWin]::IsWindow($Handle)) {
        throw "窗口句柄无效：$Handle"
    }
    [uint32]$ownerPid = 0
    [void][ShotWin]::GetWindowThreadProcessId($Handle, [ref]$ownerPid)
    if ($ownerPid -eq 0) {
        throw "无法解析窗口归属进程：$Handle"
    }
    if ($ExpectedPid -gt 0 -and $ownerPid -ne $ExpectedPid) {
        throw "窗口句柄 $Handle 归属进程 ($ownerPid) 与目标 PID ($ExpectedPid) 不符"
    }
    if ($ExpectedProcessName) {
        $ownerProc = Get-Process -Id $ownerPid -ErrorAction SilentlyContinue
        if (-not $ownerProc -or $ownerProc.ProcessName -ne $ExpectedProcessName) {
            $actualName = if ($ownerProc) { $ownerProc.ProcessName } else { '已退出' }
            throw "窗口句柄 $Handle 归属进程 ($actualName, PID=$ownerPid) 与指定进程 ($ExpectedProcessName) 不符"
        }
    }
    return $ownerPid
}

[uint32]$expectedPid = 0
if ($ProcessId -gt 0) {
    $expectedPid = [uint32]$ProcessId
}

if ($Hwnd -ne 0) {
    $h = [IntPtr]$Hwnd
    $expectedProcessName = if ($PSBoundParameters.ContainsKey('Process') -and $Process) { $Process } else { '' }
    $expectedPid = Assert-TargetWindow -Handle $h -ExpectedPid $expectedPid -ExpectedProcessName $expectedProcessName
} else {
    if ($ProcessId -gt 0) {
        $proc = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0 | Select-Object -First 1
        if (-not $proc) { throw "没有找到正在运行且有窗口的进程 PID：$ProcessId" }
    } else {
        $proc = Get-Process -Name $Process -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0 | Select-Object -First 1
        if (-not $proc) { throw "没有找到正在运行且有窗口的进程：$Process" }
    }
    $expectedPid = [uint32]$proc.Id
    $h = $proc.MainWindowHandle
    $rootAll = [System.Windows.Automation.AutomationElement]::RootElement
    $condPid = New-Object System.Windows.Automation.PropertyCondition ([System.Windows.Automation.AutomationElement]::ProcessIdProperty), $proc.Id
    $wins = $rootAll.FindAll([System.Windows.Automation.TreeScope]::Children, $condPid)
    foreach ($win in $wins) {
        if ($win.Current.Name -like '*绘合*' -or $win.Current.BoundingRectangle.Width -gt 200) {
            $h = [IntPtr]$win.Current.NativeWindowHandle
            break
        }
    }
    [void](Assert-TargetWindow -Handle $h -ExpectedPid $expectedPid)
}

if ($Click) {
    [void](Assert-TargetWindow -Handle $h -ExpectedPid $expectedPid)
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($h)
    $cond = New-Object System.Windows.Automation.PropertyCondition ([System.Windows.Automation.AutomationElement]::NameProperty), $Click
    $el = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
    if (-not $el) { throw "找不到按钮：$Click" }
    $pattern = $null
    if (-not $el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) { throw "按钮没有 Invoke 模式：$Click" }
    ([System.Windows.Automation.InvokePattern]$pattern).Invoke()
    Start-Sleep -Milliseconds $WaitMs
}

[void](Assert-TargetWindow -Handle $h -ExpectedPid $expectedPid)

$r = New-Object ShotWin+RECT
if (-not [ShotWin]::GetWindowRect($h, [ref]$r)) { throw "获取窗口区域失败：$h" }
$w = $r.Right - $r.Left; $ht = $r.Bottom - $r.Top
if ($w -le 0 -or $ht -le 0) { throw "窗口尺寸无效（最小化了？）" }

$bmp = $null
$g = $null
$hdc = [IntPtr]::Zero
try {
    $bmp = New-Object System.Drawing.Bitmap $w, $ht
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $hdc = $g.GetHdc()
    $ok = [ShotWin]::PrintWindow($h, $hdc, 2)   # PW_RENDERFULLCONTENT
    $g.ReleaseHdc($hdc)
    $hdc = [IntPtr]::Zero
    if (-not $ok) { throw "PrintWindow 失败" }
    $outFull = [IO.Path]::GetFullPath($Out)
    New-Item -ItemType Directory -Force (Split-Path -Parent $outFull) | Out-Null
    $bmp.Save($outFull, [System.Drawing.Imaging.ImageFormat]::Png)
    $provScript = Join-Path $PSScriptRoot 'provenance.mjs'
    if (Test-Path $provScript) {
        & node $provScript --stamp-png $outFull --tool ui-shot | Out-Host
        if ($LASTEXITCODE -ne 0) { throw "写入截图溯源元数据失败：$outFull" }
    }
    Write-Host "saved: $Out ($w x $ht)"
} finally {
    if ($hdc -ne [IntPtr]::Zero -and $null -ne $g) {
        try { $g.ReleaseHdc($hdc) } catch {}
    }
    if ($null -ne $g) {
        $g.Dispose()
    }
    if ($null -ne $bmp) {
        $bmp.Dispose()
    }
}
