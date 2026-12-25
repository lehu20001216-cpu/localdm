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
        var shown = StreamingSentenceSplitter.StripControlTags(HostReplyProtocol.Extract(result.FullText ?? "").Text).Trim();
        return (shown, string.Concat(tts.Spoken), previews);
    }

    [Theory]
    [InlineData("<thinking_mode>auto</thinking_mode>\n\n现在进入讨论环节。请大家依次发言。", "现在进入讨论环节。请大家依次发言。")]
    [InlineData("<think>internal plan</think>\n好的，请继续。", "好的，请继续。")]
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
    [InlineData("Spring Thaw. 放完我们继续。")]
    [InlineData("A B C D 四个选项请看。")]
    [InlineData("时间上 A<B，所以先看 A。")]
    [InlineData("如果 A<B 且 C>D，那么选第一张。后面还有话。")]
    [InlineData("请看 <A> 和 <B> 两张卡。")]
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

        Assert.Equal(reply, StreamingSentenceSplitter.StripControlTags(reply));
        var streamed = SplitAll(reply.Select(ch => ch.ToString()).ToArray());
        Assert.Equal(
            string.Concat(reply.Where(c => !char.IsWhiteSpace(c))),
            string.Concat(string.Concat(streamed).Where(c => !char.IsWhiteSpace(c))));
    }

    [Theory]
    [InlineData("Respond briefly. 「你好」", "「你好」")]
    [InlineData("Respond briefly. 1. 先看线索", "1. 先看线索")]
    public async Task Exits_english_preamble_on_chinese_quotes_and_digits(string reply, string expected)
    {
        foreach (var chunk in new[] { 1, 3, 7, 1000 })
        {
            var (shown, spoken, previews) = await RunStreamAsync(reply, chunk);
            Assert.Equal(expected, shown);
            Assert.Equal(
                string.Concat(expected.Where(c => !char.IsWhiteSpace(c))),
                string.Concat(spoken.Where(c => !char.IsWhiteSpace(c))));
            Assert.All(previews, p => Assert.DoesNotContain("Respond", p, StringComparison.OrdinalIgnoreCase));
        }

        Assert.Equal(expected, StreamingSentenceSplitter.StripControlTags(reply));
        var streamed = SplitAll(reply.Select(ch => ch.ToString()).ToArray());
        Assert.Equal(
            string.Concat(expected.Where(c => !char.IsWhiteSpace(c))),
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
}
