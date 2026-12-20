using System.IO;
using LocalDm.Tablet;
using Xunit;

namespace LocalDm.Acceptance.Tests;

// REQ-0205（Stitch S3-14）：删除零引用的旧辅助类 TabletNotReadyText.cs。
public sealed class Req0205DeadTabletNotReadyTextTests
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

    [Fact]
    public void REQ0205_TabletNotReadyText_TypeAndFileAreRemoved()
    {
        var type = typeof(TabletSpikeState).Assembly.GetType("LocalDm.Tablet.TabletNotReadyText");
        Assert.Null(type);

        var filePath = Path.Combine(FindRepoRoot(), "src", "LocalDm.Tablet", "TabletNotReadyText.cs");
        Assert.False(File.Exists(filePath), $"旧文件仍存在：{filePath}");
    }
}
