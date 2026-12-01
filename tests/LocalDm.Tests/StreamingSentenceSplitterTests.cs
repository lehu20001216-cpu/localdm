using LocalDm.Core.Hosting;

namespace LocalDm.Tests;

public sealed class StreamingSentenceSplitterTests
{
    [Fact]
    public void Withholds_leading_proposal_tag_line_until_newline_and_strips_it()
    {
        var splitter = new StreamingSentenceSplitter();

        Assert.Empty(splitter.Push("〔提议："));
        Assert.Empty(splitter.Push("进入下一环节〕"));
        var afterNewline = splitter.Push("\n各位玩家请看线索。");

        Assert.Equal(["各位玩家请看线索。"], afterNewline);
        Assert.Empty(splitter.Flush());
    }

    [Fact]
    public void Splits_at_sentence_boundaries_but_keeps_decimal_numbers_intact()
    {
        var splitter = new StreamingSentenceSplitter();

        var first = splitter.Push("版本 2.5 已就绪。第二句");
        Assert.Equal(["版本 2.5 已就绪。"], first);

        var tail = splitter.Flush();
        Assert.Equal(["第二句"], tail);
    }

    [Fact]
    public void Splits_first_sentence_at_comma_after_twelve_chars_but_keeps_later_commas_intact()
    {
        var splitter = new StreamingSentenceSplitter();

        // 逗号前不足 12 个有效字时不切
        Assert.Empty(splitter.Push("好的，"));
        // 累计超过 12 个有效字后遇到逗号提前切出首句
        var first = splitter.Push("请大家先翻开手边的角色本，");
        Assert.Equal(["好的，请大家先翻开手边的角色本，"], first);

        // 后续句子恢复只在句末标点处切，不再于逗号切分
        Assert.Empty(splitter.Push("读完第一幕以后，再看桌上编号为 M1 的线索，"));
        var second = splitter.Push("准备好了告诉我。");
        Assert.Equal(["读完第一幕以后，再看桌上编号为 M1 的线索，准备好了告诉我。"], second);
        Assert.Empty(splitter.Flush());
    }

