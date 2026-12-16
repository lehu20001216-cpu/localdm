# 自检 check.ps1 的"同一份代码通过过就跳过"：复用、改一字节不复用、失败不留记号。
# 在临时 worktree 里造一个会被范围门禁秒拒的提交（提交了 dist 产物），不跑真正的构建和测试。
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$tmp = Join-Path ([IO.Path]::GetTempPath()) "localdm-check-pass-$([guid]::NewGuid().ToString('N'))"
git -C $repoRoot worktree add --detach $tmp HEAD | Out-Null
try {
    Push-Location $tmp
    New-Item -ItemType Directory -Force 'probe/dist' | Out-Null
    'x' | Set-Content 'probe/dist/probe.txt'
    Copy-Item (Join-Path $PSScriptRoot 'check.ps1') 'scripts/check.ps1' -Force
    git add -f probe/dist/probe.txt scripts/check.ps1
    $commit = git commit-tree (git write-tree) -p HEAD -m 'check-pass 自检'
    git reset --soft $commit
    $passFile = Join-Path (git rev-parse --path-format=absolute --git-common-dir) "check-pass/full-$(git rev-parse 'HEAD^{tree}')"
    $check = Join-Path $tmp 'scripts/check.ps1'
    $failures = @()

    # 1. 有同一树哈希的记号：直接沿用，退出 0
    New-Item -ItemType Directory -Force (Split-Path $passFile) | Out-Null
    '自检伪造' | Set-Content $passFile
    $out = pwsh -NoProfile -File $check -Full 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0 -or $out -notmatch '沿用全套检查通过记录') { $failures += "有记号时没有沿用：$out" }

    # 2. 改一个字节不提交：不得沿用，必须真跑（这里会被门禁拒掉）
    'y' | Set-Content 'probe/dist/probe.txt'
    $out = pwsh -NoProfile -File $check -Full 2>&1 | Out-String
    if ($LASTEXITCODE -eq 0 -or $out -match '沿用全套检查通过记录') { $failures += '有未提交改动时仍沿用了记号' }
    git checkout -- probe/dist/probe.txt

    # 3. 没有记号且检查失败：不得留下记号
    Remove-Item $passFile
    pwsh -NoProfile -File $check -Full *> $null
    if ($LASTEXITCODE -eq 0) { $failures += '门禁本应拒绝 dist 产物，却通过了' }
    if (Test-Path $passFile) { $failures += '检查失败后留下了记号' }

    Pop-Location
    if ($failures.Count -gt 0) { throw "check-pass 自检失败：`n$($failures -join "`n")" }
    Write-Host 'check-pass 自检通过：复用、改一字节不复用、失败不留记号。'
}
finally {
    if ((Get-Location).Path -eq $tmp) { Pop-Location }
    if ($passFile -and (Test-Path $passFile)) { Remove-Item $passFile }
    git -C $repoRoot worktree remove --force $tmp
}
