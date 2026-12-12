using LocalDm.Core.Tablet;
using LocalDm.Tablet;
using System.Net;
using System.Net.Http;
using System.IO;
using System.Net.Http.Json;
using Microsoft.Extensions.DependencyInjection;
using LocalDm.Core.Domain;

namespace LocalDm.Tests;

public sealed class TabletFloorQueueTests
{
    private sealed class FakeTabletContent : ITabletContent
    {
        public string StoryTitle => "测试";
        public IReadOnlyList<TabletRole> Roles { get; } = [new("r1", "甲")];
        public IReadOnlyList<TabletCatalogItem> Cards => [];
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = new Dictionary<string, RoleBookText> { ["r1"] = new() { RoleId = "r1", Chapters = [] } };
        public bool TryGetCardImage(string id, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        { bytes = []; contentType = ""; failure = TabletQueryFailure.NotFound; return false; }
        public bool TryGetRoleSourcePage(string id, int page, out byte[] bytes, out string contentType)
        { bytes = []; contentType = ""; return false; }
    }
    private sealed class RecordingSpeech : ITabletSpeech
    {
        public string? Speaker { get; private set; }
        public string? Text { get; private set; }
        public bool IsBusy => false;
        public bool IsSpeaking => false;
        public bool StopSpeaking() => false;
        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text)
        {
            Speaker = roleName;
            Text = text;
            return Task.FromResult(new TabletSpeechAck(TabletSpeechOutcome.Accepted, Task.CompletedTask));
        }
    }

