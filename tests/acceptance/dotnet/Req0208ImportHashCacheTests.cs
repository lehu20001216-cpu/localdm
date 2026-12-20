using System.IO;
using System.Text.RegularExpressions;
using Xunit;

namespace LocalDm.Acceptance.Tests;

// REQ-0208（Stitch S4-22）：剧本导入在单次批次内不应重复计算同一源文件的 SHA-256 哈希，
// 需引入按文件路径索引的哈希缓存并在提取与清单构建间复用。
public sealed class Req0208ImportHashCacheTests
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

    private static string ExtractMethodBody(string source, string marker)
    {
        var start = source.IndexOf(marker, StringComparison.Ordinal);
        Assert.True(start >= 0, $"未找到方法：{marker}");
        var openBrace = source.IndexOf('{', start);
        Assert.True(openBrace >= 0, $"未找到方法体：{marker}");
        var depth = 0;
        for (var i = openBrace; i < source.Length; i++)
        {
            if (source[i] == '{') depth++;
            else if (source[i] == '}')
            {
                depth--;
                if (depth == 0) return source.Substring(openBrace, i - openBrace + 1);
            }
        }
        throw new InvalidOperationException($"方法体括号未闭合：{marker}");
    }

    [Fact]
    public void REQ0208_ScriptImportExtract_UsesHashCacheInManifestHashFor()
    {
        var path = Path.Combine(FindRepoRoot(), "src", "LocalDm.Infrastructure", "Import", "ScriptImportService.Extract.cs");
        var code = StripCSharpComments(File.ReadAllText(path));

        var sigIdx = code.IndexOf("private static string ManifestHashFor(", StringComparison.Ordinal);
        Assert.True(sigIdx >= 0, "未找到 ManifestHashFor");
        var sigEnd = code.IndexOf('{', sigIdx);
        var signatureAndBody = code.Substring(sigIdx, Math.Min(sigEnd - sigIdx, 250))
            + ExtractMethodBody(code, "private static string ManifestHashFor(");

        // 不写死变量名：只要接收或使用按路径索引的字典/缓存结构即可（Dictionary/IDictionary/ConcurrentDictionary/GetOrAdd/TryGetValue）
        var usesMap = Regex.IsMatch(
            signatureAndBody,
            @"(?:I?Dictionary|ConcurrentDictionary)<string,\s*string>|\.(?:TryGetValue|GetOrAdd)\s*\(");
        Assert.True(usesMap, "ManifestHashFor 未接入按路径索引的哈希缓存查找/复用逻辑。");
    }

    [Fact]
    public void REQ0208_ImportInventoryBuilder_UsesSharedHashCache()
    {
        var path = Path.Combine(FindRepoRoot(), "src", "LocalDm.Infrastructure", "Import", "ImportInventoryBuilder.cs");
        var code = StripCSharpComments(File.ReadAllText(path));

        var acceptsOrUsesCache = Regex.IsMatch(
            code,
            @"(?:I?Dictionary|ConcurrentDictionary)<string,\s*string>\s*\??\s*\w*(?:hash|sha|cache|digest)\w*",
            RegexOptions.IgnoreCase);
        Assert.True(acceptsOrUsesCache, "ImportInventoryBuilder 未接入共享的文件 SHA-256 哈希缓存参数/字典。");
    }
}
