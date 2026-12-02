using LocalDm.App.PcUi;

namespace LocalDm.UiTests;

/// <summary>
/// 电脑端同源音频的 Range 处理：播放器拖动进度会发 Range，
/// 回错状态码或错切片会让拖动跳回开头，所以这里逐条钉住。
/// </summary>
public sealed class PcAudioRangeTests
{
    private static PcAudioPayload Payload(int length) => new("audio/wav", Enumerable.Range(0, length).Select(i => (byte)i).ToArray());

    [Fact]
    public void Whole_body_is_served_when_no_range_is_asked()
    {
        var response = PcAudioResource.Build(Payload(10), null);

        Assert.Equal(200, response.StatusCode);
        Assert.Equal(10, response.Body.Length);
        Assert.Equal("bytes", response.Headers["Accept-Ranges"]);
        Assert.Equal("audio/wav", response.Headers["Content-Type"]);
        Assert.False(response.Headers.ContainsKey("Content-Range"));
    }

    [Theory]
    [InlineData("bytes=0-1", 0, 2)]
    [InlineData("bytes=4-", 4, 6)]
    [InlineData("bytes=-3", 7, 3)]
    [InlineData("bytes=2-999", 2, 8)]
    public void Valid_single_range_returns_partial_content(string header, int expectedStart, int expectedLength)
    {
        var response = PcAudioResource.Build(Payload(10), header);

        Assert.Equal(206, response.StatusCode);
        Assert.Equal(expectedStart, response.Body[0]);
        Assert.Equal(expectedLength, response.Body.Length);
        Assert.Equal($"bytes {expectedStart}-{expectedStart + expectedLength - 1}/10", response.Headers["Content-Range"]);
    }

    [Theory]
    [InlineData("items=0-1")]
    [InlineData("bytes=0-1,4-5")]
    [InlineData("bytes=99-")]
    [InlineData("bytes=5-2")]
    [InlineData("bytes=abc-def")]
    public void Malformed_or_out_of_range_falls_back_to_the_whole_body(string header)
    {
        var response = PcAudioResource.Build(Payload(10), header);

        Assert.Equal(200, response.StatusCode);
        Assert.Equal(10, response.Body.Length);
    }

    [Fact]
    public void Read_requires_a_shell()
    {
        Assert.Throws<ArgumentNullException>(() => PcAudioResource.Read(null!, "/audio/recording/rec-1"));
    }
}
