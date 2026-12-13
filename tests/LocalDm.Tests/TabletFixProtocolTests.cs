using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Voice;
using LocalDm.Tablet;
using NAudio.Wave;

namespace LocalDm.Tests;

public sealed class TabletFixProtocolTests
{
    private sealed class FakeSpeech : ITabletSpeech
    {
        public bool IsBusy { get; set; }
        public bool IsSpeaking { get; set; }
        public bool IsPaused { get; set; }
        public TabletSpeechAck? NextReplayAck { get; set; }
        public string? LastReplayMessageId { get; private set; }

        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text) =>
            Task.FromResult(TabletSpeechAck.Rejected(TabletSpeechOutcome.NoSession));

        public bool StopSpeaking()
        {
            if (!IsSpeaking) return false;
            IsSpeaking = false;
            IsPaused = false;
            return true;
        }

        public bool PauseSpeaking()
        {
            if (!IsSpeaking) return false;
            IsPaused = true;
            return true;
        }

        public bool ResumeSpeaking()
        {
            if (!IsPaused) return false;
            IsPaused = false;
            return true;
        }

        public Task<TabletSpeechAck> ReplayAsync(string messageId, Func<string?, bool> isCurrent)
        {
            LastReplayMessageId = messageId;
            if (!isCurrent(null))
            {
                return Task.FromResult(TabletSpeechAck.Rejected(TabletSpeechOutcome.StaleSession));
            }

            if (IsBusy)
            {
                return Task.FromResult(TabletSpeechAck.Rejected(TabletSpeechOutcome.Busy));
            }

            return Task.FromResult(NextReplayAck ?? TabletSpeechAck.Rejected(TabletSpeechOutcome.NotReplayable));
        }
    }

    private sealed class MinimalTabletContent : ITabletContent
    {
        public string StoryTitle => "测试剧本";
        public IReadOnlyList<TabletRole> Roles { get; } =
        [
            new TabletRole("role-1", "角色甲"),
            new TabletRole("role-2", "角色乙"),
        ];
        public IReadOnlyList<TabletCatalogItem> Cards => [];
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks => new Dictionary<string, RoleBookText>();

        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        {
            bytes = [];
            contentType = string.Empty;
            failure = TabletQueryFailure.AssetMissing;
            return false;
        }

        public bool TryGetRoleSourcePage(string roleId, int pageIndex, out byte[] bytes, out string contentType)
        {
            bytes = [];
            contentType = string.Empty;
            return false;
        }
    }

    private sealed class StreamingFakeWhisper(Func<string, string, string, Action<string>?, CancellationToken, Task<PrivateMessage?>> handler) : ITabletWhisper
    {
        public Task<IReadOnlyList<PrivateMessage>> ReadAsync(string sessionId, string roleId, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<PrivateMessage>>([]);

        public Task<PrivateMessage?> ReplyAsync(
            string sessionId,
            string roleId,
            string text,
            ConditionalWhisperCommit commitIfCurrent,
            CancellationToken cancellationToken) =>
            handler(sessionId, roleId, text, null, cancellationToken);

        public Task<PrivateMessage?> ReplyAsync(
            string sessionId,
            string roleId,
            string text,
            IReadOnlyList<ClueCardRef>? attachedCards,
            ConditionalWhisperCommit commitIfCurrent,
            Action<string>? onStreamText,
            CancellationToken cancellationToken) =>
            handler(sessionId, roleId, text, onStreamText, cancellationToken);
    }

    private sealed class StubSynthesizer : IEdgeTtsSynthesizer
    {
        public Task<byte[]?> SynthesizeMp3Async(string text, string voice, CancellationToken cancellationToken) =>
            Task.FromResult<byte[]?>(null);

        public void Reset() { }
    }

    private sealed class UnavailableEdge : IEdgeTtsEngine
    {
        public bool IsAvailable() => false;
        public Task<bool> TrySpeakAsync(string text, string voice, CancellationToken cancellationToken) =>
            Task.FromResult(false);
        public void Stop() { }
    }

    private sealed class ConstantSampleProvider(float value) : ISampleProvider
    {
        public WaveFormat WaveFormat { get; } = WaveFormat.CreateIeeeFloatWaveFormat(AudioMixerHost.SampleRate, 1);

        public int Read(Span<float> buffer)
        {
            buffer.Fill(value);
            return buffer.Length;
        }
    }

    [Fact]
    public void AudioMixerHost_pauses_tts_without_losing_samples_and_keeps_bgm_independent()
    {
        using var mixer = new AudioMixerHost(openOutputDevice: false);
        using var ttsLease = mixer.AddTts(new ConstantSampleProvider(0.5f));
        using var bgmLease = mixer.AddBgm(new ConstantSampleProvider(0.25f));

        var buffer = new float[256];
        mixer.Output.Read(buffer);
        Assert.Contains(buffer, s => s > 0.4f);

        mixer.IsTtsPaused = true;
        Assert.False(mixer.IsBgmPaused);

        Array.Clear(buffer);
        mixer.Output.Read(buffer);
        // TTS 暂停时仍有 BGM，但没有 TTS 的 0.5f 叠加（ducking 下背景增益 <= 0.25f）。
        Assert.All(buffer, s => Assert.InRange(s, -0.3f, 0.3f));

        mixer.IsBgmPaused = true;
        Array.Clear(buffer);
        mixer.Output.Read(buffer);
        Assert.All(buffer, s => Assert.Equal(0f, s));

        mixer.IsTtsPaused = false;
        Array.Clear(buffer);
        mixer.Output.Read(buffer);
        Assert.Contains(buffer, s => Math.Abs(s - 0.5f) < 0.01f);
    }

    [Fact]
    public async Task TtsService_pause_resume_and_stop_resets_pause_for_next_round()
    {
        var ct = TestContext.Current.CancellationToken;
        using var mixer = new AudioMixerHost(openOutputDevice: false);
        var firstEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseFirst = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var spoken = new List<string>();
        var callCount = 0;

        using var tts = new TtsService(
            new UnavailableEdge(),
            new StubSynthesizer(),
            mixer,
            async (text, _, token, _) =>
            {
                var idx = Interlocked.Increment(ref callCount);
                if (idx == 1)
                {
                    firstEntered.TrySetResult();
                    await releaseFirst.Task.WaitAsync(token);
                }

                spoken.Add(text);
            });

        await using var stream = tts.BeginStream(null);
        await stream.EnqueueSentenceAsync("第一句", ct);
        await stream.EnqueueSentenceAsync("第二句", ct);
        var firstTurn = stream.CompleteAsync(ct);

        await firstEntered.Task.WaitAsync(ct);
        tts.PauseSpeech();
        Assert.True(tts.IsSpeechPaused);
        Assert.True(mixer.IsTtsPaused);

        // 放行第一句后，由于处于暂停态，第二句在本地回调前挂起。
        releaseFirst.SetResult();
        await Task.Delay(80, ct);
        Assert.Single(spoken);

        tts.ResumeSpeech();
        Assert.False(tts.IsSpeechPaused);
        Assert.False(mixer.IsTtsPaused);
        await firstTurn.WaitAsync(ct);
        Assert.Equal(2, spoken.Count);

        // 暂停时停止，下一轮朗读不能一上来就是暂停的。
        callCount = 0;
        spoken.Clear();
        firstEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        releaseFirst = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var secondTurn = tts.SpeakAsync(new SpeechItem
        {
            SpeechId = "s2",
            RequestId = "r2",
            GenerationId = "g2",
            SafeText = "第三句。",
        }, null, ct);
        await firstEntered.Task.WaitAsync(ct);
        tts.PauseSpeech();
        Assert.True(tts.IsSpeechPaused);

        tts.Stop();
        Assert.False(tts.IsSpeechPaused);
        Assert.False(mixer.IsTtsPaused);
        await Assert.ThrowsAnyAsync<Exception>(async () => await secondTurn);

        await tts.SpeakAsync(new SpeechItem
        {
            SpeechId = "s3",
            RequestId = "r3",
            GenerationId = "g3",
            SafeText = "第四句。",
        }, null, ct);
        Assert.Contains("第四句", spoken[0]);
    }

    [Fact]
    public async Task T2_Say_pause_resume_replay_enforce_auth_busy_stale_and_paused_etag()
    {
        var ct = TestContext.Current.CancellationToken;
        var tempDir = Path.Combine(Path.GetTempPath(), $"dm-fix-proto-{Guid.NewGuid():N}");
        Directory.CreateDirectory(tempDir);
        try
        {
            var speech = new FakeSpeech();
            var content = new MinimalTabletContent();
            var feed = new SpikePublicFeedSource();
            await using var app = TabletWebHost.Create(
                content,
                feed,
                ["--urls", TabletTestEndpoint.ListenUrl],
                tempDir,
                speech,
                new ManualTime(DateTimeOffset.UtcNow));
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                using var handler = new HttpClientHandler { UseCookies = false };
                using var client = new HttpClient(handler) { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                client.DefaultRequestHeaders.Add("X-LocalDm-Device", "device0123456789abcdef");

                // 未认领 403
                var unauthPause = await client.PostAsync("/tablet/say/pause", null, ct);
                Assert.Equal(HttpStatusCode.Forbidden, unauthPause.StatusCode);
                var unauthReplay = await client.PostAsJsonAsync("/tablet/say/replay", new { messageId = "m1" }, ct);
                Assert.Equal(HttpStatusCode.Forbidden, unauthReplay.StatusCode);

                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);

                // 没在朗读时返回 200 NOT_SPEAKING
                var notSpeaking = await (await client.PostAsync("/tablet/say/pause", null, ct)).Content.ReadFromJsonAsync<JsonObject>(ct);
                Assert.Equal(false, notSpeaking?["ok"]?.GetValue<bool>());
                Assert.Equal("NOT_SPEAKING", notSpeaking?["code"]?.ToString());

                // 朗读中暂停与继续，ETag 与 host.paused 同步更新
                speech.IsSpeaking = true;
                speech.IsBusy = true;
                var pub1 = await client.GetAsync("/tablet/public", ct);
                var etag1 = pub1.Headers.ETag?.Tag;
                var pubJson1 = await pub1.Content.ReadFromJsonAsync<JsonObject>(ct);
                Assert.Equal(false, pubJson1?["host"]?["paused"]?.GetValue<bool>());

                var paused = await (await client.PostAsync("/tablet/say/pause", null, ct)).Content.ReadFromJsonAsync<JsonObject>(ct);
                Assert.Equal(true, paused?["ok"]?.GetValue<bool>());
                Assert.Equal(true, paused?["paused"]?.GetValue<bool>());

                var pub2 = await client.GetAsync("/tablet/public", ct);
                var etag2 = pub2.Headers.ETag?.Tag;
                var pubJson2 = await pub2.Content.ReadFromJsonAsync<JsonObject>(ct);
                Assert.NotEqual(etag1, etag2);
                Assert.Equal(true, pubJson2?["host"]?["speaking"]?.GetValue<bool>());
                Assert.Equal(true, pubJson2?["host"]?["paused"]?.GetValue<bool>());

                // 忙碌时重播 409 BUSY
                var busyReplay = await client.PostAsJsonAsync("/tablet/say/replay", new { messageId = "m1" }, ct);
                Assert.Equal(HttpStatusCode.Conflict, busyReplay.StatusCode);
                Assert.Equal("BUSY", (await busyReplay.Content.ReadFromJsonAsync<JsonObject>(ct))?["code"]?.ToString());

                var resumed = await (await client.PostAsync("/tablet/say/resume", null, ct)).Content.ReadFromJsonAsync<JsonObject>(ct);
                Assert.Equal(true, resumed?["ok"]?.GetValue<bool>());
                Assert.Equal(false, resumed?["paused"]?.GetValue<bool>());

                speech.IsSpeaking = false;
                speech.IsBusy = false;

                // 消息不存在 404 NOT_REPLAYABLE
                var missingReplay = await client.PostAsJsonAsync("/tablet/say/replay", new { messageId = "missing" }, ct);
                Assert.Equal(HttpStatusCode.NotFound, missingReplay.StatusCode);
                Assert.Equal("NOT_REPLAYABLE", (await missingReplay.Content.ReadFromJsonAsync<JsonObject>(ct))?["code"]?.ToString());

                // 身份过期 409 STALE_SESSION
                var staleReplay = await client.PostAsJsonAsync("/tablet/say/replay", new
                {
                    sessionId = "wrong-session",
                    generation = 999,
                    roleId = "role-1",
                    messageId = "m1",
                }, ct);
                Assert.Equal(HttpStatusCode.Conflict, staleReplay.StatusCode);
                Assert.Equal("STALE_SESSION", (await staleReplay.Content.ReadFromJsonAsync<JsonObject>(ct))?["code"]?.ToString());
            }
            finally
            {
                await app.StopAsync(ct);
            }
        }
        finally
        {
            try { Directory.Delete(tempDir, recursive: true); } catch { }
        }
    }

    [Fact]
    public async Task Whisper_stream_routes_only_to_sender_and_clears_on_stale_and_skips_reconnect_history()
    {
        var ct = TestContext.Current.CancellationToken;
        var tempDir = Path.Combine(Path.GetTempPath(), $"dm-whisper-stream-{Guid.NewGuid():N}");
        Directory.CreateDirectory(tempDir);
        try
        {
            var content = new MinimalTabletContent();
            var feed = new SpikePublicFeedSource();
            var streamStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var allowFinish = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

            var whisper = new StreamingFakeWhisper(async (_, _, _, onStream, token) =>
            {
                onStream?.Invoke("第一段");
                streamStarted.TrySetResult();
                await allowFinish.Task.WaitAsync(token);
                return new PrivateMessage
                {
                    Sequence = 1,
                    Role = PrivateMessageRole.Assistant,
                    Content = "完整回复",
                    CreatedAt = DateTimeOffset.UtcNow,
                };
            });

            await using var app = TabletWebHost.Create(
                content,
                feed,
                ["--urls", TabletTestEndpoint.ListenUrl],
                tempDir,
                new FakeSpeech(),
                new ManualTime(DateTimeOffset.UtcNow),
                whisper: whisper);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                using var clientA = new HttpClient(new HttpClientHandler { UseCookies = false }) { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                clientA.DefaultRequestHeaders.Add("X-LocalDm-Device", "deviceA0123456789abc");
                using var clientB = new HttpClient(new HttpClientHandler { UseCookies = false }) { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                clientB.DefaultRequestHeaders.Add("X-LocalDm-Device", "deviceB0123456789abc");

                Assert.Equal(HttpStatusCode.OK, (await clientA.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await clientB.PostAsync("/tablet/claim?roleId=role-2", null, ct)).StatusCode);

                using var sseA = await clientA.GetAsync("/tablet/events", HttpCompletionOption.ResponseHeadersRead, ct);
                using var sseB = await clientB.GetAsync("/tablet/events", HttpCompletionOption.ResponseHeadersRead, ct);
                using var readerA = new StreamReader(await sseA.Content.ReadAsStreamAsync(ct));
                using var readerB = new StreamReader(await sseB.Content.ReadAsStreamAsync(ct));

                // 消费连接注释行 ": connected"
                await readerA.ReadLineAsync(ct);
                await readerA.ReadLineAsync(ct);
                await readerB.ReadLineAsync(ct);
                await readerB.ReadLineAsync(ct);

                var postTask = clientA.PostAsJsonAsync("/tablet/whisper", new { text = "你好", requestId = "req-1" }, ct);
                await streamStarted.Task.WaitAsync(ct);

                // 设备 A 收到 whisper_stream
                var eventLineA = await ReadNextEventLineAsync(readerA, ct);
                Assert.Equal("event: whisper_stream", eventLineA);
                var dataLineA = await readerA.ReadLineAsync(ct);
                Assert.Contains("\"requestId\":\"req-1\"", dataLineA);
                Assert.Contains("\"text\":\"第一段\"", dataLineA);
                Assert.Contains("\"done\":false", dataLineA);

                // 身份过期后释放生成，设备 A 收到 done:true 且 text:""，设备 B 收不到 whisper_stream
                Assert.Equal(HttpStatusCode.OK, (await clientA.PostAsync("/tablet/release", null, ct)).StatusCode);
                allowFinish.SetResult();
                var resp = await postTask;
                Assert.Equal(HttpStatusCode.Conflict, resp.StatusCode);

                var doneEvent = await ReadUntilEventAsync(readerA, "event: whisper_stream", ct);
                Assert.Contains("\"done\":true", doneEvent);
                Assert.Contains("\"text\":\"\"", doneEvent);

                // 重连历史回放（Last-Event-ID: 0）不应包含 whisper_stream
                using var reconnectReq = new HttpRequestMessage(HttpMethod.Get, "/tablet/events");
                reconnectReq.Headers.Add("Last-Event-ID", "0");
                using var sseReconnect = await clientA.SendAsync(reconnectReq, HttpCompletionOption.ResponseHeadersRead, ct);
                using var readerReconnect = new StreamReader(await sseReconnect.Content.ReadAsStreamAsync(ct));
                using var probeCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                probeCts.CancelAfter(250);
                var sawWhisperStream = false;
                try
                {
                    while (!probeCts.IsCancellationRequested)
                    {
                        var line = await readerReconnect.ReadLineAsync(probeCts.Token);
                        if (line is null) break;
                        if (line.Contains("whisper_stream", StringComparison.Ordinal))
                        {
                            sawWhisperStream = true;
                            break;
                        }
                    }
                }
                catch (OperationCanceledException) { }

                Assert.False(sawWhisperStream);
                Assert.False(readerB.Peek() >= 0 && (await readerB.ReadLineAsync(ct))?.Contains("whisper_stream", StringComparison.Ordinal) == true);
            }
            finally
            {
                await app.StopAsync(ct);
            }
        }
        finally
        {
            try { Directory.Delete(tempDir, recursive: true); } catch { }
        }
    }

    [Fact]
    public void Public_prompt_addresses_whole_table_without_affecting_whisper_prompt()
    {
        var package = LocalDm.App.Demo.DemoPackage.Create() with
        {
            Roles = [new RoleIndex { RoleId = "角色甲", PrivateMaterialRef = "甲材料", SourceSpanIds = ["demo-s1"] }],
        };
        var session = new Session
        {
            SessionId = LocalDm.App.Demo.DemoPackage.SessionId,
            PackageId = package.PackageId,
            PackageVersion = package.Version,
            ManifestHash = package.ManifestHash,
            State = SessionState.Playing,
            CurrentPhaseId = package.Phases[0].PhaseId,
            Revision = 1,
            ReleasedMaterialIds = [],
        };

        var publicPrompt = HostNarration.BuildSystemPrompt(package);
        Assert.Contains("默认面向全桌回答", publicPrompt);
        Assert.Contains("不以点名开头", publicPrompt);

        var firstRole = package.Roles[0].RoleId;
        var whisperMessages = HostNarration.BuildPrivateWhisperMessages(package, session, firstRole, [], "你好", "m1");
        Assert.DoesNotContain("默认面向全桌回答", whisperMessages[0].Content);
        Assert.Contains("私人主持助手", whisperMessages[0].Content);
    }

    private static async Task<string?> ReadNextEventLineAsync(StreamReader reader, CancellationToken ct)
    {
        while (true)
        {
            var line = await reader.ReadLineAsync(ct);
            if (line is null) return null;
            if (line.StartsWith("event:", StringComparison.Ordinal)) return line;
        }
    }

    private static async Task<string> ReadUntilEventAsync(StreamReader reader, string expectedEvent, CancellationToken ct)
    {
        while (true)
        {
            var line = await reader.ReadLineAsync(ct);
            Assert.NotNull(line);
            if (line == expectedEvent)
            {
                var data = await reader.ReadLineAsync(ct);
                return data ?? string.Empty;
            }
        }
    }

    private sealed class ManualTime(DateTimeOffset initial) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => initial;
    }
}
