param(
    [int]$Pr = 0,
    [string]$Base = '',
    [string]$Head = '',
    [string]$RealBooks = '',
    [string]$Book = '请将我深埋',
    [string]$Pages = '',
    [string]$Out = '',
    [string]$PcViewports = '1920x1032,1536x816',
    [string]$TabletViewport = '1180x820',
    [switch]$NoCache
)

$ErrorActionPreference = 'Stop'
$swTotal = [Diagnostics.Stopwatch]::StartNew()
$repoRoot = Split-Path -Parent $PSScriptRoot
. "$PSScriptRoot\workspace-env.ps1"

function Get-FreeLoopbackPort {
    $tcp = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    try { $tcp.Start(); return $tcp.LocalEndpoint.Port } finally { $tcp.Stop() }
}

# 1) 解析默认实本目录；若显式传入 -RealBooks 则立即强校验（保持空实本硬阻断）
$explicitRealBooks = [bool]$RealBooks
if (-not $RealBooks) {
    $previewBooks = Join-Path $env:LOCALDM_STATE_ROOT 'pr-preview\real-books'
    if (Test-Path -LiteralPath $previewBooks -PathType Container) {
        $RealBooks = $previewBooks
    } else {
        $RealBooks = Join-Path $env:LOCALAPPDATA 'LocalDm'
    }
}
$realBookPkgPath = ''
function Ensure-RealBooksValidated {
    if ($script:realBookPkgPath) { return }
    $bookInfoJson = node "$PSScriptRoot\pr-shots-capture.mjs" validate-books --books-root $RealBooks --book $Book
    if ($LASTEXITCODE -ne 0) {
        throw "实本硬门禁阻断：真实剧本校验失败 ($RealBooks)"
    }
    $bookInfo = $bookInfoJson | ConvertFrom-Json
    $script:realBookPkgPath = Join-Path $RealBooks "packages\$($bookInfo.packageFile)"
}
if ($explicitRealBooks) { Ensure-RealBooksValidated }

# 2) 解析 base / head 提交号
if ($Pr -gt 0) {
    $prJson = gh pr view $Pr --json baseRefOid,headRefOid,baseRefName,headRefName
    if ($LASTEXITCODE -ne 0 -or -not $prJson) {
        throw "无法读取 PR #$Pr 元信息"
    }
    $prMeta = $prJson | ConvertFrom-Json
    if (-not $Base) { $Base = $prMeta.baseRefOid }
    if (-not $Head) { $Head = $prMeta.headRefOid }
}
if (-not $Base -or -not $Head) {
    throw '请传入 -Pr <编号> 或同时传入 -Base <提交> -Head <提交>'
}

function Resolve-CommitSha([string]$Ref) {
    $sha = (git -C $repoRoot rev-parse --verify "$Ref^{commit}" 2>$null)
    if ($LASTEXITCODE -ne 0 -or -not $sha) {
        if ($Pr -gt 0 -and $Ref -eq $Head) {
            git -C $repoRoot fetch origin "pull/$Pr/head" 2>$null | Out-Null
            $sha = (git -C $repoRoot rev-parse --verify "FETCH_HEAD^{commit}" 2>$null)
        }
    }
    if (-not $sha) {
        throw "无法解析提交号：$Ref"
    }
    return $sha.Trim().ToLower()
}

$baseSha = Resolve-CommitSha $Base
$headSha = Resolve-CommitSha $Head
$baseShort = $baseSha.Substring(0, 8)
$headShort = $headSha.Substring(0, 8)

# 3) 计算变更文件并映射目标页面
$tmpFiles = [IO.Path]::GetTempFileName()
try {
    git -C $repoRoot diff --name-only $baseSha $headSha | Set-Content -Path $tmpFiles -Encoding utf8
    $resolveArgs = @("$PSScriptRoot\pr-shots-capture.mjs", 'resolve-pages', '--files-file', $tmpFiles)
    if ($Pages) { $resolveArgs += @('--pages', $Pages) }
    $resolvedJson = node @resolveArgs
    if ($LASTEXITCODE -ne 0) { throw '页面映射失败' }
    $resolved = $resolvedJson | ConvertFrom-Json
} finally {
    if (Test-Path -LiteralPath $tmpFiles) { Remove-Item -LiteralPath $tmpFiles -Force }
}

$targetPages = @($resolved.pages)
$pcPages = @($resolved.pcPages)
$rnPages = @($resolved.rnPages)
$rnDemoSet = @('rn/book', 'rn/manual', 'rn/cards', 'rn/talk', 'rn/whisper', 'rn/board', 'rn/timeline')
$rnDemoPages = @($rnPages | Where-Object { $rnDemoSet -contains $_ })
$rnRealPages = @($rnPages | Where-Object { $rnDemoSet -notcontains $_ })
$hasRealBookPages = ($pcPages.Count -gt 0) -or ($rnRealPages.Count -gt 0)
if ($hasRealBookPages) { Ensure-RealBooksValidated }
$pagesCsv = ($targetPages -join ',')
Write-Host "目标提交：base=$baseShort head=$headShort"
Write-Host "目标页面：$pagesCsv（fallback=$($resolved.fallbackUsed) | demoRn=$($rnDemoPages.Count)）"