    [Fact]
    public void Keeps_thousands_separator_comma_intact_on_first_sentence()
    {
        var splitter = new StreamingSentenceSplitter();
        Assert.Empty(splitter.Push("本案悬赏金额高达 123,"));
        Assert.Empty(splitter.Push("456,"));
        var flushed = splitter.Push("789。");
        Assert.Equal(["本案悬赏金额高达 123,456,789。"], flushed);
        Assert.Empty(splitter.Flush());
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

    [Theory]
    [InlineData("〔提议：控制甲〕测试正文。")]
    [InlineData("测试〔提议：控制甲〕正文。")]
    [InlineData("测试正文。〔提议：控制甲〕")]
    [InlineData("测试正文。\n〔提议：控制甲〕")]
    [InlineData("〔cue:控制甲〕测试正文。")]
    [InlineData("测试〔cue:控制甲〕正文。")]
    [InlineData("测试正文。〔cue:控制甲〕")]
    [InlineData("测试正文。\n〔cue:控制甲〕")]
    public void I01_Removes_control_tags_from_sentence_start_middle_end_and_standalone_trailing_line(string raw)
    {
        Assert.Equal(["测试正文。"], SplitAll(raw));
    }

    [Fact]
    public void I01_Removes_consecutive_tags_and_tags_without_known_prefixes()
    {
        Assert.Equal(["测试正文。"], SplitAll("〔任意状态〕〔〕测试〔甲〕〔cue:乙〕正文。"));
    }

    [Fact]
    public void I01_Preserves_normal_text_before_between_and_after_tags()
    {
        Assert.Equal(["甲乙丙。", "丁"], SplitAll("甲〔隐藏一〕乙〔隐藏二〕丙。丁"));
    }

    [Theory]
    [InlineData("〔提议：测试。〕甲〔cue:内部，\n标点〕乙。尾句")]
    [InlineData("甲乙丙丁戊己庚辛壬癸子丑，测试2.5。尾句〔cue:控制〕")]
    [InlineData("测试金额123,456。〔cue:控制〕尾句")]
    [InlineData("测试2.〔cue:控制〕5。")]
    public void I02_Tag_stripping_produces_identical_sentences_at_every_chunk_boundary(string raw)
    {
        var expected = SplitAll(raw);
        Assert.NotEmpty(expected);
        for (var i = 0; i <= raw.Length; i++)
        {
            Assert.Equal(expected, SplitAll(raw[..i], raw[i..]));
        }
    }

    [Fact]
    public void I02_Character_by_character_streaming_preserves_visible_text_without_tag_leaks()
    {
        const string raw = "〔cue:甲〕测试2.5。正〔提议：乙。\n〕文。尾句";
        Assert.Equal(["测试2.5。", "正文。", "尾句"], SplitAll(raw.Select(ch => ch.ToString()).ToArray()));
    }

    [Fact]
    public void I03_Punctuation_and_newlines_inside_tags_do_not_trigger_sentence_output()
    {
        var splitter = new StreamingSentenceSplitter();
        Assert.Empty(splitter.Push("测试〔提议：甲。乙！丙？丁；戊,己，庚!\n"));
        Assert.Empty(splitter.Push("辛?壬〕"));
        Assert.Equal(["测试正文。"], splitter.Push("正文。"));
        Assert.Empty(splitter.Flush());
    }

    [Theory]
    [InlineData("〔提议：控制。〕")]
    [InlineData(" \n〔cue:控制〕\n〔状态〕 \n")]
    public void I03_Tag_only_input_does_not_emit_empty_or_whitespace_sentences(string raw)
    {
        Assert.Empty(SplitAll(raw));
    }

    [Fact]
    public void I04_Closed_tag_with_exactly_96_internal_characters_is_removed()
    {
        var splitter = new StreamingSentenceSplitter();
        Assert.Empty(splitter.Push("〔" + new string('甲', 96)));
        Assert.Empty(splitter.Push("〕"));
        Assert.Equal(["正文。"], splitter.Push("正文。"));
        Assert.Empty(splitter.Flush());
    }

    [Fact]
    public void I04_Unclosed_tag_overflows_on_the_97th_internal_character()
    {
        var splitter = new StreamingSentenceSplitter();
        var held = "〔" + new string('甲', 95) + "。";
        Assert.Empty(splitter.Push(held));
        // 第97个内部字符触发熔断，先前扣留的句号立即成为正文边界。
        Assert.Equal([held], splitter.Push("乙"));
        Assert.Equal(["乙"], splitter.Flush());
    }

    [Fact]
    public void I04_Overflow_preserves_buffered_characters_without_loss_or_duplication()
    {
        var raw = "正文〔" + new string('甲', 97) + "尾句。";
        Assert.Equal([raw], SplitAll(raw));
    }

    [Fact]
    public void I04_Overflow_recovers_normal_sentence_streaming_and_strips_subsequent_valid_tags()
    {
        var splitter = new StreamingSentenceSplitter();
        var overflow = "〔" + new string('甲', 97);
        Assert.Equal([overflow + "。"], splitter.Push(overflow + "。"));
        Assert.Equal(["后续正文。"], splitter.Push("后续〔cue:控制〕正文。"));
        Assert.Empty(splitter.Flush());
    }

    [Fact]
    public void I04_Overflow_behavior_is_independent_of_chunk_boundaries()
    {
        var overflow = "〔" + new string('甲', 95) + "。";
        var raw = overflow + "乙〔cue:控制〕。";
        string[] expected = [overflow, "乙。"];
        Assert.Equal(expected, SplitAll(raw));
        Assert.Equal(expected, SplitAll(raw.Select(ch => ch.ToString()).ToArray()));
        for (var i = 0; i <= raw.Length; i++)
        {
            Assert.Equal(expected, SplitAll(raw[..i], raw[i..]));
        }
    }

    [Fact]
    public void I05_Flush_discards_unclosed_short_tag_and_preserves_pending_normal_text()
    {
        var splitter = new StreamingSentenceSplitter();
        Assert.Empty(splitter.Push("尚未结束的正文〔cue:控制。"));
        Assert.Equal(["尚未结束的正文"], splitter.Flush());
    }

    [Fact]
    public void I05_Flush_discards_unclosed_tag_with_exactly_96_internal_characters()
    {
        Assert.Equal(["正文"], SplitAll("正文〔" + new string('甲', 96)));
    }

    [Theory]
    [InlineData("〔")]
    [InlineData("〔提议：控制。")]
    public void I05_Flush_of_unclosed_tag_only_input_emits_no_sentence(string raw)
    {
        Assert.Empty(SplitAll(raw));
    }

    [Fact]
    public void I05_Repeated_flush_does_not_duplicate_text_or_release_discarded_tags()
    {
        var splitter = new StreamingSentenceSplitter();
        Assert.Empty(splitter.Push("正文〔未闭合"));
        Assert.Equal(["正文"], splitter.Flush());
        Assert.Empty(splitter.Flush());
        Assert.Empty(splitter.Flush());
    }

    [Fact]
    public void I06_First_sentence_comma_optimization_preserves_12_character_threshold()
    {
        Assert.Equal(12, StreamingSentenceSplitter.FirstSentenceCommaMinChars);
        var shortText = new StreamingSentenceSplitter();
        Assert.Empty(shortText.Push("甲乙丙丁戊己庚辛壬癸子，"));
        Assert.Equal(["甲乙丙丁戊己庚辛壬癸子，"], shortText.Flush());

        var exact = new StreamingSentenceSplitter();
        Assert.Equal(["甲乙丙丁戊己庚辛壬癸子丑，"], exact.Push("甲乙丙丁戊己庚辛壬癸子丑，"));
        Assert.Empty(exact.Flush());
    }

    [Fact]
    public void I06_Tag_characters_do_not_count_toward_first_sentence_comma_threshold()
    {
        var splitter = new StreamingSentenceSplitter();
        Assert.Empty(splitter.Push("甲〔" + new string('乙', 20) + "，〕丙，"));
        Assert.Equal(["甲丙，"], splitter.Flush());

        var exact = new StreamingSentenceSplitter();
        Assert.Equal(["甲乙丙丁戊己庚辛壬癸子丑，"], exact.Push("甲乙丙丁戊己〔cue:控制〕庚辛壬癸子丑，"));
    }

    [Fact]
    public void I06_First_sentence_comma_optimization_does_not_apply_to_later_sentences()
    {
        var splitter = new StreamingSentenceSplitter();
        Assert.Equal(["测试。"], splitter.Push("测试。"));
        Assert.Empty(splitter.Push("甲乙丙丁戊己〔状态〕庚辛壬癸子丑，"));
        Assert.Equal(["甲乙丙丁戊己庚辛壬癸子丑，结束。"], splitter.Push("结束。"));
        Assert.Empty(splitter.Flush());
    }

    [Theory]
    [InlineData("测试2.5。后续", "测试2.5。", "后续")]
    [InlineData("测试123,456。\n后续", "测试123,456。", "后续")]
    [InlineData("测试？\n后续", "测试？", "后续")]
    public void I10_Tag_free_streaming_retains_existing_sentence_splitting_behavior(string raw, string first, string last)
    {
        Assert.Equal([first, last], SplitAll(raw));
        Assert.Equal([first, last], SplitAll(raw.Select(ch => ch.ToString()).ToArray()));
    }

    [Fact]
    public void I10_Digit_followed_by_terminal_period_is_released_on_flush()
    {
        var splitter = new StreamingSentenceSplitter();
        Assert.Empty(splitter.Push("版本2."));
        Assert.Equal(["版本2."], splitter.Flush());
        Assert.Empty(splitter.Flush());
    }
}
