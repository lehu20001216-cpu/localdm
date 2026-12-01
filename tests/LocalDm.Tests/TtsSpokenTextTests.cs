using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;
using LocalDm.Infrastructure.Voice;

namespace LocalDm.Tests;

public sealed class TtsSpokenTextTests
{
    private sealed class AvailableEdge : IEdgeTtsEngine
    {
        public bool IsAvailable() => true;

        public Task<bool> TrySpeakAsync(string text, string voice, CancellationToken cancellationToken) => Task.FromResult(false);

        public void Stop() { }
    }

    private sealed class RecordingSynthesizer : IEdgeTtsSynthesizer
    {
        public List<string> Texts { get; } = [];

        public Task<byte[]?> SynthesizeMp3Async(string text, string voice, CancellationToken cancellationToken)
        {
            Texts.Add(text);
            return Task.FromResult<byte[]?>(null);
        }

        public void Reset() { }
    }

    private static TtsService CreateTestTts(RecordingSynthesizer synthesizer, AudioMixerHost mixer) =>
        new(
            new AvailableEdge(),
            synthesizer,
            mixer,
            (_, _, _, onPlaybackStarted) =>
            {
                onPlaybackStarted?.Invoke();
                return Task.CompletedTask;
            });

    private static SpeechItem Item(string text) => new()
    {
        SpeechId = "sp-md",
        RequestId = "req-1",
        GenerationId = "gen-1",
        SafeText = text,
    };

    [Fact]
    public async Task Speak_strips_markdown_emphasis_headings_bullets_and_links_before_tts()
    {
        var edge = new RecordingSynthesizer();
        using var mixer = new AudioMixerHost(openOutputDevice: false);
        const string original = "## 第一幕\n- 这是**关键证据**，请看*时间线*与[手册说明](https://example.com/a_b)及`线索编号`。\n> 重点提醒";
        var item = Item(original);

        using var tts = CreateTestTts(edge, mixer);
        await tts.SpeakAsync(item, "zh-CN-YunxiNeural", TestContext.Current.CancellationToken);

        var spoken = string.Join("\n", edge.Texts);
        Assert.DoesNotContain("**", spoken, StringComparison.Ordinal);
        Assert.DoesNotContain("*", spoken, StringComparison.Ordinal);
        Assert.DoesNotContain("##", spoken, StringComparison.Ordinal);
        Assert.DoesNotContain("`", spoken, StringComparison.Ordinal);
        Assert.DoesNotContain("https://example.com", spoken, StringComparison.Ordinal);
        Assert.DoesNotContain("> 重点", spoken, StringComparison.Ordinal);
        Assert.Contains("第一幕", spoken, StringComparison.Ordinal);
        Assert.Contains("关键证据", spoken, StringComparison.Ordinal);
        Assert.Contains("时间线", spoken, StringComparison.Ordinal);
        Assert.Contains("手册说明", spoken, StringComparison.Ordinal);
        Assert.Contains("线索编号", spoken, StringComparison.Ordinal);
        Assert.Contains("重点提醒", spoken, StringComparison.Ordinal);

        // 对话原文字段不可被改写。
        Assert.Equal(original, item.SafeText);
    }

