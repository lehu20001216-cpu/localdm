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
}
