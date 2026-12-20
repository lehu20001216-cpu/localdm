using System.IO;
using System.Text.RegularExpressions;
using Xunit;

namespace LocalDm.Acceptance.Tests;

// REQ-0207（Stitch S4-14 后端部分）：/tablet/whisper GET 接口需支持 afterSeq 游标，
// 且在判断 304 前避免无条件全量 ReadAsync。
public sealed class Req0207WhisperCursorTests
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

    private static string ExtractSlice(string source, string startMarker, string endMarker)
    {
        var start = source.IndexOf(startMarker, StringComparison.Ordinal);
        Assert.True(start >= 0, $"未找到起始标记：{startMarker}");
        var end = source.IndexOf(endMarker, start + startMarker.Length, StringComparison.Ordinal);
        Assert.True(end > start, $"未找到结束标记：{endMarker}");
        return source.Substring(start, end - start);
    }

    [Fact]
    public void REQ0207_WhisperGetEndpoint_SupportsAfterSeqCursor()
    {
        var path = Path.Combine(FindRepoRoot(), "src", "LocalDm.Tablet", "TabletWebHost.WhisperEndpoints.cs");
        var code = StripCSharpComments(File.ReadAllText(path));
        var getHandler = ExtractSlice(code, "app.MapGet(\"/tablet/whisper\"", "app.MapPost(\"/tablet/whisper\"");

        Assert.Matches(@"\bafterSeq\b", getHandler);
        Assert.DoesNotMatch(
            @"await\s+service\.ReadAsync\s*\(\s*key\s*,\s*identity\s*,\s*context\.RequestAborted\s*\)",
            getHandler);
    }
}
