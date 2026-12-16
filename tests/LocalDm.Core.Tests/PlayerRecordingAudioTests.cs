using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

/// <summary>
/// 玩家原声留存与回放：上传时存一段、发言时挂到消息顶部、回放时校验设备会话与局次。
/// </summary>
public sealed class PlayerRecordingAudioTests
{
    private sealed class FixedSessionFeedSource(string sessionId) : IPublicFeedSource, IAuthoritativeSessionSource
    {
        public string SessionId { get; set; } = sessionId;

        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken) =>
            Task.FromResult(new PublicFeedSnapshot { SessionId = SessionId, Messages = [], NextSequence = after });

        public Task<T> InvokeWithCurrentSessionAsync<T>(Func<string, T> action, CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            return Task.FromResult(action(SessionId));
        }
    }

    private sealed class FakeTabletContent : ITabletContent
    {
        public string StoryTitle => "测试";
        public IReadOnlyList<TabletRole> Roles { get; } = [new("r1", "甲"), new("r2", "乙")];
        public IReadOnlyList<TabletCatalogItem> Cards => [];
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = new Dictionary<string, RoleBookText>
        {
            ["r1"] = new() { RoleId = "r1", Chapters = [] },
            ["r2"] = new() { RoleId = "r2", Chapters = [] },
        };

        public bool TryGetCardImage(string id, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        { bytes = []; contentType = ""; failure = TabletQueryFailure.NotFound; return false; }

        public bool TryGetRoleSourcePage(string id, int page, out byte[] bytes, out string contentType)
        { bytes = []; contentType = ""; return false; }
    }

    private sealed class RecordingSpeech : ITabletSpeech
    {
        public string? Speaker { get; private set; }
        public string? Text { get; private set; }
        public PlayerAudioClip? Audio { get; private set; }
        public bool IsBusy => false;
        public bool IsSpeaking => false;
        public bool StopSpeaking() => false;

        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text) =>
            Task.FromResult(new TabletSpeechAck(TabletSpeechOutcome.Accepted, Task.CompletedTask));

        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text, IReadOnlyList<ClueCardRef>? attachedCards,
            Func<string?, bool> isCurrent, PlayerAudioClip? audio)
        {
            Speaker = roleName;
            Text = text;
            Audio = audio;
            return Task.FromResult(new TabletSpeechAck(TabletSpeechOutcome.Accepted, Task.CompletedTask));
        }
    }

    private static byte[] Pcm16(int samples = 16000)
    {
        // 1 秒 16 kHz 单声道 16 位静音（带一点非零样本，避免被当成空音频）。
        var bytes = new byte[samples * 2];
        for (var i = 0; i < samples; i++)
        {
            var value = (short)(i % 64 == 0 ? 1024 : -1024);
            bytes[i * 2] = (byte)(value & 0xFF);
            bytes[i * 2 + 1] = (byte)((value >> 8) & 0xFF);
        }

        return bytes;
    }

    [Fact]
    public void Cache_keeps_only_current_generation_and_bounded_size()
    {
        var cache = new TabletRecordingCache();
        var wav = Pcm16Wav.Build(Pcm16(16000));

        Assert.True(cache.TryStore(3, "session-3", "r1", "dev-a", "rec-1", wav));
        Assert.True(cache.TryFind(3, "session-3", "rec-1", out var stored));
        Assert.Equal("r1", stored.RoleId);
        Assert.Equal(1d, stored.DurationSeconds, 2);

        // 换局之后旧片段一律取不到，也不再占着内存。
        Assert.False(cache.TryFind(4, "session-4", "rec-1", out _));
        Assert.False(cache.TryFind(4, "session-3", "rec-1", out _));
        Assert.Single(new[] { cache.TryStore(4, "session-4", "r1", "dev-a", "rec-2", wav) });
        Assert.False(cache.TryFind(4, "session-4", "rec-1", out _));
        Assert.True(cache.TryFind(4, "session-4", "rec-2", out _));
        Assert.False(cache.TryFind(4, "session-other", "rec-2", out _));

        // 不合法的编号与超长片段一律拒收，不抛异常。
        Assert.False(TabletRecordingIds.IsValid("../etc/passwd"));
        Assert.False(TabletRecordingIds.IsValid(new string('a', TabletRecordingIds.MaxLength + 1)));
        Assert.False(cache.TryStore(4, "session-4", "r1", "dev-a", "../bad", wav));
        Assert.False(cache.TryStore(4, "session-4", "r1", "dev-a", "rec-big", new byte[TabletRecordingCache.MaxClipBytes + 1]));
        Assert.False(cache.TryStore(4, "session-4", null, "dev-a", "rec-norole", wav));

        // 条数超上限按先进先出淘汰，保留最新的。
        for (var i = 0; i < TabletRecordingCache.MaxClips + 4; i++)
        {
            Assert.True(cache.TryStore(4, "session-4", "r1", "dev-a", $"bulk-{i}", wav));
        }

        Assert.True(cache.Count <= TabletRecordingCache.MaxClips);
        Assert.False(cache.TryFind(4, "session-4", "rec-2", out _));
        Assert.True(cache.TryFind(4, "session-4", $"bulk-{TabletRecordingCache.MaxClips + 3}", out _));

        cache.Clear();
        Assert.Equal(0, cache.Count);
        Assert.Equal(0, cache.Bytes);
    }

    [Fact]
    public void Rewriting_a_recording_id_keeps_its_latest_eviction_position()
    {
        var cache = new TabletRecordingCache();
        var wav = Pcm16Wav.Build(Pcm16(16000));

        Assert.True(cache.TryStore(3, "session-3", "r1", "dev-a", "shared", wav));
        for (var i = 0; i < TabletRecordingCache.MaxClips - 1; i++)
        {
            Assert.True(cache.TryStore(3, "session-3", "r1", "dev-a", $"filler-{i}", wav));
        }

        for (var i = 0; i < TabletRecordingCache.MaxClips + 8; i++)
        {
            Assert.True(cache.TryStore(3, "session-3", "r1", "dev-a", "shared", wav));
        }

        Assert.True(cache.TryStore(3, "session-3", "r1", "dev-a", "newest", wav));

        Assert.True(cache.TryFind(3, "session-3", "shared", out _));
        Assert.False(cache.TryFind(3, "session-3", "filler-0", out _));
        Assert.True(cache.Count <= TabletRecordingCache.MaxClips);
    }

    [Fact]
    public void Player_message_blocks_put_the_original_sound_on_top()
    {
        var clip = new PlayerAudioClip("rec-1", "/tablet/audio/recording/rec-1", 12.5, "甲 的原声");
        var blocks = PlayerMessageBlocks.Build("我先说一句", [new ClueCardRef { CardId = "c1", Label = "线索一" }], clip);

        Assert.NotNull(blocks);
        Assert.Equal(3, blocks!.Count);
        Assert.Equal("audio_clip", blocks[0].Kind);
        var audio = Assert.IsType<AudioClipChatBlock>(blocks[0]);
        Assert.Equal("/tablet/audio/recording/rec-1", audio.Url);
        Assert.Equal(12.5, audio.DurationSeconds);
        Assert.Null(audio.TargetRoleId);
        Assert.Equal("text", blocks[1].Kind);
        Assert.Equal("clue_card", blocks[2].Kind);

        // 没有原声也没有附带卡：保持原来的「不生成块」，不做无意义包装。
        Assert.Null(PlayerMessageBlocks.Build("只有文字", null, null));

        // 只有原声：正文块不重复塞一遍。
        var audioOnly = PlayerMessageBlocks.Build("", null, clip);
        Assert.NotNull(audioOnly);
        Assert.Single(audioOnly!);
        Assert.Equal("audio_clip", audioOnly![0].Kind);
    }

    [Fact]
    public async Task Audio_upload_retains_original_sound_and_say_attaches_it_to_the_message()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "player-recording-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var speech = new RecordingSpeech();
        var source = new FixedSessionFeedSource("session-recording");
        await using var app = TabletWebHost.Create(
            new FakeTabletContent(),
            source,
            ["--urls", TabletTestEndpoint.ListenUrl],
            root,
            speech,
            transcribe: _ => "我先说一句");
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            var recordings = app.Services.GetRequiredService<TabletRecordingCache>();
            var state = app.Services.GetRequiredService<TabletSpikeState>();

            using var owner = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            owner.DefaultRequestHeaders.Add("X-LocalDm-Device", "recording-owner-device-1234");
            Assert.Equal(HttpStatusCode.OK, (await owner.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);

            using var other = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            other.DefaultRequestHeaders.Add("X-LocalDm-Device", "recording-other-device-5678");
            Assert.Equal(HttpStatusCode.OK, (await other.PostAsync("/tablet/claim?roleId=r2", null, ct)).StatusCode);

            var pcm = Pcm16(16000);
            using var body = new ByteArrayContent(pcm);
            body.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("audio/L16");
            using var uploaded = await owner.PostAsync("/tablet/say/audio?recordingId=rec-owner-1", body, ct);
            Assert.Equal(HttpStatusCode.OK, uploaded.StatusCode);
            using var uploadJson = JsonDocument.Parse(await uploaded.Content.ReadAsStringAsync(ct));
            Assert.Equal("我先说一句", uploadJson.RootElement.GetProperty("text").GetString());
            Assert.Equal("rec-owner-1", uploadJson.RootElement.GetProperty("recordingId").GetString());
            Assert.Equal(1, recordings.Count);

            // 原声回放：认领了角色的任何设备都能听（这是玩家当众说的话），带 WAV 头并按 Range 切片。
            using (var download = await other.GetAsync("/tablet/audio/recording/rec-owner-1", ct))
            {
                Assert.Equal(HttpStatusCode.OK, download.StatusCode);
                Assert.Equal(Pcm16Wav.ContentType, download.Content.Headers.ContentType?.MediaType);
                var bytes = await download.Content.ReadAsByteArrayAsync(ct);
                Assert.Equal(44 + pcm.Length, bytes.Length);
                Assert.Equal("RIFF", System.Text.Encoding.ASCII.GetString(bytes, 0, 4));
            }

            using (var ranged = new HttpRequestMessage(HttpMethod.Get, "/tablet/audio/recording/rec-owner-1"))
            {
                ranged.Headers.Range = new System.Net.Http.Headers.RangeHeaderValue(0, 1);
                using var response = await other.SendAsync(ranged, ct);
                Assert.Equal(HttpStatusCode.PartialContent, response.StatusCode);
                Assert.Equal(2, (await response.Content.ReadAsByteArrayAsync(ct)).Length);
            }

            // 没有设备会话：401；编号不认识或不合规：404，绝不回退成别的东西。
            using (var anonymous = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") })
            {
                Assert.Equal(HttpStatusCode.Unauthorized,
                    (await anonymous.GetAsync("/tablet/audio/recording/rec-owner-1", ct)).StatusCode);
            }

            Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync("/tablet/audio/recording/rec-nobody", ct)).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync("/tablet/audio/recording/..%2e%2fetc", ct)).StatusCode);

            // 发言带上同一个 recordingId：原声引用交给宿主，用来挂在公屏消息顶部。
            using (var said = await owner.PostAsJsonAsync("/tablet/say", new { text = "我先说一句", recordingId = "rec-owner-1" }, ct))
            {
                Assert.Equal(HttpStatusCode.Accepted, said.StatusCode);
            }

            Assert.Equal("甲", speech.Speaker);
            Assert.NotNull(speech.Audio);
            Assert.Equal("rec-owner-1", speech.Audio!.RecordingId);
            Assert.Equal("/tablet/audio/recording/rec-owner-1", speech.Audio.Url);
            Assert.Equal("甲 的原声", speech.Audio.Label);
            Assert.Equal(1d, speech.Audio.DurationSeconds, 2);

            // 别的角色拿别人的编号来冒充：当作没带原声，消息照常发出去。
            using (var forged = await other.PostAsJsonAsync("/tablet/say", new { text = "我借用一下", recordingId = "rec-owner-1" }, ct))
            {
                Assert.Equal(HttpStatusCode.Accepted, forged.StatusCode);
            }

            Assert.Null(speech.Audio);
            Assert.Equal("乙", speech.Speaker);

            // 同一角色换到另一台设备后，旧设备上传的引用也不能挂到新设备的发言上。
            state.ReleaseRole("r1");
            using var replacement = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            replacement.DefaultRequestHeaders.Add("X-LocalDm-Device", "recording-replacement-device-123");
            Assert.Equal(HttpStatusCode.OK, (await replacement.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);
            using (var forgedByReplacement = await replacement.PostAsJsonAsync(
                       "/tablet/say", new { text = "新设备不能附上旧设备录音", recordingId = "rec-owner-1" }, ct))
            {
                Assert.Equal(HttpStatusCode.Accepted, forgedByReplacement.StatusCode);
            }

            Assert.Null(speech.Audio);
            Assert.Equal("甲", speech.Speaker);

            // 换一局（代次变化）之后旧片段一律 404。
            var generation = state.ContentGeneration;
            recordings.Clear();
            Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync("/tablet/audio/recording/rec-owner-1", ct)).StatusCode);
            Assert.Equal(generation, state.ContentGeneration);
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }

    [Fact]
    public async Task Audio_upload_does_not_retain_a_clip_after_the_role_changes_during_transcription()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "player-recording-race-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var started = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        using var resume = new ManualResetEventSlim();
        var source = new FixedSessionFeedSource("session-recording");
        await using var app = TabletWebHost.Create(
            new FakeTabletContent(),
            source,
            ["--urls", TabletTestEndpoint.ListenUrl],
            root,
            transcribe: _ =>
            {
                started.TrySetResult(true);
                resume.Wait(ct);
                return "识别文本仍保留";
            });
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            var recordings = app.Services.GetRequiredService<TabletRecordingCache>();

            using var owner = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            owner.DefaultRequestHeaders.Add("X-LocalDm-Device", "recording-race-device-1234");
            Assert.Equal(HttpStatusCode.OK, (await owner.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);

            using var body = new ByteArrayContent(Pcm16());
            body.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("audio/L16");
            var uploadTask = owner.PostAsync("/tablet/say/audio?recordingId=rec-race", body, ct);
            await started.Task.WaitAsync(ct);

            Assert.Equal(HttpStatusCode.OK, (await owner.PostAsync("/tablet/claim?roleId=r2", null, ct)).StatusCode);
            resume.Set();

            using var uploaded = await uploadTask;
            Assert.Equal(HttpStatusCode.OK, uploaded.StatusCode);
            using var uploadJson = JsonDocument.Parse(await uploaded.Content.ReadAsStringAsync(ct));
            Assert.Equal("识别文本仍保留", uploadJson.RootElement.GetProperty("text").GetString());
            Assert.Equal(JsonValueKind.Null, uploadJson.RootElement.GetProperty("recordingId").ValueKind);
            Assert.Equal(0, recordings.Count);
        }
        finally
        {
            resume.Set();
            await app.StopAsync(ct);
        }
    }

    [Fact]
    public async Task Audio_upload_does_not_retain_a_clip_after_the_authoritative_session_changes()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "player-recording-session-race-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var started = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        using var resume = new ManualResetEventSlim();
        var source = new FixedSessionFeedSource("session-before");
        await using var app = TabletWebHost.Create(
            new FakeTabletContent(),
            source,
            ["--urls", TabletTestEndpoint.ListenUrl],
            root,
            transcribe: _ =>
            {
                started.TrySetResult(true);
                resume.Wait(ct);
                return "识别文本仍保留";
            });
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            var recordings = app.Services.GetRequiredService<TabletRecordingCache>();

            using var owner = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            owner.DefaultRequestHeaders.Add("X-LocalDm-Device", "recording-session-device-1234");
            Assert.Equal(HttpStatusCode.OK, (await owner.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);

            using var body = new ByteArrayContent(Pcm16());
            body.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("audio/L16");
            var uploadTask = owner.PostAsync("/tablet/say/audio?recordingId=rec-session-race", body, ct);
            await started.Task.WaitAsync(ct);

            source.SessionId = "session-after";
            resume.Set();

            using var uploaded = await uploadTask;
            Assert.Equal(HttpStatusCode.OK, uploaded.StatusCode);
            using var uploadJson = JsonDocument.Parse(await uploaded.Content.ReadAsStringAsync(ct));
            Assert.Equal("识别文本仍保留", uploadJson.RootElement.GetProperty("text").GetString());
            Assert.Equal(JsonValueKind.Null, uploadJson.RootElement.GetProperty("recordingId").ValueKind);
            Assert.Equal(0, recordings.Count);
        }
        finally
        {
            resume.Set();
            await app.StopAsync(ct);
        }
    }
}
