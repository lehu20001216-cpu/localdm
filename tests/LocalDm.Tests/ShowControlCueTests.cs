using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Voice;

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
        Assert.Equal("旧音色正在说的话".Length, sentences[1].StartOffset);
        Assert.Equal(["还有一句"], splitter.FlushSentences().Select(sentence => sentence.Text));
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

    private sealed class RecordingShowControlBus : IShowControlBus
    {
        public List<ShowControlCue> Cues { get; } = [];

        public bool TryPublish(ShowControlCue cue)
        {
            Cues.Add(cue);
            return true;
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
}
