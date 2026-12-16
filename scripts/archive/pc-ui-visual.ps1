# 真 WebView2 窗口视觉回归（24 个场景：3 尺寸 × 2 主题 × 2 缩放 × 2 页面）
# 用法：
#   pwsh -File scripts/pc-ui-visual.ps1 -Update     # 生成/更新基准图
#   pwsh -File scripts/pc-ui-visual.ps1             # 运行并与基准图比对
param(
    [switch]$Update,
    [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class WinVisual {
    [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
'@

$RepoRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$PcUiDir = Join-Path $RepoRoot 'apps\pc-ui'
$BaselineDir = Join-Path $PcUiDir 'visual-baselines\real'
$ActualDir = Join-Path $RepoRoot 'artifacts\visual-actual'
$DiffDir = Join-Path $RepoRoot 'artifacts\visual-diff'
$MkDemoCs = Join-Path $PSScriptRoot 'visual\mkdemo.cs'
$CompareMjs = Join-Path $PSScriptRoot 'visual\compare.mjs'
$ShotScript = Join-Path $PSScriptRoot 'ui-shot.ps1'

if (-not $SkipBuild) {
    Write-Host '[1/4] 构建前端 (apps/pc-ui)...'
    Push-Location $PcUiDir
    try {
        npm run build
        if ($LASTEXITCODE -ne 0) { throw 'npm run build 失败' }
    } finally {
        Pop-Location
    }

    Write-Host '[2/4] 构建桌面宿主 (LocalDm.App -c Debug)...'
    Push-Location $RepoRoot
    try {
        dotnet build src\LocalDm.App\LocalDm.App.csproj -c Debug
        if ($LASTEXITCODE -ne 0) { throw 'dotnet build LocalDm.App 失败' }
    } finally {
        Pop-Location
    }
}

$ExePath = Get-ChildItem -Path (Join-Path $RepoRoot 'src\LocalDm.App\bin\Debug') -Filter 'LocalDm.exe' -Recurse |
    Select-Object -First 1 -ExpandProperty FullName
if (-not $ExePath -or -not (Test-Path $ExePath)) {
    throw "未找到 LocalDm.exe，请先完成构建。"
}
Write-Host "宿主可执行文件: $ExePath"

$existingProcs = Get-Process -Name 'LocalDm' -ErrorAction SilentlyContinue
if ($existingProcs) {
    throw "检测到已有 LocalDm 进程正在运行（PID: $($existingProcs.Id -join ',')），请先关闭后再跑视觉回归。"
}

# 生成一次合成数据模板（包 + 存档），避免每个场景重复编译 mkdemo.cs
$VisualTempRoot = Join-Path $env:TEMP 'localdm-visual'
$TemplateRoot = Join-Path $VisualTempRoot '_template'
if (Test-Path $TemplateRoot) { Remove-Item -Recurse -Force $TemplateRoot }
New-Item -ItemType Directory -Force $TemplateRoot | Out-Null

Write-Host '[3/4] 准备合成演示剧本数据...'
Push-Location $RepoRoot
try {
    dotnet run $MkDemoCs -- $TemplateRoot
    if ($LASTEXITCODE -ne 0) { throw 'mkdemo.cs 执行失败' }
} finally {
    Pop-Location
}

New-Item -ItemType Directory -Force $ActualDir | Out-Null
Get-ChildItem -Path $ActualDir -Filter '*.png' -ErrorAction SilentlyContinue | Remove-Item -Force

$sizes = @(
    @{ Name = '1200x800'; Width = 1200; Height = 800; Maximize = $false },
    @{ Name = '1440x900'; Width = 1440; Height = 900; Maximize = $false },
    @{ Name = 'max';      Width = 1920; Height = 1032; Maximize = $true }
)
$themes = @(
    @{ Name = 'dark';  LightTheme = $false },
    @{ Name = 'light'; LightTheme = $true }
)
$zooms = @(
    @{ Tag = '100'; Scale = 1.0 },
    @{ Tag = '125'; Scale = 1.25 }
)

function Wait-ForMainWindowHandle {
    param([int]$ProcessId, [int]$TimeoutMs = 15000)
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
        } catch {
        }
        Start-Sleep -Milliseconds 150
    }
    return [IntPtr]::Zero
}

function Wait-ForUiButton {
    param([IntPtr]$Hwnd, [string]$ButtonName, [int]$TimeoutMs = 20000)
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $cond = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::NameProperty, $ButtonName)
    while ($sw.ElapsedMilliseconds -lt $TimeoutMs) {
        try {
            $root = [System.Windows.Automation.AutomationElement]::FromHandle($Hwnd)
            $el = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
            if ($el) { return $true }
        } catch {
            # WebView2 初始化期间 UIA 树可能暂不可用
        }
        Start-Sleep -Milliseconds 250
    }
    return $false
}

function Wait-ForUiTextContains {
    param([IntPtr]$Hwnd, [string]$TextPart, [int]$TimeoutMs = 20000)
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    while ($sw.ElapsedMilliseconds -lt $TimeoutMs) {
        try {
            $root = [System.Windows.Automation.AutomationElement]::FromHandle($Hwnd)
            $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
            foreach ($el in $all) {
                $name = $el.Current.Name
                if ($name -and $name.Contains($TextPart, [StringComparison]::Ordinal)) { return $true }
            }
        } catch {
        }
        Start-Sleep -Milliseconds 250
    }
    return $false
}

function Invoke-UiButton {
    param([IntPtr]$Hwnd, [string]$ButtonName)
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($Hwnd)
    $cond = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::NameProperty, $ButtonName)
    $el = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
    if (-not $el) { throw "找不到按钮：$ButtonName" }
    $pattern = $null
    if (-not $el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
        throw "按钮没有 Invoke 模式：$ButtonName"
    }
    ([System.Windows.Automation.InvokePattern]$pattern).Invoke()
}

