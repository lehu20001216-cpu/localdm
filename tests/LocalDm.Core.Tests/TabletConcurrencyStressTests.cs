using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

[Collection("TimingSensitive")]
[Trait("Category", "Heavy")]
public sealed class TabletConcurrencyStressTests(ITestOutputHelper output) : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-stress-" + Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        try
        {
            if (Directory.Exists(_root))
            {
                Directory.Delete(_root, recursive: true);
            }
        }
        catch (IOException)
        {
        }
    }

    [Fact]
    public async Task Singleflight_coalesces_6_concurrent_requests_for_uncached_card_and_recovers_after_failure()
    {
        var ct = TestContext.Current.CancellationToken;
        Directory.CreateDirectory(_root);
        var webRoot = Path.Combine(_root, "web-sf");
        Directory.CreateDirectory(webRoot);

        var content = new StressTabletContent(cardCount: 2, payloadSizeBytes: 64 * 1024);
        var scaler = new SpyTabletImageScaler(delayMs: 40);
        await using var app = TabletWebHost.Create(
            content,
            new SpikePublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl],
            webRoot,
            imageScaler: scaler);
        var port = await TabletTestEndpoint.StartAsync(app, ct);

        try
        {
            var clients = await CreateSixClaimedClientsAsync(port, ct);
            try
            {
                // 对齐 6 台平板在同一毫秒并发点击同一张未缓存线索卡
                var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                var tasks = clients.Select(async client =>
                {
                    await gate.Task;
                    using var resp = await client.GetAsync("/tablet/cards/card-01/front", ct);
                    var bytes = await resp.Content.ReadAsByteArrayAsync(ct);
                    return (resp.StatusCode, bytes);
                }).ToArray();

                gate.SetResult();
                var results = await Task.WhenAll(tasks);

                Assert.All(results, r => Assert.Equal(HttpStatusCode.OK, r.StatusCode));
                var expectedBytes = results[0].bytes;
                Assert.NotEmpty(expectedBytes);
                Assert.All(results, r => Assert.Equal(expectedBytes, r.bytes));

                // 底层读盘与模拟缩图器（40ms）严格只执行 1 次
                Assert.Equal(1, scaler.ScaleCalls);
                Assert.Equal(1, content.GetCardReadCount("card-01"));
                var sfLine = $"[STRESS_METRIC] Singleflight 6席并发实测：底层缩图调用次数={scaler.ScaleCalls}，读盘次数={content.GetCardReadCount("card-01")}，返回字节={expectedBytes.Length}";
                output.WriteLine(sfLine);
                Console.WriteLine(sfLine);

                // 异常时不污染后续请求：首次注入失败，随后恢复并成功
                scaler.FailNextForHash = content.GetCardHash("card-02");
                using (var failedResp = await clients[0].GetAsync("/tablet/cards/card-02/front", ct))
                {
                    Assert.Equal(HttpStatusCode.InternalServerError, failedResp.StatusCode);
                }

                scaler.FailNextForHash = null;
                using var recoveredResp = await clients[1].GetAsync("/tablet/cards/card-02/front", ct);
                Assert.Equal(HttpStatusCode.OK, recoveredResp.StatusCode);
                Assert.NotEmpty(await recoveredResp.Content.ReadAsByteArrayAsync(ct));
            }
            finally
            {
                foreach (var client in clients)
                {
                    client.Dispose();
                }
            }
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task Bulkhead_isolates_image_storm_from_control_plane_heartbeats_and_sse_public_messages_across_6_tablets()
    {
        var ct = TestContext.Current.CancellationToken;
        Directory.CreateDirectory(_root);
        var dbPath = Path.Combine(_root, "stress.db");
        using var store = new SessionStore(dbPath);
        await store.InitializeAsync(ct);

        var pkg = CreateSixRoleSyntheticPackage();
        var session = GameEngine.Apply(
            SyntheticPackage.NewSession() with
            {
                SessionId = "s-stress-1",
                PackageId = pkg.PackageId,
                PackageVersion = pkg.Version,
                ManifestHash = pkg.ManifestHash,
                CurrentPhaseId = pkg.Phases[0].PhaseId,
            },
            pkg,
            SyntheticPackage.Command(GameCommandType.Start, 0, "op-start", sessionId: "s-stress-1"));
        await store.SaveSessionAsync(session, ct);

        const int stormCardCount = 16;
        var content = new StressTabletContent(cardCount: stormCardCount, payloadSizeBytes: 128 * 1024);
        var scaler = new SpyTabletImageScaler(delayMs: 60);
        var feedSource = new StressFeedSource(store, () => session, () => pkg);
        var uiSource = new StressUiSource(feedSource, () => pkg, () => session);
        var webRoot = Path.Combine(_root, "web-bulkhead");
        Directory.CreateDirectory(webRoot);

        await using var app = TabletWebHost.Create(
            content,
            feedSource,
            ["--urls", TabletTestEndpoint.ListenUrl],
            webRoot,
            ui: uiSource,
            imageScaler: scaler);
        var port = await TabletTestEndpoint.StartAsync(app, ct);

        try
        {
            var clients = await CreateSixClaimedClientsAsync(port, ct);
            try
            {
                var events = app.Services.GetRequiredService<TabletEventStream>();

                // 预热 JIT 与 Kestrel 连接池（避免首包冷编译抖动污染稳态心跳统计）
                foreach (var client in clients)
                {
                    using var pingWarm = await client.GetAsync("/tablet/ping", ct);
                    Assert.Equal(HttpStatusCode.OK, pingWarm.StatusCode);
                    using var uiWarm = await client.GetAsync("/tablet/ui", ct);
                    Assert.Equal(HttpStatusCode.OK, uiWarm.StatusCode);
                }

                // 建立 6 条常驻 SSE 订阅流
                var sseConnections = new List<(HttpResponseMessage Response, Stream Stream, StreamReader Reader)>(6);
                try
                {
                    foreach (var client in clients)
                    {
                        var resp = await client.GetAsync("/tablet/events", HttpCompletionOption.ResponseHeadersRead, ct);
                        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
                        var stream = await resp.Content.ReadAsStreamAsync(ct);
                        sseConnections.Add((resp, stream, new StreamReader(stream)));
                    }

                    // 先让 StreamAsync 全部完成初始状态监听注册
                    await Task.Delay(60, ct);

                    var pingLatenciesMs = new ConcurrentBag<double>();
                    var uiLatenciesMs = new ConcurrentBag<double>();
                    var sseLatenciesMs = new ConcurrentBag<double>();
                    var failures = new ConcurrentBag<string>();

                    using var stormCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                    stormCts.CancelAfter(TimeSpan.FromSeconds(20));

                    // 1. 数据面大图风暴：6 台平板持续并发拉取 16 张未缓存大图
                    var imageStormTask = Task.WhenAll(clients.Select((client, seat) => Task.Run(async () =>
                    {
                        for (var i = 1; i <= stormCardCount; i++)
                        {
                            var cardIndex = ((i + seat - 1) % stormCardCount) + 1;
                            var cardId = $"card-{cardIndex:D2}";
                            try
                            {
                                using var reqCts = CancellationTokenSource.CreateLinkedTokenSource(stormCts.Token);
                                reqCts.CancelAfter(TimeSpan.FromSeconds(10));
                                using var resp = await client.GetAsync($"/tablet/cards/{cardId}/front", reqCts.Token);
                                if (resp.StatusCode != HttpStatusCode.OK)
                                {
                                    failures.Add($"seat-{seat + 1} img {cardId} -> {(int)resp.StatusCode}");
                                }
                                else
                                {
                                    var bytes = await resp.Content.ReadAsByteArrayAsync(reqCts.Token);
                                    if (bytes.Length == 0)
                                    {
                                        failures.Add($"seat-{seat + 1} img {cardId} empty");
                                    }
                                }
                            }
                            catch (Exception ex)
                            {
                                failures.Add($"seat-{seat + 1} img {cardId} ex: {ex.GetType().Name}");
                            }
                        }
                    }, stormCts.Token)));

                    // 2. 控制面高频心跳（/tablet/ping + /tablet/ui），在图暴期间持续验证零假断线与 p99 < 100ms
                    var heartbeatTask = Task.WhenAll(clients.Select((client, seat) => Task.Run(async () =>
                    {
                        for (var round = 0; round < 20; round++)
                        {
                            try
                            {
                                using var hbCts = CancellationTokenSource.CreateLinkedTokenSource(stormCts.Token);
                                hbCts.CancelAfter(TimeSpan.FromSeconds(2));

                                var swPing = Stopwatch.StartNew();
                                using var pingResp = await client.GetAsync("/tablet/ping", hbCts.Token);
                                var pingJson = await pingResp.Content.ReadAsStringAsync(hbCts.Token);
                                swPing.Stop();
                                pingLatenciesMs.Add(swPing.Elapsed.TotalMilliseconds);

                                if (pingResp.StatusCode != HttpStatusCode.OK)
                                {
                                    failures.Add($"seat-{seat + 1} ping -> {(int)pingResp.StatusCode}");
                                }
                                else
                                {
                                    using var doc = JsonDocument.Parse(pingJson);
                                    if (!doc.RootElement.GetProperty("ok").GetBoolean()
                                        || doc.RootElement.GetProperty("serverUtcMs").GetInt64() <= 0)
                                    {
                                        failures.Add($"seat-{seat + 1} ping invalid payload");
                                    }
                                }

                                var swUi = Stopwatch.StartNew();
                                using var uiResp = await client.GetAsync("/tablet/ui", hbCts.Token);
                                await uiResp.Content.ReadAsByteArrayAsync(hbCts.Token);
                                swUi.Stop();
                                uiLatenciesMs.Add(swUi.Elapsed.TotalMilliseconds);

                                if (uiResp.StatusCode != HttpStatusCode.OK && uiResp.StatusCode != HttpStatusCode.NotModified)
                                {
                                    failures.Add($"seat-{seat + 1} ui -> {(int)uiResp.StatusCode}");
                                }
                            }
                            catch (Exception ex)
                            {
                                failures.Add($"seat-{seat + 1} hb ex: {ex.GetType().Name}: {ex.Message}");
                            }

                            await Task.Delay(15, stormCts.Token);
                        }
                    }, stormCts.Token)));

                    // 3. 在大图风暴进行期间，服务端通过 SSE 直推 PC 聊天消息给全部 6 台平板
                    const int messageBurstCount = 3;
                    var sseSendTicks = new ConcurrentDictionary<string, long>(StringComparer.Ordinal);
                    var sseReceiveTask = Task.WhenAll(sseConnections.Select((conn, seat) => Task.Run(async () =>
                    {
                        var receivedCount = 0;
                        string? currentEvent = null;
                        while (receivedCount < messageBurstCount && !stormCts.IsCancellationRequested)
                        {
                            var line = await conn.Reader.ReadLineAsync(stormCts.Token);
                            if (line is null)
                            {
                                failures.Add($"seat-{seat + 1} sse closed early");
                                break;
                            }

                            if (line.StartsWith("event:", StringComparison.Ordinal))
                            {
                                currentEvent = line[6..].Trim();
                            }
                            else if (line.StartsWith("data:", StringComparison.Ordinal) && currentEvent == "public_message")
                            {
                                var receiveTimestamp = Stopwatch.GetTimestamp();
                                var json = line[5..].Trim();
                                using var doc = JsonDocument.Parse(json);
                                var root = doc.RootElement;
                                var msgElem = root.GetProperty("message");
                                var msgId = msgElem.GetProperty("messageId").GetString()!;
                                Assert.Equal("public_message", root.GetProperty("type").GetString());
                                Assert.Equal(session.SessionId, root.GetProperty("sessionId").GetString());
                                Assert.Equal("Host", msgElem.GetProperty("author").GetString());
                                Assert.Equal("HostReply", msgElem.GetProperty("kind").GetString());
                                Assert.True(msgElem.GetProperty("sequence").GetInt64() > 0);
                                Assert.False(string.IsNullOrWhiteSpace(msgElem.GetProperty("text").GetString()));

                                if (sseSendTicks.TryGetValue(msgId, out var sentTimestamp))
                                {
                                    var elapsedMs = (receiveTimestamp - sentTimestamp) * 1000.0 / Stopwatch.Frequency;
                                    sseLatenciesMs.Add(elapsedMs);
                                }
                                else
                                {
                                    failures.Add($"seat-{seat + 1} missing sentTimestamp for {msgId}");
                                }

                                receivedCount++;
                                currentEvent = null;
                            }
                        }
                    }, stormCts.Token)));

                    for (var b = 1; b <= messageBurstCount; b++)
                    {
                        await Task.Delay(50, stormCts.Token);
                        var stored = await store.AppendPublicMessageAsync(new PublicMessage
                        {
                            SessionId = session.SessionId,
                            MessageId = $"pc-msg-{b}",
                            Author = PublicMessageAuthor.Host,
                            Text = $"主持人实时广播第 {b} 条",
                            CreatedAt = DateTimeOffset.UtcNow,
                            Kind = PublicMessageKind.HostReply,
                        }, stormCts.Token);
                        sseSendTicks[stored.MessageId] = Stopwatch.GetTimestamp();
                        events.PublishPublicMessage(stored);
                    }

                    await Task.WhenAll(imageStormTask, heartbeatTask, sseReceiveTask);

                    Assert.Empty(failures);

                    var expectedBulkheadLimit = Math.Clamp(Environment.ProcessorCount, 2, 4);
                    Assert.True(
                        scaler.MaxObservedConcurrency <= expectedBulkheadLimit,
                        $"Bulkhead 并发超限：observed={scaler.MaxObservedConcurrency}, limit={expectedBulkheadLimit}");

                    var pingSamples = pingLatenciesMs.OrderBy(x => x).ToArray();
                    var uiSamples = uiLatenciesMs.OrderBy(x => x).ToArray();
                    var sseSamples = sseLatenciesMs.OrderBy(x => x).ToArray();
                    Assert.Equal(120, pingSamples.Length);
                    Assert.Equal(120, uiSamples.Length);
                    Assert.Equal(6 * messageBurstCount, sseSamples.Length);

                    var pingP99 = Percentile(pingSamples, 0.99);
                    var uiP99 = Percentile(uiSamples, 0.99);
                    var sseMax = sseSamples[^1];
                    var sseP99 = Percentile(sseSamples, 0.99);

                    var stressLine =
                        $"[STRESS_METRIC] 6席并发压测结果: 断线/失败={failures.Count}, Bulkhead峰值={scaler.MaxObservedConcurrency}/{expectedBulkheadLimit}, " +
                        $"/tablet/ping p99={pingP99:F2}ms (max={pingSamples[^1]:F2}ms), " +
                        $"/tablet/ui p99={uiP99:F2}ms (max={uiSamples[^1]:F2}ms), " +
                        $"SSE public_message max={sseMax:F2}ms p99={sseP99:F2}ms";
                    output.WriteLine(stressLine);
                    Console.WriteLine(stressLine);

                    Assert.True(pingP99 < 100.0, $"/tablet/ping p99 超标：{pingP99:F2}ms");
                    Assert.True(uiP99 < 100.0, $"/tablet/ui p99 超标：{uiP99:F2}ms");
                    Assert.True(sseMax < 150.0, $"SSE public_message 延迟超标：max={sseMax:F2}ms");
                }
                finally
                {
                    foreach (var (resp, stream, reader) in sseConnections)
                    {
                        resp.Dispose();
                        reader.Dispose();
                        await stream.DisposeAsync();
                    }
                }
            }
            finally
            {
                foreach (var client in clients)
                {
                    client.Dispose();
                }
            }
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task Prewarming_populates_disk_cache_after_start_without_blocking_and_immutable_cache_returns_304()
    {
        var ct = TestContext.Current.CancellationToken;
        Directory.CreateDirectory(_root);
        var assetRoot = Path.Combine(_root, "assets", new string('a', 64));
        Directory.CreateDirectory(Path.Combine(assetRoot, "cards"));
        Directory.CreateDirectory(Path.Combine(assetRoot, "handbook-pages"));

        var cardFrontBytes = BuildSyntheticPng(1, 2048);
        var handbookBytes = BuildSyntheticPng(2, 2048);
        var cardPath = Path.Combine(assetRoot, "cards", "mat1-c1.png");
        var handbookPath = Path.Combine(assetRoot, "handbook-pages", "h1.png");
        await File.WriteAllBytesAsync(cardPath, cardFrontBytes, ct);
        await File.WriteAllBytesAsync(handbookPath, handbookBytes, ct);

        var cardHash = Convert.ToHexStringLower(SHA256.HashData(cardFrontBytes));
        var handbookHash = Convert.ToHexStringLower(SHA256.HashData(handbookBytes));

        var manifest = new TabletManifest
        {
            ManifestVersion = TabletManifest.CurrentManifestVersion,
            AssetRootFingerprint = new string('a', 64),
            Assets = new Dictionary<string, TabletAsset>(StringComparer.Ordinal)
            {
                ["a-card-1"] = new()
                {
                    AssetId = "a-card-1",
                    RelativePath = "cards/mat1-c1.png",
                    ContentHash = cardHash,
                    Kind = TabletAssetKind.CardFront,
                    SourceFileId = "f1",
                    SourceContentHash = cardHash,
                    SourcePageNumber = 1,
                    PixelWidth = 1024,
                    PixelHeight = 1024,
                },
                ["a-hb-1"] = new()
                {
                    AssetId = "a-hb-1",
                    RelativePath = "handbook-pages/h1.png",
                    ContentHash = handbookHash,
                    Kind = TabletAssetKind.HandbookPage,
                    SourceFileId = "f2",
                    SourceContentHash = handbookHash,
                    SourcePageNumber = 1,
                    PixelWidth = 1024,
                    PixelHeight = 1024,
                },
            },
            Cards = new Dictionary<string, TabletCard>(StringComparer.Ordinal)
            {
                ["card-mat1"] = new()
                {
                    CardId = "card-mat1",
                    DisplayName = "物证1",
                    GroupName = "mat-1",
                    SourceOrder = 1,
                    FrontAssetId = "a-card-1",
                    PreparationState = TabletCardPreparationState.Ready,
                    SourceFileId = "f1",
                    SourcePageNumber = 1,
                },
            },
            Groups = new Dictionary<string, TabletGroupPreparationState>(StringComparer.Ordinal)
            {
                ["mat-1"] = new() { GroupName = "mat-1", Readiness = TabletGroupReadiness.Ready },
            },
            PublicHandbookPageAssetIds = ["a-hb-1"],
        };

        var pkg = CreateSixRoleSyntheticPackage() with { Tablet = manifest };
        var currentSession = SyntheticPackage.NewSession() with
            {
                SessionId = "s-prewarm-1",
                PackageId = pkg.PackageId,
                PackageVersion = pkg.Version,
                ManifestHash = pkg.ManifestHash,
                CurrentPhaseId = pkg.Phases[0].PhaseId,
        };
        var flow = new AcceptingFlow(pkg, () => currentSession, next => currentSession = next);

        var content = new PackageTabletContent(pkg, assetRoot);
        var scaler = new SpyDiskCachingImageScaler(delayMs: 35);
        var feedSource = new StaticAuthoritativeFeed(pkg, () => currentSession);
        var uiSource = new StaticUiSource(pkg, () => currentSession);
        var webRoot = Path.Combine(_root, "web-prewarm");
        Directory.CreateDirectory(webRoot);

        await using var app = TabletWebHost.Create(
            content,
            feedSource,
            ["--urls", TabletTestEndpoint.ListenUrl],
            webRoot,
            ui: uiSource,
            flow: flow,
            imageScaler: scaler);
        var port = await TabletTestEndpoint.StartAsync(app, ct);

        try
        {
            var clients = await CreateSixClaimedClientsAsync(port, ct);
            try
            {
                using (var catDoc = JsonDocument.Parse(await clients[0].GetStringAsync("/tablet/catalog", ct)))
                {
                    var selfDeviceId = catDoc.RootElement.GetProperty("devices").EnumerateArray()
                        .First(d => d.GetProperty("isSelf").GetBoolean())
                        .GetProperty("id").GetString()!;
                    Assert.True(app.Services.GetRequiredService<TabletSpikeState>().SetDeviceAdmin(selfDeviceId, true));
                }

                // 首次 /tablet/ui 同步对局状态
                using var uiResp = await clients[0].GetAsync("/tablet/ui", ct);
                Assert.Equal(HttpStatusCode.OK, uiResp.StatusCode);

            // Entry must not block on background cache warming.
                var dealSw = Stopwatch.StartNew();
                using var flowResp = await clients[0].PostAsJsonAsync("/tablet/flow", new
                {
                kind = TabletUiControlKind.Start,
                    sessionId = currentSession.SessionId,
                    contentGeneration = 0,
                    phaseId = currentSession.CurrentPhaseId,
                    expectedRevision = currentSession.Revision,
                operationId = "op-start",
                }, ct);
                dealSw.Stop();
                Assert.Equal(HttpStatusCode.OK, flowResp.StatusCode);
                Assert.True(dealSw.ElapsedMilliseconds < 200, $"开局主响应被预热阻塞：{dealSw.ElapsedMilliseconds}ms");

                // 等待后台静默预热将 2048px 缩图与 480px 缩略图均落盘到 assets/tablet-sized
                var expectedCacheFile = Path.Combine(content.TabletSizedCacheDirectory!, $"{cardHash}-{TabletImageDefaults.MaxLongEdge}.jpg");
                var expectedThumbCacheFile = Path.Combine(content.TabletSizedCacheDirectory!, $"{cardHash}-{TabletImageDefaults.ThumbMaxLongEdge}.jpg");
                var deadline = Stopwatch.StartNew();
                while ((!File.Exists(expectedCacheFile) || !File.Exists(expectedThumbCacheFile)) && deadline.Elapsed < TimeSpan.FromSeconds(5))
                {
                    await Task.Delay(20, ct);
                }

                Assert.True(File.Exists(expectedCacheFile), "发牌后后台 2048px 缩图预热未落盘。");
                Assert.True(File.Exists(expectedThumbCacheFile), "发牌后后台 480px 缩略图预热未落盘。");
                var encodesAfterPrewarm = scaler.ScaleCalls;
                Assert.Equal(2, encodesAfterPrewarm);

                // 6 台平板带不可变版本键同时点开新卡与缩略图：全部命中热缓存（0 次新编码），且返回 immutable 强缓存头
                var cardUrl = $"/tablet/cards/card-mat1/front?generation=0&hash={cardHash}";
                var thumbUrl = $"/tablet/cards/card-mat1/front?thumb=1&generation=0&hash={cardHash}";
                var responses = await Task.WhenAll(clients.Select(async client =>
                {
                    using var resp = await client.GetAsync(cardUrl, ct);
                    var bytes = await resp.Content.ReadAsByteArrayAsync(ct);
                    using var thumbResp = await client.GetAsync(thumbUrl, ct);
                    var thumbBytes = await thumbResp.Content.ReadAsByteArrayAsync(ct);
                    return (resp.StatusCode, resp.Headers.CacheControl, resp.Headers.ETag, bytes, thumbStatus: thumbResp.StatusCode, thumbBytes);
                }));

                Assert.All(responses, r =>
                {
                    Assert.Equal(HttpStatusCode.OK, r.StatusCode);
                    Assert.NotNull(r.ETag);
                    Assert.True(r.CacheControl?.Private);
                    Assert.Equal(TimeSpan.FromDays(365), r.CacheControl?.MaxAge);
                    Assert.True(r.CacheControl?.Extensions.Any(e => string.Equals(e.Name, "immutable", StringComparison.OrdinalIgnoreCase)));
                    Assert.NotEmpty(r.bytes);
                    Assert.Equal(HttpStatusCode.OK, r.thumbStatus);
                    Assert.NotEmpty(r.thumbBytes);
                });
                Assert.Equal(encodesAfterPrewarm, scaler.ScaleCalls);

                // 带 If-None-Match 再次请求直接命中 304
                using var req304 = new HttpRequestMessage(HttpMethod.Get, cardUrl);
                req304.Headers.IfNoneMatch.Add(responses[0].ETag!);
                using var resp304 = await clients[0].SendAsync(req304, ct);
                Assert.Equal(HttpStatusCode.NotModified, resp304.StatusCode);
                Assert.Empty(await resp304.Content.ReadAsByteArrayAsync(ct));

                // 带版本键的手册页支持 immutable，过期 generation 被拒绝，无版本键保留 must-revalidate
                using var hbVersioned = await clients[0].GetAsync("/tablet/handbook/source/1?generation=0", ct);
                Assert.Equal(HttpStatusCode.OK, hbVersioned.StatusCode);
                Assert.True(hbVersioned.Headers.CacheControl?.Extensions.Any(e => string.Equals(e.Name, "immutable", StringComparison.OrdinalIgnoreCase)));

                using var hbStale = await clients[0].GetAsync("/tablet/handbook/source/1?generation=99", ct);
                Assert.Equal(HttpStatusCode.Conflict, hbStale.StatusCode);

                using var hbUnversioned = await clients[0].GetAsync("/tablet/handbook/source/1", ct);
                Assert.Equal(HttpStatusCode.OK, hbUnversioned.StatusCode);
                Assert.True(hbUnversioned.Headers.CacheControl?.MustRevalidate);
            }
            finally
            {
                foreach (var client in clients)
                {
                    client.Dispose();
                }
            }
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
        }
    }

    private static async Task<HttpClient[]> CreateSixClaimedClientsAsync(int port, CancellationToken ct)
    {
        var clients = new HttpClient[6];
        try
        {
            for (var i = 0; i < 6; i++)
            {
                var handler = new HttpClientHandler { CookieContainer = new CookieContainer() };
                var client = new HttpClient(handler) { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                clients[i] = client;
                client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, $"app-stress-seat-{i + 1:D2}");
                client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string((char)('a' + i), 32));
                using var claimResp = await client.PostAsync($"/tablet/claim?roleId=r{i + 1}", null, ct);
                Assert.Equal(HttpStatusCode.OK, claimResp.StatusCode);
            }

            return clients;
        }
        catch
        {
            foreach (var client in clients)
            {
                client?.Dispose();
            }
            throw;
        }
    }

    private static double Percentile(double[] sorted, double p)
    {
        if (sorted.Length == 0) return 0;
        var index = (int)Math.Ceiling(p * sorted.Length) - 1;
        return sorted[Math.Clamp(index, 0, sorted.Length - 1)];
    }

    private static byte[] BuildSyntheticPng(int seed, int length)
    {
        var bytes = new byte[length];
        bytes[0] = 137;
        bytes[1] = 80;
        bytes[2] = 78;
        bytes[3] = 71;
        bytes[4] = 13;
        bytes[5] = 10;
        bytes[6] = 26;
        bytes[7] = 10;
        for (var i = 8; i < length; i++)
        {
            bytes[i] = (byte)((seed * 31 + i) & 0xFF);
        }
        return bytes;
    }

    private static ScriptPackage CreateSixRoleSyntheticPackage()
    {
        var basePkg = SyntheticPackage.Create();
        var roles = Enumerable.Range(1, 6)
            .Select(i => new RoleIndex
            {
                RoleId = $"r{i}",
                PrivateMaterialRef = $"ref-r{i}",
                SourceSpanIds = basePkg.Roles[0].SourceSpanIds,
            })
            .ToArray();
        var phaseWithRelease = basePkg.Phases[0] with
        {
            AllowedActions = [PublicAction.Advance, PublicAction.ReleaseMaterials, PublicAction.Pause],
            MaterialIds = ["mat-1"],
        };
        return basePkg with
        {
            PlayerCount = 6,
            Roles = roles,
            Phases = [phaseWithRelease, .. basePkg.Phases.Skip(1)],
        };
    }

    private sealed class StressTabletContent : ITabletContent
    {
        private readonly Dictionary<string, byte[]> _cardBytes = new(StringComparer.Ordinal);
        private readonly Dictionary<string, string> _cardHashes = new(StringComparer.Ordinal);
        private readonly ConcurrentDictionary<string, int> _readCounts = new(StringComparer.Ordinal);

        public StressTabletContent(int cardCount, int payloadSizeBytes)
        {
            Roles = Enumerable.Range(1, 6).Select(i => new TabletRole($"r{i}", $"角色{i}")).ToArray();
            RoleBooks = Roles.ToDictionary(r => r.RoleId, r => new RoleBookText { RoleId = r.RoleId, Chapters = [] }, StringComparer.Ordinal);

            var catalog = new List<TabletCatalogItem>(cardCount);
            for (var i = 1; i <= cardCount; i++)
            {
                var cardId = $"card-{i:D2}";
                var data = BuildSyntheticPng(i, payloadSizeBytes);
                _cardBytes[cardId] = data;
                _cardHashes[cardId] = Convert.ToHexStringLower(SHA256.HashData(data));
                catalog.Add(new TabletCatalogItem
                {
                    CardId = cardId,
                    DisplayName = $"线索{i}",
                    Label = $"线索{i}",
                    GroupName = "stress-group",
                    SourceOrder = i,
                    IsAvailable = true,
                });
            }
            Cards = catalog;
        }

        public TabletStoryState StoryState => TabletStoryState.Ready;
        public string StoryTitle => "六席并发压测剧本";
        public IReadOnlyList<TabletRole> Roles { get; }
        public IReadOnlyList<TabletCatalogItem> Cards { get; }
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; }

        public int GetCardReadCount(string cardId) => _readCounts.GetValueOrDefault(cardId);
        public string GetCardHash(string cardId) => _cardHashes[cardId];

        public bool TryGetCardImage(
            string cardId,
            TabletCardSide side,
            out byte[] bytes,
            out string contentType,
            out TabletQueryFailure failure)
        {
            if (side == TabletCardSide.Front && _cardBytes.TryGetValue(cardId, out var raw))
            {
                _readCounts.AddOrUpdate(cardId, 1, static (_, c) => c + 1);
                bytes = raw;
                contentType = "image/png";
                failure = TabletQueryFailure.None;
                return true;
            }

            bytes = [];
            contentType = "application/octet-stream";
            failure = TabletQueryFailure.NotFound;
            return false;
        }

        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        {
            bytes = [];
            contentType = "image/png";
            return false;
        }
    }

    private sealed class SpyTabletImageScaler(int delayMs) : ITabletImageScaler
    {
        private int _scaleCalls;
        private int _currentActive;
        private int _maxObservedConcurrency;

        public int ScaleCalls => Volatile.Read(ref _scaleCalls);
        public int MaxObservedConcurrency => Volatile.Read(ref _maxObservedConcurrency);
        public string? FailNextForHash { get; set; }

        public TabletScaledImage ScaleToTabletJpeg(
            byte[] sourceBytes,
            string originalContentType,
            string? cacheDirectory = null,
            int maxLongEdge = TabletImageDefaults.MaxLongEdge,
            int quality = TabletImageDefaults.JpegQuality) =>
            ScaleToTabletJpeg(sourceBytes, originalContentType, cacheDirectory, knownSourceHash: null, maxLongEdge, quality);

        public TabletScaledImage ScaleToTabletJpeg(
            byte[] sourceBytes,
            string originalContentType,
            string? cacheDirectory,
            string? knownSourceHash,
            int maxLongEdge = TabletImageDefaults.MaxLongEdge,
            int quality = TabletImageDefaults.JpegQuality)
        {
            var active = Interlocked.Increment(ref _currentActive);
            UpdateMax(active);
            try
            {
                Interlocked.Increment(ref _scaleCalls);
                var hash = knownSourceHash ?? Convert.ToHexStringLower(SHA256.HashData(sourceBytes));
                if (FailNextForHash is not null && string.Equals(FailNextForHash, hash, StringComparison.OrdinalIgnoreCase))
                {
                    throw new InvalidOperationException("Simulated decode failure");
                }

                if (delayMs > 0)
                {
                    Thread.Sleep(delayMs);
                }

                var output = new byte[Math.Min(4096, sourceBytes.Length)];
                output[0] = 0xFF;
                output[1] = 0xD8;
                Buffer.BlockCopy(sourceBytes, 0, output, 2, Math.Min(sourceBytes.Length, output.Length - 2));
                return new TabletScaledImage(output, "image/jpeg");
            }
            finally
            {
                Interlocked.Decrement(ref _currentActive);
            }
        }

        private void UpdateMax(int candidate)
        {
            while (true)
            {
                var current = Volatile.Read(ref _maxObservedConcurrency);
                if (candidate <= current) return;
                if (Interlocked.CompareExchange(ref _maxObservedConcurrency, candidate, current) == current) return;
            }
        }
    }

    private sealed class SpyDiskCachingImageScaler(int delayMs) : ITabletImageScaler
    {
        private int _scaleCalls;
        public int ScaleCalls => Volatile.Read(ref _scaleCalls);

        public TabletScaledImage ScaleToTabletJpeg(
            byte[] sourceBytes,
            string originalContentType,
            string? cacheDirectory = null,
            int maxLongEdge = TabletImageDefaults.MaxLongEdge,
            int quality = TabletImageDefaults.JpegQuality) =>
            ScaleToTabletJpeg(sourceBytes, originalContentType, cacheDirectory, knownSourceHash: null, maxLongEdge, quality);

        public TabletScaledImage ScaleToTabletJpeg(
            byte[] sourceBytes,
            string originalContentType,
            string? cacheDirectory,
            string? knownSourceHash,
            int maxLongEdge = TabletImageDefaults.MaxLongEdge,
            int quality = TabletImageDefaults.JpegQuality)
        {
            var hash = (knownSourceHash ?? Convert.ToHexStringLower(SHA256.HashData(sourceBytes))).ToLowerInvariant();
            if (!string.IsNullOrWhiteSpace(cacheDirectory))
            {
                var path = Path.Combine(cacheDirectory, $"{hash}-{maxLongEdge}.jpg");
                if (File.Exists(path))
                {
                    return new TabletScaledImage(File.ReadAllBytes(path), "image/jpeg");
                }
            }

            Interlocked.Increment(ref _scaleCalls);
            if (delayMs > 0)
            {
                Thread.Sleep(delayMs);
            }

            var jpeg = new byte[512];
            jpeg[0] = 0xFF;
            jpeg[1] = 0xD8;
            Buffer.BlockCopy(sourceBytes, 0, jpeg, 2, Math.Min(sourceBytes.Length, jpeg.Length - 2));

            if (!string.IsNullOrWhiteSpace(cacheDirectory))
            {
                Directory.CreateDirectory(cacheDirectory);
                var path = Path.Combine(cacheDirectory, $"{hash}-{maxLongEdge}.jpg");
                File.WriteAllBytes(path, jpeg);
            }

            return new TabletScaledImage(jpeg, "image/jpeg");
        }

        public bool TryGetCachedTabletJpegLength(
            string sourceContentHash,
            string? cacheDirectory,
            out long length,
            int maxLongEdge = TabletImageDefaults.MaxLongEdge)
        {
            length = 0;
            if (string.IsNullOrWhiteSpace(sourceContentHash) || string.IsNullOrWhiteSpace(cacheDirectory))
                return false;
            var path = Path.Combine(cacheDirectory, $"{sourceContentHash.ToLowerInvariant()}-{maxLongEdge}.jpg");
            if (!File.Exists(path)) return false;
            length = new FileInfo(path).Length;
            return length > 0;
        }

        public bool TryReadCachedTabletJpeg(
            string sourceContentHash,
            string? cacheDirectory,
            out TabletScaledImage scaled,
            int maxLongEdge = TabletImageDefaults.MaxLongEdge)
        {
            scaled = default;
            if (string.IsNullOrWhiteSpace(sourceContentHash) || string.IsNullOrWhiteSpace(cacheDirectory))
                return false;
            var path = Path.Combine(cacheDirectory, $"{sourceContentHash.ToLowerInvariant()}-{maxLongEdge}.jpg");
            if (!File.Exists(path)) return false;
            scaled = new TabletScaledImage(File.ReadAllBytes(path), "image/jpeg");
            return true;
        }
    }

    private sealed class StressFeedSource(SessionStore store, Func<Session> session, Func<ScriptPackage> package)
        : IPublicFeedSource, IAuthoritativeSessionSource, ISessionSnapshotReader
    {
        public async Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken)
        {
            var s = session();
            var messages = await store.ReadPublicMessagesAsync(s.SessionId, after, 200, cancellationToken);
            var next = messages.Count > 0 ? messages[^1].Sequence : after;
            var phase = package().Phases.First(p => p.PhaseId == s.CurrentPhaseId);
            return new PublicFeedSnapshot
            {
                SessionId = s.SessionId,
                PhaseId = phase.PhaseId,
                PhaseTitle = phase.Title,
                Messages = messages,
                NextSequence = next,
            };
        }

        public Task<T> InvokeWithCurrentSessionAsync<T>(Func<string, T> action, CancellationToken cancellationToken) =>
            Task.FromResult(action(session().SessionId));

        public (ScriptPackage? Package, Session? Session) ReadCurrentSessionSnapshot() => (package(), session());
    }

    private sealed class StressUiSource(IPublicFeedSource feed, Func<ScriptPackage> pkg, Func<Session> session) : ITabletUiSource
    {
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
                var phase = currentPackage.Phases.FirstOrDefault(p =>
                    string.Equals(p.PhaseId, currentSession.CurrentPhaseId, StringComparison.Ordinal));
                snap = new PublicFeedSnapshot
                {
                    SessionId = currentSession.SessionId,
                    PhaseId = currentSession.CurrentPhaseId ?? string.Empty,
                    PhaseTitle = phase?.Title ?? string.Empty,
                    Messages = [],
                    NextSequence = 0,
                };
            }

            return TabletUiProjector.Project(currentPackage, currentSession, snap, hostBusy, hostSpeaking);
        }
    }

    private sealed class StaticAuthoritativeFeed(ScriptPackage pkg, Func<Session> session)
        : IPublicFeedSource, IAuthoritativeSessionSource, ISessionSnapshotReader
    {
        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken)
        {
            var s = session();
            return Task.FromResult(new PublicFeedSnapshot
            {
                SessionId = s.SessionId,
                PhaseId = s.CurrentPhaseId ?? string.Empty,
                PhaseTitle = pkg.Phases[0].Title,
                Messages = [],
                NextSequence = 0,
            });
        }

        public Task<T> InvokeWithCurrentSessionAsync<T>(Func<string, T> action, CancellationToken cancellationToken) =>
            Task.FromResult(action(session().SessionId));

        public (ScriptPackage? Package, Session? Session) ReadCurrentSessionSnapshot() => (pkg, session());
    }

    private sealed class StaticUiSource(ScriptPackage pkg, Func<Session> session) : ITabletUiSource
    {
        public Task<TabletUiProjection?> ReadAsync(long after, bool hostBusy, bool hostSpeaking, CancellationToken cancellationToken)
        {
            var s = session();
            var snap = new PublicFeedSnapshot
            {
                SessionId = s.SessionId,
                PhaseId = s.CurrentPhaseId ?? string.Empty,
                PhaseTitle = pkg.Phases[0].Title,
                Messages = [],
                NextSequence = 0,
            };
            return Task.FromResult<TabletUiProjection?>(TabletUiProjector.Project(pkg, s, snap, hostBusy, hostSpeaking));
        }
    }

    private sealed class AcceptingFlow(ScriptPackage pkg, Func<Session> getSession, Action<Session> setSession) : ITabletFlow
    {
        public Task<TabletFlowActionResult> ExecuteAsync(
            TabletUiControlKind kind,
            TabletActionContext context,
            string actorLabel,
            CancellationToken cancellationToken)
        {
            if (kind == TabletUiControlKind.Start)
            {
                var updated = GameEngine.Apply(
                    getSession(),
                    pkg,
                    SyntheticPackage.Command(GameCommandType.Start, context.ExpectedRevision, context.OperationId, sessionId: context.SessionId));
                setSession(updated);
            }
            return Task.FromResult(new TabletFlowActionResult(true, "OK", "已执行", 200));
        }
    }
}
