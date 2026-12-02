using System.IO;
using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Voice;
using NAudio.Wave;

namespace LocalDm.Tests;

public sealed class ShowControlCueTests
{
    [Fact]
    public void Background_effect_cues_are_emitted_without_splitting_the_current_sentence()
    {
        var bus = new RecordingShowControlBus();
        var splitter = new StreamingSentenceSplitter(bus, initialVoiceId: "host-default");

        Assert.Empty(splitter.PushSentences("开场前半"));
        var sentences = splitter.PushSentences(
            "句中〔cue:bgm:night〕继续〔cue:sfx:door〕然后〔cue:fx:dim〕结束。尾句");

        Assert.Equal(["开场前半句中继续然后结束。"], sentences.Select(sentence => sentence.Text));
        Assert.All(sentences, sentence => Assert.Equal("host-default", sentence.VoiceId));
        Assert.Equal(
            [
                new ShowControlCue(ShowControlCueKind.Bgm, "night"),
                new ShowControlCue(ShowControlCueKind.Sfx, "door"),
                new ShowControlCue(ShowControlCueKind.Fx, "dim"),
            ],
            bus.Cues);
        Assert.Equal(["尾句"], splitter.FlushSentences().Select(sentence => sentence.Text));
    }

    [Fact]
    public void Voice_cue_closes_the_previous_sentence_and_applies_to_following_text()
    {
        var splitter = new StreamingSentenceSplitter(initialVoiceId: "host-default");

        var sentences = splitter.PushSentences(
            "旧音色正在说的话〔cue:voice:zh-CN-XiaoxiaoNeural〕新音色开始说。还有一句");

        Assert.Equal(
            ["旧音色正在说的话", "新音色开始说。"],
            sentences.Select(sentence => sentence.Text));
        Assert.Equal(
            ["host-default", "zh-CN-XiaoxiaoNeural"],
            sentences.Select(sentence => sentence.VoiceId));
        Assert.Equal([false, true], sentences.Select(sentence => sentence.IsExplicitVoiceCue));
        Assert.Equal("旧音色正在说的话".Length, sentences[1].StartOffset);
        var tail = splitter.FlushSentences();
        Assert.Equal(["还有一句"], tail.Select(sentence => sentence.Text));
        Assert.False(tail.Single().IsExplicitVoiceCue);
    }

    [Fact]
    public void Cue_split_across_chunks_is_emitted_once_and_stripped_from_sentence_text()
    {
        var bus = new RecordingShowControlBus();
        var splitter = new StreamingSentenceSplitter(bus);

        Assert.Empty(splitter.PushSentences("正文〔cue:bgm:theme"));
        Assert.Empty(bus.Cues);
        Assert.Equal(["正文。"], splitter.PushSentences("〕。 ").Select(sentence => sentence.Text));
        Assert.Equal([new ShowControlCue(ShowControlCueKind.Bgm, "theme")], bus.Cues);
    }

    [Fact]
    public async Task Host_director_reports_sentence_start_and_voice_for_each_played_sentence()
    {
        const string firstText = "旧音色的句子。";
        var voice = "zh-CN-XiaoxiaoNeural";
        var gateway = new FixedTextGateway($"{firstText}〔cue:voice:{voice}〕新音色的句子。");
        var tts = new RecordingTts();
        var director = new HostDirector(gateway, tts);
        var progress = new List<SentencePlaybackProgress>();

        var result = await director.StreamGenerateAndSpeakAsync(
            "model",
            [],
            autoRead: true,
            voiceId: "host-default",
            onAccumulatedText: null,
            onSentencePlaybackStarted: progress.Add,
            cancellationToken: TestContext.Current.CancellationToken);

        Assert.True(result.Spoken);
        Assert.Equal(["host-default", voice], tts.PlayedVoices);
        Assert.Equal([0, 1], progress.Select(item => item.Index));
        Assert.Equal([firstText, "新音色的句子。"], progress.Select(item => item.Text));
        Assert.Equal([0, firstText.Length], progress.Select(item => item.StartOffset));
    }

