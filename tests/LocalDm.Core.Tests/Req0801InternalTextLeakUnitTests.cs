using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;

namespace LocalDm.Tests;

public sealed class Req0801InternalTextLeakUnitTests
{
    private static async Task<(string Shown, string Spoken, List<string> Previews)> RunStreamAsync(string reply, int chunkSize)
    {
        var tts = new RecordingTts();
        var previews = new List<string>();
        var result = await new HostDirector(new ChunkedGateway(reply, chunkSize), tts).StreamGenerateAndSpeakAsync(
            "test-model",
            [new MagpieMessage { Role = "user", Content = "你好" }],
            autoRead: true,
            voiceId: null,
            raw => previews.Add(StreamingSentenceSplitter.StripControlTags(HostReplyProtocol.ExtractPreview(raw))),
            TestContext.Current.CancellationToken);
        var shown = StreamingSentenceSplitter.StripControlTags(HostReplyProtocol.Extract(result.FullText ?? "").Text, final: true).Trim();
        return (shown, string.Concat(tts.Spoken), previews);
    }

    [Theory]
    [InlineData("Watching With Ten Thousand Eyes 这首现在开始放。大家听完再说。", "Watching With Ten Thousand Eyes 这首现在开始放。大家听完再说。")]
    [InlineData("OK, let's go.", "OK, let's go.")]
    [InlineData("OK", "OK")]
    [InlineData("a<b，c>d 都行。然后继续。", "a<b，c>d 都行。然后继续。")]
    [InlineData("Let me check the clue. \"先看左边。再看右边。", "Let me check the clue. \"先看左边。再看右边。")]
    [InlineData("先看左边。<strong>别翻背面</strong>。再看右边。", "先看左边。别翻背面。再看右边。")]
    [InlineData("先看左边<p>再看右边。", "先看左边再看右边。")]
    [InlineData("先看左边。<think>再看右边。", "先看左边。再看右边。")]
    public void Acceptance_rework_eight_cases_match_across_final_display_and_splitter(string reply, string expected)
    {
        foreach (var chunk in new[] { 1, 7, 1000 })
        {
            // 上屏：StripControlTags(..., final: true)
            var shown = StreamingSentenceSplitter.StripControlTags(reply, final: true);
            Assert.Equal(expected, shown);

            // 切句：PushSentences + FlushSentences
            var splitter = new StreamingSentenceSplitter();
            var sentences = new List<string>();
            for (var i = 0; i < reply.Length; i += chunk)
            {
                var piece = reply.Substring(i, Math.Min(chunk, reply.Length - i));
                sentences.AddRange(splitter.PushSentences(piece).Select(s => s.Text));
            }

            sentences.AddRange(splitter.FlushSentences().Select(s => s.Text));

            Assert.Equal(
                string.Concat(expected.Where(c => !char.IsWhiteSpace(c))),
                string.Concat(string.Concat(sentences).Where(c => !char.IsWhiteSpace(c))));
            Assert.Equal(
                string.Concat(shown.Where(c => !char.IsWhiteSpace(c))),
                string.Concat(string.Concat(sentences).Where(c => !char.IsWhiteSpace(c))));
        }
    }

    [Theory]
    [InlineData("<thinking_mode>auto</thinking_mode>\n\n现在进入讨论环节。请大家依次发言。", "现在进入讨论环节。请大家依次发言。")]
    [InlineData("<think>internal plan</think>\n好的，请继续。", "好的，请继续。")]
    [InlineData("<THINKING>secret</THINKING>好的，请继续。", "好的，请继续。")]
    [InlineData("<analysis>secret</analysis>好的，请继续。", "好的，请继续。")]
    [InlineData("<reasoning>secret</reasoning>好的，请继续。", "好的，请继续。")]
    [InlineData("<br>好的，我记下了。下一位请说。", "好的，我记下了。下一位请说。")]
    [InlineData("<br />好的，我记下了。", "好的，我记下了。")]
    [InlineData("Speaker unknown? \"你好\". Respond briefly, address table, remind current step: decision about water, then intro.你好，我在。现在还在讨论环节。", "你好，我在。现在还在讨论环节。")]
    [InlineData("〔记进度：id=cp-1|state=solved〕好的，继续往下看。", "好的，继续往下看。")]
    public async Task Strips_internal_text_across_preview_final_and_tts_for_all_chunk_sizes(string reply, string expected)
    {
        foreach (var chunk in new[] { 1, 3, 7, 1000 })
        {
            var (shown, spoken, previews) = await RunStreamAsync(reply, chunk);
            Assert.Equal(expected, shown);
            foreach (var bad in new[] { "<", ">", "thinking", "Speaker", "Respond", "state=", "记进度" })
            {
                Assert.DoesNotContain(bad, spoken, StringComparison.OrdinalIgnoreCase);
                Assert.All(previews, p => Assert.DoesNotContain(bad, p, StringComparison.OrdinalIgnoreCase));
            }

            Assert.Contains(expected[..4], spoken, StringComparison.Ordinal);
        }
    }