    [Fact]
    public async Task Replay_uses_same_markdown_stripping_as_live_speech()
    {
        var edge = new RecordingSynthesizer();
        using var mixer = new AudioMixerHost(openOutputDevice: false);
        var item = Item("请复核**最终证据**与_补充记录_。");

        using var tts = CreateTestTts(edge, mixer);
        await tts.ReplayAsync(item, "zh-CN-YunxiNeural", TestContext.Current.CancellationToken);

        var spoken = string.Join("\n", edge.Texts);
        Assert.DoesNotContain("**", spoken, StringComparison.Ordinal);
        Assert.DoesNotContain("_", spoken, StringComparison.Ordinal);
        Assert.Contains("最终证据", spoken, StringComparison.Ordinal);
        Assert.Contains("补充记录", spoken, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Literal_math_asterisks_and_snake_case_identifiers_are_preserved()
    {
        var edge = new RecordingSynthesizer();
        using var mixer = new AudioMixerHost(openOutputDevice: false);
        var item = Item("计算 2 * 3 = 6，乘方 2 ** 3 = 8，字段 card_view_state 在 #1号位 生效。");

        using var tts = CreateTestTts(edge, mixer);
        await tts.SpeakAsync(item, "zh-CN-YunxiNeural", TestContext.Current.CancellationToken);

        var spoken = string.Join("\n", edge.Texts);
        Assert.Contains("2 * 3 = 6", spoken, StringComparison.Ordinal);
        Assert.Contains("2 ** 3 = 8", spoken, StringComparison.Ordinal);
        Assert.Contains("card_view_state", spoken, StringComparison.Ordinal);
        Assert.Contains("#1号位", spoken, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("请于 3:00 前到 K16 房间，第2幕开始。", "请于 3点整 前到 K 16 房间，第二幕开始。")]
    [InlineData("时间在 09:05 到 14:30 之间，查看 A-03 与 AB12。", "时间在 9点零5分 到 14点30分 之间，查看 A 零三 与 AB 12。")]
    [InlineData("第10页写着 2026年 3~5人参与。", "第十页写着 二零二六年 3到5人参与。")]
    public void Normalize_handles_times_ordinals_years_ranges_and_alphanumeric_codes(string raw, string expected)
    {
        Assert.Equal(expected, TtsSpokenText.Normalize(raw));
    }

    [Theory]
    [InlineData("〔提议：控制甲〕测试正文。")]
    [InlineData("测试〔提议：控制甲〕正文。")]
    [InlineData("测试正文。〔提议：控制甲〕")]
    [InlineData("测试正文。\n〔提议：控制甲〕")]
    [InlineData("〔cue:控制甲〕测试正文。")]
    [InlineData("测试〔cue:控制甲〕正文。")]
    [InlineData("测试正文。〔cue:控制甲〕")]
    [InlineData("测试正文。\n〔cue:控制甲〕")]
    [InlineData("测试〔cue:控制甲。\n下一行〕正文。")]
    public void I07_Normalize_removes_proposal_and_cue_tags_from_all_text_positions(string raw)
    {
        Assert.Equal("测试正文。", TtsSpokenText.Normalize(raw));
    }

    [Fact]
    public void I07_Normalize_removes_consecutive_and_empty_control_tags()
    {
        Assert.Equal("正文。", TtsSpokenText.Normalize("〔提议：〕〔cue:〕正文。〔cue:控制〕〔提议：控制〕"));
        Assert.Equal(string.Empty, TtsSpokenText.Normalize("〔提议：〕〔cue:控制〕"));
    }

    [Theory]
    [InlineData("提议：")]
    [InlineData("cue:")]
    public void I07_Normalize_removes_control_tags_with_exactly_120_content_characters(string prefix)
    {
        Assert.Equal("正文。", TtsSpokenText.Normalize("正文。〔" + prefix + new string('甲', 120) + "〕"));
    }

    [Fact]
    public void I08_Normalize_preserves_normal_text_around_control_tags()
    {
        Assert.Equal("甲乙丙。", TtsSpokenText.Normalize("甲〔cue:控制一〕乙〔提议：控制二〕丙。"));
        Assert.Equal("正文 3点整。", TtsSpokenText.Normalize("正文 3:00〔cue:控制〕。"));
        Assert.Equal("正常强调", TtsSpokenText.Normalize("**正常〔cue:控制〕强调**"));
        Assert.Equal("正文", TtsSpokenText.Normalize("〔cue:含有**和\n> 的控制内容〕## 正文"));
    }

    [Theory]
    [InlineData("甲〔普通注记〕乙。")]
    [InlineData("甲（普通注记）乙。")]
    [InlineData("甲[普通注记]乙。")]
    [InlineData("甲〔提议:普通注记〕乙。")]
    [InlineData("甲〔Cue:普通注记〕乙。")]
    public void I08_Normalize_does_not_remove_unrelated_bracketed_text(string raw)
    {
        Assert.Equal(raw, TtsSpokenText.Normalize(raw));
    }

    [Theory]
    [InlineData("提议：")]
    [InlineData("cue:")]
    public void I08_Control_tag_regex_does_not_remove_unclosed_or_overlength_tags(string prefix)
    {
        var unclosed = "正文〔" + prefix + "未闭合";
        var overlength = "正文〔" + prefix + new string('甲', 121) + "〕";
        Assert.Equal(unclosed, TtsSpokenText.Normalize(unclosed));
        Assert.Equal(overlength, TtsSpokenText.Normalize(overlength));
    }

    [Fact]
    public void I08_Control_tag_normalization_is_idempotent()
    {
        var once = TtsSpokenText.Normalize("甲〔cue:控制〕乙〔提议：控制〕丙。");
        Assert.Equal("甲乙丙。", once);
        Assert.Equal(once, TtsSpokenText.Normalize(once));
    }

    private static string SplitAndNormalize(string raw)
    {
        var splitter = new StreamingSentenceSplitter();
        var pieces = new List<string>();
        foreach (var ch in raw)
        {
            pieces.AddRange(splitter.Push(ch.ToString()));
        }

        pieces.AddRange(splitter.Flush());
        return string.Concat(pieces.Select(TtsSpokenText.Normalize));
    }

    [Theory]
    [InlineData("〔提议：控制甲〕测试正文。")]
    [InlineData("测试〔提议：控制甲〕正文。")]
    [InlineData("测试正文。〔提议：控制甲〕")]
    [InlineData("测试正文。\n〔提议：控制甲〕")]
    [InlineData("〔cue:控制甲〕测试正文。")]
    [InlineData("测试〔cue:控制甲〕正文。")]
    [InlineData("测试正文。〔cue:控制甲〕")]
    [InlineData("测试正文。\n〔cue:控制甲〕")]
    public void I09_Splitter_and_normalizer_produce_zero_control_tag_leaks_for_predefined_valid_inputs(string raw)
    {
        var spoken = SplitAndNormalize(raw);
        Assert.DoesNotContain("〔", spoken, StringComparison.Ordinal);
        Assert.DoesNotContain("〕", spoken, StringComparison.Ordinal);
        Assert.DoesNotContain("控制甲", spoken, StringComparison.Ordinal);
        Assert.Equal("测试正文。", spoken);
    }

    [Fact]
    public void I09_End_to_end_tag_removal_preserves_expected_nonempty_spoken_text()
    {
        const string raw = "〔cue:控制甲〕测试〔提议：控制乙。\n〕正文。尾句\n〔cue:控制丙〕";
        var spoken = SplitAndNormalize(raw);
        Assert.Equal("测试正文。尾句", spoken);
        Assert.DoesNotContain("控制", spoken, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(null, "")]
    [InlineData("", "")]
    [InlineData("  **正文**  ", "正文")]
    [InlineData("第2幕，3:00，K16。", "第二幕，3点整，K 16。")]
    [InlineData("计算 2 * 3 = 6。", "计算 2 * 3 = 6。")]
    public void I10_Tag_free_text_retains_existing_tts_normalization_behavior(string? raw, string expected)
    {
        Assert.Equal(expected, TtsSpokenText.Normalize(raw));
    }
}
