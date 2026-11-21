param(
    [Parameter(Mandatory)][string]$Title
)

# 启动发布版 LocalDm.exe 打开指定剧本，调用平板接口核验手册、真相、角色本页数与 HTTP 状态码。
# 严格无剧透：只打印页数与状态码，绝不输出剧本正文、角色名或卡名；完成后自动关闭进程。
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$repo = Split-Path $PSScriptRoot -Parent
$exe = Join-Path $repo 'artifacts\publish\win-x64\LocalDm.exe'
if (-not (Test-Path $exe)) { throw "未找到发布版：$exe，请先运行 packaging/windows/Publish.ps1 -SkipInstaller" }

$existing = Get-Process LocalDm -ErrorAction SilentlyContinue
if ($existing) { $existing | Stop-Process -Force; Start-Sleep -Milliseconds 800 }

$process = Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe -Parent) -PassThru
try {
    for ($i = 0; $i -lt 180 -and $process.MainWindowHandle -eq 0; $i++) {
        Start-Sleep -Milliseconds 250
        $process.Refresh()
        if ($process.HasExited) { throw 'LocalDm 提前退出。' }
    }
    if ($process.MainWindowHandle -eq 0) { throw '未出现主窗口。' }

    $window = [System.Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
    $scope = [System.Windows.Automation.TreeScope]::Descendants
    function Wait-Id([string]$id, [int]$maxTries = 40) {
        for ($t = 0; $t -lt $maxTries; $t++) {
            $el = $window.FindFirst($scope, [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::AutomationIdProperty, $id))
            if ($null -ne $el) { return $el }
            Start-Sleep -Milliseconds 250
        }
        throw "未找到控件：$id"
    }
    function Invoke-Control($element, [string]$label) {
        if ($null -eq $element) { throw "未找到控件：$label" }
        ([System.Windows.Automation.InvokePattern]$element.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)).Invoke()
        Start-Sleep -Milliseconds 350
    }
    function Find-ProcessButton([string]$name) {
        $cond = [System.Windows.Automation.AndCondition]::new(
            [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $process.Id),
            [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, $name))
        [System.Windows.Automation.AutomationElement]::RootElement.FindFirst($scope, $cond)
    }

    Invoke-Control (Wait-Id 'NavLibrary') 'NavLibrary'
    $list = Wait-Id 'PackageList'
    Start-Sleep -Milliseconds 500
    $items = $list.FindAll([System.Windows.Automation.TreeScope]::Children,
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::ListItem))

    $target = $null
    foreach ($item in $items) {
        $hit = $item.FindFirst($scope, [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, $Title))
        if ($hit) { $target = $item; break }
    }
    if (-not $target) { throw "剧本库里没有《$Title》（共 $($items.Count) 本）。" }
    ([System.Windows.Automation.SelectionItemPattern]$target.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern)).Select()
    Start-Sleep -Milliseconds 400
    Invoke-Control (Wait-Id 'OpenButton') 'OpenButton'
    Start-Sleep -Milliseconds 800

    Invoke-Control (Wait-Id 'NavSetup') 'NavSetup'
    Start-Sleep -Milliseconds 500
    $copy = Find-ProcessButton '复制网址'
    if ($null -eq $copy -or -not $copy.Current.IsEnabled) {
        Invoke-Control (Wait-Id 'TabletConnectionToggle') 'TabletConnectionToggle'
    }
    for ($i = 0; $i -lt 240; $i++) {
        $copy = Find-ProcessButton '复制网址'
        if ($null -ne $copy -and $copy.Current.IsEnabled) { break }
        Start-Sleep -Milliseconds 250
    }
    if ($null -eq $copy -or -not $copy.Current.IsEnabled) { throw '平板服务未就绪。' }
    Invoke-Control $copy '复制网址'
    $lanUrl = Get-Clipboard
    if ($lanUrl -notmatch '^http://[0-9.]+:([0-9]+)/$') { throw '未获取到有效的本局网址。' }
    $localUrl = "http://127.0.0.1:$($Matches[1])/"

    # 合规 32 位十六进制设备头（不含连字符）
    $headers = @{ 'X-LocalDm-Device' = 'verifycounts0123456789abcdef0123' }

    $catalog = $null
    for ($i = 0; $i -lt 240; $i++) {
        $resp = Invoke-WebRequest ($localUrl + 'tablet/catalog') -Headers $headers -NoProxy -UseBasicParsing -TimeoutSec 10
        $catalog = $resp.Content | ConvertFrom-Json
        if ($catalog.storyState -eq 'Ready') { break }
        Start-Sleep -Milliseconds 500
    }
    if ($catalog.storyState -ne 'Ready') { throw "平板内容未就绪：storyState=$($catalog.storyState)" }

    $roleId = $catalog.roles[0].roleId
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
        roleCount = $catalog.roles.Count
        cardCount = $catalog.cards.Count
        claimStatus = $claim.StatusCode
        bookStatus = $bookResp.StatusCode
        sourcePageCount = $roleTotal
        openedPages = $openedPages
        handbookPageCount = $hbTotal
        publicHandbookPageCount = $pubHbTotal
        truthUnlocked = [bool]$book.truthUnlocked
        truthPageCount = $truthTotal
        roleFirstPageStatus = $rFirst
        roleLastPageStatus = $rLast
        openNextStatus = $openNext
        openJumpStatus = $openJump
        handbookFirstStatus = $hbFirst
        handbookLastStatus = $hbLast
        truthFirstStatus = $trFirst
        truthLastStatus = $trLast
    } | ConvertTo-Json
}
finally {
    if ($process -and -not $process.HasExited) {
        $process | Stop-Process -Force -ErrorAction SilentlyContinue
    }
}
