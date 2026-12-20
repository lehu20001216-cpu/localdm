using System.Buffers.Binary;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;
using LocalDm.Tests;
using Xunit;

namespace LocalDm.Acceptance.Tests;

// REQ-0106（C3）：音频识别接口的字节上限必须为 WAV 头留出余量，
// 满 60 秒 16kHz 单声道 16-bit PCM 再加 44 字节 WAV 头不得返回 413。
public sealed class Req0106AudioLimitTests
{
    private static byte[] BuildSilenceWav(int pcmBytes)
    {
        var wav = new byte[44 + pcmBytes];
        Encoding.ASCII.GetBytes("RIFF").CopyTo(wav, 0);
        BinaryPrimitives.WriteInt32LittleEndian(wav.AsSpan(4, 4), 36 + pcmBytes);
        Encoding.ASCII.GetBytes("WAVE").CopyTo(wav, 8);
        Encoding.ASCII.GetBytes("fmt ").CopyTo(wav, 12);
        BinaryPrimitives.WriteInt32LittleEndian(wav.AsSpan(16, 4), 16);
        BinaryPrimitives.WriteInt16LittleEndian(wav.AsSpan(20, 2), 1); // PCM
        BinaryPrimitives.WriteInt16LittleEndian(wav.AsSpan(22, 2), 1); // mono
        BinaryPrimitives.WriteInt32LittleEndian(wav.AsSpan(24, 4), 16000);
        BinaryPrimitives.WriteInt32LittleEndian(wav.AsSpan(28, 4), 32000);
        BinaryPrimitives.WriteInt16LittleEndian(wav.AsSpan(32, 2), 2);
        BinaryPrimitives.WriteInt16LittleEndian(wav.AsSpan(34, 2), 16);
        Encoding.ASCII.GetBytes("data").CopyTo(wav, 36);
        BinaryPrimitives.WriteInt32LittleEndian(wav.AsSpan(40, 4), pcmBytes);
        return wav;
    }

    [Fact]
    public async Task REQ0106_SixtySecondWavWithHeader_IsNotRejectedWith413()
    {
        var ct = TestContext.Current.CancellationToken;
        var content = new SpikeTabletContent(new TabletSpikeData
        {
            Roles = [new TabletRole("role-a", "甲")],
            Cards = [],
            AssetRoot = Path.GetTempPath(),
            StoryTitle = "音频上限测试",
            RoleBooks = new Dictionary<string, RoleBookText> { ["role-a"] = new() { RoleId = "role-a", Chapters = [] } },
        });
        var feed = new StubFeed("session-req0106");
        await using var app = TabletWebHost.Create(
            content,
            feed,
            ["--urls", TabletTestEndpoint.ListenUrl],
            Path.GetTempPath(),
            transcribe: _ => "合成识别文本");

        var port = await TabletTestEndpoint.StartAsync(app, ct);
        using var http = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
        http.DefaultRequestHeaders.Add("X-LocalDm-Device", "req0106-audio-device-1234");
        var claim = await http.PostAsync("/tablet/claim?roleId=role-a", null, ct);
        Assert.Equal(HttpStatusCode.OK, claim.StatusCode);

        var wavBytes = BuildSilenceWav(16000 * 2 * 60);
        using var body = new ByteArrayContent(wavBytes);
        body.Headers.ContentType = new MediaTypeHeaderValue("audio/wav");
        var audioResponse = await http.PostAsync("/tablet/say/audio", body, ct);
        Assert.NotEqual(HttpStatusCode.RequestEntityTooLarge, audioResponse.StatusCode);
    }

    private sealed class StubFeed(string sessionId) : IPublicFeedSource
    {
        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken) =>
            Task.FromResult(new PublicFeedSnapshot { SessionId = sessionId, Messages = [], NextSequence = 0 });
    }
}
