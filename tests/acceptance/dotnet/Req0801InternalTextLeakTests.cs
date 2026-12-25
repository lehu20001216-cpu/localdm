using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;

namespace LocalDm.Acceptance.Tests;

// REQ-0801：模型的内部文字不上屏、不朗读。三种样式来自 12-19 真实那局的公屏记录（内容已换成合成句子）。
public sealed class Req0801InternalTextLeakTests
{
    /// <summary>按真实路径走一遍：流式预览、最终上屏文字、送去朗读的句子。</summary>
    private static async Task<(string Shown, string Spoken, List<string> Previews)> RunAsync(string reply, int chunk)
    {
        var tts = new RecordingTts();
        var previews = new List<string>();
        var result = await new HostDirector(new ScriptedGateway(reply, chunk), tts).StreamGenerateAndSpeakAsync(
            "test-model", [new MagpieMessage { Role = "user", Content = "你好" }], autoRead: true, voiceId: null,
            raw => previews.Add(StreamingSentenceSplitter.StripControlTags(HostReplyProtocol.ExtractPreview(raw))),
            TestContext.Current.CancellationToken);
        var shown = StreamingSentenceSplitter.StripControlTags(HostReplyProtocol.Extract(result.FullText ?? "").Text).Trim();
        return (shown, string.Concat(tts.Spoken), previews);
    }

    [Theory]
    [InlineData("<thinking_mode>auto</thinking_mode>\n\n现在进入讨论环节。请大家依次发言。", "现在进入讨论环节。请大家依次发言。")]
    [InlineData("<br>好的，我记下了。下一位请说。", "好的，我记下了。下一位请说。")]
    [InlineData("Speaker unknown? \"你好\". Respond briefly, address table, remind current step: decision about water, then intro.你好，我在。现在还在讨论环节。", "你好，我在。现在还在讨论环节。")]
    [InlineData("〔记进度：id=cp-1|state=solved〕好的，继续往下看。", "好的，继续往下看。")]
    public async Task REQ0801_内部文字不上屏也不朗读(string reply, string expected)
    {
        foreach (var chunk in new[] { 1, 7, 1000 })
        {
            var (shown, spoken, previews) = await RunAsync(reply, chunk);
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
    public async Task REQ0801_正常的话一个字不少(string reply)
    {
        foreach (var chunk in new[] { 1, 7, 1000 })
        {
            Assert.Equal(reply, (await RunAsync(reply, chunk)).Shown);
        }
    }

    [Fact]
    public async Task REQ0801_换行标签变成换行而不是把两句粘在一起()
    {
        var (shown, _, _) = await RunAsync("先看左边那张。<br/>再看右边那张。", 3);
        Assert.Equal(["先看左边那张。", "再看右边那张。"], shown.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries));
    }

    private sealed class ScriptedGateway(string reply, int size) : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) => Task.FromResult<IReadOnlyList<string>>(["test-model"]);
        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) => Task.FromResult(reply);
        public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(MagpieCompletionRequest request,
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
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) { Spoken.Add(item.SafeText); return Task.CompletedTask; }
        public void Stop() { }
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public bool IsSpeaking => false;
    }
}
