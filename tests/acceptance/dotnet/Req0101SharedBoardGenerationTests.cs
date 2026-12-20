using System.IO;
using System.Reflection;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;
using Xunit;

namespace LocalDm.Acceptance.Tests;

// REQ-0101（Stitch S2-01）：共享黑板内容代际随对局持久化进数据库。
// 重开一局时清空共享黑板（代际递增且新局读不到旧画作）；
// 重启程序（新建 TabletSpikeState 实例指向同一数据库）时恢复当前局代际，不丢当前局画作。
public sealed class Req0101SharedBoardGenerationTests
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

    private static TabletSpikeState? TryConstructWithStore(ITabletContent content, SessionStore store)
    {
        // 寻找接收 (ITabletContent, <store 兼容类型>, ...) 的构造函数，把所有与 store 兼容的参数全部绑定为 store，
        // 避免 IReadingProgressStore 先匹配导致末尾新增的 ISharedBoardStore/IContentGenerationStore 被填入 null。
        ConstructorInfo? bestCtor = null;
        object?[]? bestArgs = null;
        var bestBoundCount = 0;

        foreach (var ctor in typeof(TabletSpikeState).GetConstructors(BindingFlags.Public | BindingFlags.Instance))
        {
            var ps = ctor.GetParameters();
            if (ps.Length < 2 || !ps[0].ParameterType.IsAssignableFrom(typeof(ITabletContent))) continue;
            var args = new object?[ps.Length];
            args[0] = content;
            var boundCount = 0;
            var ok = true;
            for (var i = 1; i < ps.Length; i++)
            {
                if (ps[i].ParameterType.IsInstanceOfType(store))
                {
                    args[i] = store;
                    boundCount++;
                }
                else if (ps[i].HasDefaultValue)
                {
                    args[i] = ps[i].DefaultValue;
                }
                else
                {
                    ok = false;
                    break;
                }
            }
            if (ok && boundCount > bestBoundCount)
            {
                bestCtor = ctor;
                bestArgs = args;
                bestBoundCount = boundCount;
            }
        }
        return bestCtor is not null ? (TabletSpikeState)bestCtor.Invoke(bestArgs) : null;
    }

    [Fact]
    public void REQ0101_ContentGeneration_MustBeBackedByDatabasePersistence()
    {
        var root = FindRepoRoot();
        var stateSource = File.ReadAllText(Path.Combine(root, "src", "LocalDm.Tablet", "TabletSpikeState.cs"));

        var hasGenerationPersistenceStore =
            stateSource.Contains("IContentGenerationStore", StringComparison.Ordinal)
            || stateSource.Contains("ISharedBoardStore", StringComparison.Ordinal)
            || stateSource.Contains("LoadContentGeneration", StringComparison.Ordinal)
            || stateSource.Contains("SaveContentGeneration", StringComparison.Ordinal)
            || stateSource.Contains("ReadContentGeneration", StringComparison.Ordinal)
            || stateSource.Contains("WriteContentGeneration", StringComparison.Ordinal)
            || stateSource.Contains("PersistContentGeneration", StringComparison.Ordinal)
            || stateSource.Contains("content_generation", StringComparison.OrdinalIgnoreCase);

        Assert.True(
            hasGenerationPersistenceStore,
            "TabletSpikeState.cs 尚未接入内容代际数据库持久化，程序重启后 ContentGeneration 会归零并丢失当前局共享黑板。");
    }

    [Fact]
    public async Task REQ0101_RestartingStateInstance_PreservesGenerationAfterNewGameReset()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = Path.Combine(Path.GetTempPath(), $"localdm-req0101-{Guid.NewGuid():N}.db");
        try
        {
            using var store = new SessionStore(dbPath);
            await store.InitializeAsync(ct);

            var content = new SpikeTabletContent(new TabletSpikeData
            {
                Roles = [new TabletRole("role-a", "甲")],
                Cards = [],
                AssetRoot = Path.GetTempPath(),
                StoryTitle = "代际持久化合成测试",
                RoleBooks = new Dictionary<string, RoleBookText> { ["role-a"] = new() { RoleId = "role-a", Chapters = [] } },
            });

            var state1 = TryConstructWithStore(content, store);
            Assert.True(
                state1 is not null,
                "TabletSpikeState 尚未提供接收 SessionStore 或其持久化接口的构造函数，无法跨重启恢复内容代际。");

            state1!.SyncSession("session-req0101");
            await state1.ResetAllAndRaiseChangedAsync();
            var genAfterReset = state1.ContentGeneration;
            Assert.True(genAfterReset > 0, "重开一局后内容代际必须递增以清空旧共享黑板。");

            var state2 = TryConstructWithStore(content, store)!;
            state2.SyncSession("session-req0101");
            Assert.Equal(genAfterReset, state2.ContentGeneration);
        }
        finally
        {
            foreach (var candidate in new[] { dbPath, dbPath + "-wal", dbPath + "-shm" })
            {
                try { if (File.Exists(candidate)) File.Delete(candidate); } catch { }
            }
        }
    }
}