    private sealed class ManualTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        private DateTimeOffset _utcNow = utcNow;
        public override DateTimeOffset GetUtcNow() => _utcNow;
        public void Advance(TimeSpan elapsed) => _utcNow += elapsed;
    }

    [Fact]
    public async Task Audio_result_is_confirmed_through_the_existing_role_speech_path()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "tablet-audio-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var speech = new RecordingSpeech();
        float[]? captured = null;
        await using var app = TabletWebHost.Create(new FakeTabletContent(), new EmptyPublicFeedSource(), ["--urls", TabletTestEndpoint.ListenUrl], root, speech,
            transcribe: samples => { captured = samples; return "大家好"; });
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
        client.DefaultRequestHeaders.Add("X-LocalDm-Device", "audio-test-device-123456789");
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);
        var floor = app.Services.GetRequiredService<TabletFloorQueue>();
        var generation = app.Services.GetRequiredService<TabletSpikeState>().ContentGeneration;
        using (var started = await client.PostAsJsonAsync(
            "/tablet/say/started",
            new { sessionId = "", generation, roleId = "r1" },
            ct))
        {
            Assert.Equal(HttpStatusCode.Accepted, started.StatusCode);
        }
        Assert.True(floor.IsTabletRecording(generation));
        using var wav = new MemoryStream();
        using (var writer = new BinaryWriter(wav, System.Text.Encoding.ASCII, true))
        {
            writer.Write(System.Text.Encoding.ASCII.GetBytes("RIFF")); writer.Write(38);
            writer.Write(System.Text.Encoding.ASCII.GetBytes("WAVEfmt ")); writer.Write(16);
            writer.Write((short)1); writer.Write((short)1); writer.Write(16000); writer.Write(32000);
            writer.Write((short)2); writer.Write((short)16);
            writer.Write(System.Text.Encoding.ASCII.GetBytes("data")); writer.Write(2); writer.Write((short)16384);
        }
        using var audio = new ByteArrayContent(wav.ToArray());
        audio.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("audio/wav");
        using var recognized = await client.PostAsync("/tablet/say/audio", audio, ct);
        Assert.Equal(HttpStatusCode.OK, recognized.StatusCode);
        Assert.False(floor.IsTabletRecording(generation));
        Assert.Equal(new[] { 0.5f }, captured);
        Assert.Null(speech.Text);
        Assert.Contains("大家好", await recognized.Content.ReadAsStringAsync(ct));
        using (var started = await client.PostAsJsonAsync(
            "/tablet/say/started",
            new { sessionId = "", generation, roleId = "r1" },
            ct))
        {
            Assert.Equal(HttpStatusCode.Accepted, started.StatusCode);
        }
        Assert.True(floor.IsTabletRecording(generation));
        Assert.Equal(HttpStatusCode.Accepted, (await client.PostAsJsonAsync("/tablet/say", new { text = "大家好" }, ct)).StatusCode);
        Assert.False(floor.IsTabletRecording(generation));
        Assert.Equal("甲", speech.Speaker);
        Assert.Equal("大家好", speech.Text);
        await app.StopAsync(ct);
    }

    [Fact]
    public async Task Whisper_audio_transcription_does_not_end_the_public_recording_or_store_a_public_clip()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "tablet-whisper-audio-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var speech = new RecordingSpeech();
        await using var app = TabletWebHost.Create(
            new FakeTabletContent(), new EmptyPublicFeedSource(), ["--urls", TabletTestEndpoint.ListenUrl], root, speech,
            transcribe: _ => "私聊语音草稿");
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
        client.DefaultRequestHeaders.Add("X-LocalDm-Device", "whisper-audio-device-123456");
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);

        var floor = app.Services.GetRequiredService<TabletFloorQueue>();
        var generation = app.Services.GetRequiredService<TabletSpikeState>().ContentGeneration;
        using (var started = await client.PostAsJsonAsync(
            "/tablet/say/started",
            new { sessionId = "", generation, roleId = "r1" },
            ct))
        {
            Assert.Equal(HttpStatusCode.Accepted, started.StatusCode);
        }
        Assert.True(floor.IsTabletRecording(generation));

        using var wav = BuildWav(16000, 1, [1000, -1000]);
        using var privateAudio = new ByteArrayContent(wav.ToArray());
        privateAudio.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("audio/wav");
        privateAudio.Headers.Add("x-localdm-whisper-transcription", "1");
        using var recognized = await client.PostAsync("/tablet/say/audio", privateAudio, ct);

        Assert.Equal(HttpStatusCode.OK, recognized.StatusCode);
        Assert.Contains("私聊语音草稿", await recognized.Content.ReadAsStringAsync(ct));
        Assert.True(floor.IsTabletRecording(generation));
        Assert.Equal(0, app.Services.GetRequiredService<TabletRecordingCache>().Count);
        Assert.Null(speech.Text);
        await app.StopAsync(ct);
    }

    [Fact]
    public async Task Late_old_recording_start_and_end_do_not_clear_new_recording()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "tablet-recording-end-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        await using var app = TabletWebHost.Create(
            new FakeTabletContent(),
            new EmptyPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl],
            root,
            new RecordingSpeech());
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
        client.DefaultRequestHeaders.Add("X-LocalDm-Device", "recording-end-device-123456");
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);

        var floor = app.Services.GetRequiredService<TabletFloorQueue>();
        var generation = app.Services.GetRequiredService<TabletSpikeState>().ContentGeneration;
        using (var oldStarted = await client.PostAsJsonAsync(
            "/tablet/say/started",
            new { sessionId = "", generation, roleId = "r1", recordingId = "recording-old", recordingSeq = 1 },
            ct))
        {
            Assert.Equal(HttpStatusCode.Accepted, oldStarted.StatusCode);
        }
        using (var newStarted = await client.PostAsJsonAsync(
            "/tablet/say/started",
            new { sessionId = "", generation, roleId = "r1", recordingId = "recording-new", recordingSeq = 2 },
            ct))
        {
            Assert.Equal(HttpStatusCode.Accepted, newStarted.StatusCode);
        }
        using (var lateStarted = await client.PostAsJsonAsync(
            "/tablet/say/started",
            new { sessionId = "", generation, roleId = "r1", recordingId = "recording-old", recordingSeq = 1 },
            ct))
        {
            Assert.Equal(HttpStatusCode.Accepted, lateStarted.StatusCode);
        }

        using var lateEnded = await client.PostAsJsonAsync(
            "/tablet/say/ended",
            new { recordingId = "recording-old", recordingSeq = 1 },
            ct);

        Assert.Equal(HttpStatusCode.Accepted, lateEnded.StatusCode);
        Assert.True(floor.IsTabletRecording(generation));

        using var lateAudio = await client.PostAsync(
            "/tablet/say/audio?recordingId=recording-old&recordingSeq=1",
            new ByteArrayContent([0, 0]),
            ct);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, lateAudio.StatusCode);
        Assert.True(floor.IsTabletRecording(generation));

        using var lateText = await client.PostAsJsonAsync(
            "/tablet/say",
            new { text = "旧录音转写", recordingId = "recording-old", recordingSeq = 1 },
            ct);
        Assert.Equal(HttpStatusCode.Accepted, lateText.StatusCode);
        Assert.True(floor.IsTabletRecording(generation));

        using var newEnded = await client.PostAsJsonAsync(
            "/tablet/say/ended",
            new { recordingId = "recording-new", recordingSeq = 2 },
            ct);
        Assert.Equal(HttpStatusCode.Accepted, newEnded.StatusCode);
        Assert.False(floor.IsTabletRecording(generation));
    }

    [Fact]
    public async Task Idle_stream_flushes_a_comment_before_the_tablet_connect_timeout()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Directory.CreateTempSubdirectory("tablet-idle-");
        try
        {
            await using var app = TabletWebHost.Create(new FakeTabletContent(), new EmptyPublicFeedSource(),
                ["--urls", TabletTestEndpoint.ListenUrl], root.FullName);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add("X-LocalDm-Device", "idle-stream-device-123456789");
            var role = app.Services.GetRequiredService<TabletSpikeState>().Roles[0];
            (await client.PostAsync($"/tablet/claim?roleId={Uri.EscapeDataString(role.RoleId)}", null, ct))
                .EnsureSuccessStatusCode();
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromSeconds(6));
            using var response = await client.GetAsync("/tablet/events", HttpCompletionOption.ResponseHeadersRead, timeout.Token);
            using var reader = new StreamReader(await response.Content.ReadAsStreamAsync(timeout.Token));
            Assert.Equal(": connected", await reader.ReadLineAsync(timeout.Token));
            Assert.Equal("", await reader.ReadLineAsync(timeout.Token));
        }
        finally
        {
            root.Delete(recursive: true);
        }
    }

    [Fact]
    public async Task Floor_endpoint_requires_admin_for_skip_and_stream_replays_changes()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "tablet-floor-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        await using var app = TabletWebHost.Create(new FakeTabletContent(), new EmptyPublicFeedSource(), ["--urls", TabletTestEndpoint.ListenUrl], root);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
        client.DefaultRequestHeaders.Add("X-LocalDm-Device", "floor-test-device-123456789");
        var role = app.Services.GetRequiredService<TabletSpikeState>().Roles[0];
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync($"/tablet/claim?roleId={Uri.EscapeDataString(role.RoleId)}", null, ct)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsync("/tablet/floor/skip", null, ct)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/floor/raise", null, ct)).StatusCode);
        await Task.Delay(500, ct);
        using var request = new HttpRequestMessage(HttpMethod.Get, "/tablet/events");
        request.Headers.Add("Last-Event-ID", "0");
        using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
        Assert.Equal("text/event-stream", response.Content.Headers.ContentType?.MediaType);
        using var reader = new StreamReader(await response.Content.ReadAsStreamAsync(ct));
        var lines = new List<string>();
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(5));
        while (!lines.Any(l => l == "event: floor")) lines.Add((await reader.ReadLineAsync(timeout.Token))!);
        Assert.Contains(lines, l => l.StartsWith("id: "));
        var lastId = long.Parse(lines.Last(l => l.StartsWith("id: "))[4..]);
        response.Dispose();
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/floor/lower", null, ct)).StatusCode);
        await Task.Delay(500, ct);
        using var reconnect = new HttpRequestMessage(HttpMethod.Get, "/tablet/events");
        reconnect.Headers.Add("Last-Event-ID", lastId.ToString());
        using var resumed = await client.SendAsync(reconnect, HttpCompletionOption.ResponseHeadersRead, ct);
        using var resumedReader = new StreamReader(await resumed.Content.ReadAsStreamAsync(ct));
        using var heartbeatTimeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        heartbeatTimeout.CancelAfter(TimeSpan.FromSeconds(20));
        string? line;
        var receivedId = lastId;
        var sawFloor = false;
        do
        {
            line = await resumedReader.ReadLineAsync(heartbeatTimeout.Token);
            if (line?.StartsWith("id: ") == true)
            {
                var nextId = long.Parse(line[4..]);
                Assert.True(nextId > receivedId);
                receivedId = nextId;
            }
            if (line == "event: floor") sawFloor = true;
        } while (line != ": heartbeat");
        Assert.True(sawFloor);
        resumed.Dispose();
        await app.StopAsync(ct);
    }

    [Fact]
    public void Raise_lower_done_skip_and_generation_preserve_order()
    {
        var floor = new TabletFloorQueue();
        var a = new TabletRole("a", "甲");
        var b = new TabletRole("b", "乙");
        var c = new TabletRole("c", "丙");
        floor.Change(1, "raise", a);
        floor.Change(1, "raise", b);
        floor.Change(1, "raise", c);
        floor.Change(1, "raise", a);
        floor.Change(1, "done", b);
        Assert.Equal(new[] { "a", "b", "c" }, floor.Read(1).Roles.Select(r => r.RoleId));
        floor.Change(1, "done", a);
        floor.Change(1, "lower", c);
        Assert.Equal(new[] { "b" }, floor.Read(1).Roles.Select(r => r.RoleId));
        floor.Change(1, "skip");
        Assert.Empty(floor.Read(1).Roles);
        floor.Change(1, "raise", a);
        Assert.Empty(floor.Read(2).Roles);
    }

    [Fact]
    public void Priority_speaker_event_follows_the_fifo_queue_head()
    {
        var floor = new TabletFloorQueue();
        var a = new TabletRole("a", "甲");
        var b = new TabletRole("b", "乙");
        var heads = new List<string?>();
        floor.PrioritySpeakerChanged += role => heads.Add(role?.DisplayName);

        floor.Change(1, "raise", a);
        floor.Change(1, "raise", b);
        floor.Change(1, "done", a);

        Assert.Equal(new[] { "甲", "乙" }, heads);
        Assert.Equal("乙", floor.Read(1).Roles[0].DisplayName);
    }

    [Fact]
    public void Host_can_prioritize_a_queued_role_and_advance_removes_the_current_speaker()
    {
        var floor = new TabletFloorQueue();
        var a = new TabletRole("a", "甲");
        var b = new TabletRole("b", "乙");
        var c = new TabletRole("c", "丙");
        floor.Change(1, "raise", a);
        floor.Change(1, "raise", b);
        floor.Change(1, "raise", c);

        floor.Change(1, "select", c);
        Assert.Equal(new[] { "c", "a", "b" }, floor.Read(1).Roles.Select(role => role.RoleId));

        floor.Change(1, "skip");
        Assert.Equal(new[] { "a", "b" }, floor.Read(1).Roles.Select(role => role.RoleId));
        floor.Change(1, "select", new TabletRole("missing", "无"));
        Assert.Equal(new[] { "a", "b" }, floor.Read(1).Roles.Select(role => role.RoleId));
    }

    [Fact]
    public void Tablet_recording_lease_keeps_the_gate_at_forty_six_seconds_and_expires_after_seventy()
    {
        var clock = new ManualTimeProvider(DateTimeOffset.Parse("2026-12-01T12:00:00Z"));
        var floor = new TabletFloorQueue(clock);
        floor.StartTabletRecording("device-a", 1);
        floor.StartTabletRecording("device-b", 1);

        floor.EndTabletRecording("device-a", 2);
        Assert.True(floor.IsTabletRecording(1));
        floor.EndTabletRecording("device-a", 1);
        Assert.True(floor.IsTabletRecording(1));

        clock.Advance(TimeSpan.FromSeconds(46));
        Assert.True(floor.IsTabletRecording(1));
        clock.Advance(TimeSpan.FromSeconds(23));
        Assert.True(floor.IsTabletRecording(1));
        clock.Advance(TimeSpan.FromSeconds(1));
        Assert.False(floor.IsTabletRecording(1));
    }

    [Fact]
    public async Task Sse_pushes_state_speech_and_floor_in_order_and_never_blocks_on_slow_card_read()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "tablet-sse-order-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var content = new BlockingCardAndRolesContent();
        var ui = new MutableUiSource();
        var speech = new MutableSpeech();
        await using var app = TabletWebHost.Create(content, new EmptyPublicFeedSource(), ["--urls", TabletTestEndpoint.ListenUrl], root, speech, ui: ui);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        using var adminClient = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
        adminClient.DefaultRequestHeaders.Add("X-LocalDm-Device", "sse-admin-device-123456");
        using var playerClient = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
        playerClient.DefaultRequestHeaders.Add("X-LocalDm-Device", "sse-player-device-123456");

        Assert.Equal(HttpStatusCode.OK, (await adminClient.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await playerClient.PostAsync("/tablet/claim?roleId=r2", null, ct)).StatusCode);
        app.Services.GetRequiredService<TabletSpikeState>().SetRoleAdmin("r1", true);

        using var sseRequest = new HttpRequestMessage(HttpMethod.Get, "/tablet/events");
        using var sseResponse = await playerClient.SendAsync(sseRequest, HttpCompletionOption.ResponseHeadersRead, ct);
        Assert.Equal("text/event-stream", sseResponse.Content.Headers.ContentType?.MediaType);
        using var reader = new StreamReader(await sseResponse.Content.ReadAsStreamAsync(ct));

        // 1. 阶段变化
        ui.SetPhase("p2", "第二幕", 2);
        var ev1 = await ReadNextEventAsync(reader, ct);
        Assert.Equal("state", ev1.Type);
        Assert.True(ev1.DataKeys.SetEquals(["type", "version"]));

        // 2. 主持人开始与结束朗读
        speech.IsSpeaking = true;
        var ev2 = await ReadNextEventAsync(reader, ct);
        Assert.Equal("state", ev2.Type);
        Assert.True(ev2.Version > ev1.Version);

        speech.IsSpeaking = false;
        var ev3 = await ReadNextEventAsync(reader, ct);
        Assert.Equal("state", ev3.Type);
        Assert.True(ev3.Version > ev2.Version);

        // 3. 缓慢读卡阻塞时，举手队列变化仍即时推送 SSE
        var cardTask = Task.Run(() => playerClient.GetAsync("/tablet/cards/c1/front", ct), ct);
        Assert.True(content.Entered.Wait(TimeSpan.FromSeconds(5), ct));
        try
        {
            Assert.Equal(HttpStatusCode.OK, (await playerClient.PostAsync("/tablet/floor/raise", null, ct)).StatusCode);
            var ev4 = await ReadNextEventAsync(reader, ct);
            Assert.Equal("floor", ev4.Type);
            Assert.True(ev4.Version > ev3.Version);

            Assert.Equal(HttpStatusCode.OK, (await adminClient.PostAsync("/tablet/floor/skip", null, ct)).StatusCode);
            var ev5 = await ReadNextEventAsync(reader, ct);
            Assert.Equal("floor", ev5.Type);
            Assert.True(ev5.Version > ev4.Version);

            Assert.Equal(HttpStatusCode.OK, (await playerClient.PostAsync("/tablet/floor/raise", null, ct)).StatusCode);
            var ev6 = await ReadNextEventAsync(reader, ct);
            Assert.Equal("floor", ev6.Type);
            Assert.Equal(HttpStatusCode.OK, (await adminClient.PostAsync("/tablet/floor/clear", null, ct)).StatusCode);
            var ev7 = await ReadNextEventAsync(reader, ct);
            Assert.Equal("floor", ev7.Type);
            Assert.True(ev7.Version > ev6.Version);
        }
        finally
        {
            content.Release.Set();
        }
        Assert.Equal(HttpStatusCode.OK, (await cardTask).StatusCode);

        sseResponse.Dispose();
        await app.StopAsync(ct);
    }

    [Fact]
    public async Task Audio_endpoint_validates_wav_and_dequeues_speaker_on_confirm()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "tablet-audio-err-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var speech = new RecordingSpeech();
        await using var app = TabletWebHost.Create(new FakeTabletContent(), new EmptyPublicFeedSource(), ["--urls", TabletTestEndpoint.ListenUrl], root, speech,
            transcribe: samples => samples.Length == 4 ? "验证语音" : throw new InvalidOperationException("模型未就绪"));
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
        client.DefaultRequestHeaders.Add("X-LocalDm-Device", "audioerrdevice1234567890");

        // 未认领角色返回 403
        using (var noRoleAudio = new ByteArrayContent([1, 2]))
        {
            Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsync("/tablet/say/audio", noRoleAudio, ct)).StatusCode);
        }

        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/floor/raise", null, ct)).StatusCode);

        // 非法的 44.1kHz WAV 返回 400
        using (var badWav = BuildWav(44100, 1, [100, 200]))
        using (var badContent = new ByteArrayContent(badWav.ToArray()))
        {
            badContent.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("audio/wav");
            Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsync("/tablet/say/audio", badContent, ct)).StatusCode);
        }

        // 模型未就绪（抛出 InvalidOperationException）返回 503
        using (var unreadyWav = BuildWav(16000, 1, [100, 200]))
        using (var unreadyContent = new ByteArrayContent(unreadyWav.ToArray()))
        {
            unreadyContent.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("audio/wav");
            Assert.Equal(HttpStatusCode.ServiceUnavailable, (await client.PostAsync("/tablet/say/audio", unreadyContent, ct)).StatusCode);
        }

        // 合法 16kHz 单声道 WAV 成功识别并回显，随后提交 /tablet/say 走同路径且出队
        using (var okWav = BuildWav(16000, 1, [1000, -1000, 2000, -2000]))
        using (var okContent = new ByteArrayContent(okWav.ToArray()))
        {
            okContent.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("audio/wav");
            using var res = await client.PostAsync("/tablet/say/audio", okContent, ct);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.Contains("验证语音", await res.Content.ReadAsStringAsync(ct));
            Assert.Null(speech.Text);
        }

        Assert.Equal(HttpStatusCode.Accepted, (await client.PostAsJsonAsync("/tablet/say", new { text = "验证语音" }, ct)).StatusCode);
        Assert.Equal("甲", speech.Speaker);
        Assert.Equal("验证语音", speech.Text);
        var floorJson = await client.GetStringAsync("/tablet/floor", ct);
        using var floorDoc = System.Text.Json.JsonDocument.Parse(floorJson);
        Assert.Equal(0, floorDoc.RootElement.GetProperty("queue").GetArrayLength());
        await app.StopAsync(ct);
    }

    [Fact]
    public async Task Device_secret_middleware_protects_events_floor_and_audio_endpoints()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "tablet-sec-floor-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        await using var app = TabletWebHost.Create(new FakeTabletContent(), new EmptyPublicFeedSource(), ["--urls", TabletTestEndpoint.ListenUrl], root,
            transcribe: _ => "已验凭据");
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        const string device = "secfloordevice1234567890";
        const string goodSecret = "goodsecret0123456789abcdef01234567";
        const string badSecret = "wrongsecret123456789abcdef01234567";

        using var owner = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
        owner.DefaultRequestHeaders.Add("X-LocalDm-Device", device);
        owner.DefaultRequestHeaders.Add("X-LocalDm-Secret", goodSecret);
        Assert.Equal(HttpStatusCode.OK, (await owner.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);

        using var forged = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
        forged.DefaultRequestHeaders.Add("X-LocalDm-Device", device);
        forged.DefaultRequestHeaders.Add("X-LocalDm-Secret", badSecret);

        Assert.Equal(HttpStatusCode.Forbidden, (await forged.GetAsync("/tablet/events", ct)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await forged.GetAsync("/tablet/floor", ct)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await forged.PostAsync("/tablet/floor/raise", null, ct)).StatusCode);
        using (var forgedWav = BuildWav(16000, 1, [100, 200]))
        using (var forgedAudio = new ByteArrayContent(forgedWav.ToArray()))
        {
            forgedAudio.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("audio/wav");
            Assert.Equal(HttpStatusCode.Forbidden, (await forged.PostAsync("/tablet/say/audio", forgedAudio, ct)).StatusCode);
        }

        Assert.Equal(HttpStatusCode.OK, (await owner.GetAsync("/tablet/floor", ct)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await owner.PostAsync("/tablet/floor/raise", null, ct)).StatusCode);
        using (var okWav = BuildWav(16000, 1, [100, 200]))
        using (var okAudio = new ByteArrayContent(okWav.ToArray()))
        {
            okAudio.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("audio/wav");
            var audioResp = await owner.PostAsync("/tablet/say/audio", okAudio, ct);
            Assert.Equal(HttpStatusCode.OK, audioResp.StatusCode);
            Assert.Contains("已验凭据", await audioResp.Content.ReadAsStringAsync(ct));
        }
        using var eventsReq = new HttpRequestMessage(HttpMethod.Get, "/tablet/events");
        using var eventsResp = await owner.SendAsync(eventsReq, HttpCompletionOption.ResponseHeadersRead, ct);
        Assert.Equal(HttpStatusCode.OK, eventsResp.StatusCode);
        eventsResp.Dispose();
        await app.StopAsync(ct);
    }

    private static MemoryStream BuildWav(int sampleRate, short channels, short[] pcm)
    {
        var ms = new MemoryStream();
        using var writer = new BinaryWriter(ms, System.Text.Encoding.ASCII, true);
        var dataBytes = pcm.Length * 2;
        writer.Write(System.Text.Encoding.ASCII.GetBytes("RIFF"));
        writer.Write(36 + dataBytes);
        writer.Write(System.Text.Encoding.ASCII.GetBytes("WAVEfmt "));
        writer.Write(16);
        writer.Write((short)1);
        writer.Write(channels);
        writer.Write(sampleRate);
        writer.Write(sampleRate * channels * 2);
        writer.Write((short)(channels * 2));
        writer.Write((short)16);
        writer.Write(System.Text.Encoding.ASCII.GetBytes("data"));
        writer.Write(dataBytes);
        foreach (var s in pcm) writer.Write(s);
        return ms;
    }

    private static async Task<(long Version, string Type, HashSet<string> DataKeys)> ReadNextEventAsync(StreamReader reader, CancellationToken ct)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(5));
        long id = 0;
        string type = "";
        string data = "";
        while (true)
        {
            var line = await reader.ReadLineAsync(timeout.Token);
            if (line is null) throw new EndOfStreamException();
            if (line.StartsWith(":")) continue;
            if (line.StartsWith("id: ")) id = long.Parse(line[4..]);
            else if (line.StartsWith("event: ")) type = line[7..];
            else if (line.StartsWith("data: ")) data = line[6..];
            else if (line.Length == 0 && !string.IsNullOrEmpty(type))
            {
                using var doc = System.Text.Json.JsonDocument.Parse(data);
                var keys = doc.RootElement.EnumerateObject().Select(p => p.Name).ToHashSet(StringComparer.Ordinal);
                return (id, type, keys);
            }
        }
    }

    private sealed class MutableSpeech : ITabletSpeech
    {
        public bool IsBusy { get; set; }
        public bool IsSpeaking { get; set; }
        public bool StopSpeaking() => false;
        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text) =>
            Task.FromResult(new TabletSpeechAck(TabletSpeechOutcome.Accepted, Task.CompletedTask));
    }

    private sealed class MutableUiSource : ITabletUiSource
    {
        private string _phaseId = "p1";
        private string _phaseTitle = "第一幕";
        private int _revision = 1;

        public void SetPhase(string id, string title, int revision)
        {
            _phaseId = id;
            _phaseTitle = title;
            _revision = revision;
        }

        public Task<TabletUiProjection?> ReadAsync(long after, bool hostBusy, bool hostSpeaking, CancellationToken cancellationToken) =>
            Task.FromResult<TabletUiProjection?>(new TabletUiProjection
            {
                SessionId = "s1",
                Title = "测试",
                State = "Playing",
                Revision = _revision,
                PhaseId = _phaseId,
                PhaseTitle = _phaseTitle,
                PhaseIndex = 1,
                PhaseCount = 2,
                Phases = [],
                Controls = [],
                ControlsNote = "",
                PendingMaterialCount = 0,
                ReleasedMaterialCount = 0,
                Messages = [],
                NextSequence = after,
                HostBusy = hostBusy,
                HostSpeaking = hostSpeaking,
            });
    }

    private sealed class BlockingCardAndRolesContent : ITabletContent
    {
        public ManualResetEventSlim Entered { get; } = new();
        public ManualResetEventSlim Release { get; } = new();
        public string StoryTitle => "测试";
        public IReadOnlyList<TabletRole> Roles { get; } = [new("r1", "甲"), new("r2", "乙")];
        public IReadOnlyList<TabletCatalogItem> Cards { get; } = [new() { CardId = "c1", DisplayName = "卡", Label = "卡", GroupName = "组", SourceOrder = 1, IsAvailable = true }];
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = new Dictionary<string, RoleBookText>
        {
            ["r1"] = new() { RoleId = "r1", Chapters = [] },
            ["r2"] = new() { RoleId = "r2", Chapters = [] },
        };
        public bool TryGetCardImage(string id, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        {
            Entered.Set();
            Release.Wait(TimeSpan.FromSeconds(10));
            bytes = [1]; contentType = "image/png"; failure = default;
            return true;
        }
        public bool TryGetRoleSourcePage(string id, int page, out byte[] bytes, out string contentType)
        { bytes = []; contentType = ""; return false; }
    }
}
