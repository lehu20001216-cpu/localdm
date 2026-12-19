using System.IO;
using LocalDm.App;
using LocalDm.App.Demo;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using Microsoft.Data.Sqlite;

namespace LocalDm.Tests;

/// <summary>
/// PC 端并发与恢复审计回归测试：
/// 1) RestartPackageAsync 锁定 SessionViewModel.Busy 与 DiscardAsync 排干在途写盘；
/// 2) CompactAsync 锁定 SessionViewModel.Busy 且 AskCoreAsync 期间并发平板发言不互顶；
/// 3) LoadPackageAsync 复用已存在存档时走 SessionRecovery 指纹/文件完整性校验。
/// </summary>
public sealed class PcAuditRegressionTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-pcreg-" + Guid.NewGuid().ToString("N"));

    public PcAuditRegressionTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try
        {
            Directory.Delete(_root, recursive: true);
        }
        catch (IOException)
        {
        }
    }

    [Fact]
    public async Task RestartPackageAsync_locks_session_busy_while_running()
    {
        var store = new SessionStore(Path.Combine(_root, "sessions.db"));
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        using var host = NewHost(new GatedGateway(), new NoopTts(), store, autoRead: false);
        var package = DemoPackage.Create();
        await host.LoadPackageAsync(package);

        var busyTransitions = new List<bool>();
        host.Session.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(SessionViewModel.Busy))
            {
                busyTransitions.Add(host.Session.Busy);
            }
        };

        await host.RestartPackageAsync(package);

        Assert.Contains(true, busyTransitions);
        Assert.False(host.Session.Busy);
    }

    [Fact]
    public async Task PublicMessagePublisher_DiscardAsync_waits_for_in_flight_write()
    {
        var feed = new GatedFeed();
        var publisher = new PublicMessagePublisher(feed);

        publisher.Publish(new PublicMessage
        {
            SessionId = "s1",
            MessageId = "old-1",
            Author = PublicMessageAuthor.Player,
            Text = "旧局消息",
            CreatedAt = DateTimeOffset.UnixEpoch,
            Kind = PublicMessageKind.PlayerSpeech,
        });
        await feed.WriteStarted.Task.WaitAsync(TestContext.Current.CancellationToken);

        var discardTask = publisher.DiscardAsync();
        // 在途写盘尚未返回时，DiscardAsync 不应提前完成（否则紧接着 DeleteSessionAsync 后旧消息会落盘）
        await Task.Delay(50, TestContext.Current.CancellationToken);
        Assert.False(discardTask.IsCompleted);

        feed.ReleaseWrite.SetResult();
        await discardTask.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);
        Assert.Equal(0, publisher.PendingCount);
    }

    [Fact]
    public async Task CompactAsync_locks_session_busy_and_blocks_concurrent_tablet_speech()
    {
        var store = new SessionStore(Path.Combine(_root, "sessions.db"));
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var gateway = new GatedGateway();
        // 设极小的上下文窗口以触发自动整理
        var settings = ToolSettings.Default with
        {
            ModelId = "test-model",
            AutoRead = false,
            ContextWindowTokens = 300,
            TabletMentionOnly = false,
        };
        using var host = new HostViewModel(
            new HostDirector(gateway, new NoopTts()),
            () => settings,
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            new NoopTts());

        var package = DemoPackage.Create();
        await host.LoadPackageAsync(package);

        // 先填充几轮对话，使下一次发言触发 AutoCompact
        for (var i = 0; i < 4; i++)
        {
            host.InputText = new string('甲', 120) + i;
            await host.SendAsync();
        }

        // 下一轮开启闸门，卡住自动整理请求
        var compactionGate = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        gateway.GateNext = compactionGate;
        var firstAck = host.SubmitTabletSpeech("玩家A", new string('乙', 120));
        Assert.Equal(TabletSpeechOutcome.Accepted, firstAck.Outcome);

        await gateway.NextStarted.Task.WaitAsync(TestContext.Current.CancellationToken);

        // 整理上下文期间：流程按钮必须锁定（Session.Busy == true），且 Host.IsBusy == true
        Assert.True(host.Session.Busy);
        Assert.False(host.Session.CanStart);
        Assert.True(host.IsBusy);

        // 第二台平板此时发言必须被拒为 Busy，不能顶掉第一台平板的 _generation
        var secondAck = host.SubmitTabletSpeech("玩家B", "插队发言");
        Assert.Equal(TabletSpeechOutcome.Busy, secondAck.Outcome);

        compactionGate.SetResult("整理后的备忘。");
        await firstAck.Completion.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);

        Assert.False(host.Session.Busy);
        Assert.False(host.IsBusy);
    }

    [Fact]
    public async Task LoadPackageAsync_discards_stale_session_and_starts_fresh_when_package_or_source_changed()
    {
        var sourcePath = Path.Combine(_root, "source.pdf");
        await File.WriteAllTextAsync(sourcePath, "原始内容", TestContext.Current.CancellationToken);
        var hash = ManifestFingerprint.ComputeSha256(sourcePath);

        var file = new SourceFile
        {
            FileId = "src",
            PrivatePath = sourcePath,
            ContentHash = hash,
            PageCount = 1,
            Origin = SourceOrder.PageOrder,
            ToolIdentity = "mineru 4.0.1",
            ParseState = FileParseState.Complete,
        };
        var basePkg = DemoPackage.Create();
        var package = basePkg with
        {
            PackageId = "pkg-recovery-test",
            SourceFiles = [file],
            ManifestHash = ManifestFingerprint.Compute([file]),
        };

        var store = new SessionStore(Path.Combine(_root, "sessions.db"));
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var session = new Session
        {
            SessionId = SessionIds.For(package),
            PackageId = package.PackageId,
            PackageVersion = package.Version,
            ManifestHash = package.ManifestHash,
            State = SessionState.Playing,
            CurrentPhaseId = package.Phases[0].PhaseId,
            Revision = 1,
            ReleasedMaterialIds = [],
        };
        await store.SaveSessionAsync(session, TestContext.Current.CancellationToken);

        // 篡改源文件（或重导包后 ManifestHash 变化）
        await File.WriteAllTextAsync(sourcePath, "被改动的内容", TestContext.Current.CancellationToken);

        using var host = NewHost(new GatedGateway(), new NoopTts(), store, autoRead: false);
        await host.LoadPackageAsync(package);

        // 用户 11-21 定：剧本改动或重建后旧局作废，直接开新局，不报错、不提示旧存档
        Assert.Same(package, host.Session.Package);
        var fresh = await store.LoadSessionAsync(SessionIds.For(package), TestContext.Current.CancellationToken);
        Assert.NotNull(fresh);
        Assert.Equal(SessionState.Prepared, fresh!.State);
        Assert.Equal(0, fresh.Revision);

        // 重导包（ManifestHash 改变）同样开新局
        var reimported = package with { ManifestHash = new string('e', 64) };
        await host.LoadPackageAsync(reimported);

        Assert.Same(reimported, host.Session.Package);
    }

    private static HostViewModel NewHost(
        IMagpieGateway gateway,
        ITtsService tts,
        ISessionStore store,
        bool autoRead)
    {
        var settings = ToolSettings.Default with { ModelId = "test-model", AutoRead = autoRead };
        return new HostViewModel(
            new HostDirector(gateway, tts),
            () => settings,
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts);
    }

    private sealed class GatedGateway : IMagpieGateway
    {
        public TaskCompletionSource<string>? GateNext { get; set; }
        public TaskCompletionSource NextStarted { get; private set; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["test-model"]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult("主持回复");

        public async Task<MagpieCompletion> CompleteWithUsageAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            if (GateNext is { } gate)
            {
                GateNext = null;
                NextStarted.TrySetResult();
                var text = await gate.Task;
                return new MagpieCompletion(text, null);
            }

            return new MagpieCompletion("普通回复", null);
        }
    }

    private sealed class NoopTts : ITtsService
    {
        public bool IsSpeaking => false;
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [new TtsVoice { Name = "测试音色", Culture = "zh-CN" }];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public void Stop() { }
    }

    private sealed class GatedFeed : IPublicMessageFeed
    {
        public TaskCompletionSource WriteStarted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource ReleaseWrite { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public async Task<PublicMessage> AppendPublicMessageAsync(PublicMessage message, CancellationToken cancellationToken)
        {
            WriteStarted.TrySetResult();
            await ReleaseWrite.Task;
            return message with { Sequence = 1 };
        }

        public Task<IReadOnlyList<PublicMessage>> ReadPublicMessagesAsync(string sessionId, long after, int limit, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<PublicMessage>>([]);
    }
}
