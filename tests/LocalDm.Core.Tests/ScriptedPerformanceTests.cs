using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;

namespace LocalDm.Tests;

public sealed class ScriptedPerformanceTests
{
    [Fact]
    public async Task Scripted_sequence_waits_for_each_step_in_order()
    {
        var events = new List<string>();
        var pauseStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releasePause = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var player = new ScriptedSequencePlayer((duration, token) =>
        {
            events.Add($"pause:{duration}");
            pauseStarted.TrySetResult();
            return releasePause.Task.WaitAsync(token);
        });
        PerformanceStep[] sequence =
        [
            new SpeakPerformanceStep { Text = "引子。", VoiceRole = "narrator" },
            new PlayAudioPerformanceStep { CueId = "door" },
            new PausePerformanceStep { DurationMs = 250 },
            new SpeakPerformanceStep { Text = "后续。", VoiceRole = "host" },
        ];

        var run = player.PlayAsync(
            sequence,
            (text, role, _) =>
            {
                events.Add($"speak:{text}:{role}");
                return Task.CompletedTask;
            },
            (cueId, _) =>
            {
                events.Add($"audio:{cueId}");
                return Task.CompletedTask;
            },
            TestContext.Current.CancellationToken);

        await pauseStarted.Task.WaitAsync(TimeSpan.FromSeconds(2), TestContext.Current.CancellationToken);
        Assert.Equal(["speak:引子。:narrator", "audio:door", "pause:250"], events);
        releasePause.TrySetResult();
        await run.WaitAsync(TimeSpan.FromSeconds(2), TestContext.Current.CancellationToken);

        Assert.Equal(
            ["speak:引子。:narrator", "audio:door", "pause:250", "speak:后续。:host"],
            events);
    }

    [Fact]
    public async Task Cancelling_an_audio_step_prevents_all_later_steps()
    {
        using var cancellation = new CancellationTokenSource();
        var audioStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var spoken = new List<string>();
        var player = new ScriptedSequencePlayer();
        PerformanceStep[] sequence =
        [
            new PlayAudioPerformanceStep { CueId = "recording" },
            new SpeakPerformanceStep { Text = "切幕后不得再说。" },
        ];

        var run = player.PlayAsync(
            sequence,
            (text, _, _) =>
            {
                spoken.Add(text);
                return Task.CompletedTask;
            },
            async (_, token) =>
            {
                audioStarted.TrySetResult();
                await Task.Delay(Timeout.Infinite, token);
            },
            cancellation.Token);

        await audioStarted.Task.WaitAsync(TimeSpan.FromSeconds(2), TestContext.Current.CancellationToken);
        cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => run);

