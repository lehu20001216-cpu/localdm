using System.IO;
using System.Reflection;
using System.Text.RegularExpressions;
using LocalDm.App.PcUi;
using Xunit;

namespace LocalDm.Acceptance.Tests;

// REQ-0209（Stitch S4-23）：桌面端剧本库预览与刷新不得在 UI 线程同步阻塞，
// 且 PublicIntroService 单次预览不应每次无缓存同步 ReadAllBytes + SHA256.HashData。
public sealed class Req0209LibraryAsyncPreviewTests
{
    private static string FindRepoRoot([System.Runtime.CompilerServices.CallerFilePath] string sourceFile = "")
    {
        var start = string.IsNullOrEmpty(sourceFile) ? Directory.GetCurrentDirectory() : Path.GetDirectoryName(sourceFile)!;
        foreach (var seed in new[] { Directory.GetCurrentDirectory(), start, AppContext.BaseDirectory })
        {
            var dir = new DirectoryInfo(seed);
            while (dir is not null)
            {
                if (File.Exists(Path.Combine(dir.FullName, "LocalDm.slnx"))) return dir.FullName;
                dir = dir.Parent;
            }
        }
        throw new DirectoryNotFoundException("未找到仓库根目录（LocalDm.slnx）");
    }

    private static string StripCSharpComments(string source)
    {
        var noBlock = Regex.Replace(source, @"/\*[\s\S]*?\*/", string.Empty);
        return Regex.Replace(noBlock, @"//.*$", string.Empty, RegexOptions.Multiline);
    }

    [Fact]
    public void REQ0209_PcLibraryEndpoint_ExposesAsyncHandle()
    {
        var method = typeof(PcLibraryEndpoint).GetMethod(
            "HandleAsync",
            BindingFlags.Public | BindingFlags.Instance);
        Assert.True(method is not null, "PcLibraryEndpoint 尚未提供 HandleAsync 异步入口，仍在 UI 线程同步阻塞");
    }

    [Fact]
    public void REQ0209_PublicIntroService_PreviewAvoidsDirectSyncReadAllBytesHash()
    {
        var path = Path.Combine(FindRepoRoot(), "src", "LocalDm.Infrastructure", "Import", "PublicIntroService.cs");
        var code = StripCSharpComments(File.ReadAllText(path));
        var start = code.IndexOf("private static byte[]? RenderSourceThumbnailJpegBytes(", StringComparison.Ordinal);
        Assert.True(start >= 0, "未找到 RenderSourceThumbnailJpegBytes");
        var body = code.Substring(start, Math.Min(1200, code.Length - start));

        Assert.DoesNotMatch(@"File\.ReadAllBytes\s*\([\s\S]{0,160}SHA256\.HashData\s*\(", body);
    }
}