    [Fact]
    public async Task Explicit_same_edge_voice_cue_retries_after_default_edge_failure()
    {
        const string voice = "zh-CN-YunxiNeural";
        var fallbackStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var synthesizer = new RecordingFirstFailureSynthesizer();
        var localSpeechCalls = 0;
        using var mixer = new AudioMixerHost(openOutputDevice: false);
        using var tts = new TtsService(
            new AvailableEdgeEngine(),
            synthesizer,
            mixer,
            (_, _, _, onPlaybackStarted) =>
            {
                if (Interlocked.Increment(ref localSpeechCalls) == 1)
                {
                    fallbackStarted.TrySetResult();
                }

                onPlaybackStarted?.Invoke();
                return Task.CompletedTask;
            });
        var director = new HostDirector(
            new CueAfterFallbackGateway(fallbackStarted.Task, voice),
            tts);

        var result = await director.StreamGenerateAndSpeakAsync(
            "model",
            [],
            autoRead: true,
            voiceId: voice,
            onAccumulatedText: null,
            cancellationToken: TestContext.Current.CancellationToken);

        Assert.True(result.Spoken);
        Assert.Equal([voice, voice], synthesizer.Voices);
        Assert.Equal(1, localSpeechCalls);
    }

    [Fact]
    public async Task Cue_bus_dispatches_published_events_in_order()
    {
        using var bus = new ShowControlCueBus();
        var received = new List<ShowControlCue>();
        var delivered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var subscription = bus.Subscribe(cue =>
        {
            received.Add(cue);
            if (received.Count == 2)
            {
                delivered.TrySetResult();
            }
        });
        ShowControlCue[] expected =
        [
            new(ShowControlCueKind.Bgm, "night"),
            new(ShowControlCueKind.Sfx, "door"),
        ];

        Assert.True(bus.TryPublish(expected[0]));
        Assert.True(bus.TryPublish(expected[1]));
        await delivered.Task.WaitAsync(TimeSpan.FromSeconds(2), TestContext.Current.CancellationToken);

        Assert.Equal(expected, received);
    }

