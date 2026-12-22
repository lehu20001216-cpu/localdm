using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using LocalDm.App;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Probe;
using LocalDm.Infrastructure.Storage;
using LocalDm.Infrastructure.Voice;
using LocalDm.Tablet;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

public sealed class FlowOptimizationAndProtocolTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-flow-opt-" + Guid.NewGuid().ToString("N"));

    public FlowOptimizationAndProtocolTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try
        {
            Directory.Delete(_root, recursive: true);
        }
        catch (IOException)
        {
        }
    }

    // ── 1. Tablet ETag / 304 零序列化命中 + 媒体缓存 + SSE 毫秒级推送 ───────

    [Fact]
    public async Task Tablet_endpoints_emit_deterministic_etags_and_return_empty_304_until_version_changes()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = Path.Combine(_root, "etag.db");
        using var store = new SessionStore(dbPath);
        await store.InitializeAsync(ct);

        var pkg = SyntheticPackage.Create();
        var session = GameEngine.Apply(
            SyntheticPackage.NewSession() with
            {
                SessionId = "s-etag-1",
                PackageId = pkg.PackageId,
                PackageVersion = pkg.Version,
                ManifestHash = pkg.ManifestHash,
                CurrentPhaseId = pkg.Phases[0].PhaseId,
            },
            pkg,
            SyntheticPackage.Command(GameCommandType.Start, 0, "op-start", sessionId: "s-etag-1"));
        await store.SaveSessionAsync(session, ct);
        await store.AppendPublicMessageAsync(new PublicMessage
        {
            SessionId = session.SessionId,
            MessageId = "pm-1",
            HostModelLabel = "models/gemini-3.1-pro",
            Author = PublicMessageAuthor.Host,
            Text = "欢迎来到第一幕",
            CreatedAt = DateTimeOffset.UtcNow,
            Kind = PublicMessageKind.HostReply,
        }, ct);

        var content = new EtagTestContent();
        var feedSource = new StoreBackedFeedSource(store, () => session, () => pkg);
        var uiSource = new ProjectionBackedUiSource(feedSource, () => pkg, () => session);
        var whisper = new MemoryTabletWhisper();
        var webRoot = Path.Combine(_root, "web-etag");
        Directory.CreateDirectory(webRoot);

        var app = TabletWebHost.Create(
            content,
            feedSource,
            ["--urls", TabletTestEndpoint.ListenUrl],
            webRoot,
            ui: uiSource,
            whisper: whisper);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            var handler = new HttpClientHandler { CookieContainer = new CookieContainer() };
            using var client = new HttpClient(handler) { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "app-etag-device-001");
            client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string('a', 32));

            // 先加入并认领角色
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);

            // /tablet/catalog: 200 -> 304 -> 变更 -> 200
            await Assert200Then304Async(client, "/tablet/catalog", ct);
            app.Services.GetRequiredService<TabletSpikeState>().RaiseChanged();
            using (var catAfter = await client.GetAsync("/tablet/catalog", ct))
            {
                Assert.Equal(HttpStatusCode.OK, catAfter.StatusCode);
            }

            // /tablet/ui: 200 -> 304 -> 变更 -> 200
            var uiEtag1 = await Assert200Then304Async(client, "/tablet/ui", ct);
            // T5: the same session and revision must see both a model change and a removal.
            uiSource.ModelLabel = "GPT 6.2 Sol";
            using (var request = new HttpRequestMessage(HttpMethod.Get, "/tablet/ui?includeMessages=true"))
            {
                request.Headers.IfNoneMatch.Add(uiEtag1);
                using var changed = await client.SendAsync(request, ct);
                Assert.Equal(HttpStatusCode.OK, changed.StatusCode);
                var body = await changed.Content.ReadFromJsonAsync<JsonElement>(ct);
                Assert.Equal("GPT 6.2 Sol", body.GetProperty("hostModelLabel").GetString());
                Assert.False(body.TryGetProperty("hostModelId", out _));
                var delivered = body.GetProperty("messages")[0];
                Assert.Equal("Gemini 3.1 Pro", delivered.GetProperty("hostModelLabel").GetString());
                Assert.DoesNotContain("models/", delivered.GetRawText(), StringComparison.Ordinal);
            }
            var withModel = await Assert200Then304Async(client, "/tablet/ui", ct);
            uiSource.ModelLabel = null;
            using (var request = new HttpRequestMessage(HttpMethod.Get, "/tablet/ui"))
            {
                request.Headers.IfNoneMatch.Add(withModel);
                using var changed = await client.SendAsync(request, ct);
                Assert.Equal(HttpStatusCode.OK, changed.StatusCode);
                var body = await changed.Content.ReadFromJsonAsync<JsonElement>(ct);
                Assert.False(body.TryGetProperty("hostModelLabel", out _));
            }
            // Change only palette, without a new session revision. No desktop settings leak.
            var theme = ExperiencePack.Presets[0].Themes;
            uiSource.Palette = new TabletPalettePair(theme.Dark, theme.Light);
            using (var request = new HttpRequestMessage(HttpMethod.Get, "/tablet/ui"))
            {
                request.Headers.IfNoneMatch.Add(uiEtag1);
                using var changed = await client.SendAsync(request, ct);
                Assert.Equal(HttpStatusCode.OK, changed.StatusCode);
                Assert.NotEqual(uiEtag1.ToString(), changed.Headers.ETag?.ToString());
                var body = await changed.Content.ReadFromJsonAsync<JsonElement>(ct);
                var pair = body.GetProperty("paletteOverrides");
                Assert.Equal(2, pair.EnumerateObject().Count());
                Assert.Equal(theme.Dark.Ink, pair.GetProperty("dark").GetProperty("ink").GetString());
                Assert.Equal(theme.Light.Bg, pair.GetProperty("light").GetProperty("bg").GetString());
                Assert.False(body.TryGetProperty("personas", out _));
                Assert.False(body.TryGetProperty("soundscapes", out _));
            }
            uiSource.Palette = null;
            Assert.Equal(uiEtag1.ToString(), (await Assert200Then304Async(client, "/tablet/ui", ct)).ToString());
            session = session with { Revision = session.Revision + 1 };
            using (var uiReq2 = new HttpRequestMessage(HttpMethod.Get, "/tablet/ui"))
            {
                uiReq2.Headers.IfNoneMatch.Add(uiEtag1);
                using var uiAfter = await client.SendAsync(uiReq2, ct);
                Assert.Equal(HttpStatusCode.OK, uiAfter.StatusCode);
                Assert.NotEqual(uiEtag1.ToString(), uiAfter.Headers.ETag?.ToString());
            }

            // /tablet/public: 200 -> 304 -> 新增公屏消息 -> 200
            var pubEtag1 = await Assert200Then304Async(client, "/tablet/public?after=0", ct);
            await store.AppendPublicMessageAsync(new PublicMessage
            {
                SessionId = session.SessionId,
                MessageId = "pm-2",
                HostModelLabel = "models/github_pat_00abc",
                Author = PublicMessageAuthor.Host,
                Text = "第二条消息",
                CreatedAt = DateTimeOffset.UtcNow,
                Kind = PublicMessageKind.HostReply,
            }, ct);
            using (var pubReq2 = new HttpRequestMessage(HttpMethod.Get, "/tablet/public?after=0"))
            {
                pubReq2.Headers.IfNoneMatch.Add(pubEtag1);
                using var pubAfter = await client.SendAsync(pubReq2, ct);
                Assert.Equal(HttpStatusCode.OK, pubAfter.StatusCode);
                var publicBody = await pubAfter.Content.ReadFromJsonAsync<JsonElement>(ct);
                var sent = publicBody.GetProperty("messages");
                Assert.Equal("Gemini 3.1 Pro", sent[0].GetProperty("hostModelLabel").GetString());
                Assert.False(sent[1].TryGetProperty("hostModelLabel", out _));
                var current = await client.GetFromJsonAsync<JsonElement>("/tablet/ui?includeMessages=true", ct);
                Assert.False(current.GetProperty("messages")[1].TryGetProperty("hostModelLabel", out _));
                Assert.DoesNotContain("models/", sent.GetRawText(), StringComparison.Ordinal);
            }

            // /tablet/whisper: 200 -> 304 -> 新增私聊 -> 200
            var whEtag1 = await Assert200Then304Async(client, "/tablet/whisper", ct);
            whisper.AddMessage(session.SessionId, "r1", new PrivateMessage
            {
                Sequence = 1,
                Role = PrivateMessageRole.Assistant,
                Content = "私聊提示",
                CreatedAt = DateTimeOffset.UtcNow,
            });
            using (var whReq2 = new HttpRequestMessage(HttpMethod.Get, "/tablet/whisper"))
            {
                whReq2.Headers.IfNoneMatch.Add(whEtag1);
                using var whAfter = await client.SendAsync(whReq2, ct);
                Assert.Equal(HttpStatusCode.OK, whAfter.StatusCode);
            }

            // /tablet/submissions: 200 -> 304
            await Assert200Then304Async(client, "/tablet/submissions", ct);

        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task Tablet_ui_default_skips_200_messages_preserves_304_on_new_messages_and_rejects_invalid_includeMessages()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = Path.Combine(_root, "ui-opt-in-messages.db");
        using var store = new SessionStore(dbPath);
        await store.InitializeAsync(ct);

        var pkg = SyntheticPackage.Create();
        var session = GameEngine.Apply(
            SyntheticPackage.NewSession() with
            {
                SessionId = "s-opt-in-200",
                PackageId = pkg.PackageId,
                PackageVersion = pkg.Version,
                ManifestHash = pkg.ManifestHash,
                CurrentPhaseId = pkg.Phases[0].PhaseId,
            },
            pkg,
            SyntheticPackage.Command(GameCommandType.Start, 0, "op-start", sessionId: "s-opt-in-200"));
        await store.SaveSessionAsync(session, ct);

        for (var i = 1; i <= 200; i++)
        {
            await store.AppendPublicMessageAsync(new PublicMessage
            {
                SessionId = session.SessionId,
                MessageId = $"pm-opt-{i}",
                Author = i % 2 == 0 ? PublicMessageAuthor.Host : PublicMessageAuthor.Player,
                Text = $"第 {i} 条公开消息内容",
                CreatedAt = DateTimeOffset.UtcNow.AddSeconds(i),
                Kind = i % 2 == 0 ? PublicMessageKind.HostReply : PublicMessageKind.PlayerSpeech,
            }, ct);
        }

        var content = new EtagTestContent();
        var feedSource = new StoreBackedFeedSource(store, () => session, () => pkg);
        var uiSource = new ProjectionBackedUiSource(feedSource, () => pkg, () => session);
        var flowActions = new CountingFlowActions();
        var webRoot = Path.Combine(_root, "web-opt-in");
        Directory.CreateDirectory(webRoot);

        var app = TabletWebHost.Create(
            content,
            feedSource,
            ["--urls", TabletTestEndpoint.ListenUrl],
            webRoot,
            ui: uiSource,
            flow: flowActions);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            var handler = new HttpClientHandler { CookieContainer = new CookieContainer() };
            using var client = new HttpClient(handler) { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "app-optin-device-001");
            client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string('c', 32));

            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);
            Assert.True(app.Services.GetRequiredService<TabletSpikeState>().SetRoleAdmin("r1", true));

            // 1. Default GET /tablet/ui skips message loading completely and returns messages: [] and nextSequence: 0.
            using var defaultResp = await client.GetAsync("/tablet/ui", ct);
            Assert.Equal(HttpStatusCode.OK, defaultResp.StatusCode);
            var defaultEtag = Assert.IsType<EntityTagHeaderValue>(defaultResp.Headers.ETag);
            var defaultBody = await defaultResp.Content.ReadFromJsonAsync<JsonElement>(ct);
            Assert.Equal(0, defaultBody.GetProperty("messages").GetArrayLength());
            Assert.Equal(0, defaultBody.GetProperty("nextSequence").GetInt64());
            Assert.Equal(session.SessionId, defaultBody.GetProperty("sessionId").GetString());
            Assert.Equal(session.CurrentPhaseId, defaultBody.GetProperty("phaseId").GetString());
            Assert.Equal(0, feedSource.ReadPublicMessagesCount);

            // 2. Adding a new public message does not bust default /tablet/ui ETag and returns 304 with 0 reads.
            await store.AppendPublicMessageAsync(new PublicMessage
            {
                SessionId = session.SessionId,
                MessageId = "pm-opt-201",
                Author = PublicMessageAuthor.Host,
                Text = "新增的第 201 条消息",
                CreatedAt = DateTimeOffset.UtcNow.AddSeconds(201),
                Kind = PublicMessageKind.HostReply,
            }, ct);
            using (var conditionalReq = new HttpRequestMessage(HttpMethod.Get, "/tablet/ui"))
            {
                conditionalReq.Headers.IfNoneMatch.Add(defaultEtag);
                using var conditionalResp = await client.SendAsync(conditionalReq, ct);
                Assert.Equal(HttpStatusCode.NotModified, conditionalResp.StatusCode);
            }
            Assert.Equal(0, feedSource.ReadPublicMessagesCount);

            // 3. POST /tablet/flow validates actions without calling ReadPublicMessagesAsync.
            using (var flowResp = await client.PostAsJsonAsync("/tablet/flow", new
            {
                kind = TabletUiControlKind.Advance,
                operationId = "op-opt-flow-1",
                sessionId = session.SessionId,
                contentGeneration = 0,
                phaseId = session.CurrentPhaseId,
                expectedRevision = session.Revision,
            }, ct))
            {
                Assert.Equal(HttpStatusCode.OK, flowResp.StatusCode);
            }
            Assert.Equal(1, flowActions.ExecutedCount);
            Assert.Equal(0, feedSource.ReadPublicMessagesCount);

            // 4. Explicit includeMessages=true and explicit after=0 load messages and update ETag on new messages.
            using var includeResp = await client.GetAsync("/tablet/ui?includeMessages=true", ct);
            Assert.Equal(HttpStatusCode.OK, includeResp.StatusCode);
            var includeEtag = Assert.IsType<EntityTagHeaderValue>(includeResp.Headers.ETag);
            Assert.NotEqual(defaultEtag.Tag, includeEtag.Tag);
            var includeBody = await includeResp.Content.ReadFromJsonAsync<JsonElement>(ct);
            Assert.Equal(200, includeBody.GetProperty("messages").GetArrayLength());
            Assert.Equal(200, includeBody.GetProperty("nextSequence").GetInt64());
            Assert.Equal(1, feedSource.ReadPublicMessagesCount);

            using var afterResp = await client.GetAsync("/tablet/ui?after=200", ct);
            Assert.Equal(HttpStatusCode.OK, afterResp.StatusCode);
            var afterEtag = Assert.IsType<EntityTagHeaderValue>(afterResp.Headers.ETag);
            var afterBody = await afterResp.Content.ReadFromJsonAsync<JsonElement>(ct);
            Assert.Equal(1, afterBody.GetProperty("messages").GetArrayLength());
            Assert.Equal(201, afterBody.GetProperty("nextSequence").GetInt64());
            Assert.Equal(2, feedSource.ReadPublicMessagesCount);

            await store.AppendPublicMessageAsync(new PublicMessage
            {
                SessionId = session.SessionId,
                MessageId = "pm-opt-202",
                Author = PublicMessageAuthor.Host,
                Text = "新增的第 202 条消息",
                CreatedAt = DateTimeOffset.UtcNow.AddSeconds(202),
                Kind = PublicMessageKind.HostReply,
            }, ct);
            using (var afterReq2 = new HttpRequestMessage(HttpMethod.Get, "/tablet/ui?after=200"))
            {
                afterReq2.Headers.IfNoneMatch.Add(afterEtag);
                using var afterResp2 = await client.SendAsync(afterReq2, ct);
                Assert.Equal(HttpStatusCode.OK, afterResp2.StatusCode);
                var afterBody2 = await afterResp2.Content.ReadFromJsonAsync<JsonElement>(ct);
                Assert.Equal(2, afterBody2.GetProperty("messages").GetArrayLength());
                Assert.Equal(202, afterBody2.GetProperty("nextSequence").GetInt64());
            }

            // 5. Invalid includeMessages or invalid after returns 400 Bad Request.
            using var invalidInclude = await client.GetAsync("/tablet/ui?includeMessages=invalid", ct);
            Assert.Equal(HttpStatusCode.BadRequest, invalidInclude.StatusCode);
            using var invalidAfter = await client.GetAsync("/tablet/ui?after=-1", ct);
            Assert.Equal(HttpStatusCode.BadRequest, invalidAfter.StatusCode);
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task Static_media_and_audio_range_endpoints_support_etag_304_and_cache_control()
    {
        var ct = TestContext.Current.CancellationToken;
        var audioDir = Path.Combine(_root, "audio");
        Directory.CreateDirectory(audioDir);
        var wavBytes = Pcm16Wav.Build(new byte[3200]);
        var cuePath = Path.Combine(audioDir, "bgm-test.wav");
        await File.WriteAllBytesAsync(cuePath, wavBytes, ct);

        var content = new EtagTestContent();
        var recordingCache = new TabletRecordingCache();
        var audioLib = new SingleCueAudioLibrary("cue-public", cuePath);
        var feedSource = new SpikePublicFeedSource();
        var webRoot = Path.Combine(_root, "web-media");
        Directory.CreateDirectory(webRoot);

        var app = TabletWebHost.Create(
            content,
            feedSource,
            ["--urls", TabletTestEndpoint.ListenUrl],
            webRoot,
            audioLibrary: audioLib,
            recordingCache: recordingCache);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "app-media-device-001");
            client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string('b', 32));

            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);
            using var cat = JsonDocument.Parse(await client.GetStringAsync("/tablet/catalog", ct));
            var sessionId = cat.RootElement.GetProperty("sessionId").GetString()!;
            var generation = cat.RootElement.GetProperty("generation").GetInt32();
            Assert.True(recordingCache.TryStore(generation, sessionId, "r1", "app-media-device-001", "rec-1", wavBytes));

            // 1. 手册页与真相页：must-revalidate + ETag + 304
            foreach (var path in new[] { "/tablet/handbook/source/1", "/tablet/truth/source/1" })
            {
                using var first = await client.GetAsync(path, ct);
                Assert.Equal(HttpStatusCode.OK, first.StatusCode);
                Assert.NotNull(first.Headers.ETag);
                Assert.True(first.Headers.CacheControl?.MustRevalidate);
                Assert.True(first.Headers.CacheControl?.Private);

                using var req304 = new HttpRequestMessage(HttpMethod.Get, path);
                req304.Headers.IfNoneMatch.Add(first.Headers.ETag!);
                using var second = await client.SendAsync(req304, ct);
                Assert.Equal(HttpStatusCode.NotModified, second.StatusCode);
                Assert.Empty(await second.Content.ReadAsByteArrayAsync(ct));
            }

            // 2. Cue 音频与玩家原声：Range 206 + ETag + 304
            foreach (var audioPath in new[] { "/tablet/audio/cue-public", "/tablet/audio/recording/rec-1" })
            {
                using var first = await client.GetAsync(audioPath, ct);
                Assert.Equal(HttpStatusCode.OK, first.StatusCode);
                Assert.NotNull(first.Headers.ETag);
                Assert.True(first.Headers.CacheControl?.Private);
                Assert.True(first.Headers.CacheControl?.MustRevalidate);
                Assert.Contains("bytes", first.Headers.AcceptRanges);

                using var rangeReq = new HttpRequestMessage(HttpMethod.Get, audioPath);
                rangeReq.Headers.Range = new RangeHeaderValue(0, 63);
                using var partial = await client.SendAsync(rangeReq, ct);
                Assert.Equal(HttpStatusCode.PartialContent, partial.StatusCode);
                Assert.Equal(64, (await partial.Content.ReadAsByteArrayAsync(ct)).Length);

                using var condReq = new HttpRequestMessage(HttpMethod.Get, audioPath);
                condReq.Headers.IfNoneMatch.Add(first.Headers.ETag!);
                using var notModified = await client.SendAsync(condReq, ct);
                Assert.Equal(HttpStatusCode.NotModified, notModified.StatusCode);
            }
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task Sse_stream_broadcasts_state_and_vote_events_in_milliseconds()
    {
        var ct = TestContext.Current.CancellationToken;
        var content = new EtagTestContent();
        var webRoot = Path.Combine(_root, "web-sse");
        Directory.CreateDirectory(webRoot);
        var app = TabletWebHost.Create(
            content,
            new SpikePublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl],
            webRoot);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "app-sse-device-001");
            client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string('c', 32));
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);

            using var sseResponse = await client.GetAsync("/tablet/events", HttpCompletionOption.ResponseHeadersRead, ct);
            Assert.Equal(HttpStatusCode.OK, sseResponse.StatusCode);
            await using var stream = await sseResponse.Content.ReadAsStreamAsync(ct);
            using var reader = new StreamReader(stream);

            var events = app.Services.GetRequiredService<TabletEventStream>();
            // 先让初始状态采样稳定，再发送 vote 事件并测量端到端到达耗时
            await Task.Delay(50, ct);
            var sw = Stopwatch.StartNew();
            events.PublishEvent("vote");

            var lines = new List<string>();
            var sawVote = false;
            using var readCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            readCts.CancelAfter(TimeSpan.FromSeconds(3));
            while (!readCts.IsCancellationRequested)
            {
                var line = await reader.ReadLineAsync(readCts.Token);
                if (line is null) break;
                lines.Add(line);
                if (line == "event: vote") sawVote = true;
                if (sawVote && line.StartsWith("data:", StringComparison.Ordinal)) break;
            }
            sw.Stop();

            Assert.True(sawVote, "未收到 SSE vote 事件：" + string.Join('\n', lines));
            Assert.True(sw.ElapsedMilliseconds < 1000, $"SSE 推送过慢：{sw.ElapsedMilliseconds}ms");
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
        }
    }

    // ── 2. PC WebView2 状态推送合批节流与去重 ───────────────────────────────

    [Fact]
    public void PcSnapshotCoalescer_coalesces_bursts_skips_duplicates_and_passes_critical_events_with_zero_delay()
    {
        var time = new ManualTimeProvider(DateTimeOffset.UnixEpoch);
        var emitted = new List<string>();
        var sentenceIndex = 0;
        var isSpeaking = true;
        var cursorIndex = 0;

        PcShellSnapshot MakeSnapshot() => new(
            "host",
            new PcSessionState(true, "s1", 1, "Playing", "0:05", "测试", "第一幕", "", "", true, [], [], [], [], null, null, []),
            new PcHostState(
                isSpeaking, false, isSpeaking, !isSpeaking, false, false, "", "", "状态", "0%", null, [], [],
                CurrentSpeechSentenceIndex: sentenceIndex,
                HostAutonomyMode: nameof(HostAutonomyMode.Assisted),
                CuePlaybackCursor: new CuePlaybackCursor { PhaseId = "p1", CurrentIndex = cursorIndex, PlayheadStatus = CuePlayheadStatus.Running }),
            new PcSetupState("claude/sonnet", "v1", true, false, 1.0, 100000, false, false, "", [], []),
            null,
            null);

        using var coalescer = new PcSnapshotCoalescer(
            captureSnapshot: MakeSnapshot,
            epochProvider: () => Guid.Parse("11111111-1111-1111-1111-111111111111"),
            canEmit: () => true,
            emitEnvelope: json => emitted.Add(json),
            dispatchToUi: action => action(),
            coalesceWindow: TimeSpan.FromMilliseconds(32),
            timeProvider: time,
            offloadSerialization: false);

        // 1. 高频突发：在 32ms 窗口内连续触发 40 次句级进度更新，应合批为 1 次推送
        for (var i = 1; i <= 40; i++)
        {
            sentenceIndex = i;
            coalescer.NotifyChange(nameof(HostViewModel.CurrentSpeechSentenceIndex));
        }

        Assert.Empty(emitted);
        Assert.Equal(39, coalescer.CoalescedCount);

        time.Advance(TimeSpan.FromMilliseconds(32));
        Assert.Single(emitted);
        Assert.Equal(1, coalescer.PublishedCount);
        Assert.Contains("\"currentSpeechSentenceIndex\":40", emitted[0], StringComparison.Ordinal);

        // 2. 状态未发生实质变化：重复定时采样 5 次，零 postMessage
        for (var i = 0; i < 5; i++)
        {
            coalescer.ScheduleThrottled();
            time.Advance(TimeSpan.FromMilliseconds(32));
        }

        Assert.Single(emitted);
        Assert.Equal(5, coalescer.DeduplicatedSkippedCount);

        // 3. 关键事件（停止朗读）：0 延迟直通，无需推进定时器
        isSpeaking = false;
        cursorIndex = 2;
        coalescer.NotifyChange(nameof(HostViewModel.IsSpeaking));

        Assert.Equal(2, emitted.Count);
        Assert.Equal(1, coalescer.ImmediateCount);
        Assert.Contains("\"isSpeaking\":false", emitted[1], StringComparison.Ordinal);
        Assert.Contains("\"currentIndex\":2", emitted[1], StringComparison.Ordinal);
        Assert.DoesNotContain("\"hostAutonomyMode\":", emitted[1], StringComparison.Ordinal);
    }

    [Fact]
    public async Task PcSnapshotCoalescer_does_not_advance_revision_before_ui_thread_emits_snapshot()
    {
        var time = new ManualTimeProvider(DateTimeOffset.UnixEpoch);
        var uiQueue = new Queue<Action>();
        var uiDispatched = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var emitted = new List<string>();
        var sentenceIndex = 0;

        PcShellSnapshot MakeSnapshot() => new(
            "host",
            new PcSessionState(true, "s1", 1, "Playing", "0:05", "测试", "第一幕", "", "", true, [], [], [], [], null, null, []),
            new PcHostState(
                true, false, true, false, false, false, "", "", "状态", "0%", null, [], [],
                CurrentSpeechSentenceIndex: sentenceIndex),
            new PcSetupState("claude/sonnet", "v1", true, false, 1.0, 100000, false, false, "", [], []),
            null,
            null);

        using var coalescer = new PcSnapshotCoalescer(
            captureSnapshot: MakeSnapshot,
            epochProvider: () => Guid.Parse("11111111-1111-1111-1111-111111111111"),
            canEmit: () => true,
            emitEnvelope: json => emitted.Add(json),
            dispatchToUi: action =>
            {
                lock (uiQueue) { uiQueue.Enqueue(action); }
                uiDispatched.TrySetResult();
            },
            coalesceWindow: TimeSpan.FromMilliseconds(32),
            timeProvider: time,
            offloadSerialization: true);

        // 先建立初始版本 1
        coalescer.PublishNow(force: true);
        Assert.Equal(1, coalescer.SnapshotRevision);
        Assert.Single(emitted);

        // 触发后台序列化；在 UI 线程实际派发前，SnapshotRevision 仍为 1，不会提前暴露未发出的版本 2
        var ct = TestContext.Current.CancellationToken;
        sentenceIndex = 1;
        coalescer.NotifyChange(nameof(HostViewModel.CurrentSpeechSentenceIndex));
        time.Advance(TimeSpan.FromMilliseconds(32));
        await uiDispatched.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);
        Action flushAction;
        lock (uiQueue) { flushAction = uiQueue.Dequeue(); }
        uiDispatched = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        flushAction();
        await uiDispatched.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);

        Assert.Equal(1, coalescer.SnapshotRevision);
        Assert.Single(emitted);

        // UI 线程执行投递后，版本号递增与快照推送原子完成
        Action emitAction;
        lock (uiQueue) { emitAction = uiQueue.Dequeue(); }
        emitAction();
        Assert.Equal(2, coalescer.SnapshotRevision);
        Assert.Equal(2, emitted.Count);
        Assert.Contains("\"revision\":2", emitted[1], StringComparison.Ordinal);
    }

    [Fact]
    public async Task PcSnapshotCoalescer_offloaded_drops_out_of_order_older_snapshot_and_allows_force_reemit_at_equal_revision()
    {
        var ct = TestContext.Current.CancellationToken;
        var time = new ManualTimeProvider(DateTimeOffset.UnixEpoch);
        var uiQueue = new Queue<Action>();
        var uiSignal = new SemaphoreSlim(0);
        var emitted = new List<string>();
        var sentenceIndex = 0;

        PcShellSnapshot MakeSnapshot() => new(
            "host",
            new PcSessionState(true, "s1", 1, "Playing", "0:05", "测试", "第一幕", "", "", true, [], [], [], [], null, null, []),
            new PcHostState(
                true, false, true, false, false, false, "", "", "状态", "0%", null, [], [],
                CurrentSpeechSentenceIndex: sentenceIndex),
            new PcSetupState("claude/sonnet", "v1", true, false, 1.0, 100000, false, false, "", [], []),
            null,
            null);

        using var coalescer = new PcSnapshotCoalescer(
            captureSnapshot: MakeSnapshot,
            epochProvider: () => Guid.Parse("11111111-1111-1111-1111-111111111111"),
            canEmit: () => true,
            emitEnvelope: json => emitted.Add(json),
            dispatchToUi: action =>
            {
                lock (uiQueue) { uiQueue.Enqueue(action); }
                uiSignal.Release();
            },
            coalesceWindow: TimeSpan.FromMilliseconds(32),
            timeProvider: time,
            offloadSerialization: true);

        async Task<Action> NextUiActionAsync()
        {
            await uiSignal.WaitAsync(TimeSpan.FromSeconds(5), ct);
            lock (uiQueue) { return uiQueue.Dequeue(); }
        }

        // 连续触发两次后台序列化（seq=1: sentence=1, seq=2: sentence=2）
        sentenceIndex = 1;
        coalescer.NotifyChange(nameof(HostViewModel.CurrentSpeechSentenceIndex));
        time.Advance(TimeSpan.FromMilliseconds(32));
        var flush1 = await NextUiActionAsync();
        flush1();
        var emit1 = await NextUiActionAsync();

        sentenceIndex = 2;
        coalescer.NotifyChange(nameof(HostViewModel.CurrentSpeechSentenceIndex));
        time.Advance(TimeSpan.FromMilliseconds(32));
        var flush2 = await NextUiActionAsync();
        flush2();
        var emit2 = await NextUiActionAsync();

        // 模拟乱序完成：较新的 emit2 先在 UI 线程执行，较旧的 emit1 后执行
        emit2();
        Assert.Single(emitted);
        Assert.Equal(1, coalescer.LastEmittedRevision);
        Assert.Contains("\"revision\":1", emitted[0], StringComparison.Ordinal);
        Assert.Contains("\"currentSpeechSentenceIndex\":2", emitted[0], StringComparison.Ordinal);

        // 旧快照 emit1 必须被丢弃，绝不倒退推送
        emit1();
        Assert.Single(emitted);
        Assert.Equal(1, coalescer.LastEmittedRevision);

        // 相同版本号下 force: true 仍允许强制重发
        coalescer.PublishNow(force: true);
        Assert.Equal(2, emitted.Count);
        Assert.Equal(1, coalescer.LastEmittedRevision);
        Assert.Contains("\"revision\":1", emitted[1], StringComparison.Ordinal);
    }

    [Fact]
    public async Task PcSnapshotCoalescer_offloaded_catches_dispatch_and_emit_faults_without_unobserved_exceptions()
    {
        var ct = TestContext.Current.CancellationToken;
        var time = new ManualTimeProvider(DateTimeOffset.UnixEpoch);
        var sentenceIndex = 0;
        var failEmit = true;
        var emitted = new List<string>();
        var firstError = new TaskCompletionSource<Exception>(TaskCreationOptions.RunContinuationsAsynchronously);

        PcShellSnapshot MakeSnapshot() => new(
            "host",
            new PcSessionState(true, "s1", 1, "Playing", "0:05", "测试", "第一幕", "", "", true, [], [], [], [], null, null, []),
            new PcHostState(
                true, false, true, false, false, false, "", "", "状态", "0%", null, [], [],
                CurrentSpeechSentenceIndex: sentenceIndex),
            new PcSetupState("claude/sonnet", "v1", true, false, 1.0, 100000, false, false, "", [], []),
            null,
            null);

        using var coalescer = new PcSnapshotCoalescer(
            captureSnapshot: MakeSnapshot,
            epochProvider: () => Guid.Parse("11111111-1111-1111-1111-111111111111"),
            canEmit: () => true,
            emitEnvelope: json =>
            {
                if (failEmit) throw new InvalidOperationException("emit boom");
                emitted.Add(json);
            },
            dispatchToUi: action => action(),
            coalesceWindow: TimeSpan.FromMilliseconds(32),
            timeProvider: time,
            offloadSerialization: true,
            onError: ex => firstError.TrySetResult(ex));

        sentenceIndex = 1;
        coalescer.NotifyChange(nameof(HostViewModel.CurrentSpeechSentenceIndex));
        time.Advance(TimeSpan.FromMilliseconds(32));

        var caught = await firstError.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);
        Assert.IsType<InvalidOperationException>(caught);
        Assert.Equal("emit boom", caught.Message);
        Assert.Equal(1, coalescer.OffloadErrorCount);

        // 故障后后续正常推送仍可恢复
        failEmit = false;
        sentenceIndex = 2;
        coalescer.PublishNow(force: true);
        Assert.Single(emitted);
        Assert.Contains("\"currentSpeechSentenceIndex\":2", emitted[0], StringComparison.Ordinal);

        // 后台线程调用 dispatchToUi 自身抛出异常时也应被捕获，不产生未观察任务异常
        var dispatchError = new TaskCompletionSource<Exception>(TaskCreationOptions.RunContinuationsAsynchronously);
        var flushCount = 0;
        using var dispatchFailCoalescer = new PcSnapshotCoalescer(
            captureSnapshot: MakeSnapshot,
            epochProvider: () => Guid.Parse("11111111-1111-1111-1111-111111111111"),
            canEmit: () => true,
            emitEnvelope: _ => { },
            dispatchToUi: action =>
            {
                // 第 1 次为定时回调进入 FlushCaptured；第 2 次为后台序列化完成回调 UI 线程
                if (Interlocked.Increment(ref flushCount) >= 2)
                {
                    throw new InvalidOperationException("dispatch boom");
                }
                action();
            },
            coalesceWindow: TimeSpan.FromMilliseconds(32),
            timeProvider: time,
            offloadSerialization: true,
            onError: ex => dispatchError.TrySetResult(ex));

        dispatchFailCoalescer.NotifyChange(nameof(HostViewModel.CurrentSpeechSentenceIndex));
        time.Advance(TimeSpan.FromMilliseconds(32));
        var caughtDispatch = await dispatchError.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);
        Assert.IsType<InvalidOperationException>(caughtDispatch);
        Assert.Equal("dispatch boom", caughtDispatch.Message);
        Assert.Equal(1, dispatchFailCoalescer.OffloadErrorCount);
    }

    [Fact]
    public async Task PcShellCommandRouter_observes_async_hint_private_audio_and_checkpoint_failures_via_report_problem()
    {
        var ct = TestContext.Current.CancellationToken;
        var pkg = SyntheticPackage.Create();
        var privateCue = new PhaseAudioCue(
            CueId: "cue-priv-1",
            Kind: "private",
            RelativePath: "audio/priv.wav",
            TriggerNote: "专属线索音频",
            TargetRoleId: pkg.Roles[0].RoleId);
        var phaseWithCueAndCheckpoint = pkg.Phases[0] with
        {
            Checkpoints = [new PhaseCheckpoint("cp-1", "核心动机", "先查时间线", RequiredToAdvance: false, TopicLabel: "核心动机")],
            AudioCues = [privateCue],
        };
        pkg = pkg with { Phases = [phaseWithCueAndCheckpoint, .. pkg.Phases.Skip(1)] };

        using var innerStore = new SessionStore(Path.Combine(_root, "router-obs.db"));
        await innerStore.InitializeAsync(ct);
        var failingStore = new ThrowingPrivateMessageStore(innerStore);
        var settingsPath = Path.Combine(_root, "router-settings.json");
        var settingsStore = new SettingsStore(settingsPath, Path.Combine(_root, "router-secrets"));
        await settingsStore.SaveAsync(ToolSettings.Default with { ModelId = "claude/sonnet" }, ct);

        var session = GameEngine.Apply(
            SyntheticPackage.NewSession() with
            {
                PackageId = pkg.PackageId,
                PackageVersion = pkg.Version,
                ManifestHash = pkg.ManifestHash,
                CurrentPhaseId = pkg.Phases[0].PhaseId,
            },
            pkg,
            SyntheticPackage.Command(GameCommandType.Start, 0, "op-start-router"));
        await innerStore.SaveSessionAsync(session, ct);

        var throwOnSettings = false;
        var dispatcher = new CommandDispatcher(innerStore);
        var director = new HostDirector(new ProtoStubGateway(), new ProtoSilentTts());
        using var host = new HostViewModel(
            director,
            () => throwOnSettings ? throw new InvalidOperationException("settings boom") : settingsStore.Load(),
            new HostIntentRouter(),
            dispatcher,
            failingStore,
            new ProtoSilentTts());

        host.Session.Attach(pkg, session);
        var router = new PcShellCommandRouter(new ShellViewModel(
            new LibraryViewModel(Path.Combine(_root, "router-pkgs")),
            new SetupViewModel(settingsStore, new ProtoStubGateway(), new ProtoSilentTts(), director),
            host));
        var guard = new PcIpcGuard(Guid.NewGuid());
        var epoch = GetGuardEpoch(guard);

        async Task WaitForStatusAsync(string expected)
        {
            var deadline = DateTimeOffset.UtcNow.AddSeconds(5);
            while (DateTimeOffset.UtcNow < deadline)
            {
                if (host.Status == expected) return;
                await Task.Delay(15, ct);
            }
            Assert.Equal(expected, host.Status);
        }

        // 1. host.request-hint 异步异常通过 ObserveSessionTaskAsync 上报 ReportProblem
        throwOnSettings = true;
        var hintJson = JsonSerializer.Serialize(new
        {
            version = 1,
            requestId = Guid.NewGuid(),
            epoch,
            revision = 1,
            command = "host.request-hint",
            payload = new { },
        });
        Assert.True(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 1, hintJson, out var hintReq, out _));
        Assert.NotNull(router.Dispatch(hintReq!));
        await WaitForStatusAsync("获取提示未完成，请重试。");
        throwOnSettings = false;

        // 2. session.dispatch-private-audio 非 DomainRuleException 异常通过 ObserveSessionTaskAsync 上报 ReportProblem
        Assert.True(host.HasUndispatchedPrivateAudio);
        var audioJson = JsonSerializer.Serialize(new
        {
            version = 1,
            requestId = Guid.NewGuid(),
            epoch,
            revision = 1,
            command = "session.dispatch-private-audio",
            payload = new { },
        });
        Assert.True(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 1, audioJson, out var audioReq, out _));
        Assert.NotNull(router.Dispatch(audioReq!));
        await WaitForStatusAsync("专属音频分发未完成，请重试。");

        // 3. host.set-checkpoint 走 ObserveSessionTaskAsync，并直接验证 ObserveSessionTaskAsync 对两类异常的上报行为
        var cpJson = JsonSerializer.Serialize(new
        {
            version = 1,
            requestId = Guid.NewGuid(),
            epoch,
            revision = 1,
            command = "host.set-checkpoint",
            payload = new { index = 0, topic = "核心动机", solved = true },
        });
        Assert.True(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 1, cpJson, out var cpReq, out _));
        Assert.NotNull(router.Dispatch(cpReq!));

        await router.ObserveSessionTaskAsync(
            Task.FromException(new InvalidOperationException("checkpoint boom")),
            "暗表进度更新未完成，请重试。");
        Assert.Equal("暗表进度更新未完成，请重试。", host.Status);

        await router.ObserveSessionTaskAsync(
            Task.FromException(new DomainRuleException(DomainErrorCode.INVALID_INPUT, "规则拒绝原因")),
            "兜底文案");
        Assert.Equal("规则拒绝原因", host.Status);
    }

    [Fact]
    public void PcIpcGuard_accepts_dispatch_private_audio_with_optional_roleId_and_rejects_invalid_payloads()
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);

        string Build(object payload) => JsonSerializer.Serialize(new
        {
            version = 1,
            requestId = Guid.NewGuid(),
            epoch,
            revision = 1,
            command = "session.dispatch-private-audio",
            payload,
        });

        Assert.True(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 1, Build(new { }), out var allReq, out _));
        Assert.Equal(PcCommand.SessionDispatchPrivateAudio, allReq!.Command);
        Assert.Null(allReq.RoleId);

        Assert.True(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 1, Build(new { roleId = "role-a" }), out var singleReq, out _));
        Assert.Equal(PcCommand.SessionDispatchPrivateAudio, singleReq!.Command);
        Assert.Equal("role-a", singleReq.RoleId);

        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 1, Build(new { roleId = "" }), out _, out _));
        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 1, Build(new { roleId = "   " }), out _, out _));
        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 1, Build(new { roleId = new string('a', 257) }), out _, out _));
        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 1, Build(new { roleId = 123 }), out _, out _));
        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 1, Build(new { roleId = "role-a", extra = true }), out _, out _));
    }

    private sealed class ThrowingPrivateMessageStore(SessionStore inner) : ISessionStore, IPrivateMessageStore
    {
        public Task InitializeAsync(CancellationToken cancellationToken) => inner.InitializeAsync(cancellationToken);
        public Task<Session?> LoadSessionAsync(string sessionId, CancellationToken cancellationToken) => inner.LoadSessionAsync(sessionId, cancellationToken);
        public Task<OperationReceipt?> FindReceiptAsync(string sessionId, string operationId, CancellationToken cancellationToken) => inner.FindReceiptAsync(sessionId, operationId, cancellationToken);
        public Task CommitAsync(Session current, Session next, GameCommand command, GameEvent gameEvent, OperationReceipt receipt, CancellationToken cancellationToken) =>
            inner.CommitAsync(current, next, command, gameEvent, receipt, cancellationToken);
        public Task<IReadOnlyList<GameEvent>> ReadEventsAsync(string sessionId, CancellationToken cancellationToken) => inner.ReadEventsAsync(sessionId, cancellationToken);
        public Task SaveSessionAsync(Session session, CancellationToken cancellationToken) => inner.SaveSessionAsync(session, cancellationToken);
        public Task<IReadOnlyList<StoredSessionRef>> ListSessionsAsync(CancellationToken cancellationToken) => inner.ListSessionsAsync(cancellationToken);
        public Task SaveDmConversationAsync(string sessionId, DmConversationSnapshot snapshot, CancellationToken cancellationToken) =>
            inner.SaveDmConversationAsync(sessionId, snapshot, cancellationToken);
        public Task<DmConversationSnapshot?> LoadDmConversationAsync(string sessionId, CancellationToken cancellationToken) =>
            inner.LoadDmConversationAsync(sessionId, cancellationToken);
        public Task<IReadOnlyList<CheckpointProgress>> ReadCheckpointProgressAsync(string sessionId, CancellationToken cancellationToken) =>
            inner.ReadCheckpointProgressAsync(sessionId, cancellationToken);
        public Task UpsertCheckpointProgressAsync(string sessionId, CheckpointProgress progress, CancellationToken cancellationToken) =>
            inner.UpsertCheckpointProgressAsync(sessionId, progress, cancellationToken);

        public Task<PrivateMessage> AppendPrivateTurnAsync(string sessionId, string roleId, string userText, string assistantText, CancellationToken cancellationToken) =>
            inner.AppendPrivateTurnAsync(sessionId, roleId, userText, assistantText, cancellationToken);
        public Task<PrivateMessage?> TryAppendPrivateTurnAsync(string sessionId, string roleId, string userText, string assistantText, Func<bool> isCurrent, ConditionalPrivateMessageCommit commitIfCurrent, CancellationToken cancellationToken) =>
            inner.TryAppendPrivateTurnAsync(sessionId, roleId, userText, assistantText, isCurrent, commitIfCurrent, cancellationToken);
        public Task<IReadOnlyList<PrivateMessage>> ReadPrivateMessagesAsync(string sessionId, string roleId, CancellationToken cancellationToken) =>
            inner.ReadPrivateMessagesAsync(sessionId, roleId, cancellationToken);
        public Task<PrivateMessage> AppendPrivateHostMessageAsync(string sessionId, string roleId, string text, IReadOnlyList<ChatMessageBlock>? blocks, CancellationToken cancellationToken) =>
            throw new InvalidOperationException("private message store boom");
    }

    // ── 3. 5 项混合控流宿主/平板协议出口 + 多卡透传 ────────────────────────

    [Fact]
    public async Task Hybrid_flow_protocol_fields_and_commands_work_end_to_end_across_pc_and_tablet()
    {
        var ct = TestContext.Current.CancellationToken;
        var pkg = SyntheticPackage.Create();
        var phaseWithGate = pkg.Phases[1] with
        {
            RequiresAllMaterials = false,
            ResidualPolicy = MaterialResidualPolicy.CarryToBackfill,
            Checkpoints = [new PhaseCheckpoint("cp-gate", "必过暗表", "轻提示", RequiredToAdvance: true)],
            ScriptedSequence =
            [
                new SpeakPerformanceStep { Text = "台词一" },
                new SpeakPerformanceStep { Text = "台词二" },
            ],
        };
        pkg = pkg with { Phases = [pkg.Phases[0], phaseWithGate, .. pkg.Phases.Skip(2)] };

        using var store = new SessionStore(Path.Combine(_root, "proto.db"));
        await store.InitializeAsync(ct);
        var settingsPath = Path.Combine(_root, "settings.json");
        var settingsStore = new SettingsStore(settingsPath, Path.Combine(_root, "secrets"));
        var settings = ToolSettings.Default with { ModelId = "claude/sonnet", HostAutonomyMode = HostAutonomyMode.Manual };
        await settingsStore.SaveAsync(settings, ct);
        Assert.Equal(HostAutonomyMode.Manual, (await settingsStore.LoadAsync(ct)).HostAutonomyMode);

        var session = GameEngine.Apply(
            SyntheticPackage.NewSession() with
            {
                PackageId = pkg.PackageId,
                PackageVersion = pkg.Version,
                ManifestHash = pkg.ManifestHash,
                CurrentPhaseId = pkg.Phases[0].PhaseId,
            },
            pkg,
            SyntheticPackage.Command(GameCommandType.Start, 0, "op-start"));
        await store.SaveSessionAsync(session, ct);

        var dispatcher = new CommandDispatcher(store);
        var director = new HostDirector(new ProtoStubGateway(), new ProtoSilentTts());
        using var host = new HostViewModel(
            director,
            () => settingsStore.Load(),
            new HostIntentRouter(),
            dispatcher,
            store,
            new ProtoSilentTts(),
            onAutonomyModeChanged: mode => settingsStore.Save(settingsStore.Load() with { HostAutonomyMode = mode }));

        host.Session.Attach(pkg, session);
        Assert.Equal(HostAutonomyMode.Manual, host.HostAutonomyMode);

        // PC IPC: 修改 HostAutonomyMode -> 同步到 HostViewModel 与 SettingsStore
        var router = new PcShellCommandRouter(new ShellViewModel(
            new LibraryViewModel(Path.Combine(_root, "pkgs")),
            new SetupViewModel(settingsStore, new ProtoStubGateway(), new ProtoSilentTts(), director),
            host));
        var guard = new PcIpcGuard(Guid.NewGuid());
        var epoch = GetGuardEpoch(guard);

        var modeJson = JsonSerializer.Serialize(new
        {
            version = 1,
            requestId = Guid.NewGuid(),
            epoch,
            revision = 1,
            command = "host.set-autonomy-mode",
            payload = new { mode = "AutoPilot" },
        });
        Assert.True(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 1, modeJson, out var modeReq, out _));
        Assert.NotNull(router.Dispatch(modeReq!));
        Assert.Equal(HostAutonomyMode.AutoPilot, host.HostAutonomyMode);
        Assert.Equal(HostAutonomyMode.AutoPilot, settingsStore.Load().HostAutonomyMode);

        // 推进到搜证阶段（有必过暗表 + CarryToBackfill）
        await host.Session.ExecuteAsync(GameCommandType.Advance);
        Assert.Equal(pkg.Phases[1].PhaseId, host.Session.Projection!.CurrentPhase.PhaseId);

        // 未解决暗表：常规 Advance 被拦，CheckpointGateBlocked = true
        await host.Session.ExecuteAsync(GameCommandType.Advance);
        Assert.Equal(pkg.Phases[1].PhaseId, host.Session.Projection!.CurrentPhase.PhaseId);
        Assert.True(host.Session.CheckpointGateBlocked);
        using (var blockedDoc = JsonDocument.Parse(JsonSerializer.Serialize(router.Snapshot(), new JsonSerializerOptions(JsonSerializerDefaults.Web))))
        {
            var blockedSession = blockedDoc.RootElement.GetProperty("session");
            Assert.True(blockedSession.TryGetProperty("checkpointGateBlocked", out var blockedProp));
            Assert.True(blockedProp.GetBoolean());
        }

            // PC IPC: session.advance permits a deliberate checkpoint override.
        var advJson = JsonSerializer.Serialize(new
        {
            version = 1,
            requestId = Guid.NewGuid(),
            epoch,
            revision = 1,
            command = "session.advance",
            payload = new { overrideCheckpointGate = true },
        });
        Assert.True(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 1, advJson, out var advReq, out _));
        Assert.True(advReq!.OverrideCheckpointGate);
        await host.Session.ExecuteAsync(GameCommandType.Advance, overrideCheckpointGate: true);
        Assert.Equal(pkg.Phases[2].PhaseId, host.Session.Projection!.CurrentPhase.PhaseId);
        Assert.False(host.Session.CheckpointGateBlocked);
            Assert.Equal(["M1", "M2"], host.Session.ReleasedMaterials.ToArray());

        // PC 快照投影字段齐全，同时保持 snapshot JSON 对 pc-shell-contract strictObject 向后兼容
        var snap = router.Snapshot();
            Assert.Empty(snap.Session.BackfillableMaterialIds!);
        Assert.Equal("AutoPilot", snap.Host.HostAutonomyMode);
        Assert.NotNull(snap.Host.CuePlaybackCursor);

        using var wireDoc = JsonDocument.Parse(JsonSerializer.Serialize(snap, new JsonSerializerOptions(JsonSerializerDefaults.Web)));
        var wireSession = wireDoc.RootElement.GetProperty("session");
        var wireHost = wireDoc.RootElement.GetProperty("host");
        Assert.False(wireSession.TryGetProperty("backfillableMaterialIds", out _));
        Assert.False(wireSession.TryGetProperty("checkpointGateBlocked", out _));
        Assert.False(wireHost.TryGetProperty("hostAutonomyMode", out _));
        Assert.True(wireHost.TryGetProperty("cuePlaybackCursor", out var wireCursor));
        Assert.Equal(snap.Host.CuePlaybackCursor.PhaseId, wireCursor.GetProperty("phaseId").GetString());
        Assert.Equal(snap.Host.CuePlaybackCursor.CurrentIndex, wireCursor.GetProperty("currentIndex").GetInt32());
        Assert.Equal(snap.Host.CuePlaybackCursor.PlayheadStatus.ToString(), wireCursor.GetProperty("playheadStatus").GetString());
        Assert.True(wireHost.TryGetProperty("canResumeScript", out _));
        Assert.True(wireHost.TryGetProperty("canSkipOneScriptStep", out _));
        Assert.True(wireHost.TryGetProperty("canPauseScript", out _));

        // PC IPC: host.flow-state 独立暴露混合控流状态
        var flowJson = JsonSerializer.Serialize(new
        {
            version = 1,
            requestId = Guid.NewGuid(),
            epoch,
            revision = 1,
            command = "host.flow-state",
            payload = new { },
        });
        Assert.True(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 1, flowJson, out var flowReq, out _));
        var flowState = Assert.IsType<PcHostFlowState>(router.Dispatch(flowReq!));
            Assert.Empty(flowState.BackfillableMaterialIds);
        Assert.Equal("AutoPilot", flowState.HostAutonomyMode);
        Assert.NotNull(flowState.CuePlaybackCursor);

            // A legacy manual backfill request is rejected.
        var feedSource = new CurrentSessionPublicFeedSource(store, host.Session);
        string? configured = null;
        var uiSource = new CurrentSessionTabletUiSource(feedSource, host.Session)
        {
            Host = host,
            HostModelId = () => configured,
        };
        foreach (var (id, label) in new (string, string?)[]
        {
            ("codex/gpt-6.2-sol", "GPT 6.2 Sol"),
            ("codex-cli/gpt-6.1-sol", "GPT 6.1 Sol"),
            ("codex/gpt-6-luna", "GPT 6 Luna"),
            ("codex-cli/gpt-5.4", "GPT 5.4"),
            ("codex-cli/o3", "O3"),
            ("openai/gpt-7.3-pro", "GPT 7.3 Pro"),
            ("anthropic/claude-sonnet-4-5", "Claude Sonnet 4.5"),
            ("publishers/google/models/gemini-3.1-pro", "Gemini 3.1 Pro"),
            ("deepseek/deepseek-v3.2", "DeepSeek V3.2"),
            ("models/qwen3-32b", "Qwen3 32B"),
            ("mistral-large-2411", "Mistral Large 2411"),
            ("deepseek-ai/deepseek-v3-2", "DeepSeek V3.2"),
            ("claude-3-5-sonnet", "Claude 3.5 Sonnet"),
            ("models/credentials.json", null),
            ("openai/id_rsa.pem", null),
            ("models/github_pat_00abc", null),
            ("https://invalid.test/models/gpt-7", null),
            ("C:\\private\\gpt-7", null),
            ("openai/sk-test-fake", null),
            ("untrusted/o3", null),
            ("claude/sonnet", "Claude Sonnet 5.5"),
            ("claude/opus-5.5", "Claude Opus 5.5"),
            ("custom/private-label", null),
            ("codex/gpt-6.2-sol/private-label", null),
        })
        {
            configured = id;
            var projection = Assert.IsType<TabletUiProjection>(await uiSource.ReadAsync(0, false, false, ct));
            Assert.Equal(label, projection.HostModelLabel);
            Assert.DoesNotContain("private-label", AntiLeakJson.Serialize(projection), StringComparison.Ordinal);
        }
        configured = null;
        var tabletProj = await uiSource.ReadAsync(0, false, false, ct);
        Assert.NotNull(tabletProj);
            Assert.DoesNotContain(tabletProj!.Controls, c => c.Kind == TabletUiControlKind.BackfillMaterials);
        Assert.Equal(HostAutonomyMode.AutoPilot, tabletProj.HostAutonomyMode);
        Assert.NotNull(tabletProj.CuePlaybackCursor);

        var backfillResult = await host.Session.ExecuteFromTabletAsync(
            TabletUiControlKind.BackfillMaterials,
            new TabletActionContext(
                tabletProj.SessionId,
                0,
                tabletProj.PhaseId,
                tabletProj.Revision,
                "op-tab-backfill",
                MaterialIds: ["M1"]),
            cancellationToken: ct);
            Assert.False(backfillResult.Ok);
            Assert.Equal(["M1", "M2"], host.Session.ReleasedMaterials.ToArray());

            // Script controls remain available.
        foreach (var (cmd, payload) in new (string, object)[]
        {
            ("host.resume-script", new { }),
            ("host.skip-one-script", new { }),
            ("host.pause-script", new { }),
        })
        {
            var reqJson = JsonSerializer.Serialize(new
            {
                version = 1,
                requestId = Guid.NewGuid(),
                epoch,
                revision = 1,
                command = cmd,
                payload,
            });
            Assert.True(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 1, reqJson, out var parsed, out var err), err);
            Assert.NotNull(parsed);
        }
    }

    [Fact]
    public async Task Tablet_say_and_whisper_passthrough_1_to_3_cards_and_return_standard_400_403_errors()
    {
        var ct = TestContext.Current.CancellationToken;
        var pkg = SyntheticPackage.Create();
        var content = new MultiCardTabletContent();
        var session = new Session
        {
            SessionId = "s-cards",
            PackageId = pkg.PackageId,
            PackageVersion = pkg.Version,
            ManifestHash = pkg.ManifestHash,
            State = SessionState.Playing,
            CurrentPhaseId = pkg.Phases[0].PhaseId,
            Revision = 1,
            ReleasedMaterialIds = ["g-pub", "g-priv-a", "g-priv-b"],
        };
        var feedSource = new SnapshotFeedSource(pkg, session);
        var speechSpy = new CapturingSpeech();
        var whisperSpy = new CapturingWhisper();
        var webRoot = Path.Combine(_root, "web-cards");
        Directory.CreateDirectory(webRoot);

        var app = TabletWebHost.Create(
            content,
            feedSource,
            ["--urls", TabletTestEndpoint.ListenUrl],
            webRoot,
            speech: speechSpy,
            whisper: whisperSpy);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            var state = app.Services.GetRequiredService<TabletSpikeState>();
            state.CaptureTaskIdentity(session.SessionId);
            state.SetSessionStarted(session.SessionId, true, session.SessionId);

            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "app-card-device-001");
            client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string('d', 32));
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);
            state.SetCardGrant("priv-a", "r1", true);

            // /tablet/say: 3 张合法卡透传成功
            using (var say3 = await client.PostAsJsonAsync("/tablet/say", new
            {
                text = "看这三张线索",
                sessionId = session.SessionId,
                generation = state.ContentGeneration,
                roleId = "r1",
                attachedCardIds = new[] { "pub-1", "pub-2", "pub-3" },
            }, ct))
            {
                Assert.Equal(HttpStatusCode.Accepted, say3.StatusCode);
                Assert.Single(speechSpy.Submissions);
                Assert.Equal(["pub-1", "pub-2", "pub-3"], speechSpy.Submissions[0].Select(c => c.CardId));
            }

            // /tablet/say: 4 张卡 -> 400 TOO_MANY_CARDS
            using (var say4 = await client.PostAsJsonAsync("/tablet/say", new
            {
                text = "四张卡",
                attachedCardIds = new[] { "pub-1", "pub-2", "pub-3", "pub-4" },
            }, ct))
            {
                Assert.Equal(HttpStatusCode.BadRequest, say4.StatusCode);
                using var doc = JsonDocument.Parse(await say4.Content.ReadAsStringAsync(ct));
                Assert.False(doc.RootElement.GetProperty("ok").GetBoolean());
                Assert.Equal("TOO_MANY_CARDS", doc.RootElement.GetProperty("code").GetString());
            }

            // /tablet/say: 公屏附带单人专属卡 -> 403 CARD_FORBIDDEN
            using (var sayPriv = await client.PostAsJsonAsync("/tablet/say", new
            {
                text = "专属卡进公屏",
                attachedCardIds = new[] { "priv-a" },
            }, ct))
            {
                Assert.Equal(HttpStatusCode.Forbidden, sayPriv.StatusCode);
                using var doc = JsonDocument.Parse(await sayPriv.Content.ReadAsStringAsync(ct));
                Assert.False(doc.RootElement.GetProperty("ok").GetBoolean());
                Assert.Equal("CARD_FORBIDDEN", doc.RootElement.GetProperty("code").GetString());
            }

            // /tablet/whisper: 自己的专属卡 + 2 张公屏卡共 3 张透传成功
            using (var wh3 = await client.PostAsJsonAsync("/tablet/whisper", new
            {
                text = "私聊附带三张卡",
                sessionId = session.SessionId,
                generation = state.ContentGeneration,
                roleId = "r1",
                attachedCardIds = new[] { "priv-a", "pub-1", "pub-2" },
            }, ct))
            {
                Assert.Equal(HttpStatusCode.OK, wh3.StatusCode);
                Assert.Single(whisperSpy.Submissions);
                Assert.Equal(["priv-a", "pub-1", "pub-2"], whisperSpy.Submissions[0].Select(c => c.CardId));
            }

            // /tablet/whisper: 他人专属卡 -> 403 CARD_FORBIDDEN；未知卡 -> 400 INVALID_CARD
            using (var whOther = await client.PostAsJsonAsync("/tablet/whisper", new
            {
                text = "偷看别人卡",
                attachedCardIds = new[] { "priv-b" },
            }, ct))
            {
                Assert.Equal(HttpStatusCode.Forbidden, whOther.StatusCode);
                using var doc = JsonDocument.Parse(await whOther.Content.ReadAsStringAsync(ct));
                Assert.Equal("CARD_FORBIDDEN", doc.RootElement.GetProperty("code").GetString());
            }

            using (var whUnknown = await client.PostAsJsonAsync("/tablet/whisper", new
            {
                text = "不存在的卡",
                attachedCardIds = new[] { "no-such-card" },
            }, ct))
            {
                Assert.Equal(HttpStatusCode.BadRequest, whUnknown.StatusCode);
                using var doc = JsonDocument.Parse(await whUnknown.Content.ReadAsStringAsync(ct));
                Assert.Equal("INVALID_CARD", doc.RootElement.GetProperty("code").GetString());
            }
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
        }
    }

    // ── 4. RehearsalProbe 4 项客观探针校验 ─────────────────────────────────

    [Fact]
    public void RehearsalProbe_runs_all_four_hybrid_flow_checks_and_passes_cleanly()
    {
        var pkg = SyntheticPackage.Create();

        var residual = RehearsalProbe.ResidualMaterialCheck(pkg);
        var autonomy = RehearsalProbe.AutonomyBoundaryCheck(pkg);
        var cueResume = RehearsalProbe.CueResumeCheck(pkg);
        var multiCard = RehearsalProbe.MultiCardSanitizerCheck(pkg);

        Assert.True(residual.Passed && residual.TotalChecks >= 6 && residual.Failures == 0);
        Assert.True(autonomy.Passed && autonomy.TotalChecks >= 10 && autonomy.Failures == 0);
        Assert.True(cueResume.Passed && cueResume.TotalChecks >= 6 && cueResume.Failures == 0);
        Assert.True(multiCard.Passed && multiCard.TotalChecks >= 8 && multiCard.Failures == 0);

        var packagesDir = Directory.CreateDirectory(Path.Combine(_root, "packages"));
        File.WriteAllText(Path.Combine(packagesDir.FullName, "pkg-probe.json"), JsonSerializer.Serialize(pkg));
        var output = Path.Combine(_root, "probe-scorecard.md");

        Assert.Equal(0, RehearsalProbe.Run(["--title", pkg.Title, "--out", output, "--data", _root]));
        var report = File.ReadAllText(output);
        Assert.Contains("| 残余材料流转校验失败数 | 0 |", report, StringComparison.Ordinal);
        Assert.Contains("| 自主边界校验失败数 | 0 |", report, StringComparison.Ordinal);
        Assert.Contains("| 播控断点续播校验失败数 | 0 |", report, StringComparison.Ordinal);
        Assert.Contains("| 多卡附带权限校验失败数 | 0 |", report, StringComparison.Ordinal);
    }

    // ── Helpers & Test Doubles ──────────────────────────────────────────────

    private static async Task<EntityTagHeaderValue> Assert200Then304Async(HttpClient client, string path, CancellationToken ct)
    {
        using var first = await client.GetAsync(path, ct);
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        var etag = first.Headers.ETag;
        Assert.NotNull(etag);

        using var req = new HttpRequestMessage(HttpMethod.Get, path);
        req.Headers.IfNoneMatch.Add(etag!);
        using var second = await client.SendAsync(req, ct);
        Assert.Equal(HttpStatusCode.NotModified, second.StatusCode);
        Assert.Empty(await second.Content.ReadAsByteArrayAsync(ct));
        return etag!;
    }

    private static Guid GetGuardEpoch(PcIpcGuard guard) =>
        (Guid)typeof(PcIpcGuard).GetField("_epoch", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!.GetValue(guard)!;

    private sealed class ManualTimeProvider(DateTimeOffset start) : TimeProvider
    {
        private DateTimeOffset _now = start;
        private readonly List<ManualTimer> _timers = [];
        public override DateTimeOffset GetUtcNow() => _now;
        public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
        {
            var timer = new ManualTimer(this, callback, state);
            timer.Change(dueTime, period);
            _timers.Add(timer);
            return timer;
        }
        public void Advance(TimeSpan delta)
        {
            _now += delta;
            foreach (var t in _timers.ToArray())
            {
                if (t.DueAt is { } due && _now >= due)
                {
                    t.DueAt = null;
                    t.Callback(t.State);
                }
            }
        }
        private sealed class ManualTimer(ManualTimeProvider owner, TimerCallback callback, object? state) : ITimer
        {
            public DateTimeOffset? DueAt { get; set; }
            public TimerCallback Callback => callback;
            public object? State => state;
            public bool Change(TimeSpan dueTime, TimeSpan period)
            {
                DueAt = dueTime == Timeout.InfiniteTimeSpan ? null : owner._now + dueTime;
                return true;
            }
            public void Dispose() => DueAt = null;
            public ValueTask DisposeAsync() { DueAt = null; return ValueTask.CompletedTask; }
        }
    }

    private sealed class EtagTestContent : ITabletContent
    {
        private static readonly byte[] TinyPng = [137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4];
        public TabletStoryState StoryState => TabletStoryState.Ready;
        public string StoryTitle => "测试剧本";
        public string PublicSynopsis => "简介";
        public IReadOnlyList<TabletRole> Roles { get; } = [new("r1", "甲"), new("r2", "乙")];
        public IReadOnlyList<TabletCatalogItem> Cards { get; } =
        [
            new() { CardId = "c1", DisplayName = "卡1", Label = "卡1", GroupName = "g1", SourceOrder = 1, IsAvailable = true },
        ];
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = new Dictionary<string, RoleBookText>
        {
            ["r1"] = new() { RoleId = "r1", Chapters = [] },
            ["r2"] = new() { RoleId = "r2", Chapters = [] },
        };
        public int PublicHandbookPageCount => 1;
        public int TruthPageCount => 1;
        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        { bytes = TinyPng; contentType = "image/png"; failure = TabletQueryFailure.None; return true; }
        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        { bytes = TinyPng; contentType = "image/png"; return pageNumber == 1; }
        public bool TryGetHandbookPage(int pageNumber, out byte[] bytes, out string contentType)
        { bytes = TinyPng; contentType = "image/png"; return pageNumber == 1; }
        public bool TryGetTruthPage(int pageNumber, out byte[] bytes, out string contentType)
        { bytes = TinyPng; contentType = "image/png"; return pageNumber == 1; }
    }

    private sealed class MultiCardTabletContent : ITabletContent
    {
        public TabletStoryState StoryState => TabletStoryState.Ready;
        public string StoryTitle => "多卡测试";
        public string? PublicSynopsis => null;
        public IReadOnlyList<TabletRole> Roles { get; } = [new("r1", "甲"), new("r2", "乙")];
        public IReadOnlyList<TabletCatalogItem> Cards { get; } =
        [
            new() { CardId = "pub-1", DisplayName = "公1", Label = "公1", GroupName = "g-pub", SourceOrder = 1, IsAvailable = true },
            new() { CardId = "pub-2", DisplayName = "公2", Label = "公2", GroupName = "g-pub", SourceOrder = 2, IsAvailable = true },
            new() { CardId = "pub-3", DisplayName = "公3", Label = "公3", GroupName = "g-pub", SourceOrder = 3, IsAvailable = true },
            new() { CardId = "pub-4", DisplayName = "公4", Label = "公4", GroupName = "g-pub", SourceOrder = 4, IsAvailable = true },
            new() { CardId = "priv-a", DisplayName = "私A", Label = "私A", GroupName = "g-priv-a", SourceOrder = 5, IsAvailable = true },
            new() { CardId = "priv-b", DisplayName = "私B", Label = "私B", GroupName = "g-priv-b", SourceOrder = 6, IsAvailable = true },
        ];
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = new Dictionary<string, RoleBookText>
        {
            ["r1"] = new() { RoleId = "r1", Chapters = [] },
            ["r2"] = new() { RoleId = "r2", Chapters = [] },
        };
        public bool RequiresCardGrant(string cardId) => cardId is "priv-a" or "priv-b";
        public string? GetCardRecipientRoleId(string cardId) => cardId == "priv-a" ? "r1" : cardId == "priv-b" ? "r2" : null;
        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        { bytes = []; contentType = "image/png"; failure = TabletQueryFailure.NotFound; return false; }
        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        { bytes = []; contentType = "image/png"; return false; }
    }

    private sealed class StoreBackedFeedSource(SessionStore store, Func<Session> session, Func<ScriptPackage> package)
        : IPublicFeedSource, IAuthoritativeSessionSource, ISessionSnapshotReader
    {
        public int ReadPublicMessagesCount { get; private set; }

        public async Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken)
        {
            ReadPublicMessagesCount++;
            var s = session();
            var messages = await store.ReadPublicMessagesAsync(s.SessionId, after, 200, cancellationToken);
            var next = messages.Count > 0 ? messages[^1].Sequence : after;
            var phase = package().Phases.First(p => p.PhaseId == s.CurrentPhaseId);
            return new PublicFeedSnapshot { SessionId = s.SessionId, PhaseId = phase.PhaseId, PhaseTitle = phase.Title, Messages = messages, NextSequence = next };
        }
        public Task<T> InvokeWithCurrentSessionAsync<T>(Func<string, T> action, CancellationToken cancellationToken) =>
            Task.FromResult(action(session().SessionId));
        public (ScriptPackage? Package, Session? Session) ReadCurrentSessionSnapshot() => (package(), session());
    }

    private sealed class ProjectionBackedUiSource(IPublicFeedSource feed, Func<ScriptPackage> pkg, Func<Session> session) : ITabletUiSource
    {
        public TabletPalettePair? Palette { get; set; }
        public string? ModelLabel { get; set; }

        public Task<TabletUiProjection?> ReadAsync(long after, bool hostBusy, bool hostSpeaking, CancellationToken cancellationToken) =>
            ReadAsync(after, hostBusy, hostSpeaking, includeMessages: true, cancellationToken);

        public async Task<TabletUiProjection?> ReadAsync(
            long after,
            bool hostBusy,
            bool hostSpeaking,
            bool includeMessages,
            CancellationToken cancellationToken)
        {
            var currentPackage = pkg();
            var currentSession = session();
            PublicFeedSnapshot snap;
            if (includeMessages)
            {
                snap = await feed.ReadAsync(after, cancellationToken);
            }
            else
            {
                var phase = currentPackage.Phases.FirstOrDefault(p => string.Equals(p.PhaseId, currentSession.CurrentPhaseId, StringComparison.Ordinal));
                snap = new PublicFeedSnapshot
                {
                    SessionId = currentSession.SessionId,
                    PhaseId = currentSession.CurrentPhaseId ?? string.Empty,
                    PhaseTitle = phase?.Title ?? string.Empty,
                    Messages = [],
                    NextSequence = 0,
                };
            }

            return TabletUiProjector.Project(currentPackage, currentSession, snap, hostBusy, hostSpeaking) with
            {
                PaletteOverrides = Palette,
                HostModelLabel = ModelLabel,
            };
        }
    }

    private sealed class CountingFlowActions : ITabletFlow
    {
        public int ExecutedCount { get; private set; }
        public Task<TabletFlowActionResult> ExecuteAsync(
            TabletUiControlKind kind,
            TabletActionContext context,
            string actorLabel,
            CancellationToken cancellationToken)
        {
            ExecutedCount++;
            return Task.FromResult(new TabletFlowActionResult(true, "OK", "ok", 200));
        }
    }

    private sealed class SnapshotFeedSource(ScriptPackage pkg, Session session)
        : IPublicFeedSource, IAuthoritativeSessionSource, ISessionSnapshotReader
    {
        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken) =>
            Task.FromResult(new PublicFeedSnapshot { SessionId = session.SessionId, PhaseId = session.CurrentPhaseId ?? string.Empty, PhaseTitle = "第一幕", Messages = [], NextSequence = 0 });
        public Task<T> InvokeWithCurrentSessionAsync<T>(Func<string, T> action, CancellationToken cancellationToken) =>
            Task.FromResult(action(session.SessionId));
        public (ScriptPackage? Package, Session? Session) ReadCurrentSessionSnapshot() => (pkg, session);
    }

    private sealed class MemoryTabletWhisper : ITabletWhisper
    {
        private readonly Dictionary<(string, string), List<PrivateMessage>> _messages = new();
        public void AddMessage(string sessionId, string roleId, PrivateMessage msg)
        {
            if (!_messages.TryGetValue((sessionId, roleId), out var list))
            {
                list = [];
                _messages[(sessionId, roleId)] = list;
            }
            list.Add(msg);
        }
        public Task<IReadOnlyList<PrivateMessage>> ReadAsync(string sessionId, string roleId, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<PrivateMessage>>(_messages.TryGetValue((sessionId, roleId), out var list) ? list.ToArray() : []);
        public Task<PrivateMessage?> ReplyAsync(string sessionId, string roleId, string text, ConditionalWhisperCommit commitIfCurrent, CancellationToken cancellationToken) =>
            Task.FromResult<PrivateMessage?>(null);
    }

    private sealed class CapturingSpeech : ITabletSpeech
    {
        public List<IReadOnlyList<ClueCardRef>> Submissions { get; } = [];
        public bool IsBusy => false;
        public bool IsSpeaking => false;
        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text) =>
            Task.FromResult(new TabletSpeechAck(TabletSpeechOutcome.Accepted, Task.CompletedTask));
        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text, IReadOnlyList<ClueCardRef>? attachedCards, Func<string?, bool> isCurrent, PlayerAudioClip? audio)
        {
            Submissions.Add(attachedCards ?? []);
            return Task.FromResult(new TabletSpeechAck(TabletSpeechOutcome.Accepted, Task.CompletedTask));
        }
        public bool StopSpeaking() => false;
    }

    private sealed class CapturingWhisper : ITabletWhisper
    {
        public List<IReadOnlyList<ClueCardRef>> Submissions { get; } = [];
        public Task<IReadOnlyList<PrivateMessage>> ReadAsync(string sessionId, string roleId, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<PrivateMessage>>([]);
        public Task<PrivateMessage?> ReplyAsync(string sessionId, string roleId, string text, ConditionalWhisperCommit commitIfCurrent, CancellationToken cancellationToken) =>
            Task.FromResult<PrivateMessage?>(null);
        public Task<PrivateMessage?> ReplyAsync(string sessionId, string roleId, string text, IReadOnlyList<ClueCardRef>? attachedCards, ConditionalWhisperCommit commitIfCurrent, CancellationToken cancellationToken)
        {
            Submissions.Add(attachedCards ?? []);
            var reply = new PrivateMessage
            {
                Sequence = 2,
                Role = PrivateMessageRole.Assistant,
                Content = "收到附卡",
                CreatedAt = DateTimeOffset.UtcNow,
                Blocks = attachedCards is { Count: > 0 } ? [new ClueCardChatBlock { Cards = attachedCards }] : null,
            };
            return Task.FromResult<PrivateMessage?>(reply);
        }
    }

    private sealed class SingleCueAudioLibrary(string cueId, string filePath) : ITabletAudioLibrary
    {
        public bool TryFind(string id, out TabletAudioCue cue)
        {
            if (string.Equals(id, cueId, StringComparison.Ordinal))
            {
                cue = new TabletAudioCue(cueId, filePath, "audio/wav");
                return true;
            }
            cue = default!;
            return false;
        }
    }

    private sealed class ProtoStubGateway : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) => Task.FromResult<IReadOnlyList<string>>([]);
        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult("收到。");
    }

    private sealed class ProtoSilentTts : ITtsService
    {
        public bool IsSpeaking => false;
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [new() { Name = "zh-CN-Test", Culture = "zh-CN" }];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public void Stop() { }
    }
}