    [Fact]
    public void Preview_withholds_pending_english_and_unclosed_thinking_until_final()
    {
        Assert.Equal(string.Empty, StreamingSentenceSplitter.StripControlTags("OK"));
        Assert.Equal("OK", StreamingSentenceSplitter.StripControlTags("OK", final: true));

        Assert.Equal(string.Empty, StreamingSentenceSplitter.StripControlTags("OK, let's go."));
        Assert.Equal("OK, let's go.", StreamingSentenceSplitter.StripControlTags("OK, let's go.", final: true));

        Assert.Equal(string.Empty, StreamingSentenceSplitter.StripControlTags("Let me check the clue. \"先看左边。再看右边。"));
        Assert.Equal("Let me check the clue. \"先看左边。再看右边。", StreamingSentenceSplitter.StripControlTags("Let me check the clue. \"先看左边。再看右边。", final: true));

        Assert.Equal("先看左边。", StreamingSentenceSplitter.StripControlTags("先看左边。<think>再看右边。"));
        Assert.Equal("先看左边。再看右边。", StreamingSentenceSplitter.StripControlTags("先看左边。<think>再看右边。", final: true));
    }

    [Theory]
    [InlineData("请管理员播放 Spring Thaw。放完我们继续。")]
    [InlineData("OK，大家准备好了就开始。")]
    [InlineData("Spring Thaw 这首曲子放完，我们继续。")]
    [InlineData("第一段讲完了。\n\n第二段：先看 A 面，再看 B 面。")]
    [InlineData("时间上 3 < 5，所以先看第三张。")]
    [InlineData("时间上 3<5，所以先看第三张。")]
    [InlineData("OK")]
    [InlineData("OK!")]
    [InlineData("Spring Thaw")]
    [InlineData("A")]
    [InlineData("A, B, C, D 四个选项请大家选一个。")]
    [InlineData("A, B 两面都要看。")]
    [InlineData("Spring Thaw, 放完我们继续。")]
    [InlineData("A B C D 四个选项请看。")]
    [InlineData("时间上 A<B，所以先看 A。")]
    [InlineData("如果 A<B 且 C>D，那么选第一张。后面还有话。")]
    public async Task Preserves_normal_english_words_letters_and_comparisons(string reply)
    {
        foreach (var chunk in new[] { 1, 7, 1000 })
        {
            var (shown, spoken, _) = await RunStreamAsync(reply, chunk);
            Assert.Equal(reply, shown);
            Assert.Equal(
                string.Concat(reply.Where(c => !char.IsWhiteSpace(c))),
                string.Concat(spoken.Where(c => !char.IsWhiteSpace(c))));
        }

        Assert.Equal(reply, StreamingSentenceSplitter.StripControlTags(reply, final: true));
        var streamed = SplitAll(reply.Select(ch => ch.ToString()).ToArray());
        Assert.Equal(
            string.Concat(reply.Where(c => !char.IsWhiteSpace(c))),
            string.Concat(string.Concat(streamed).Where(c => !char.IsWhiteSpace(c))));
    }