    [Fact]
    public async Task Missing_cue_audio_file_is_ignored()
    {
        var root = Path.Combine(Path.GetTempPath(), "localdm-cue-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            using var mixer = new AudioMixerHost(openOutputDevice: false);
            await using var tts = new TtsService(root, mixer);

            var error = Record.Exception(() => tts.HandleShowControlCue(new ShowControlCue(ShowControlCueKind.Sfx, "missing")));

            Assert.Null(error);
            Assert.Empty(mixer.SfxBus.MixerInputs);
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Bgm_cue_file_is_added_to_the_mixed_background_bus()
    {
        var root = Path.Combine(Path.GetTempPath(), "localdm-cue-" + Guid.NewGuid().ToString("N"));
        var audioDirectory = Path.Combine(root, "audio");
        Directory.CreateDirectory(audioDirectory);
        try
        {
            WriteWave(Path.Combine(audioDirectory, "night.wav"));
            using var mixer = new AudioMixerHost(openOutputDevice: false);
            await using var tts = new TtsService(root, mixer);

            tts.HandleShowControlCue(new ShowControlCue(ShowControlCueKind.Bgm, "night"));
            tts.HandleShowControlCue(new ShowControlCue(ShowControlCueKind.Bgm, "night"));

            Assert.Single(mixer.BgmBus.MixerInputs);
            var output = new float[256];
            tts.SetMuted(true);
            Assert.True(tts.IsMuted);
            Assert.Equal(output.Length, mixer.Output.Read(output.AsSpan()));
            Assert.All(output, sample => Assert.Equal(0f, sample));
            tts.SetMuted(false);
            Assert.False(tts.IsMuted);
            Assert.Equal(output.Length, mixer.Output.Read(output.AsSpan()));
            Assert.Contains(output, sample => Math.Abs(sample) > 0.1f);
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Scripted_cue_audio_is_removed_when_its_sequence_is_cancelled()
    {
        var root = Path.Combine(Path.GetTempPath(), "localdm-cue-" + Guid.NewGuid().ToString("N"));
        var audioDirectory = Path.Combine(root, "audio");
        Directory.CreateDirectory(audioDirectory);
        try
        {
            WriteWave(Path.Combine(audioDirectory, "door.wav"));
            using var mixer = new AudioMixerHost(openOutputDevice: false);
            await using var tts = new TtsService(root, mixer);
            using var cancellation = new CancellationTokenSource();

            var playback = tts.PlayCueAsync(
                new PhaseAudioCue("door", "sfx", "door.wav"),
                cancellation.Token);

            Assert.Single(mixer.SfxBus.MixerInputs);
            cancellation.Cancel();
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => playback);
            Assert.Empty(mixer.SfxBus.MixerInputs);
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Scripted_sequence_waits_for_real_cue_audio_before_the_next_line()
    {
        var root = Path.Combine(Path.GetTempPath(), "localdm-cue-" + Guid.NewGuid().ToString("N"));
        var audioDirectory = Path.Combine(root, "audio");
        Directory.CreateDirectory(audioDirectory);
        try
        {
            WriteWave(Path.Combine(audioDirectory, "door.wav"));
            using var mixer = new AudioMixerHost(openOutputDevice: false);
            await using var tts = new TtsService(root, mixer);
            var cue = new PhaseAudioCue("door", "sfx", "door.wav");
            var sequence = new ScriptedSequencePlayer();
            var events = new List<string>();
            var run = sequence.PlayAsync(
                [
                    new SpeakPerformanceStep { Text = "音频前。" },
                    new PlayAudioPerformanceStep { CueId = "door" },
                    new PausePerformanceStep { DurationMs = 0 },
                    new SpeakPerformanceStep { Text = "音频后。" },
                ],
                (text, _, _) =>
                {
                    events.Add("speak:" + text);
                    return Task.CompletedTask;
                },
                async (cueId, token) =>
                {
                    events.Add("audio:start");
                    Assert.Equal(cue.CueId, cueId);
                    await tts.PlayCueAsync(cue, token);
                    events.Add("audio:complete");
                },
                TestContext.Current.CancellationToken);

            var samples = new float[256];
            for (var read = 0; read < 10_000 && !run.IsCompleted; read++)
            {
                mixer.Output.Read(samples.AsSpan());
                await Task.Yield();
            }

            await run.WaitAsync(TimeSpan.FromSeconds(2), TestContext.Current.CancellationToken);
            Assert.Equal(
                ["speak:音频前。", "audio:start", "audio:complete", "speak:音频后。"],
                events);
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    private static void WriteWave(string path)
    {
        using var writer = new WaveFileWriter(path, new WaveFormat(24_000, 16, 1));
        var samples = Enumerable.Repeat((short)16_384, 4_800).ToArray();
        var bytes = new byte[samples.Length * sizeof(short)];
        Buffer.BlockCopy(samples, 0, bytes, 0, bytes.Length);
        writer.Write(bytes, 0, bytes.Length);
    }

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

    private sealed class FixedTextGateway(string text) : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>([]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult(text);
    }

    private sealed class RecordingTts : ITtsService
    {
        public List<string?> PlayedVoices { get; } = [];

        public bool IsSpeaking => false;

        public IReadOnlyList<TtsVoice> GetChineseVoices() => [];

        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken)
        {
            PlayedVoices.Add(voiceId);
            return Task.CompletedTask;
        }

        public void Stop()
        {
        }

        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
    }

    private sealed class AvailableEdgeEngine : IEdgeTtsEngine
    {
        public bool IsAvailable() => true;

        public Task<bool> TrySpeakAsync(string text, string voice, CancellationToken cancellationToken) => Task.FromResult(true);

        public void Stop() { }
    }

    private sealed class RecordingFirstFailureSynthesizer : IEdgeTtsSynthesizer
    {
        public List<string> Voices { get; } = [];

        public Task<byte[]?> SynthesizeMp3Async(string text, string voice, CancellationToken cancellationToken)
        {
            Voices.Add(voice);
            return Task.FromResult<byte[]?>(Voices.Count == 1 ? null : [0x00]);
        }

        public void Reset() { }
    }

    private sealed class CueAfterFallbackGateway(Task fallbackStarted, string voice) : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>([]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult(string.Empty);

        public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
            MagpieCompletionRequest request,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken)
        {
            yield return new MagpieStreamChunk("默认音色先失败。");
            await fallbackStarted.WaitAsync(cancellationToken);
            yield return new MagpieStreamChunk($"〔cue:voice:{voice}〕显式指定同音色后重试。");
        }
    }
}