$shotsRoot = Join-Path $env:LOCALDM_STATE_ROOT 'pr-shots'
New-Item -ItemType Directory -Path $shotsRoot -Force | Out-Null

function Invoke-CaptureForCommit([string]$Sha, [string]$Label) {
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $short = $Sha.Substring(0, 8)
    $cacheDir = Join-Path $shotsRoot $Sha
    if (-not $NoCache) {
        $hit = node "$PSScriptRoot\pr-shots-capture.mjs" check-cache --dir $cacheDir --commit $Sha --pages $pagesCsv --pc-viewports $PcViewports --tablet-viewport $TabletViewport
        if ($LASTEXITCODE -eq 0 -and ($hit | Out-String).Trim() -eq 'HIT') {
            $sw.Stop()
            Write-Host "[$Label $short] 缓存命中：$cacheDir（耗时 $($sw.Elapsed.TotalSeconds.ToString('F2'))s）"
            return @{ Dir = $cacheDir; CacheHit = $true; Seconds = $sw.Elapsed.TotalSeconds }
        }
    }

    New-Item -ItemType Directory -Path $cacheDir -Force | Out-Null

    # PC 端：复用 design-real-books.ps1（支持 -Commit 分离工作树）
    if ($pcPages.Count -gt 0) {
        $pcCsv = ($pcPages -join ',')
        pwsh -NoProfile -File "$PSScriptRoot\design-real-books.ps1" `
            -Source $RealBooks -Book $Book -Pages $pcCsv -Out $cacheDir `
            -Commit $Sha -Mode capture -Viewports $PcViewports -Branch $Label
        if ($LASTEXITCODE -ne 0) {
            throw "[$Label $short] PC 端截图采集失败"
        }
    }

    # 平板端：局内页直接用 ?demo=1&stage=inGame 演示模式拍（不搭宿主）；非局内页才启实本 LocalDm.Tablet
    if ($rnPages.Count -gt 0) {
        $wtBase = Join-Path $shotsRoot '_worktrees'
        New-Item -ItemType Directory -Path $wtBase -Force | Out-Null
        $runId = [guid]::NewGuid().ToString('N').Substring(0, 8)
        $wtDir = Join-Path $wtBase "rn-$short-$runId"
        $junctions = @()
        $tabletProc = $null
        try {
            git -C $repoRoot worktree add --detach $wtDir $Sha | Out-Null
            if ($LASTEXITCODE -ne 0) { throw "git worktree add 失败：$Sha" }

            foreach ($relNm in @('node_modules', 'apps\tablet-rn\node_modules')) {
                $src = Join-Path $repoRoot $relNm
                $dst = Join-Path $wtDir $relNm
                if ((Test-Path -LiteralPath $src -PathType Container) -and -not (Test-Path -LiteralPath $dst)) {
                    cmd /c mklink /J "`"$dst`"" "`"$src`"" | Out-Null
                    if ($LASTEXITCODE -eq 0) { $junctions += $dst }
                }
            }

            Push-Location (Join-Path $wtDir 'apps\tablet-rn')
            try {
                pnpm run build:web
                if ($LASTEXITCODE -ne 0) { throw "[$Label $short] 平板 Web 包导出失败" }
            } finally {
                Pop-Location
            }
            $distWeb = Join-Path $wtDir 'apps\tablet-rn\dist-web'
            if (-not (Test-Path -LiteralPath (Join-Path $distWeb 'index.html') -PathType Leaf)) {
                throw "[$Label $short] 导出后缺少 dist-web/index.html"
            }

            if ($rnDemoPages.Count -gt 0) {
                $demoCsv = ($rnDemoPages -join ',')
                node "$PSScriptRoot\pr-shots-capture.mjs" capture-rn --demo `
                    --rn-web-dir $distWeb --pages $demoCsv `
                    --viewport $TabletViewport --out $cacheDir `
                    --commit $Sha --branch $Label
                if ($LASTEXITCODE -ne 0) {
                    throw "[$Label $short] 平板演示模式截图采集失败"
                }
            }

            if ($rnRealPages.Count -gt 0) {
                $tabletBuild = Join-Path $wtDir '.dev-data\tablet-host-build'
                dotnet build (Join-Path $wtDir 'src\LocalDm.Tablet') "-p:ArtifactsPath=$tabletBuild" -v:q
                if ($LASTEXITCODE -ne 0) { throw "[$Label $short] 实本平板服务构建失败" }
                $tabletExe = Join-Path $tabletBuild 'bin\LocalDm.Tablet\debug\LocalDm.Tablet.exe'
                if (-not (Test-Path -LiteralPath $tabletExe -PathType Leaf)) {
                    throw "[$Label $short] 找不到 LocalDm.Tablet.exe：$tabletExe"
                }

                $tPort = Get-FreeLoopbackPort
                $tUrl = "http://127.0.0.1:$tPort"
                $pInfo = [Diagnostics.ProcessStartInfo]::new($tabletExe)
                $pInfo.WorkingDirectory = Split-Path -Parent $tabletExe
                $pInfo.UseShellExecute = $false
                $pInfo.WindowStyle = 'Hidden'
                $pInfo.Arguments = "--urls $tUrl"
                $pInfo.Environment['LOCALDM_TABLET_PACKAGE'] = $realBookPkgPath
                $tabletProc = [Diagnostics.Process]::Start($pInfo)

                $ready = $false
                for ($i = 0; $i -lt 80; $i++) {
                    if ($tabletProc.HasExited) { throw "[$Label $short] 实本平板服务提前退出" }
                    try {
                        $cat = Invoke-RestMethod "$tUrl/tablet/catalog" -Headers @{ 'X-LocalDm-Device' = 'prshots0000000001' } -NoProxy -TimeoutSec 2
                        if ($cat.storyTitle) { $ready = $true; break }
                    } catch { }
                    Start-Sleep -Milliseconds 250
                }
                if (-not $ready) { throw "[$Label $short] 实本平板服务未就绪" }

                $realRnCsv = ($rnRealPages -join ',')
                node "$PSScriptRoot\pr-shots-capture.mjs" capture-rn `
                    --rn-web-dir $distWeb --tablet-host $tUrl `
                    --books-root $RealBooks --book $Book --pages $realRnCsv `
                    --viewport $TabletViewport --out $cacheDir `
                    --commit $Sha --branch $Label
                if ($LASTEXITCODE -ne 0) {
                    throw "[$Label $short] 平板截图采集失败"
                }
            }
        } finally {
            if ($tabletProc -and -not $tabletProc.HasExited) {
                $tabletProc.Kill($true)
                $tabletProc.WaitForExit(5000) | Out-Null
            }
            foreach ($j in $junctions) {
                if (Test-Path -LiteralPath $j) { cmd /c rmdir "`"$j`"" | Out-Null }
            }
            if (Test-Path -LiteralPath $wtDir) {
                git -C $repoRoot -c core.longpaths=true worktree remove --force $wtDir 2>$null | Out-Null
                if (Test-Path -LiteralPath $wtDir) {
                    Remove-Item -LiteralPath "\\?\$wtDir" -Recurse -Force -ErrorAction SilentlyContinue
                    git -C $repoRoot worktree prune 2>$null | Out-Null
                }
            }
        }
    }

    $sw.Stop()
    Write-Host "[$Label $short] 采集完成：$cacheDir（耗时 $($sw.Elapsed.TotalSeconds.ToString('F2'))s）"
    return @{ Dir = $cacheDir; CacheHit = $false; Seconds = $sw.Elapsed.TotalSeconds }
}

