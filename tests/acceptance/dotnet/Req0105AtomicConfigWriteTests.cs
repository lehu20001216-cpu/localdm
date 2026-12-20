using System.IO;
using System.Text.RegularExpressions;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;
using Xunit;

namespace LocalDm.Acceptance.Tests;

// REQ-0105（D13）：剧本配置文件保存必须走原子写入（写同目录临时文件 -> 替换目标），
// 禁止直接对目标文件执行 File.WriteAllText / File.WriteAllTextAsync。
public sealed class Req0105AtomicConfigWriteTests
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

    [Theory]
    [InlineData("src/LocalDm.Infrastructure/Import/PublicIntroService.cs")]
    [InlineData("src/LocalDm.Infrastructure/Import/CardSheet.cs")]
    [InlineData("src/LocalDm.Infrastructure/Import/ScriptImportService.Extract.cs")]
    public void REQ0105_ConfigWriters_DoNotOverwriteTargetDirectly(string relativePath)
    {
        var root = FindRepoRoot();
        var fullPath = Path.Combine(root, relativePath.Replace('/', Path.DirectorySeparatorChar));
        var source = StripCSharpComments(File.ReadAllText(fullPath));

        // 若直接写文件，第一个参数必须是临时文件变量（含 tmp/temp），不允许直接对目标路径调用 File.WriteAllText(Async)
        var directWrites = Regex.Matches(source, @"\bFile\.WriteAllText(?:Async)?\s*\(\s*([^,)]+)");
        foreach (Match m in directWrites)
        {
            var targetExpr = m.Groups[1].Value;
            var writesToTemp = Regex.IsMatch(targetExpr, @"tmp|temp", RegexOptions.IgnoreCase);
            Assert.True(
                writesToTemp,
                $"{relativePath} 仍直接对目标路径调用 File.WriteAllText(Async)（参数：{targetExpr.Trim()}），应先写临时文件再原子替换或改用原子写 helper。");
        }

        var hasAtomicReplace =
            source.Contains("File.Move", StringComparison.Ordinal)
            || source.Contains("File.Replace", StringComparison.Ordinal)
            || source.Contains("WriteAllTextAtomic", StringComparison.Ordinal)
            || source.Contains("AtomicWrite", StringComparison.Ordinal)
            || source.Contains("AtomicFile", StringComparison.Ordinal);
        Assert.True(hasAtomicReplace, $"{relativePath} 未看到临时文件原子替换或原子写 helper 调用。");
    }

    [Fact]
    public void REQ0105_CardSheetSave_WritesCompleteJsonWithoutTempResidue()
    {
        var dir = Path.Combine(Path.GetTempPath(), $"localdm-req0105-{Guid.NewGuid():N}");
        try
        {
            var sheet = new CardSheet
            {
                BackPage = 1,
                FacePage = 2,
                Rows = 1,
                Columns = 1,
                BackRegion = new PixelRegion { X = 0, Y = 0, Width = 100, Height = 100 },
                FaceRegion = new PixelRegion { X = 0, Y = 0, Width = 100, Height = 100 },
            };

            CardSheet.Save(dir, [], new Dictionary<string, IReadOnlyList<CardSheet>>
            {
                ["hash-1"] = [sheet],
            });

            var loaded = CardSheet.Read(Path.Combine(dir, CardSheet.LayoutsFileName));
            Assert.True(loaded.ContainsKey("hash-1"));
            var leftoverTmp = Directory.GetFiles(dir, "*.tmp*", SearchOption.AllDirectories);
            Assert.Empty(leftoverTmp);
        }
        finally
        {
            if (Directory.Exists(dir)) Directory.Delete(dir, recursive: true);
        }
    }
}
