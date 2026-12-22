using System.IO;
using System.Runtime.CompilerServices;
using LocalDm.App.PcUi;
using LocalDm.Infrastructure.Import;

namespace LocalDm.Tests;

public sealed class AtomicFileReplaceTests
{
    [Fact]
    public async Task WriteAllText_WaitsForAReaderInsteadOfFailingTheWholeSave()
    {
        var path = Path.Combine(Path.GetTempPath(), "localdm-atomic-" + Guid.NewGuid().ToString("N") + ".json");
        File.WriteAllText(path, "旧");
        try
        {
            var reader = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
            var release = Task.Delay(200, TestContext.Current.CancellationToken).ContinueWith(_ => reader.Dispose(), TaskScheduler.Default);

            AtomicFile.WriteAllText(path, "新");

            await release;
            Assert.Equal("新", File.ReadAllText(path));
        }
        finally
        {
            File.Delete(path);
        }
    }

    [Theory]
    [InlineData("ImportItems")]
    [InlineData("ProgressText")]
    [InlineData("ExtractedPageCount")]
    [InlineData("CurrentExtractPageLabel")]
    public void ExtractionProgress_IsCoalescedNotPushedPageByPage(string property)
    {
        using var coalescer = new PcSnapshotCoalescer(
            () => (PcShellSnapshot)RuntimeHelpers.GetUninitializedObject(typeof(PcShellSnapshot)),
            () => Guid.Empty, () => true, _ => { }, action => action(), TimeSpan.FromMinutes(1), offloadSerialization: false);
        for (var page = 0; page < 100; page++) coalescer.NotifyChange(property);

        Assert.Equal(0, coalescer.ImmediateCount);
        Assert.Equal(99, coalescer.CoalescedCount);
    }
}
