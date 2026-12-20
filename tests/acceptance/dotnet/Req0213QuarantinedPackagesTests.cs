using System.IO;
using System.Text.RegularExpressions;
using Xunit;

namespace LocalDm.Acceptance.Tests;

// REQ-0213（Stitch S1-10 后端部分）：
// PcLibraryEndpoint 必须在书架响应中透出 quarantinedCount 或 quarantinedPackages，
// 且值来自真实的隔离扫描/统计结果（不能是未使用的空壳变量）。
public sealed class Req0213QuarantinedPackagesTests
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
    public void REQ0213_PcLibraryEndpoint_ExposesAndPopulatesQuarantinedField()
    {
        var path = Path.Combine(FindRepoRoot(), "src", "LocalDm.App", "PcUi", "PcLibraryEndpoint.cs");
        var code = StripCSharpComments(File.ReadAllText(path));

        // 必须在响应 DTO/匿名对象属性初始化中真正赋值（quarantinedCount = ... 或 QuarantinedPackages = ...）
        var populatesField = Regex.IsMatch(
            code,
            @"\b[Qq]uarantined(?:Count|Packages)\s*(?:=|:)\s*(?!0\b|Array\.Empty|new\s+\[\s*\])");
        Assert.True(
            populatesField,
            "PcLibraryEndpoint.cs 尚未在书架响应中透出并填充真实的 quarantinedCount / quarantinedPackages 字段。");
    }
}
