using System.Collections.Concurrent;
using System.IO;
using System.Runtime.CompilerServices;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Storage;
using Microsoft.Data.Sqlite;

namespace LocalDm.Tests;

public sealed class HostConsoleFiveFixesTests : IDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(),
        "localdm-fivefixes-" + Guid.NewGuid().ToString("N"));

    public HostConsoleFiveFixesTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        SqliteConnection.ClearAllPools();
        try { Directory.Delete(_root, recursive: true); } catch (IOException) { }
    }

    // ── 改动 1：本幕音频播放按钮、状态与切换 ──────────────────────

    [Fact]
    public async Task PhaseAudio_visibility_depends_on_public_spoiler_cue_and_works_in_completed_state()
    {
        var basePkg = SyntheticPackage.Create();
        var readWithPrivate = basePkg.Phases[0] with
        {
            AudioCues = [new PhaseAudioCue("priv-1", "spoiler", "audio/priv.mp3", "私发", TargetRoleId: basePkg.Roles[0].RoleId)],
        };
        var revealWithPublic = basePkg.Phases[^1] with
        {
            AllowedActions = [PublicAction.Reveal, PublicAction.Complete],
            AudioCues = [new PhaseAudioCue("pub-1", "spoiler", "audio/pub.mp3", "结局录音")],
        };
        var package = basePkg with
        {
            Phases = [readWithPrivate, basePkg.Phases[1], basePkg.Phases[2], basePkg.Phases[3], revealWithPublic],
        };

        using var fixture = await CreateFixtureAsync(package);
        var host = fixture.Host;

        // Prepared 状态不出按钮；只有私有 spoiler 音频也不出按钮
        Assert.False(host.HasPhaseAudioCue);

        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.False(host.HasPhaseAudioCue);
        Assert.False(host.TogglePhaseAudio());
        Assert.Empty(fixture.Tts.PlayedCues);

        // 推进到最后揭秘幕（含公放 spoiler 音频）
        await host.Session.ExecuteAsync(GameCommandType.Advance); // search
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ReleaseMaterialAsync("M1");
        await host.Session.ReleaseMaterialAsync("M2");
        await host.Session.ExecuteAsync(GameCommandType.Advance); // discuss
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ExecuteAsync(GameCommandType.Advance); // vote
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ExecuteAsync(GameCommandType.SubmitVoteSummary, votes: new VoteSummary { Counts = [new VoteCount { Option = "role-1", Count = package.PlayerCount }] });
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ExecuteAsync(GameCommandType.Advance); // reveal
        await WaitUntilAsync(() => !host.IsBusy);

        Assert.True(host.HasPhaseAudioCue);

        // 暂停态可用
        await host.Session.ExecuteAsync(GameCommandType.Pause);
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.True(host.HasPhaseAudioCue);

        // 恢复后进入揭秘态和完结态仍可用
        await host.Session.ExecuteAsync(GameCommandType.Resume);
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ExecuteAsync(GameCommandType.Reveal);
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.True(host.HasPhaseAudioCue);

        await host.Session.ExecuteAsync(GameCommandType.Complete);
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.Equal(nameof(SessionState.Completed), host.Session.SessionStateText);
        Assert.True(host.HasPhaseAudioCue);
    }

    [Fact]
    public async Task PhaseAudio_toggle_stop_phase_change_natural_complete_and_cycling()
    {
        var basePkg = SyntheticPackage.Create();
        var readWithTwo = basePkg.Phases[0] with
        {
            AudioCues =
            [
                new PhaseAudioCue("cue-1", "spoiler", "audio/one.mp3", "第一段"),
                new PhaseAudioCue("cue-2", "spoiler", "audio/two.mp3", "第二段"),
            ],
        };
        var package = basePkg with { Phases = [readWithTwo, .. basePkg.Phases.Skip(1)] };

        using var fixture = await CreateFixtureAsync(package);
        var host = fixture.Host;

        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !host.IsBusy);

        // 第 1 次点击开始播放第一段
        Assert.True(host.TogglePhaseAudio());
        Assert.True(host.IsPhaseAudioPlaying);
        await WaitUntilAsync(() => fixture.Tts.PlayedCues.Count == 1);
        Assert.Equal("cue-1", fixture.Tts.PlayedCues[0].CueId);
        // 文件名与 CueId 不得进 Status
        Assert.DoesNotContain("cue-1", host.Status, StringComparison.Ordinal);
        Assert.DoesNotContain("one.mp3", host.Status, StringComparison.Ordinal);

        // 再次点击停止
        Assert.True(host.TogglePhaseAudio());
        Assert.False(host.IsPhaseAudioPlaying);
        Assert.True(fixture.Tts.WasLastCancelled);

        // 再次点击轮播第二段，并测试自然播完复位
        Assert.True(host.TogglePhaseAudio());
        Assert.True(host.IsPhaseAudioPlaying);
        await WaitUntilAsync(() => fixture.Tts.PlayedCues.Count == 2);
        Assert.Equal("cue-2", fixture.Tts.PlayedCues[1].CueId);

        fixture.Tts.CompleteCurrentCue();
        await WaitUntilAsync(() => !host.IsPhaseAudioPlaying);

        // 播放中换环节会立刻停掉音频
        Assert.True(host.TogglePhaseAudio());
        Assert.True(host.IsPhaseAudioPlaying);
        await host.Session.ExecuteAsync(GameCommandType.Advance);
        await WaitUntilAsync(() => !host.IsPhaseAudioPlaying && !host.IsBusy);
        Assert.True(fixture.Tts.WasLastCancelled);
    }

    [Fact]
    public async Task PhaseAudio_missing_file_reports_status_and_ai_speaking_is_stopped_first()
    {
        var basePkg = SyntheticPackage.Create();
        var readWithMiss = basePkg.Phases[0] with
        {
            AudioCues = [new PhaseAudioCue("cue-miss", "spoiler", "audio/missing.mp3", "缺失")],
        };
        var package = basePkg with { Phases = [readWithMiss, .. basePkg.Phases.Skip(1)] };

        using var fixture = await CreateFixtureAsync(package, autoRead: true);
        var host = fixture.Host;

        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !host.IsBusy);

        fixture.Tts.IsSpeaking = true;
        fixture.Tts.MissingNextCue = true;

        Assert.True(host.TogglePhaseAudio());
        await WaitUntilAsync(() => !host.IsPhaseAudioPlaying && host.Status == "本幕音频没有找到。");
        Assert.True(fixture.Tts.StopCalled);
        Assert.False(host.IsPhaseAudioPlaying);
    }

    [Fact]
    public async Task PlaySpoilerCue_proposal_shares_phase_audio_playback_state()
    {
        var basePkg = SyntheticPackage.Create();
        var readWithCue = basePkg.Phases[0] with
        {
            AudioCues = [new PhaseAudioCue("act1-audio", "spoiler", "audio/act1.mp3", "现场录音")],
        };
        var package = basePkg with { Phases = [readWithCue, .. basePkg.Phases.Skip(1)] };

        using var fixture = await CreateFixtureAsync(package);
        var host = fixture.Host;
        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !host.IsBusy);

        fixture.Gateway.NextReply = "可以放给玩家听。\n〔提议：播音频|id=act1-audio〕";
        host.InputText = "放录音";
        await host.SendAsync();
        await WaitUntilAsync(() => !host.IsBusy);

        Assert.True(host.HasPendingCorrection);
        host.ConfirmCorrectionCommand.Execute(null);
        await WaitUntilAsync(() => fixture.Tts.PlayedCues.Count == 1);
        Assert.True(host.IsPhaseAudioPlaying);

        Assert.True(host.TogglePhaseAudio());
        Assert.False(host.IsPhaseAudioPlaying);
    }

    // ── 改动 2：进入复盘不再重念真相 ──────────────────────────────

    [Fact]
    public async Task Reveal_speaks_truth_blocks_but_Complete_does_not_speak_or_call_model()
    {
        var basePkg = SyntheticPackage.Create();
        var revealPhase = basePkg.Phases[^1] with
        {
            AllowedActions = [PublicAction.Reveal, PublicAction.Complete],
        };
        var package = basePkg with { Phases = [.. basePkg.Phases.Take(4), revealPhase] };

        using var fixture = await CreateFixtureAsync(package, autoRead: true);
        var host = fixture.Host;

        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ExecuteAsync(GameCommandType.Advance); // search
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ReleaseMaterialAsync("M1");
        await host.Session.ReleaseMaterialAsync("M2");
        await host.Session.ExecuteAsync(GameCommandType.Advance); // discuss
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ExecuteAsync(GameCommandType.Advance); // vote
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ExecuteAsync(GameCommandType.SubmitVoteSummary, votes: new VoteSummary { Counts = [new VoteCount { Option = "role-1", Count = package.PlayerCount }] });
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ExecuteAsync(GameCommandType.Advance); // reveal
        await WaitUntilAsync(() => !host.IsBusy);

        fixture.Gateway.Requests.Clear();
        fixture.Tts.SpokenTexts.Clear();

        await host.Session.ExecuteAsync(GameCommandType.Reveal);
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.NotEmpty(fixture.Tts.SpokenTexts);
        Assert.Empty(fixture.Gateway.Requests);

        fixture.Tts.SpokenTexts.Clear();
        fixture.Gateway.Requests.Clear();

        await host.Session.ExecuteAsync(GameCommandType.Complete);
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.Empty(fixture.Tts.SpokenTexts);
        Assert.Empty(fixture.Gateway.Requests);
    }

    // ── 改动 3：连续发线索只播报一次、换环节取消、不占忙碌闸 ─────────

    [Fact]
    public async Task ReleaseMaterials_debounces_three_batches_into_one_model_call_without_blocking()
    {
        var basePkg = SyntheticPackage.Create();
        var extraMat = new Material
        {
            MaterialId = "M3",
            Label = "线索包三",
            SourceSpanIds = ["s2"],
        };
        var searchWithThree = basePkg.Phases[1] with { MaterialIds = ["M1", "M2", "M3"] };
        var package = basePkg with
        {
            Phases = [basePkg.Phases[0], searchWithThree, .. basePkg.Phases.Skip(2)],
            Materials = [.. basePkg.Materials, extraMat],
        };

        using var fixture = await CreateFixtureAsync(package);
        var host = fixture.Host;
        host.ReleaseNarrationDebounceDelay = TimeSpan.FromMilliseconds(1000);

        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ExecuteAsync(GameCommandType.Advance); // search
        await WaitUntilAsync(() => !host.IsBusy);
        fixture.Gateway.Requests.Clear();

        await host.Session.ReleaseMaterialAsync("M1");
        Assert.True(host.Session.CanReleaseMaterials);
        await host.Session.ReleaseMaterialAsync("M2");
        Assert.True(host.Session.CanReleaseMaterials);
        await host.Session.ReleaseMaterialAsync("M3");

        Assert.Empty(fixture.Gateway.Requests);

        await WaitUntilAsync(() => fixture.Gateway.Requests.Count == 1 && !host.IsBusy);
        Assert.Single(fixture.Gateway.Requests);
    }

    [Fact]
    public async Task ReleaseMaterials_pending_narration_is_cancelled_on_phase_advance()
    {
        var package = SyntheticPackage.Create();
        using var fixture = await CreateFixtureAsync(package);
        var host = fixture.Host;
        host.ReleaseNarrationDebounceDelay = TimeSpan.FromMilliseconds(120);

        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ExecuteAsync(GameCommandType.Advance); // search
        await WaitUntilAsync(() => !host.IsBusy);
        fixture.Gateway.Requests.Clear();

        await host.Session.ReleaseMaterialAsync("M1");
        await host.Session.ReleaseMaterialAsync("M2");
        await host.Session.ExecuteAsync(GameCommandType.Advance); // discuss
        await WaitUntilAsync(() => !host.IsBusy);

        await Task.Delay(200, TestContext.Current.CancellationToken);
        // 只会有 Advance 的一次 AnnouncePhase 请求，没有 ReleaseMaterials 请求
        Assert.Single(fixture.Gateway.Requests);
    }

    // ── 改动 4：提交票数后不请求模型、不朗读 ───────────────────────

    [Fact]
    public async Task SubmitVoteSummary_does_not_call_model_or_speak_while_preserving_status_and_event()
    {
        var package = SyntheticPackage.Create();
        using var fixture = await CreateFixtureAsync(package, autoRead: true);
        var host = fixture.Host;

        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ExecuteAsync(GameCommandType.Advance); // search
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ReleaseMaterialAsync("M1");
        await host.Session.ReleaseMaterialAsync("M2");
        await host.Session.ExecuteAsync(GameCommandType.Advance); // discuss
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ExecuteAsync(GameCommandType.Advance); // vote
        await WaitUntilAsync(() => !host.IsBusy);

        fixture.Gateway.Requests.Clear();
        fixture.Tts.SpokenTexts.Clear();
        var countBefore = host.Messages.Count;

        await host.Session.ExecuteAsync(GameCommandType.SubmitVoteSummary, votes: new VoteSummary { Counts = [new VoteCount { Option = "role-1", Count = package.PlayerCount }] });
        await WaitUntilAsync(() => !host.IsBusy);

        Assert.Empty(fixture.Gateway.Requests);
        Assert.Empty(fixture.Tts.SpokenTexts);
        Assert.True(host.Messages.Count > countBefore);
        Assert.Contains("票数汇总已生效", host.Session.Status, StringComparison.Ordinal);
    }

    private async Task<FiveFixFixture> CreateFixtureAsync(ScriptPackage package, bool autoRead = false)
    {
        var dbRoot = Path.Combine(_root, Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dbRoot);
        var store = new SessionStore(Path.Combine(dbRoot, "sessions.db"));
        await store.InitializeAsync(TestContext.Current.CancellationToken);

        var settings = ToolSettings.Default with { ModelId = "test-model", AutoRead = autoRead };
        var gateway = new RecordingGateway();
        var tts = new ControllableTts();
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

        await host.LoadPackageAsync(package);
        return new FiveFixFixture(dbRoot, host, store, gateway, tts);
    }

    private static async Task WaitUntilAsync(Func<bool> condition)
    {
        for (var i = 0; i < 150 && !condition(); i++)
        {
            await Task.Delay(20, TestContext.Current.CancellationToken);
        }

        Assert.True(condition(), "等待异步条件超时。");
    }

    private sealed class FiveFixFixture(
        string root,
        HostViewModel host,
        SessionStore store,
        RecordingGateway gateway,
        ControllableTts tts) : IDisposable
    {
        public HostViewModel Host { get; } = host;
        public SessionStore Store { get; } = store;
        public RecordingGateway Gateway { get; } = gateway;
        public ControllableTts Tts { get; } = tts;

        public void Dispose()
        {
            Host.Dispose();
            Store.Dispose();
            SqliteConnection.ClearAllPools();
            try { Directory.Delete(root, recursive: true); } catch (IOException) { }
        }
    }

    private sealed class NoopBus : IShowControlBus
    {
        public bool TryPublish(ShowControlCue cue) => true;
        public IDisposable Subscribe(Action<ShowControlCue> subscriber) => new Noop();
        private sealed class Noop : IDisposable { public void Dispose() { } }
    }

    private sealed class RecordingGateway : IMagpieGateway
    {
        public ConcurrentQueue<MagpieCompletionRequest> Requests { get; } = new();
        public string NextReply { get; set; } = "测试播报文本。";

        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["test-model"]);

        public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
            MagpieCompletionRequest request,
            [EnumeratorCancellation] CancellationToken cancellationToken)
        {
            Requests.Enqueue(request);
            await Task.Yield();
            yield return new MagpieStreamChunk(NextReply);
        }

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            Requests.Enqueue(request);
            return Task.FromResult(NextReply);
        }
    }

    private sealed class ControllableTts : ITtsService, IShowControlCuePlayer
    {
        private TaskCompletionSource? _activeCueTcs;

        public bool IsSpeaking { get; set; }
        public bool StopCalled { get; private set; }
        public List<string> SpokenTexts { get; } = [];
        public List<PhaseAudioCue> PlayedCues { get; } = [];
        public bool WasLastCancelled { get; private set; }
        public bool MissingNextCue { get; set; }

        public IReadOnlyList<TtsVoice> GetChineseVoices() => [new TtsVoice { Name = "测试音色", Culture = "zh-CN" }];

        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken)
        {
            SpokenTexts.Add(item.SafeText);
            return Task.CompletedTask;
        }

        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken)
        {
            SpokenTexts.Add(item.SafeText);
            return Task.CompletedTask;
        }

        public void Stop()
        {
            StopCalled = true;
            IsSpeaking = false;
        }

        public async Task PlayCueAsync(PhaseAudioCue cue, CancellationToken cancellationToken)
        {
            PlayedCues.Add(cue);
            WasLastCancelled = false;
            if (MissingNextCue)
            {
                MissingNextCue = false;
                throw new DomainRuleException(DomainErrorCode.TTS_UNAVAILABLE, "当前环节音频未能播放。");
            }

            var tcs = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            _activeCueTcs = tcs;
            using var reg = cancellationToken.Register(() =>
            {
                WasLastCancelled = true;
                tcs.TrySetCanceled(cancellationToken);
            });
            await tcs.Task.ConfigureAwait(false);
        }

        public void CompleteCurrentCue() => _activeCueTcs?.TrySetResult();
    }
}