function Join-WorstRolesOverTablet {
    param([string[]]$Roles, [int]$TimeoutMs = 15000)
    $baseUrl = 'http://127.0.0.1:5188'
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $ready = $false
    while ($sw.ElapsedMilliseconds -lt $TimeoutMs) {
        try {
            $handler = [System.Net.Http.HttpClientHandler]::new()
            $client = [System.Net.Http.HttpClient]::new($handler)
            $client.Timeout = [TimeSpan]::FromSeconds(2)
            $null = $client.GetAsync("$baseUrl/").GetAwaiter().GetResult()
            $catJson = $client.GetStringAsync("$baseUrl/tablet/catalog").GetAwaiter().GetResult()
            $doc = [System.Text.Json.JsonDocument]::Parse($catJson)
            $roleCount = $doc.RootElement.GetProperty('roles').GetArrayLength()
            $doc.Dispose()
            $client.Dispose()
            $handler.Dispose()
            if ($roleCount -eq $Roles.Count) {
                $ready = $true
                break
            }
        } catch {
        }
        Start-Sleep -Milliseconds 200
    }
    if (-not $ready) { throw "等待平板服务就绪并加载 $($Roles.Count) 个角色超时" }

    foreach ($role in $Roles) {
        $handler = [System.Net.Http.HttpClientHandler]::new()
        $handler.CookieContainer = [System.Net.CookieContainer]::new()
        $client = [System.Net.Http.HttpClient]::new($handler)
        try {
            $encoded = [Uri]::EscapeDataString($role)
            $resp = $client.PostAsync("$baseUrl/tablet/claim?roleId=$encoded", $null).GetAwaiter().GetResult()
            if (-not $resp.IsSuccessStatusCode) {
                throw "认领平板角色「$role」失败: HTTP $([int]$resp.StatusCode)"
            }
        } finally {
            $client.Dispose()
            $handler.Dispose()
        }
    }
}

$capturedPaths = New-Object System.Collections.Generic.List[string]
$origDataRoot = $env:LOCALDM_DATA_ROOT
$workArea = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea

Write-Host '[4/4] 启动真 WebView2 窗口采集 24 个场景截图...'
try {
    foreach ($size in $sizes) {
        foreach ($theme in $themes) {
            foreach ($zoom in $zooms) {
                $sceneKey = "$($theme.Name)-$($size.Name)-z$($zoom.Tag)"
                $dataRoot = Join-Path $VisualTempRoot $sceneKey
                if (Test-Path $dataRoot) { Remove-Item -Recurse -Force $dataRoot }
                New-Item -ItemType Directory -Force $dataRoot | Out-Null
                Copy-Item -Recurse -Force (Join-Path $TemplateRoot 'packages') (Join-Path $dataRoot 'packages')
                Copy-Item -Force (Join-Path $TemplateRoot 'sessions.db*') $dataRoot

                $settingsObj = [ordered]@{
                    ModelId = $null
                    ModelProvider = $null
                    MineruExecutable = $null
                    OcrPythonPath = $null
                    VoiceId = $null
                    InputHint = '回车发送，Shift+Enter 换行；点右侧麦克风或按右 Alt 语音输入。'
                    AutoRead = $false
                    ContextWindowTokens = 1000000
                    UiScale = $zoom.Scale
                    ChatWidthMode = 0
                    LightTheme = $theme.LightTheme
                }
                $settingsJson = $settingsObj | ConvertTo-Json -Depth 4
                [IO.File]::WriteAllText((Join-Path $dataRoot 'settings.json'), $settingsJson, [Text.UTF8Encoding]::new($false))

                $env:LOCALDM_DATA_ROOT = $dataRoot
                $proc = $null
                try {
                    $proc = Start-Process -FilePath $ExePath -PassThru
                    $hwnd = Wait-ForMainWindowHandle -ProcessId $proc.Id -TimeoutMs 15000
                    $proc.Refresh()
                    if ($proc.HasExited) { throw "[$sceneKey] LocalDm.exe 提前退出 (ExitCode=$($proc.ExitCode))" }
                    if ($hwnd -eq [IntPtr]::Zero) { throw "[$sceneKey] 等待「绘合 Paletale」主窗口句柄超时" }

                    if (-not (Wait-ForUiButton -Hwnd $hwnd -ButtonName '开局' -TimeoutMs 25000)) {
                        throw "[$sceneKey] 等待 WebView2 页面按钮「开局」超时"
                    }

                    if ($size.Maximize) {
                        [void][WinVisual]::ShowWindow($hwnd, 3) # SW_MAXIMIZE
                    } else {
                        [void][WinVisual]::ShowWindow($hwnd, 9) # SW_RESTORE
                        $x = $workArea.Left + [Math]::Max(0, [int](($workArea.Width - $size.Width) / 2))
                        $y = $workArea.Top + [Math]::Max(0, [int](($workArea.Height - $size.Height) / 2))
                        [void][WinVisual]::MoveWindow($hwnd, $x, $y, $size.Width, $size.Height, $true)
                    }
                    Start-Sleep -Milliseconds 1000

                    $libOut = Join-Path $ActualDir "$sceneKey-library.png"
                    & $ShotScript -Hwnd ([long]$hwnd) -Out $libOut -Process 'LocalDm'
                    if ($LASTEXITCODE -ne 0) { throw "[$sceneKey] 剧本库截图失败" }
                    $capturedPaths.Add($libOut)

                    Invoke-UiButton -Hwnd $hwnd -ButtonName '开局'
                    if (-not (Wait-ForUiButton -Hwnd $hwnd -ButtonName '记录' -TimeoutMs 20000)) {
                        throw "[$sceneKey] 点击「开局」后未切换到主持台（未见到「记录」按钮）"
                    }
                    if (-not (Wait-ForUiTextContains -Hwnd $hwnd -TextPart '各位玩家请注意' -TimeoutMs 15000)) {
                        throw "[$sceneKey] 主持台未渲染 259 字长主字幕文案"
                    }
                    $worstRoles = @('一号角色甲位', '二号角色乙位', '三号角色丙位', '四号角色丁位', '五号角色戊位', '六号角色己位')
                    Join-WorstRolesOverTablet -Roles $worstRoles -TimeoutMs 15000
                    Start-Sleep -Milliseconds 700

                    $hostOut = Join-Path $ActualDir "$sceneKey-host.png"
                    & $ShotScript -Hwnd ([long]$hwnd) -Out $hostOut -Process 'LocalDm'
                    if ($LASTEXITCODE -ne 0) { throw "[$sceneKey] 主持台截图失败" }
                    $capturedPaths.Add($hostOut)
                } finally {
                    if ($proc -and -not $proc.HasExited) {
                        try { [void]$proc.CloseMainWindow() } catch {}
                        if (-not $proc.WaitForExit(3000)) {
                            Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
                            $proc.WaitForExit(3000) | Out-Null
                        }
                    }
                }
            }
        }
    }
} finally {
    if ($null -eq $origDataRoot) {
        Remove-Item Env:LOCALDM_DATA_ROOT -ErrorAction SilentlyContinue
    } else {
        $env:LOCALDM_DATA_ROOT = $origDataRoot
    }
}

if ($Update) {
    Push-Location $RepoRoot
    try {
        node $CompareMjs --actual-dir $ActualDir --verify-only --diff-dir $DiffDir
        if ($LASTEXITCODE -ne 0) {
            throw "采集校验未通过，中止覆盖基准图。"
        }
    } finally {
        Pop-Location
    }

    New-Item -ItemType Directory -Force $BaselineDir | Out-Null
    Get-ChildItem -Path $BaselineDir -Filter '*.png' -ErrorAction SilentlyContinue | Remove-Item -Force
    $updated = New-Object System.Collections.Generic.List[string]
    foreach ($p in $capturedPaths) {
        $dest = Join-Path $BaselineDir (Split-Path -Leaf $p)
        Copy-Item -Force $p $dest
        $updated.Add($dest)
    }
    Write-Host "已通过非自比校验并更新 $($updated.Count) 张真实 WebView2 基准图到 $BaselineDir"
    foreach ($u in $updated) {
        Write-Host $u
    }
} else {
    Push-Location $RepoRoot
    try {
        node $CompareMjs --actual-dir $ActualDir --baseline-dir $BaselineDir --diff-dir $DiffDir
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    } finally {
        Pop-Location
    }
}
