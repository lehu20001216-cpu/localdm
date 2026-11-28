param(
    [Parameter(Mandatory)][string]$BaseUrl,
    [Parameter(Mandatory)][string]$AdminDevice,
    [Parameter(Mandatory)][string]$AdminSecret
)
$ErrorActionPreference = 'Stop'
$base = $BaseUrl.TrimEnd('/')
$adminHeaders = @{ 'X-LocalDm-Device' = $AdminDevice; 'X-LocalDm-Secret' = $AdminSecret }

function New-Secret { ([guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')) }

function Invoke-Round {
    param(
        $InitialAdminCatalog,
        [array]$PeerDevices,
        [bool]$AdminMustClaim
    )
    $roundClock = [Diagnostics.Stopwatch]::StartNew()
    $roundSteps = 0
    $devices = @()

    if ($AdminMustClaim) {
        $adminRole = $InitialAdminCatalog.roles[0].roleId
        $escaped = [uri]::EscapeDataString($adminRole)
        $clock = [Diagnostics.Stopwatch]::StartNew()
        Invoke-RestMethod -Method Post -Uri "$base/tablet/claim?roleId=$escaped" -Headers $adminHeaders | Out-Null
        $roundSteps++; Write-Output "claim($adminRole) $($clock.ElapsedMilliseconds)ms"
        $devices += @{ headers = $adminHeaders; role = $adminRole }
        $otherRoles = @($InitialAdminCatalog.roles | Where-Object { $_.roleId -ne $adminRole })
        for ($i = 0; $i -lt $otherRoles.Count; $i++) {
            $role = $otherRoles[$i]
            $headers = $PeerDevices[$i]
            $escaped = [uri]::EscapeDataString($role.roleId)
            $clock = [Diagnostics.Stopwatch]::StartNew()
            Invoke-RestMethod -Method Post -Uri "$base/tablet/claim?roleId=$escaped" -Headers $headers | Out-Null
            $roundSteps++; Write-Output "claim($($role.roleId)) $($clock.ElapsedMilliseconds)ms"
            $devices += @{ headers = $headers; role = $role.roleId }
        }
        $voteTarget = $adminRole
    } else {
        $devices += @{ headers = $adminHeaders; role = $InitialAdminCatalog.mine }
        foreach ($role in $InitialAdminCatalog.roles) {
            if ($role.roleId -eq $InitialAdminCatalog.mine) { continue }
            $headers = @{ 'X-LocalDm-Device' = "probe$([guid]::NewGuid().ToString('N'))"; 'X-LocalDm-Secret' = (New-Secret) }
            $escaped = [uri]::EscapeDataString($role.roleId)
            $clock = [Diagnostics.Stopwatch]::StartNew()
            Invoke-RestMethod -Method Post -Uri "$base/tablet/claim?roleId=$escaped" -Headers $headers | Out-Null
            $roundSteps++; Write-Output "claim($($role.roleId)) $($clock.ElapsedMilliseconds)ms"
            $devices += @{ headers = $headers; role = $role.roleId }
            $PeerDevices += $headers
        }
        $voteTarget = $InitialAdminCatalog.mine
    }

    for ($attempt = 0; $attempt -lt 100; $attempt++) {
        $ui = Invoke-RestMethod -Uri "$base/tablet/ui" -Headers $adminHeaders
        if ($ui.state -eq 'Completed') {
            return @{ Steps = $roundSteps; ElapsedMs = $roundClock.ElapsedMilliseconds; Peers = $PeerDevices; LastUi = $ui }
        }
        if ($ui.hostBusy) { Start-Sleep -Milliseconds 100; continue }
        if ($ui.voteProgress -and $ui.voteProgress.canVote) {
            foreach ($device in $devices) {
                $body = @{ targetRoleId = $voteTarget; operationId = [guid]::NewGuid().ToString('N'); sessionId = $ui.sessionId;
                    contentGeneration = $ui.contentGeneration; phaseId = $ui.phaseId; expectedRevision = $ui.revision; voteRoundId = $ui.voteRoundId }
                $clock = [Diagnostics.Stopwatch]::StartNew()
                Invoke-RestMethod -Method Post -Uri "$base/tablet/vote" -Headers $device.headers -ContentType 'application/json' -Body ($body | ConvertTo-Json -Compress) | Out-Null
                $roundSteps++; Write-Output "vote $($clock.ElapsedMilliseconds)ms"
            }
            continue
        }
        $kind = @('Start','ReleaseMaterials','Reveal','Complete','Advance') | Where-Object {
            $candidate = $_; @($ui.controls | Where-Object { $_.kind -eq $candidate -and $_.visible -and $_.enabled }).Count -gt 0
        } | Select-Object -First 1
        if (-not $kind) { throw '当前无可执行操作。' }
        $body = @{ kind = $kind; operationId = [guid]::NewGuid().ToString('N'); sessionId = $ui.sessionId;
            contentGeneration = $ui.contentGeneration; phaseId = $ui.phaseId; expectedRevision = $ui.revision }
        $clock = [Diagnostics.Stopwatch]::StartNew()
        Invoke-RestMethod -Method Post -Uri "$base/tablet/flow" -Headers $adminHeaders -ContentType 'application/json' -Body ($body | ConvertTo-Json -Compress) | Out-Null
        $roundSteps++; Write-Output "$kind $($clock.ElapsedMilliseconds)ms"
    }
    throw '超出操作或等待次数，未完成本局。'
}

$catalog = Invoke-RestMethod -Uri "$base/tablet/catalog" -Headers $adminHeaders
if (-not $catalog.isAdmin -or -not $catalog.mine) { throw '该设备没有管理员角色。' }

$r1 = Invoke-Round -InitialAdminCatalog $catalog -PeerDevices @() -AdminMustClaim $false
Write-Output "round1 requests=$($r1.Steps) ms=$($r1.ElapsedMs)"

# 通过管理员平板 HTTP 触发重新开始，验证管理员凭据保留、角色认领清空，并直接以 0 次 PC 操作完成第二局
$prevGen = [int]$r1.LastUi.contentGeneration
$restartClock = [Diagnostics.Stopwatch]::StartNew()
$restartBody = @{
    action = 'restart'; sessionId = $r1.LastUi.sessionId; contentGeneration = $r1.LastUi.contentGeneration;
    phaseId = $r1.LastUi.phaseId; expectedRevision = $r1.LastUi.revision; operationId = [guid]::NewGuid().ToString('N')
}
Invoke-RestMethod -Method Post -Uri "$base/tablet/administration" -Headers $adminHeaders -ContentType 'application/json' -Body ($restartBody | ConvertTo-Json -Compress) | Out-Null
$restartSteps = 1

$catalogAfter = $null
for ($i = 0; $i -lt 50; $i++) {
    $cat = Invoke-RestMethod -Uri "$base/tablet/catalog" -Headers $adminHeaders
    if ([int]$cat.generation -gt $prevGen -and $cat.storyState -eq 'Ready') {
        $catalogAfter = $cat
        break
    }
    Start-Sleep -Milliseconds 100
}
if ($null -eq $catalogAfter) { throw '重新开始后平板目录未切换至新代次 Ready 状态。' }
if (-not $catalogAfter.isAdmin) { throw '重新开始后原管理员平板失去了管理员权限。' }
if (-not [string]::IsNullOrEmpty($catalogAfter.mine)) { throw "重新开始后角色认领未清空：$($catalogAfter.mine)" }
Write-Output "restart requests=$restartSteps ms=$($restartClock.ElapsedMilliseconds) generation=$($catalogAfter.generation) isAdmin=$($catalogAfter.isAdmin)"

$r2 = Invoke-Round -InitialAdminCatalog $catalogAfter -PeerDevices $r1.Peers -AdminMustClaim $true
Write-Output "round2 requests=$($r2.Steps) ms=$($r2.ElapsedMs) pcOps=0"
Write-Output "completed totalRequests=$($r1.Steps + $restartSteps + $r2.Steps) round1=$($r1.Steps) round2=$($r2.Steps)"
