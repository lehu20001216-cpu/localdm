using System.IO;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;

namespace LocalDm.Tests;

/// <summary>
/// 实包测试：揭晓前，公屏主持拿得到本环节 SourceRef 写明的手册页（含被判为真相的页），
/// 拿不到别的环节的真相页；私聊主持一律拿不到。见 docs/audit/buryme-traceability.md P0-1。
/// 断言只比对运行时从包里读出的文本，仓库里不写原文。
/// </summary>
public sealed class BuriedHandbookScriptAccessTests
{
    private static async Task<ScriptPackage> LoadAsync()
    {
        var pkgPath = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "LocalDm", "packages", "pkg-37327a10beae-1.json");
        if (!File.Exists(pkgPath))
        {
            Assert.Skip($"未找到外部实本包 {pkgPath}。");
        }

        await using var stream = File.OpenRead(pkgPath);
        var pkg = await JsonSerializer.DeserializeAsync<ScriptPackage>(stream, cancellationToken: TestContext.Current.CancellationToken);
        return pkg!;
    }

    private static string Probe(ScriptPackage pkg, int handbookPage) =>
        Assert.Single(pkg.Segments, s => s.SegmentId == $"seg-请将我深埋组织者手册-p{handbookPage}").OriginalText.Trim()[..40];

    private static Session At(ScriptPackage pkg, string stepId) => new()
    {
        SessionId = "s-buried-script",
        PackageId = pkg.PackageId,
        PackageVersion = pkg.Version,
        ManifestHash = pkg.ManifestHash,
        State = SessionState.Playing,
        CurrentPhaseId = stepId,
        Revision = 1,
        ReleasedMaterialIds = [],
    };

    private static string PublicContext(ScriptPackage pkg, string stepId) =>
        string.Join("\n", HostNarration.BuildAskMessages(pkg, At(pkg, stepId), "接下来怎么做？", modelId: "synthetic-model").Select(m => m.Content));

    [Theory]
    [InlineData("step-1.2", 5)]   // 非真相页，本来就在
    [InlineData("step-2.1", 13)]  // 非真相页，本来就在
    [InlineData("step-2.3", 14)]  // 讯问问题从第 13 页续到下一环节开头的第 14 页
    [InlineData("step-2.4", 14)]
    [InlineData("step-3.2", 15)]
    [InlineData("step-3.4", 16)]
    [InlineData("step-3.8", 30)]  // 「第 26–30 页」区间的末页
    public async Task Public_host_sees_current_step_handbook_page_before_reveal(string stepId, int handbookPage)
    {
        var pkg = await LoadAsync();
        Assert.True(PublicContext(pkg, stepId).Contains(Probe(pkg, handbookPage), StringComparison.Ordinal),
            $"{stepId} 时主持上下文里没有手册第 {handbookPage} 页。");
    }

    [Theory]
    [InlineData("step-2.4", 16)]
    [InlineData("step-1.7", 26)]
    [InlineData("step-4.4", 37)]  // 揭晓环节在按下揭晓前不放真相页
    public async Task Public_host_does_not_see_other_steps_truth_pages(string stepId, int handbookPage)
    {
        var pkg = await LoadAsync();
        Assert.DoesNotContain(Probe(pkg, handbookPage), PublicContext(pkg, stepId), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Private_whisper_host_does_not_get_truth_handbook_pages()
    {
        var pkg = await LoadAsync();
        var role = pkg.Roles[0].RoleId;
        var whisper = HostNarration.BuildPrivateWhisperMessages(pkg, At(pkg, "step-3.4"), role, [], "接下来怎么做？", modelId: "synthetic-model");
        Assert.DoesNotContain(Probe(pkg, 16), string.Join("\n", whisper.Select(m => m.Content)), StringComparison.Ordinal);
    }
}
