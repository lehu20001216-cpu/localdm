using System.IO;
using System.Text.RegularExpressions;
using Xunit;

namespace LocalDm.Acceptance.Tests;

// REQ-0212（Stitch S1-09 后端部分）：
// PcShellCommandRouter 处理 bgm-tracklist-ocr / bgm-usage-ocr 超 16384 字符时，
// 不得静默落入后续分支返回 false，必须显式报错/提示超限原因。
public sealed class Req0212WizardBgmOcrTests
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
    public void REQ0212_BgmOcrOver16384_DoesNotSilentlyFallThrough()
    {
        var path = Path.Combine(FindRepoRoot(), "src", "LocalDm.App", "PcUi", "PcShellCommandRouter.cs");
        var code = StripCSharpComments(File.ReadAllText(path));

        var start = code.IndexOf("\"bgm-tracklist-ocr\"", StringComparison.Ordinal);
        Assert.True(start >= 0, "未找到 bgm-tracklist-ocr 分支");
        var end = code.IndexOf("\"bgm-track-audio\"", start, StringComparison.Ordinal);
        Assert.True(end > start, "未找到 bgm-track-audio 分支");
        var sliceStart = Math.Max(0, start - 20);
        var slice = code.Substring(sliceStart, end - sliceStart);

        // 旧写法为：if (op == "bgm-tracklist-ocr" && value.Length <= 16384) { ... return true; }
        // 超长时直接穿透到后面 !IsIndex(...) 返回 false，用户看不到任何错误。
        Assert.DoesNotMatch(
            @"op\s*==\s*""bgm-tracklist-ocr""\s*&&\s*value\.Length\s*<=\s*16384",
            slice);
        Assert.DoesNotMatch(
            @"op\s*==\s*""bgm-usage-ocr""\s*&&\s*value\.Length\s*<=\s*16384",
            slice);
    }
}
