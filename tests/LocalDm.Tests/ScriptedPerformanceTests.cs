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
