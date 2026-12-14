using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json;
using LocalDm.Infrastructure.Voice;

namespace LocalDm.Tests;

public sealed class VoiceEnrollmentTests
{
    private const string Prefix = "ld01234567";
    private const string Id = VoiceEnrollmentClient.Model + "-" + Prefix + "-0123456789abcdef";

    private sealed class Wire : HttpMessageHandler
    {
        public List<string> Calls { get; } = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage req, CancellationToken token)
        {
            Assert.Equal(HttpMethod.Post, req.Method);
            Assert.Equal("https://dashscope.aliyuncs.com/api/v1/services/audio/tts/customization", req.RequestUri!.AbsoluteUri);
            Assert.Equal("Bearer", req.Headers.Authorization!.Scheme);
            var body = await req.Content!.ReadFromJsonAsync<JsonElement>(token);
            Assert.Equal("voice-enrollment", body.GetProperty("model").GetString());
            var data = body.GetProperty("input");
            var op = data.GetProperty("action").GetString()!;
            Calls.Add(op);
            if (op == "create_voice")
            {
                Assert.Equal(Prefix, data.GetProperty("prefix").GetString());
                Assert.Equal(VoiceEnrollmentClient.Model, data.GetProperty("target_model").GetString());
                var audio = data.GetProperty("audio").GetString()!;
                Assert.StartsWith("data:audio/wav;base64,", audio);
                VoiceSample.Verify(Convert.FromBase64String(audio.Split(',')[1]));
            }
            else Assert.Equal(Id, data.GetProperty("voice_id").GetString());
            var status = Calls.Count == 2 ? "DEPLOYING" : "OK";
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = op == "delete_voice" ? JsonContent.Create(new { output = new { } })
                    : JsonContent.Create(new { output = new { voice_id = Id, status } })
            };
        }
    }

    private static byte[] Audio(int start = VoiceSample.SampleRate, int gain = 5000)
    {
        var pcm = new byte[VoiceSample.Size];
        for (var i = start; i < pcm.Length / 2; i++)
            System.Buffers.Binary.BinaryPrimitives.WriteInt16LittleEndian(pcm.AsSpan(i * 2), (short)(gain * Math.Sin(i * 0.06)));
        return VoiceSample.AsWave(pcm);
    }

    [Fact]
    public async Task Consent_quality_and_ownership_block_before_network()
    {
        using var wire = new Wire();
        using var http = new HttpClient(wire);
        var client = new VoiceEnrollmentClient("fake", http, DashScopeCosyVoiceOptions.DefaultEndpoint);
        var ct = TestContext.Current.CancellationToken;
        await Assert.ThrowsAsync<InvalidOperationException>(() => client.CreateAsync(Audio(), Prefix, false, ct));
        await Assert.ThrowsAsync<ArgumentException>(() => client.CreateAsync(Audio(), Prefix + "1", true, ct));
        await Assert.ThrowsAsync<ArgumentException>(() => client.CreateAsync(Audio(), "bad/value", true, ct));
        await Assert.ThrowsAsync<ArgumentException>(() => client.DeleteAsync("external", ct));
        Assert.Throws<InvalidOperationException>(() => new VoiceEnrollmentClient("fake", http, "wss://non-vendor.invalid"));
        await Assert.ThrowsAsync<InvalidDataException>(() => client.CreateAsync(Audio(gain: 0), Prefix, true, ct));
        await Assert.ThrowsAsync<InvalidDataException>(() => client.CreateAsync(Audio(start: 0), Prefix, true, ct));
        await Assert.ThrowsAsync<InvalidDataException>(() => client.CreateAsync(Audio(gain: 32767), Prefix, true, ct));
        Assert.Empty(wire.Calls);
    }

    [Fact]
    public async Task Local_protocol_creates_polls_and_deletes_only_its_voice()
    {
        using var wire = new Wire();
        using var http = new HttpClient(wire);
        var client = new VoiceEnrollmentClient("fake", http, DashScopeCosyVoiceOptions.DefaultEndpoint);
        var ct = TestContext.Current.CancellationToken;
        var id = await client.CreateAsync(Audio(), Prefix, true, ct);
        Assert.Equal(VoiceReview.Waiting, await client.QueryAsync(id, ct));
        Assert.Equal(VoiceReview.Ready, await client.QueryAsync(id, ct));
        await client.DeleteAsync(id, ct);
        Assert.Equal(["create_voice", "query_voice", "query_voice", "delete_voice"], wire.Calls);
    }
}