        Assert.Empty(spoken);
    }

    [Fact]
    public void Phase_entry_plays_only_non_spoiler_bgm_and_same_track_is_idempotent()
    {
        var bus = new RecordingShowControlBus();
        var controller = new PhaseBgmController(bus);
        var phase = Phase(
        [
            new PhaseAudioCue("truth", "spoiler", "truth.wav"),
            new PhaseAudioCue("night", "bgm", "night.wav"),
        ]);

        Assert.True(controller.EnterPhase(phase));
        Assert.False(controller.EnterPhase(phase));
        Assert.Equal([new ShowControlCue(ShowControlCueKind.Bgm, "night.wav")], bus.Cues);
    }

    [Fact]
    public void Phase_entry_never_plays_a_spoiler_cue_as_background_music()
    {
        var bus = new RecordingShowControlBus();
        var controller = new PhaseBgmController(bus);

        Assert.False(controller.EnterPhase(Phase([new PhaseAudioCue("truth", "spoiler", "truth.wav")] )));
        Assert.Empty(bus.Cues);
    }

    [Fact]
    public void Non_host_voice_role_uses_second_voice_when_available_and_host_voice_as_fallback()
    {
        Assert.Equal("npc-voice", PerformanceVoiceResolver.Resolve("npc", "host-voice", ["host-voice", "npc-voice"]));
        Assert.Equal("host-voice", PerformanceVoiceResolver.Resolve("npc", "host-voice", ["host-voice"]));
        Assert.Equal("host-voice", PerformanceVoiceResolver.Resolve("host", "host-voice", ["host-voice", "npc-voice"]));
    }

    [Fact]
    public async Task Superseded_speech_commit_does_not_mutate_cursor_or_fire_stale_callback()
    {
        var ct = TestContext.Current.CancellationToken;
        var runner = new ScriptedCueRunner((_, _) => Task.CompletedTask);
        var commitEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseCommit = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var run1Callbacks = new List<CuePlaybackCursor>();
        var run2Callbacks = new List<CuePlaybackCursor>();
        var run1Spoke = false;

        PerformanceStep[] phase1Sequence =
        [
            new SpeakPerformanceStep { Text = "旧幕台词。" },
        ];
        PerformanceStep[] phase2Sequence =
        [
            new PlayAudioPerformanceStep { CueId = "bell" },
        ];

        var run1 = runner.PlayFromCursorAsync(
            "phase-1",
            phase1Sequence,
            async (_, _) =>
            {
                commitEntered.TrySetResult();
                await releaseCommit.Task;
            },
            (_, _, _, _) =>
            {
                run1Spoke = true;
                return Task.CompletedTask;
            },
            (_, _, _) => Task.CompletedTask,
            cursor => run1Callbacks.Add(cursor),
            ct);

        await commitEntered.Task.WaitAsync(TimeSpan.FromSeconds(2), ct);
        Assert.Single(run1Callbacks);
        Assert.Equal("phase-1", run1Callbacks[0].PhaseId);
        Assert.Equal(CuePlayheadStatus.Running, run1Callbacks[0].PlayheadStatus);

        var run2Result = await runner.PlayFromCursorAsync(
            "phase-2",
            phase2Sequence,
            commitSpeech: null,
            (_, _, _, _) => Task.CompletedTask,
            (_, _, _) => Task.CompletedTask,
            cursor => run2Callbacks.Add(cursor),
            ct);

        Assert.Equal("phase-2", run2Result.PhaseId);
        Assert.Equal(CuePlayheadStatus.Completed, run2Result.PlayheadStatus);
        Assert.Empty(run2Result.CommittedSpeechIndices);

        releaseCommit.TrySetResult();
        var run1Result = await run1.WaitAsync(TimeSpan.FromSeconds(2), ct);

        Assert.False(run1Spoke);
        Assert.Single(run1Callbacks);
        Assert.Equal("phase-2", runner.Cursor.PhaseId);
        Assert.Equal(CuePlayheadStatus.Completed, runner.Cursor.PlayheadStatus);
        Assert.Empty(runner.Cursor.CommittedSpeechIndices);
        Assert.Equal(runner.Cursor, run1Result);
        Assert.Contains(run2Callbacks, c => c.PhaseId == "phase-2" && c.PlayheadStatus == CuePlayheadStatus.Completed);
    }

    [Fact]
    public async Task ReplayAll_superseding_in_flight_run_prevents_stale_paused_callback()
    {
        var ct = TestContext.Current.CancellationToken;
        var runner = new ScriptedCueRunner((_, _) => Task.CompletedTask);
        var speakEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var run1Callbacks = new List<CuePlaybackCursor>();
        var run2Callbacks = new List<CuePlaybackCursor>();

        PerformanceStep[] sequence =
        [
            new SpeakPerformanceStep { Text = "开场白。" },
        ];

        var run1 = runner.PlayFromCursorAsync(
            "phase-1",
            sequence,
            (_, _) => Task.CompletedTask,
            async (_, _, _, token) =>
            {
                speakEntered.TrySetResult();
                await Task.Delay(Timeout.Infinite, token);
            },
            (_, _, _) => Task.CompletedTask,
            cursor => run1Callbacks.Add(cursor),
            ct);

        await speakEntered.Task.WaitAsync(TimeSpan.FromSeconds(2), ct);

        var run2 = runner.ReplayAllAsync(
            "phase-1",
            sequence,
            (_, _) => Task.CompletedTask,
            (_, _, _, _) => Task.CompletedTask,
            (_, _, _) => Task.CompletedTask,
            cursor => run2Callbacks.Add(cursor),
            ct);

        var run1Result = await run1.WaitAsync(TimeSpan.FromSeconds(2), ct);
        var run2Result = await run2.WaitAsync(TimeSpan.FromSeconds(2), ct);

        Assert.DoesNotContain(run1Callbacks, c => c.PlayheadStatus == CuePlayheadStatus.Paused);
        Assert.DoesNotContain(run2Callbacks, c => c.PlayheadStatus == CuePlayheadStatus.Paused);
        Assert.Equal(CuePlayheadStatus.Completed, run2Result.PlayheadStatus);
        Assert.Equal(CuePlayheadStatus.Completed, runner.Cursor.PlayheadStatus);
        Assert.Equal(1, runner.Cursor.CurrentIndex);
        Assert.NotEqual(CuePlayheadStatus.Paused, run1Result.PlayheadStatus);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Superseded_faulted_run_does_not_overwrite_cursor_or_emit_faulted_callback(bool domainRuleException)
    {
        var ct = TestContext.Current.CancellationToken;
        var runner = new ScriptedCueRunner((_, _) => Task.CompletedTask);
        var speakEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseFault = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var run1Callbacks = new List<CuePlaybackCursor>();

        PerformanceStep[] phase1Sequence =
        [
            new SpeakPerformanceStep { Text = "即将报错的旧幕。" },
        ];
        PerformanceStep[] phase2Sequence =
        [
            new PlayAudioPerformanceStep { CueId = "chime" },
        ];

        var run1 = runner.PlayFromCursorAsync(
            "phase-1",
            phase1Sequence,
            (_, _) => Task.CompletedTask,
            async (_, _, _, _) =>
            {
                speakEntered.TrySetResult();
                await releaseFault.Task;
                if (domainRuleException)
                {
                    throw new DomainRuleException(DomainErrorCode.TTS_UNAVAILABLE, "旧幕 TTS 故障");
                }

                throw new InvalidOperationException("旧幕未预期异常");
            },
            (_, _, _) => Task.CompletedTask,
            cursor => run1Callbacks.Add(cursor),
            ct);

        await speakEntered.Task.WaitAsync(TimeSpan.FromSeconds(2), ct);

        var run2Result = await runner.PlayFromCursorAsync(
            "phase-2",
            phase2Sequence,
            commitSpeech: null,
            (_, _, _, _) => Task.CompletedTask,
            (_, _, _) => Task.CompletedTask,
            onCursorChanged: null,
            ct);

        Assert.Equal("phase-2", run2Result.PhaseId);
        Assert.Equal(CuePlayheadStatus.Completed, run2Result.PlayheadStatus);

        releaseFault.TrySetResult();
        var run1Result = await run1.WaitAsync(TimeSpan.FromSeconds(2), ct);

        Assert.DoesNotContain(run1Callbacks, c => c.PlayheadStatus == CuePlayheadStatus.Faulted);
        Assert.Equal("phase-2", runner.Cursor.PhaseId);
        Assert.Equal(CuePlayheadStatus.Completed, runner.Cursor.PlayheadStatus);
        Assert.Null(runner.Cursor.LastError);
        Assert.Equal(runner.Cursor, run1Result);
    }

    [Fact]
    public async Task Reset_during_active_run_clears_ownership_and_blocks_stale_cancelled_and_faulted_callbacks()
    {
        var ct = TestContext.Current.CancellationToken;
        var runner = new ScriptedCueRunner((_, _) => Task.CompletedTask);
        var speakEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var callbacks = new List<CuePlaybackCursor>();

        PerformanceStep[] sequence =
        [
            new SpeakPerformanceStep { Text = "会被重置的台词。" },
        ];

        // 1. Reset cancels an in-flight speak that throws OperationCanceledException.
        var cancelledRun = runner.PlayFromCursorAsync(
            "phase-old",
            sequence,
            (_, _) => Task.CompletedTask,
            async (_, _, _, token) =>
            {
                speakEntered.TrySetResult();
                await Task.Delay(Timeout.Infinite, token);
            },
            (_, _, _) => Task.CompletedTask,
            cursor => callbacks.Add(cursor),
            ct);

        await speakEntered.Task.WaitAsync(TimeSpan.FromSeconds(2), ct);
        var callbackCountBeforeReset = callbacks.Count;

        runner.Reset("phase-new");
        var cancelledResult = await cancelledRun.WaitAsync(TimeSpan.FromSeconds(2), ct);

        Assert.Equal(CuePlaybackCursor.Standby("phase-new"), runner.Cursor);
        Assert.Equal(CuePlaybackCursor.Standby("phase-new"), cancelledResult);
        Assert.Equal(callbackCountBeforeReset, callbacks.Count);
        Assert.DoesNotContain(callbacks, c => c.PlayheadStatus == CuePlayheadStatus.Paused);

        // 2. Reset during an in-flight commitSpeech that later finishes and would otherwise commit or fault.
        var commitEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseCommit = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var commitCallbacks = new List<CuePlaybackCursor>();

        var commitRun = runner.PlayFromCursorAsync(
            "phase-new",
            sequence,
            async (_, _) =>
            {
                commitEntered.TrySetResult();
                await releaseCommit.Task;
            },
            (_, _, _, _) => throw new InvalidOperationException("should not run after reset"),
            (_, _, _) => Task.CompletedTask,
            cursor => commitCallbacks.Add(cursor),
            ct);

        await commitEntered.Task.WaitAsync(TimeSpan.FromSeconds(2), ct);
        Assert.Single(commitCallbacks);

        runner.Reset("phase-final");
        releaseCommit.TrySetResult();
        var commitResult = await commitRun.WaitAsync(TimeSpan.FromSeconds(2), ct);

        Assert.Equal(CuePlaybackCursor.Standby("phase-final"), runner.Cursor);
        Assert.Equal(CuePlaybackCursor.Standby("phase-final"), commitResult);
        Assert.Single(commitCallbacks);
    }

    [Fact]
    public async Task Active_run_pause_skip_all_and_faults_still_update_cursor_and_notify_callbacks()
    {
        var ct = TestContext.Current.CancellationToken;
        var runner = new ScriptedCueRunner((_, _) => Task.CompletedTask);
        PerformanceStep[] sequence =
        [
            new SpeakPerformanceStep { Text = "第一句。" },
            new SpeakPerformanceStep { Text = "第二句。" },
        ];

        // 1. Non-superseded Pause updates Cursor to Paused and fires onCursorChanged.
        var pauseSpeakEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var pauseCallbacks = new List<CuePlaybackCursor>();
        var pauseRun = runner.PlayFromCursorAsync(
            "phase-1",
            sequence,
            (_, _) => Task.CompletedTask,
            async (_, _, _, token) =>
            {
                pauseSpeakEntered.TrySetResult();
                await Task.Delay(Timeout.Infinite, token);
            },
            (_, _, _) => Task.CompletedTask,
            cursor => pauseCallbacks.Add(cursor),
            ct);

        await pauseSpeakEntered.Task.WaitAsync(TimeSpan.FromSeconds(2), ct);
        runner.Pause();
        var pausedResult = await pauseRun.WaitAsync(TimeSpan.FromSeconds(2), ct);

        Assert.Equal(CuePlayheadStatus.Paused, pausedResult.PlayheadStatus);
        Assert.Equal(CuePlayheadStatus.Paused, runner.Cursor.PlayheadStatus);
        Assert.Contains(pauseCallbacks, c => c.PlayheadStatus == CuePlayheadStatus.Paused);

        // 2. Non-superseded SkipAll updates Cursor to Skipped and fires onCursorChanged.
        var skipSpeakEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var skipCallbacks = new List<CuePlaybackCursor>();
        var skipRun = runner.ResumeAsync(
            "phase-1",
            sequence,
            (_, _) => Task.CompletedTask,
            async (_, _, _, token) =>
            {
                skipSpeakEntered.TrySetResult();
                await Task.Delay(Timeout.Infinite, token);
            },
            (_, _, _) => Task.CompletedTask,
            cursor => skipCallbacks.Add(cursor),
            ct);

        await skipSpeakEntered.Task.WaitAsync(TimeSpan.FromSeconds(2), ct);
        runner.SkipAll(sequence.Length);
        var skippedResult = await skipRun.WaitAsync(TimeSpan.FromSeconds(2), ct);

        Assert.Equal(CuePlayheadStatus.Skipped, skippedResult.PlayheadStatus);
        Assert.Equal(sequence.Length, skippedResult.CurrentIndex);
        Assert.Contains(skipCallbacks, c => c.PlayheadStatus == CuePlayheadStatus.Skipped && c.CurrentIndex == sequence.Length);

        // 3. Active-run DomainRuleException transitions Cursor to Faulted with PublicReason.
        var domainCallbacks = new List<CuePlaybackCursor>();
        var domainFault = await runner.ReplayAllAsync(
            "phase-1",
            sequence,
            (_, _) => Task.CompletedTask,
            (_, _, _, _) => throw new DomainRuleException(DomainErrorCode.TTS_UNAVAILABLE, "朗读通道断开"),
            (_, _, _) => Task.CompletedTask,
            cursor => domainCallbacks.Add(cursor),
            ct);

        Assert.Equal(CuePlayheadStatus.Faulted, domainFault.PlayheadStatus);
        Assert.Equal("朗读通道断开", domainFault.LastError);
        Assert.Contains(domainCallbacks, c => c.PlayheadStatus == CuePlayheadStatus.Faulted && c.LastError == "朗读通道断开");

        // 4. Active-run general Exception transitions Cursor to Faulted with ex.Message.
        var generalCallbacks = new List<CuePlaybackCursor>();
        var generalFault = await runner.ReplayAllAsync(
            "phase-1",
            sequence,
            (_, _) => Task.CompletedTask,
            (_, _, _, _) => throw new InvalidOperationException("意外故障"),
            (_, _, _) => Task.CompletedTask,
            cursor => generalCallbacks.Add(cursor),
            ct);

        Assert.Equal(CuePlayheadStatus.Faulted, generalFault.PlayheadStatus);
        Assert.Equal("意外故障", generalFault.LastError);
        Assert.Contains(generalCallbacks, c => c.PlayheadStatus == CuePlayheadStatus.Faulted && c.LastError == "意外故障");
    }

    private static ScriptPhase Phase(IReadOnlyList<PhaseAudioCue> audioCues) => new()
    {
        PhaseId = "phase",
        Title = "环节",
        PublicSegmentIds = [],
        AllowedActions = [],
        Conditions = [],
        MaterialIds = [],
        IsVotePhase = false,
        IsRevealPhase = false,
        SourceSpanIds = [],
        AudioCues = audioCues,
    };

    private sealed class RecordingShowControlBus : IShowControlBus
    {
        public List<ShowControlCue> Cues { get; } = [];

        public bool TryPublish(ShowControlCue cue)
        {
            Cues.Add(cue);
            return true;
        }

        public IDisposable Subscribe(Action<ShowControlCue> subscriber) => new Subscription();

        private sealed class Subscription : IDisposable
        {
            public void Dispose() { }
        }
    }
}
