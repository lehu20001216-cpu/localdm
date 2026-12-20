using System.IO;
using System.Reflection;
using System.Text.RegularExpressions;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;
using Xunit;

namespace LocalDm.Acceptance.Tests;

// REQ-0203（Stitch S3-10）：TabletSpikeState 的 ResetAllAndRaiseChangedAsync 与 ResetForReplayKeepingSeatsAsync
// 重复了同一套加锁、排空提交与状态清理协议，应抽成单一私有核心方法并保留两者既有行为差异。
public sealed class Req0203TabletSpikeResetTests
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

    private static string ExtractMethodBody(string source, string methodName)
    {
        var m = Regex.Match(source, $@"public\s+(?:async\s+)?Task\s+{Regex.Escape(methodName)}\s*\([^)]*\)");
        Assert.True(m.Success, $"未找到方法：{methodName}");
        var afterSig = m.Index + m.Length;
        while (afterSig < source.Length && char.IsWhiteSpace(source[afterSig])) afterSig++;
        if (afterSig + 1 < source.Length && source[afterSig] == '=' && source[afterSig + 1] == '>')
        {
            var semi = source.IndexOf(';', afterSig);
            Assert.True(semi > afterSig, $"表达式体方法缺少分号：{methodName}");
            return source.Substring(afterSig, semi - afterSig + 1);
        }
        var openBrace = source.IndexOf('{', afterSig);
        Assert.True(openBrace >= 0, $"未找到方法体：{methodName}");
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
        throw new InvalidOperationException($"方法体括号未闭合：{methodName}");
    }

    [Fact]
    public void REQ0203_ResetMethods_ShareSingleLockAndDrainProtocol()
    {
        var path = Path.Combine(FindRepoRoot(), "src", "LocalDm.Tablet", "TabletSpikeState.cs");
        var code = StripCSharpComments(File.ReadAllText(path));

        var resetPendingInc = Regex.Matches(code, @"_resetPendingCount\s*\+\+").Count;
        Assert.True(
            resetPendingInc == 1,
            $"期望 _resetPendingCount++ 仅出现在共享核心方法中（1 次），实际 {resetPendingInc} 次");

        var waitCommitsCalls = Regex.Matches(code, @"\bawait\s+WaitForActiveCommitsAsync\s*\(").Count;
        Assert.True(
            waitCommitsCalls == 1,
            $"期望 await WaitForActiveCommitsAsync(...) 仅出现在共享核心方法中（1 次），实际 {waitCommitsCalls} 次");

        var allBody = ExtractMethodBody(code, "ResetAllAndRaiseChangedAsync");
        var replayBody = ExtractMethodBody(code, "ResetForReplayKeepingSeatsAsync");
        Assert.DoesNotContain("_resetPendingCount++", allBody, StringComparison.Ordinal);
        Assert.DoesNotContain("_resetPendingCount++", replayBody, StringComparison.Ordinal);
        Assert.DoesNotContain("WaitForActiveCommitsAsync(", allBody, StringComparison.Ordinal);
        Assert.DoesNotContain("WaitForActiveCommitsAsync(", replayBody, StringComparison.Ordinal);
    }

    [Fact]
    public async Task REQ0203_ResetAllAndReplayKeepingSeats_PreserveExpectedSeatBehavior()
    {
        var content = new MinimalResetContent();
        var state = new TabletSpikeState(content);
        Assert.True(state.AuthenticateDevice("dev-1", null));
        Assert.True(state.TryClaim("dev-1", "r1"));
        Assert.True(state.SetSessionStarted("s-reset", true, "s-reset"));
        Assert.True(state.OpenPage("dev-1", 1));
        Assert.True(state.SetCardGrant("c1", "r1", true));

        var gen1 = state.ContentGeneration;
        await state.ResetForReplayKeepingSeatsAsync();
        Assert.Single(state.ClaimedRoles);
        Assert.Equal(0, state.GetRestartSummary().UnsealedPagesCount);
        Assert.True(state.ContentGeneration > gen1);

        var gen2 = state.ContentGeneration;
        await state.ResetAllAndRaiseChangedAsync();
        Assert.Empty(state.ClaimedRoles);
        Assert.Equal(0, state.GetRestartSummary().UnsealedPagesCount);
        Assert.True(state.ContentGeneration > gen2);
    }

    private sealed class MinimalResetContent : ITabletContent
    {
        public string StoryTitle => "REQ0203 合成剧本";
        public string? StoryId => "req0203-story";
        public string? GameId => "req0203-game";
        public string? PublicSynopsis => "简介";
        public IReadOnlyList<TabletRole> Roles { get; } =
        [
            new TabletRole("r1", "角色一"),
        ];
        public IReadOnlyList<TabletCatalogItem> Cards { get; } =
        [
            new TabletCatalogItem
            {
                CardId = "c1",
                DisplayName = "线索一",
                Label = "线索一",
                GroupName = "分组",
                SourceOrder = 1,
                IsAvailable = true,
            },
        ];
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = new Dictionary<string, RoleBookText>
        {
            ["r1"] = new RoleBookText
            {
                RoleId = "r1",
                Chapters = [],
                SourcePageAssetIds = ["p1", "p2"],
            },
        };
        public bool RequiresCardGrant(string cardId) => cardId == "c1";
        public string? GetCardRecipientRoleId(string cardId) => null;
        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        {
            bytes = [];
            contentType = "image/png";
            failure = TabletQueryFailure.NotFound;
            return false;
        }
        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        {
            bytes = [];
            contentType = "image/png";
            return false;
        }
        public byte[]? GetSeatImage(string assetId) => null;
        public byte[]? GetPublicIntroImage(string assetId) => null;
    }
}
