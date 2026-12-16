using System.IO;
using System.Runtime.CompilerServices;

namespace LocalDm.UiTests;

/// <summary>
/// 定位仓库根目录（包含 LocalDm.slnx）。
/// 构建产物可能被 LOCALDM_ARTIFACTS_ROOT 重定向到仓库外，因此优先从编译期源码路径向上查找，
/// 再依次回退到 AppContext.BaseDirectory 与当前工作目录。
/// </summary>
internal static class RepoRootPath
{
    public static string Locate([CallerFilePath] string sourceFile = "")
    {
        if (TryFindFrom(Path.GetDirectoryName(sourceFile)) is { } fromSource)
        {
            return fromSource;
        }

        if (TryFindFrom(AppContext.BaseDirectory) is { } fromBase)
        {
            return fromBase;
        }

        if (TryFindFrom(Directory.GetCurrentDirectory()) is { } fromCwd)
        {
            return fromCwd;
        }

        throw new DirectoryNotFoundException(
            "Cannot locate LocalDm.slnx from compiled test source, AppContext.BaseDirectory, or current working directory.");
    }

    public static string Combine(params string[] segments) =>
        Path.Combine([Locate(), .. segments]);

    private static string? TryFindFrom(string? startDirectory)
    {
        if (string.IsNullOrWhiteSpace(startDirectory))
        {
            return null;
        }

        for (var dir = new DirectoryInfo(startDirectory); dir is not null; dir = dir.Parent)
        {
            if (File.Exists(Path.Combine(dir.FullName, "LocalDm.slnx")))
            {
                return dir.FullName;
            }
        }

        return null;
    }
}
