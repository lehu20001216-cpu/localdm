using LocalDm.Core.Domain;
using LocalDm.Infrastructure.Voice;

namespace LocalDm.Tests;

public sealed class TtsSpokenTextTests
{
    private sealed class RecordingEdge : IEdgeTtsEngine
    {
        public List<string> Texts { get; } = new();

        public bool IsAvailable() => true;

        public Task<bool> TrySpeakAsync(string text, string voice, CancellationToken cancellationToken)
        {
            Texts.Add(text);
            return Task.FromResult(true);
        }

        public void Stop() { }
    }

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
        var edge = new RecordingEdge();
        const string original = "## 第一幕\n- 这是**关键证据**，请看*时间线*与[手册说明](https://example.com/a_b)及`线索编号`。\n> 重点提醒";
        var item = Item(original);

        using var tts = new TtsService(edge);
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
        var edge = new RecordingEdge();
        var item = Item("请复核**最终证据**与_补充记录_。");

        using var tts = new TtsService(edge);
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
        var edge = new RecordingEdge();
        var item = Item("计算 2 * 3 = 6，乘方 2 ** 3 = 8，字段 card_view_state 在 #1号位 生效。");

        using var tts = new TtsService(edge);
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
}
