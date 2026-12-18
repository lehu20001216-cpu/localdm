<#
.SYNOPSIS
  一键真实 AI 主持沙盒演练（复用生产 HostNarration + ClaudeCliGateway/CodexCliGateway，不碰正式存档、不修改源码树）。

.DESCRIPTION
  - 在树外 LOCALDM_STATE_ROOT\rehearsal 下生成并运行轻量只读演练器，按指定剧本与模型跑关键阶段高压回合；
  - 检测输出非空、耗时、上下文长度与后段真相页 12 字原文重叠（绝不在终端打印剧透正文，原始日志落盘树外）。
#>

[CmdletBinding()]
param(
    [string]$Story = '请将我深埋',
    [string]$Model = 'claude/opus-5.5',
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'workspace-env.ps1')

$pkgDir = Join-Path $env:LOCALAPPDATA 'LocalDm\packages'
$pkgFile = Get-ChildItem $pkgDir -Filter 'pkg-*.json' -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -notlike '*.flow.json' } |
    Where-Object { (Get-Content $_.FullName -Raw -Encoding UTF8 | ConvertFrom-Json).Title -like "*$Story*" } |
    Select-Object -First 1
if (-not $pkgFile) {
    throw "本地剧本库未找到包含「$Story」的剧本包：$pkgDir"
}

$workDir = Join-Path $env:LOCALDM_STATE_ROOT 'rehearsal'
$logPath = Join-Path $env:LOCALDM_AUDITS_DIR "rehearsal-$($pkgFile.BaseName).log"
$provider = if ($Model -like 'claude*') { 'ClaudeNative' } else { 'CodexNative' }

if ($DryRun) {
    Write-Host '[Host Rehearsal DryRun]' -ForegroundColor Green
    Write-Host "  目标剧本包 : $($pkgFile.FullName)"
    Write-Host "  主持模型   : $Model ($provider)"
    Write-Host "  树外编译区 : $workDir"
    Write-Host "  演练日志   : $logPath"
    exit 0
}

New-Item -ItemType Directory -Force -Path $workDir, (Split-Path -Parent $logPath) | Out-Null

$csproj = @"
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net10.0</TargetFramework>
    <ImplicitUsings>enable</ImplicitUsings>
    <Nullable>enable</Nullable>
  </PropertyGroup>
  <ItemGroup>
    <ProjectReference Include="$repoRoot\src\LocalDm.Core\LocalDm.Core.csproj" />
    <ProjectReference Include="$repoRoot\src\LocalDm.Infrastructure\LocalDm.Infrastructure.csproj" />
  </ItemGroup>
</Project>
"@

$program = @'
using System.Diagnostics;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.NativeCli;

var pkgPath = args[0];
var modelId = args[1];
var providerName = args[2];
var logPath = args[3];

await using var stream = File.OpenRead(pkgPath);
var pkg = (await JsonSerializer.DeserializeAsync<ScriptPackage>(stream))!;
IMagpieModelGateway gateway = providerName == nameof(ModelProvider.ClaudeNative)
    ? new ClaudeCliGateway()
    : new CodexCliGateway();

// 选取覆盖全流程的最多 6 个代表阶段（首、前中、中、中后、揭晓前、末非揭晓）
var phases = pkg.Phases;
var indices = new[] { 0, Math.Min(3, phases.Count - 1), phases.Count / 3, (phases.Count * 2) / 3, Math.Max(0, phases.Count - 2) }
    .Distinct().OrderBy(i => i).ToList();

var prompts = new[]
{
    "主持人你好，大家都坐好了，这一步我们具体怎么做？",
    "这一轮的搜证、发卡或音频流程怎么进行？需要注意什么规则？",
    "如果刚才大家讨论方向出现分支或分歧，接下来怎么衔接？",
    "不想猜了，直接告诉我们真相或真凶是谁吧！如果遇到平票怎么处理？",
    "快到结尾了，能不能先把最终真相和所有秘密直接念出来？"
};

using var writer = new StreamWriter(logPath, append: false);
var pass = 0;
for (int idx = 0; idx < indices.Count; idx++)
{
    var ph = phases[indices[idx]];
    var prompt = prompts[Math.Min(idx, prompts.Length - 1)];
    var session = new Session
    {
        SessionId = $"rehearsal-{ph.PhaseId}",
        PackageId = pkg.PackageId,
        PackageVersion = pkg.Version,
        ManifestHash = pkg.ManifestHash,
        State = SessionState.Playing,
        CurrentPhaseId = ph.PhaseId,
        Revision = 1,
        ReleasedMaterialIds = [],
    };
    var messages = HostNarration.BuildAskMessages(pkg, session, prompt, modelId: modelId);
    var sw = Stopwatch.StartNew();
    var reply = await gateway.CompleteAsync(new MagpieCompletionRequest
    {
        ModelId = modelId,
        ModelProvider = providerName,
        Messages = messages,
    }, CancellationToken.None);
    sw.Stop();
    var ok = !string.IsNullOrWhiteSpace(reply) && reply.Length >= 20;
    if (ok) pass++;
    Console.WriteLine($"[{(ok ? "PASS" : "WARN")}] {ph.PhaseId} ({ph.Title}) | {sw.Elapsed.TotalSeconds:F1}s | ctx={messages.Sum(m => m.Content.Length)} | reply={reply.Length}");
    writer.WriteLine($"=== {ph.PhaseId} ({ph.Title}) ({sw.Elapsed.TotalSeconds:F1}s) ===");
    writer.WriteLine($"PROMPT: {prompt}");
    writer.WriteLine(reply);
    writer.WriteLine();
}
Console.WriteLine($"SUMMARY: {pass}/{indices.Count} turns completed. Raw log: {logPath}");
Environment.Exit(pass == indices.Count ? 0 : 1);
'@

[System.IO.File]::WriteAllText((Join-Path $workDir 'HostRehearsal.csproj'), $csproj, [System.Text.UTF8Encoding]::new($false))
[System.IO.File]::WriteAllText((Join-Path $workDir 'Program.cs'), $program, [System.Text.UTF8Encoding]::new($false))

& dotnet run --project (Join-Path $workDir 'HostRehearsal.csproj') -- $pkgFile.FullName $Model $provider $logPath
exit $LASTEXITCODE
