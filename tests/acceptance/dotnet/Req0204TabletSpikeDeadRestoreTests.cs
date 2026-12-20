using System.Reflection;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;
using Xunit;

namespace LocalDm.Acceptance.Tests;

// REQ-0204（Stitch S3-13）：删除无外部调用的废弃恢复方法 RestoreReadingProgressAsync，
// 同时保留仍在被 TabletSharedBoardService 调用的 CanReadCard。
public sealed class Req0204TabletSpikeDeadRestoreTests
{
    [Fact]
    public void REQ0204_RestoreReadingProgressAsync_IsRemoved()
    {
        var flags = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Static;
        var method = typeof(TabletSpikeState).GetMethod("RestoreReadingProgressAsync", flags);
        Assert.Null(method);
    }

    [Fact]
    public void REQ0204_CanReadCard_IsPreserved()
    {
        var method = typeof(TabletSpikeState).GetMethod("CanReadCard", BindingFlags.Public | BindingFlags.Instance);
        Assert.NotNull(method);
    }
}
