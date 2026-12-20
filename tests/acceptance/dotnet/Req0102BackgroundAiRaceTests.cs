using System.IO;
using System.Text.RegularExpressions;
using Xunit;

namespace LocalDm.Acceptance.Tests;

// REQ-0102（Stitch S2-04）：后台 AI 增强与换本、停服抢跑。
// 必须加取消令牌（换本/停服/销毁时取消旧任务），并在锁内检查当前内容引用后才执行替换，
// 同时提供可注入的测试缝便于确定性复现竞态。
public sealed class Req0102BackgroundAiRaceTests
{
    private static string FindRepoRoot([System.Runtime.CompilerServices.CallerFilePath] string sourceFile = "")
    {
        var dir = new DirectoryInfo(Path.GetDirectoryName(sourceFile)!);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "LocalDm.slnx")))
        {
            dir = dir.Parent;
        }
        return dir?.FullName ?? throw new DirectoryNotFoundException("找不到仓库根目录 LocalDm.slnx");
    }

    private static string StripCSharpComments(string source)
    {
        var noBlock = Regex.Replace(source, @"/\*[\s\S]*?\*/", string.Empty);
        return Regex.Replace(noBlock, @"//.*$", string.Empty, RegexOptions.Multiline);
    }

    private static string ExtractMethodBody(string source, string signaturePattern)
    {
        var match = Regex.Match(source, signaturePattern, RegexOptions.Singleline);
        Assert.True(match.Success, $"未找到目标方法签名：{signaturePattern}");
        var braceStart = source.IndexOf('{', match.Index);
        Assert.True(braceStart >= 0, $"未找到方法体左大括号：{signaturePattern}");
        var depth = 0;
        for (var i = braceStart; i < source.Length; i++)
        {
            if (source[i] == '{') depth++;
            else if (source[i] == '}')
            {
                depth--;
                if (depth == 0) return source[braceStart..(i + 1)];
            }
        }
        Assert.Fail($"方法体大括号未闭合：{signaturePattern}");
        return string.Empty;
    }

    [Fact]
    public void REQ0102_BackgroundAiEnrichment_UsesCancellationTokenAndChecksUnderLock()
    {
        var root = FindRepoRoot();
        var vmPath = Path.Combine(root, "src", "LocalDm.App", "ViewModels", "TabletJoinViewModel.cs");
        var source = StripCSharpComments(File.ReadAllText(vmPath));
        var body = ExtractMethodBody(source, @"void\s+ScheduleBackgroundAiEnrichment\s*\(");

        // 必须有取消令牌（CancellationToken / CancellationTokenSource）防止换本/停服后旧任务继续跑
        Assert.True(
            body.Contains("CancellationToken", StringComparison.Ordinal)
            || Regex.IsMatch(body, @"\b\w*Cts\b"),
            "ScheduleBackgroundAiEnrichment 未使用取消令牌取消旧后台任务。");

        // 替换前必须在锁内完成 ReferenceEquals 检查与 ReplaceContentInPlace，禁止锁外 TOCTOU
        var replaceIdx = body.IndexOf("ReplaceContentInPlace", StringComparison.Ordinal);
        Assert.True(replaceIdx >= 0, "未找到 ReplaceContentInPlace 调用。");

        var lockMatch = Regex.Match(body, @"\block\s*\([^)]+\)\s*\{");
        Assert.True(
            lockMatch.Success && lockMatch.Index < replaceIdx,
            "ReplaceContentInPlace 前缺少 lock 保护，存在锁外检查后替换的竞态窗口。");
    }

    [Fact]
    public void REQ0102_BackgroundAiEnrichment_ExposesInjectableTestSeam()
    {
        var root = FindRepoRoot();
        var vmPath = Path.Combine(root, "src", "LocalDm.App", "ViewModels", "TabletJoinViewModel.cs");
        var source = StripCSharpComments(File.ReadAllText(vmPath));
        var body = ExtractMethodBody(source, @"void\s+ScheduleBackgroundAiEnrichment\s*\(");

        // 方法体不能只硬编码调静态 PackageTabletContent.CreateAsync 而无任何可注入委托/接口/虚方法测试缝
        var callsStaticCreateDirectly = Regex.IsMatch(body, @"\bPackageTabletContent\.CreateAsync\s*\(");
        var hasInjectableFieldOrDelegate =
            Regex.IsMatch(source, @"Func\s*<[^>]*Task<[^>]*(?:PackageTabletContent|ITabletContent)", RegexOptions.Singleline)
            || Regex.IsMatch(source, @"internal\s+(?:Func|I\w+Enrich\w*)", RegexOptions.Singleline)
            || Regex.IsMatch(source, @"protected\s+virtual\s+Task<[^>]*(?:PackageTabletContent|ITabletContent)", RegexOptions.Singleline);

        Assert.True(
            hasInjectableFieldOrDelegate && !callsStaticCreateDirectly,
            "TabletJoinViewModel 尚未把后台 AI 增强抽成可注入测试缝（ScheduleBackgroundAiEnrichment 仍直接硬编码调用 PackageTabletContent.CreateAsync）。");
    }
}
