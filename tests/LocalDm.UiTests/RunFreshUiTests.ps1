# UI 测试入口：强制从当前工作区源码重新编译，防止 --no-build 使用旧程序集。
# 仅清理 .NET 构建产物，不删除测试、不更改任何业务数据。
$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$project = Join-Path $PSScriptRoot 'LocalDm.UiTests.csproj'
$logFile = Join-Path ([System.IO.Path]::GetTempPath()) 'localdm-ui-tests-fresh.log'

Push-Location $repoRoot
try {
    $sha = (& git rev-parse --verify HEAD).Trim()
    if ($LASTEXITCODE -ne 0) { throw '无法确定当前工作区的 Git HEAD。' }
    Write-Host "UI 测试源码所在提交: $sha"

    Write-Host '[1/2] 清理 UI 测试编译产物，防止旧 xUnit 程序集被复用'
    & dotnet clean $project --verbosity quiet
    if ($LASTEXITCODE -ne 0) { throw "dotnet clean 失败：退出码 $LASTEXITCODE" }

    Write-Host '[2/2] 从源码编译并运行全量 LocalDm.UiTests（不使用 --no-build）'
    & dotnet test $project --no-restore --verbosity normal 2>&1 |
        Tee-Object -FilePath $logFile
    $result = $LASTEXITCODE
    Write-Host "完整测试日志：$logFile"
    if ($result -ne 0) {
        throw "LocalDm.UiTests 未通过，退出码 $result。请回传上述日志中包含失败方法名与堆栈的片段。"
    }
    Write-Host 'LocalDm.UiTests 全部通过。'
}
finally {
    Pop-Location
}
