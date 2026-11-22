# Claude Code PreToolUse hook：拦 git commit，按要提交的路径跑项目检查，不过就退出 2 挡住提交。
#   src/、tests/、解决方案与构建配置 → dotnet build + LocalDm.Tests + LocalDm.UiTests
#   apps/tablet/                   → flutter analyze + flutter test
# 只改文档、脚本时什么都不跑。
$hook = [Console]::In.ReadToEnd() | ConvertFrom-Json
$command = [string]$hook.tool_input.command
if ($command -notmatch '\bgit\b[^\n;|&]*\bcommit\b') { exit 0 }

# 命令里先 cd 或 git -C 到别的目录（例如 worktree）时，以那个目录为准；Git Bash 路径 /d/… 换成 D:/…。
$dir = $hook.cwd
if ($command -match '(?:\bcd|\bgit\s+-C)\s+("[^"]+"|''[^'']+''|\S+)') { $dir = $Matches[1].Trim('"', "'") -replace '^/([a-zA-Z])/', '$1:/' }
$repo = git -C $dir rev-parse --show-toplevel 2>$null
if (-not $repo) { exit 0 }
$files = @(git -C $repo diff --cached --name-only)
# shortcut: 「git add … && git commit」一条命令里，add 还没执行，就把工作区改动也算上；在 worktree 里干活时这就是本轮改动。
if ($command -match '\bgit\b[^\n;|&]*\badd\b') {
    $files += git -C $repo diff --name-only
    $files += git -C $repo ls-files --others --exclude-standard
}

$dotnet = $files | Where-Object { $_ -match '^(src|tests)/|^LocalDm\.slnx$|^Directory\.(Build|Packages)\.props$|^global\.json$' }
$flutter = $files | Where-Object { $_ -match '^apps/tablet/(lib|test)/|^apps/tablet/pubspec\.|^apps/tablet/dart_test\.yaml$' }
$androidKotlin = $files | Where-Object { $_ -match '^apps/tablet/android/' }

function Run([string]$label, [scriptblock]$step) {
    $output = & $step 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) {
        [Console]::Error.WriteLine("提交前检查没过：$label`n" + ($output -split "`n" | Select-Object -Last 30 | Out-String))
        exit 2
    }
}

Push-Location $repo
try {
    # 复用 scripts/check.ps1 的细粒度分流规则，避免与 .git/hooks/pre-commit 重复全量跑两遍。
    # .git/hooks 不进仓库：新克隆没有它时，仍由下面的检查兜底。
    $gitHook = Join-Path (git rev-parse --git-common-dir) 'hooks/pre-commit'
    if ((Test-Path $gitHook) -and (Select-String -Path $gitHook -Pattern 'check\.ps1' -Quiet)) {
        exit 0
    }
    if ($dotnet) {
        $stale = Get-Process LocalDm.Tests, LocalDm.UiTests -ErrorAction SilentlyContinue
        if ($stale) { $stale | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 400 }
        Run 'dotnet build LocalDm.slnx' { dotnet build LocalDm.slnx --nologo -v q }
        Run 'dotnet test tests/LocalDm.Tests' { dotnet test tests/LocalDm.Tests --no-build }
        Run 'dotnet test tests/LocalDm.UiTests' { dotnet test tests/LocalDm.UiTests --no-build }
    }
    if ($flutter) {
        Run 'flutter analyze' { pwsh -NoProfile -File apps/tablet/tool/flutter.ps1 analyze }
        Run 'flutter test' { pwsh -NoProfile -File apps/tablet/tool/flutter.ps1 test }
    }
    if ($androidKotlin -and (Test-Path 'apps/tablet/android/gradlew.bat')) {
        Run 'android compileDebugKotlin' {
            $tools = Join-Path $repo '.tools'
            $env:ANDROID_HOME = Join-Path $tools 'android-sdk'
            $env:ANDROID_USER_HOME = Join-Path $tools 'android-home'
            $env:GRADLE_USER_HOME = Join-Path $tools 'gradle'
            Push-Location (Join-Path $repo 'apps\tablet\android')
            try { & '.\gradlew.bat' :app:compileDebugKotlin --quiet } finally { Pop-Location }
        }
    }
} finally {
    Pop-Location
}
exit 0
