using System.IO;
using System.Text.RegularExpressions;

namespace LocalDm.Tests;

/// <summary>
/// 跨平台源码回归守卫：防止 PcWebViewWindow / PcDevWebSocketBridge 重新引入 500ms 常驻轮询定时器，
/// 或在 PcShellCommandRouter.Snapshot 中重新引入按秒跳变的时钟字段破坏字节级去重。
/// </summary>
public sealed class PcSnapshotSyncGuardTests
{
    [Fact]
    public void PcWebViewWindow_and_DevBridge_have_no_500ms_polling_timer()
    {
        var root = FixturePath.RepositoryRoot();
        var windowSource = File.ReadAllText(Path.Combine(root, "src", "LocalDm.App", "PcUi", "PcWebViewWindow.cs"));
        var bridgeSource = File.ReadAllText(Path.Combine(root, "src", "LocalDm.App", "PcUi", "PcDevWebSocketBridge.cs"));

        Assert.DoesNotContain("DispatcherTimer", windowSource, StringComparison.Ordinal);
        Assert.DoesNotContain("FromMilliseconds(500)", windowSource, StringComparison.Ordinal);
        Assert.DoesNotContain("DispatcherTimer", bridgeSource, StringComparison.Ordinal);
        Assert.DoesNotContain("FromMilliseconds(500)", bridgeSource, StringComparison.Ordinal);
    }

    [Fact]
    public void PcShellCommandRouter_Snapshot_does_not_mutate_clock_fields_with_UtcNow()
    {
        var root = FixturePath.RepositoryRoot();
        var routerSource = File.ReadAllText(Path.Combine(root, "src", "LocalDm.App", "PcUi", "PcShellCommandRouter.cs"));

        var match = Regex.Match(
            routerSource,
            @"public PcShellSnapshot Snapshot\(\)(?<body>.*?)\n    public PcHostFlowState FlowSnapshot\(\)",
            RegexOptions.Singleline);
        Assert.True(match.Success, "Could not locate PcShellCommandRouter.Snapshot method body.");

        var snapshotBody = match.Groups["body"].Value;
        Assert.DoesNotContain("DateTimeOffset.UtcNow", snapshotBody, StringComparison.Ordinal);
        Assert.DoesNotContain("host.PhaseElapsedSeconds", snapshotBody, StringComparison.Ordinal);
        Assert.DoesNotContain("MineruPageExtractor.IsMineruExecutableAvailable", snapshotBody, StringComparison.Ordinal);
        Assert.DoesNotContain("ExperiencePack.Presets.Select", snapshotBody, StringComparison.Ordinal);
    }

    [Fact]
    public void PcDevWebSocketBridge_sends_command_reply_before_publishing_snapshots()
    {
        var root = FixturePath.RepositoryRoot();
        var bridgeSource = File.ReadAllText(Path.Combine(root, "src", "LocalDm.App", "PcUi", "PcDevWebSocketBridge.cs"));

        var sendIndex = bridgeSource.IndexOf("await SendTextAsync(client, msg, ct);", StringComparison.Ordinal);
        var publishAfterReplyIndex = bridgeSource.IndexOf("PublishSnapshots(force: true)", StringComparison.Ordinal);

        Assert.True(sendIndex >= 0, "Could not locate outgoing message send loop in PcDevWebSocketBridge.");
        Assert.True(publishAfterReplyIndex >= 0, "Could not locate PublishSnapshots(force: true) in PcDevWebSocketBridge.");
        Assert.True(
            publishAfterReplyIndex > sendIndex,
            "PcDevWebSocketBridge must send RPC reply (and context-rotated) before calling PublishSnapshots(force: true), otherwise clients reject the in-flight command with context-changed.");
    }
}
