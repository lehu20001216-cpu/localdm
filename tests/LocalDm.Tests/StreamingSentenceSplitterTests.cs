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
}