$baseRes = Invoke-CaptureForCommit -Sha $baseSha -Label 'base'
$headRes = Invoke-CaptureForCommit -Sha $headSha -Label 'head'

if (-not $Out) {
    $label = if ($Pr -gt 0) { "pr-$Pr-$baseShort-vs-$headShort" } else { "$baseShort-vs-$headShort" }
    $Out = Join-Path $shotsRoot $label
}
$composeArgs = @(
    "$PSScriptRoot\pr-shots-capture.mjs", 'compose',
    '--base-dir', $baseRes.Dir, '--head-dir', $headRes.Dir,
    '--base-sha', $baseSha, '--head-sha', $headSha,
    '--pages', $pagesCsv, '--pc-viewports', $PcViewports,
    '--tablet-viewport', $TabletViewport, '--out', $Out
)
if ($hasRealBookPages) { $composeArgs += @('--books-root', $RealBooks, '--book', $Book) }
if ($Pr -gt 0) { $composeArgs += @('--pr', "$Pr") }
$composeOut = node @composeArgs
if ($LASTEXITCODE -ne 0) { throw '并排拼图生成失败' }

$swTotal.Stop()
Write-Host "=== 汇总 ==="
Write-Host "base 缓存命中: $($baseRes.CacheHit) | 耗时: $($baseRes.Seconds.ToString('F2'))s"
Write-Host "head 缓存命中: $($headRes.CacheHit) | 耗时: $($headRes.Seconds.ToString('F2'))s"
Write-Host "总耗时: $($swTotal.Elapsed.TotalSeconds.ToString('F2'))s"
Write-Host "并排 HTML: $(Join-Path $Out 'compare.html')"
Write-Host $composeOut
