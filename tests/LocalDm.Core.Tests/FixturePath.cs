using System.IO;
using System.Runtime.CompilerServices;

namespace LocalDm.Tests;

/// <summary>定位仓库内 fixtures 目录（测试与构建输出目录不同）。</summary>
public static class FixturePath
{
    // Build output can live outside this checkout; resolve the source that was compiled.
    public static string RepositoryRoot([CallerFilePath] string sourceFile = "")
    {
        for (var dir = new FileInfo(sourceFile).Directory; dir is not null; dir = dir.Parent)
        {
            if (File.Exists(Path.Combine(dir.FullName, "LocalDm.slnx"))) return dir.FullName;
        }

        throw new DirectoryNotFoundException("Cannot locate LocalDm.slnx from the compiled test source.");
    }

    public static string Locate()
    {
        var path = Path.Combine(RepositoryRoot(), "fixtures", "synthetic");
        return Directory.Exists(path) ? path : throw new DirectoryNotFoundException(path);
    }
}
