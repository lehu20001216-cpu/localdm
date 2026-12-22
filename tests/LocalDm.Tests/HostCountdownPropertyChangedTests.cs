using System.IO;
using System.Runtime.CompilerServices;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.Tests;

public sealed class HostCountdownPropertyChangedTests : IDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(),
        "localdm-countdown-" + Guid.NewGuid().ToString("N"));

    public HostCountdownPropertyChangedTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try { Directory.Delete(_root, recursive: true); } catch (IOException) { }
    }

    [Fact]
    public async Task Running_ticks_do_not_raise_CountdownSnapshot_PropertyChanged_while_transitions_do()
    {
        using var fixture = await CreateFixtureAsync();
        var host = fixture.Host;
        var now = new DateTimeOffset(2026, 6, 1, 12, 0, 0, TimeSpan.Zero);
        host.CountdownClock = () => now;

        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !host.IsBusy);

        var snapshotChanges = 0;
        var statusChanges = 0;
        host.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(HostViewModel.CountdownSnapshot))
            {
                snapshotChanges++;
            }
            else if (e.PropertyName == nameof(HostViewModel.CountdownStatus))
            {
                statusChanges++;
            }
        };

        // Start -> fires CountdownSnapshot
        Assert.True(host.StartCountdown(1));
        Assert.Equal(1, snapshotChanges);
        Assert.Equal("倒计时 01:00", host.CountdownStatus);

        // Repeated running ticks before expiration -> updates CountdownStatus ONLY, never CountdownSnapshot
        snapshotChanges = 0;
        statusChanges = 0;
        for (var sec = 1; sec <= 5; sec++)
        {
            now = now.AddSeconds(1);
            host.TickCountdown();
        }

        Assert.Equal(0, snapshotChanges);
        Assert.Equal(5, statusChanges);
        Assert.Equal("倒计时 00:55", host.CountdownStatus);

        // Pause -> fires CountdownSnapshot
        Assert.True(host.PauseCountdown());
        Assert.Equal(1, snapshotChanges);

        // Resume -> fires CountdownSnapshot
        snapshotChanges = 0;
        now = now.AddSeconds(10);
        Assert.True(host.ResumeCountdown());
        Assert.Equal(1, snapshotChanges);

        // Running tick after resume -> does NOT fire CountdownSnapshot
        snapshotChanges = 0;
        now = now.AddSeconds(3);
        host.TickCountdown();
        Assert.Equal(0, snapshotChanges);

        // Extend -> fires CountdownSnapshot
        Assert.True(host.ExtendCountdown(1));
        Assert.Equal(1, snapshotChanges);

        // Extend enough to test Reduce -> fires CountdownSnapshot
        Assert.True(host.ExtendCountdown(10));
        snapshotChanges = 0;
        Assert.True(host.ReduceCountdown(5));
        Assert.Equal(1, snapshotChanges);

        // Expire -> fires CountdownSnapshot
        snapshotChanges = 0;
        now = now.AddMinutes(15);
        host.TickCountdown();
        Assert.Equal(1, snapshotChanges);
        Assert.Equal(RoundCountdownStatus.Expired, host.CountdownSnapshot?.Status);
        Assert.Equal("倒计时结束。", host.CountdownStatus);

        // Cancel -> fires CountdownSnapshot and resets to null
        snapshotChanges = 0;
        Assert.True(host.CancelCountdown());
        Assert.Equal(1, snapshotChanges);
        Assert.Null(host.CountdownSnapshot);
    }

    [Fact]
    public async Task StartCountdown_rejects_prepared_and_completed_sessions()
    {
        var basePkg = SyntheticPackage.Create();
        var revealPhase = basePkg.Phases[^1] with
        {
            AllowedActions = [PublicAction.Reveal, PublicAction.Complete],
        };
        var package = basePkg with
        {
            Phases = [basePkg.Phases[0], basePkg.Phases[1], basePkg.Phases[2], basePkg.Phases[3], revealPhase],
        };

        using var fixture = await CreateFixtureAsync(package);
        var host = fixture.Host;

        // Prepared state must reject StartCountdown
        Assert.False(host.StartCountdown(5));
        Assert.Null(host.CountdownSnapshot);

        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ExecuteAsync(GameCommandType.Advance);
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ExecuteAsync(GameCommandType.Advance);
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ExecuteAsync(GameCommandType.Advance);
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ExecuteAsync(GameCommandType.Advance);
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ExecuteAsync(GameCommandType.Reveal);
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ExecuteAsync(GameCommandType.Complete);
        await WaitUntilAsync(() => !host.IsBusy);

        // Completed state must reject StartCountdown
        Assert.Equal(nameof(SessionState.Completed), host.Session.SessionStateText);
        Assert.False(host.StartCountdown(5));
        Assert.Null(host.CountdownSnapshot);
    }

    [Fact]
    public async Task PauseCountdown_on_already_expired_timer_syncs_expired_state_immediately()
    {
        using var fixture = await CreateFixtureAsync();
        var host = fixture.Host;
        var now = new DateTimeOffset(2026, 6, 1, 12, 0, 0, TimeSpan.Zero);
        host.CountdownClock = () => now;

        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !host.IsBusy);

        Assert.True(host.StartCountdown(1));

        var snapshotChanges = 0;
        host.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(HostViewModel.CountdownSnapshot))
            {
                snapshotChanges++;
            }
        };

        // Advance past expiry without waiting for a tick, then attempt to pause
        now = now.AddSeconds(75);
        Assert.False(host.PauseCountdown());
        Assert.Equal(1, snapshotChanges);
        Assert.Equal(RoundCountdownStatus.Expired, host.CountdownSnapshot?.Status);
        Assert.Equal("倒计时结束。", host.CountdownStatus);
        Assert.Equal("倒计时结束。", host.Status);
    }

    [Fact]
    public async Task Revealed_session_pause_and_resume_auto_resumes_countdown()
    {
        var basePkg = SyntheticPackage.Create();
        var revealPhase = basePkg.Phases[^1] with
        {
            AllowedActions = [PublicAction.Reveal, PublicAction.Complete],
        };
        var package = basePkg with
        {
            Phases = [basePkg.Phases[0], basePkg.Phases[1], basePkg.Phases[2], basePkg.Phases[3], revealPhase],
        };

        using var fixture = await CreateFixtureAsync(package);
        var host = fixture.Host;
        var now = new DateTimeOffset(2026, 6, 1, 12, 0, 0, TimeSpan.Zero);
        host.CountdownClock = () => now;

        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !host.IsBusy);
        for (var i = 0; i < 4; i++)
        {
            await host.Session.ExecuteAsync(GameCommandType.Advance);
            await WaitUntilAsync(() => !host.IsBusy);
        }
        await host.Session.ExecuteAsync(GameCommandType.Reveal);
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.Equal(nameof(SessionState.Revealed), host.Session.SessionStateText);

        Assert.True(host.StartCountdown(5));
        Assert.Equal(RoundCountdownStatus.Running, host.CountdownSnapshot?.Status);

        await host.Session.ExecuteAsync(GameCommandType.Pause);
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.Equal(nameof(SessionState.Paused), host.Session.SessionStateText);
        Assert.Equal(RoundCountdownStatus.Paused, host.CountdownSnapshot?.Status);

        now = now.AddSeconds(20);
        await host.Session.ExecuteAsync(GameCommandType.Resume);
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.Equal(nameof(SessionState.Revealed), host.Session.SessionStateText);
        Assert.Equal(RoundCountdownStatus.Running, host.CountdownSnapshot?.Status);
    }

    [Fact]
    public async Task Extending_expired_countdown_while_session_paused_resumes_on_session_resume()
    {
        using var fixture = await CreateFixtureAsync();
        var host = fixture.Host;
        var now = new DateTimeOffset(2026, 6, 1, 12, 0, 0, TimeSpan.Zero);
        host.CountdownClock = () => now;

        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !host.IsBusy);

        Assert.True(host.StartCountdown(1));
        now = now.AddSeconds(70);
        host.TickCountdown();
        Assert.Equal(RoundCountdownStatus.Expired, host.CountdownSnapshot?.Status);

        await host.Session.ExecuteAsync(GameCommandType.Pause);
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.Equal(nameof(SessionState.Paused), host.Session.SessionStateText);

        Assert.True(host.ExtendCountdown(3));
        Assert.Equal(RoundCountdownStatus.Paused, host.CountdownSnapshot?.Status);

        now = now.AddSeconds(15);
        await host.Session.ExecuteAsync(GameCommandType.Resume);
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.Equal(nameof(SessionState.Playing), host.Session.SessionStateText);
        Assert.Equal(RoundCountdownStatus.Running, host.CountdownSnapshot?.Status);
    }

    [Fact]
    public async Task Manually_paused_countdown_stays_paused_across_session_pause_extend_and_resume()
    {
        using var fixture = await CreateFixtureAsync();
        var host = fixture.Host;
        var now = new DateTimeOffset(2026, 6, 1, 12, 0, 0, TimeSpan.Zero);
        host.CountdownClock = () => now;

        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !host.IsBusy);

        Assert.True(host.StartCountdown(5));
        Assert.True(host.PauseCountdown());
        Assert.Equal(RoundCountdownStatus.Paused, host.CountdownSnapshot?.Status);

        await host.Session.ExecuteAsync(GameCommandType.Pause);
        await WaitUntilAsync(() => !host.IsBusy);

        // Extending a manually paused timer during session pause must preserve manual pause
        Assert.True(host.ExtendCountdown(2));
        Assert.Equal(RoundCountdownStatus.Paused, host.CountdownSnapshot?.Status);

        now = now.AddSeconds(10);
        await host.Session.ExecuteAsync(GameCommandType.Resume);
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.Equal(nameof(SessionState.Playing), host.Session.SessionStateText);
        Assert.Equal(RoundCountdownStatus.Paused, host.CountdownSnapshot?.Status);
    }

    private async Task<CountdownFixture> CreateFixtureAsync(ScriptPackage? package = null)
    {
        var dbRoot = Path.Combine(_root, Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dbRoot);
        var store = new SessionStore(Path.Combine(dbRoot, "sessions.db"));
        await store.InitializeAsync(TestContext.Current.CancellationToken);

        var settings = ToolSettings.Default with { ModelId = "test-model", AutoRead = false };
        var gateway = new StubGateway();
        var tts = new StubTts();
        var bus = new NoopBus();
        var director = new HostDirector(gateway, tts, bus);
        var host = new HostViewModel(
            director,
            () => settings,
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts,
            showControlBus: bus);

        await host.LoadPackageAsync(package ?? SyntheticPackage.Create());
        return new CountdownFixture(dbRoot, host, store);
    }

    private static async Task WaitUntilAsync(Func<bool> condition)
    {
        for (var i = 0; i < 150 && !condition(); i++)
        {
            await Task.Delay(20, TestContext.Current.CancellationToken);
        }

        Assert.True(condition(), "等待异步条件超时。");
    }

    private sealed class CountdownFixture(string root, HostViewModel host, SessionStore store) : IDisposable
    {
        public HostViewModel Host { get; } = host;

        public void Dispose()
        {
            Host.Dispose();
            store.Dispose();
            try { Directory.Delete(root, recursive: true); } catch (IOException) { }
        }
    }

    private sealed class NoopBus : IShowControlBus
    {
        public bool TryPublish(ShowControlCue cue) => true;
        public IDisposable Subscribe(Action<ShowControlCue> subscriber) => new Noop();
        private sealed class Noop : IDisposable { public void Dispose() { } }
    }

    private sealed class StubGateway : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["test-model"]);

        public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
            MagpieCompletionRequest request,
            [EnumeratorCancellation] CancellationToken cancellationToken)
        {
            await Task.Yield();
            yield return new MagpieStreamChunk("测试播报文本。");
        }

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult("测试播报文本。");
    }

    private sealed class StubTts : ITtsService
    {
        public bool IsSpeaking => false;
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [new TtsVoice { Name = "测试音色", Culture = "zh-CN" }];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public void Stop() { }
    }
}