    [Theory]
    [InlineData("先看左边那张。<br>再看右边那张。")]
    [InlineData("先看左边那张。<br/>再看右边那张。")]
    [InlineData("先看左边那张。<BR />再看右边那张。")]
    public async Task Converts_br_tags_to_real_newlines_without_gluing_sentences(string reply)
    {
        var (shown, spoken, _) = await RunStreamAsync(reply, 3);
        Assert.Equal(["先看左边那张。", "再看右边那张。"], shown.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries));
        Assert.DoesNotContain("<", spoken, StringComparison.Ordinal);
        Assert.Contains("先看左边那张。", spoken, StringComparison.Ordinal);
        Assert.Contains("再看右边那张。", spoken, StringComparison.Ordinal);
    }

    [Fact]
    public void Chunk_split_invariance_holds_at_every_single_boundary()
    {
        const string reply = "<thinking_mode>auto</thinking_mode>\n<br/>Speaker unknown? \"你好\". Respond briefly.你好，先看左边。<br/>再看右边 3 < 5。";
        var whole = SplitAll(reply);
        Assert.Equal(["你好，先看左边。", "再看右边 3 < 5。"], whole);

        for (var i = 0; i <= reply.Length; i++)
        {
            Assert.Equal(whole, SplitAll(reply[..i], reply[i..]));
        }
    }

    [Theory]
    [InlineData("a<b〔记进度：id=cp-1|state=solved〕好的。", "a<b好的。", null, null)]
    [InlineData("时间 3<〔cue:sfx:boom〕继续。", "时间 3<继续。", ShowControlCueKind.Sfx, "boom")]
    public async Task Control_tag_immediately_after_aborted_xml_tag_does_not_leak_and_triggers_cue(
        string reply,
        string expected,
        ShowControlCueKind? expectedCueKind,
        string? expectedCueTarget)
    {
        foreach (var chunk in new[] { 1, 7, 1000 })
        {
            // 公屏最终上屏不泄漏
            var shown = StreamingSentenceSplitter.StripControlTags(reply, final: true);
            Assert.Equal(expected, shown);

            // 切句器不泄漏，且 cue 正常触发
            var cueBus = new RecordingShowControlBus();
            var splitter = new StreamingSentenceSplitter(cueBus);
            var sentences = new List<string>();
            for (var i = 0; i < reply.Length; i += chunk)
            {
                var piece = reply.Substring(i, Math.Min(chunk, reply.Length - i));
                sentences.AddRange(splitter.PushSentences(piece).Select(s => s.Text));
            }

            sentences.AddRange(splitter.FlushSentences().Select(s => s.Text));

            var joinedSentences = string.Concat(sentences);
            Assert.Equal(
                string.Concat(expected.Where(c => !char.IsWhiteSpace(c))),
                string.Concat(joinedSentences.Where(c => !char.IsWhiteSpace(c))));

            foreach (var bad in new[] { "〔", "〕", "记进度", "state=", "cue:", "sfx", "boom" })
            {
                Assert.DoesNotContain(bad, shown, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain(bad, joinedSentences, StringComparison.OrdinalIgnoreCase);
            }

            if (expectedCueKind is not null && expectedCueTarget is not null)
            {
                var cue = Assert.Single(cueBus.Published);
                Assert.Equal(expectedCueKind.Value, cue.Kind);
                Assert.Equal(expectedCueTarget, cue.Target);
            }
            else
            {
                Assert.Empty(cueBus.Published);
            }

            // 流式预览、最终上屏、TTS 全链路不泄漏
            var (streamShown, spoken, previews) = await RunStreamAsync(reply, chunk);
            Assert.Equal(expected, streamShown);
            foreach (var bad in new[] { "〔", "〕", "记进度", "state=", "cue:", "sfx", "boom" })
            {
                Assert.DoesNotContain(bad, spoken, StringComparison.OrdinalIgnoreCase);
                Assert.All(previews, p => Assert.DoesNotContain(bad, p, StringComparison.OrdinalIgnoreCase));
            }
        }
    }

    [Fact]
    public void Unclosed_thinking_tag_with_voice_cue_splits_sentence_before_voice_switch_on_flush()
    {
        const string reply = "先看左边<think>半句〔cue:voice:alice〕后半句";

        Assert.Equal("先看左边半句后半句", StreamingSentenceSplitter.StripControlTags(reply, final: true));

        foreach (var chunk in new[] { 1, 7, 1000 })
        {
            var splitter = new StreamingSentenceSplitter(initialVoiceId: "host");
            var sentences = new List<StreamingSentence>();
            for (var i = 0; i < reply.Length; i += chunk)
            {
                var piece = reply.Substring(i, Math.Min(chunk, reply.Length - i));
                sentences.AddRange(splitter.PushSentences(piece));
            }

            sentences.AddRange(splitter.FlushSentences());

            Assert.Equal(2, sentences.Count);
            Assert.Equal("先看左边半句", sentences[0].Text);
            Assert.Equal("host", sentences[0].VoiceId);
            Assert.False(sentences[0].IsExplicitVoiceCue);
            Assert.Equal("后半句", sentences[1].Text);
            Assert.Equal("alice", sentences[1].VoiceId);
            Assert.True(sentences[1].IsExplicitVoiceCue);
        }
    }

    private static IReadOnlyList<string> SplitAll(params string[] chunks)
    {
        var splitter = new StreamingSentenceSplitter();
        var result = new List<string>();
        foreach (var chunk in chunks)
        {
            result.AddRange(splitter.Push(chunk));
        }

        result.AddRange(splitter.Flush());
        return result;
    }

    private sealed class ChunkedGateway(string reply, int size) : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) => Task.FromResult<IReadOnlyList<string>>(["test-model"]);
        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) => Task.FromResult(reply);
        public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
            MagpieCompletionRequest request,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken)
        {
            for (var i = 0; i < reply.Length; i += size)
            {
                await Task.Yield();
                yield return new MagpieStreamChunk(reply.Substring(i, Math.Min(size, reply.Length - i)));
            }
        }
    }

    private sealed class RecordingTts : ITtsService
    {
        public List<string> Spoken { get; } = [];
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken)
        {
            Spoken.Add(item.SafeText);
            return Task.CompletedTask;
        }

        public void Stop() { }
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public bool IsSpeaking => false;
    }

    private sealed class RecordingShowControlBus : IShowControlBus
    {
        public List<ShowControlCue> Published { get; } = [];

        public bool TryPublish(ShowControlCue cue)
        {
            Published.Add(cue);
            return true;
        }

        public IDisposable Subscribe(Action<ShowControlCue> subscriber) => EmptyDisposable.Instance;

        private sealed class EmptyDisposable : IDisposable
        {
            public static readonly EmptyDisposable Instance = new();
            public void Dispose() { }
        }
    }
}
