using System.Collections.Concurrent;
using System.IO;
using System.Net;
using System.Net.Http;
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

public sealed class DeterministicLanChaosSimTests(ITestOutputHelper output) : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-chaos-" + Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        SqliteConnection.ClearAllPools();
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

    private sealed class DeterministicRng(ulong seed)
    {
        private ulong _state = seed == 0 ? 0x9E3779B97F4A7C15UL : seed;

        public ulong NextU64()
        {
            var z = (_state += 0x9E3779B97F4A7C15UL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9UL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBUL;
            return z ^ (z >> 31);
        }

        public int NextInt(int minInclusive, int maxExclusive) =>
            minInclusive + (int)(NextU64() % (ulong)(maxExclusive - minInclusive));

        public void Shuffle<T>(IList<T> items)
        {
            for (var i = items.Count - 1; i > 0; i--)
            {
                var j = NextInt(0, i + 1);
                (items[i], items[j]) = (items[j], items[i]);
            }
        }
    }

    private sealed class VirtualTimeProvider(DateTimeOffset startUtc) : TimeProvider
    {
        private long _utcTicks = startUtc.UtcTicks;

        public override DateTimeOffset GetUtcNow() =>
            new(Interlocked.Read(ref _utcTicks), TimeSpan.Zero);

        public void Advance(TimeSpan delta) =>
            Interlocked.Add(ref _utcTicks, delta.Ticks);
    }

    private sealed record StaleClientSnapshot(
        int SeatIndex,
        string SessionId,
        int Generation,
        string PhaseId,
        int Revision,
        string RoleId,
        long ClaimEpoch);

    [Fact]
    public async Task SixSeatLanChaosSim_EnforcesGeneration409_SecretIsolation_Singleflight_AndSingleDisconnectLiveness()
    {
        var ct = TestContext.Current.CancellationToken;
        Directory.CreateDirectory(_root);
        var seeds = new[] { 1337UL, 4242UL, 7777UL, 9001UL, 202612UL };

        var totalStale409Probes = 0;
        var totalSingleflightRounds = 0;

        foreach (var seed in seeds)
        {
            var trace = new List<string>();
            try
            {
                var metrics = await RunSingleSeedSimulationAsync(seed, trace, ct);
                totalStale409Probes += metrics.Stale409Probes;
                totalSingleflightRounds += metrics.SingleflightRounds;
            }
            catch (Exception ex)
            {
                Assert.Fail($"[ChaosSim 失败] seed={seed} 可 100% 复现。\n异常: {ex.Message}\n最近事件轨迹:\n{string.Join('\n', trace.TakeLast(25))}");
            }
        }

        output.WriteLine($"[ChaosSim] {seeds.Length} 组固定种子确定性 6 席混沌仿真全部通过：跨局 409 拦截探针={totalStale409Probes}，6 席并发 Singleflight 轮次={totalSingleflightRounds}");
    }

    private async Task<(int Stale409Probes, int SingleflightRounds)> RunSingleSeedSimulationAsync(
        ulong seed,
        List<string> trace,
        CancellationToken ct)
    {
        var rng = new DeterministicRng(seed);
        var virtualTime = new VirtualTimeProvider(new DateTimeOffset(2026, 12, 9, 9, 0, 0, TimeSpan.Zero));
        var dbPath = Path.Combine(_root, $"chaos-{seed}.db");
        using var store = new SessionStore(dbPath);
        await store.InitializeAsync(ct);

        var switchable = new SwitchableTabletContent();
        var currentPkg = CreateSixSeatPackage(gen: 1);
        var currentSession = StartVoteReadySession(currentPkg, $"sim-{seed}-g1");
        await store.SaveSessionAsync(currentSession, ct);
        switchable.Set(new SimTabletContent(gen: 1, cardCount: 6));

        var scaler = new ChaosImageScaler();
        var speech = new ChaosTabletSpeech();
        var whisper = new ChaosTabletWhisper(store);
        var feedSource = new ChaosFeedSource(store, () => currentSession, () => currentPkg);
        var uiSource = new ChaosUiSource(feedSource, () => currentPkg, () => currentSession);
        var flow = new ChaosFlow();
        var webRoot = Path.Combine(_root, $"web-{seed}");
        Directory.CreateDirectory(webRoot);

        var app = TabletWebHost.Create(
            switchable,
            feedSource,
            ["--urls", TabletTestEndpoint.ListenUrl],
            webRoot,
            speech: speech,
            time: virtualTime,
            ui: uiSource,
            flow: flow,
            imageScaler: scaler,
            whisper: whisper);

        var port = await TabletTestEndpoint.StartAsync(app, ct);
        var spikeState = app.Services.GetRequiredService<TabletSpikeState>();
        var stale409Count = 0;
        var singleflightCount = 0;

        var seatClients = Enumerable.Range(0, 6)
            .Select(seat => NewSeatClient(port, $"app-chaos-{seed}-{seat:D2}", new string((char)('a' + seat), 32)))
            .ToArray();

        try
        {
            var staleSnapshots = new List<StaleClientSnapshot>();
            var expectedSecretsBySeat = new Dictionary<int, List<string>>();
            for (var s = 0; s < 6; s++) expectedSecretsBySeat[s] = [];

            // 跨 3 个 ContentGeneration 演进（gen=1, 2, 3）
            for (var genStep = 1; genStep <= 3; genStep++)
            {
                if (genStep > 1)
                {
                    // 切局（ContentGeneration 递增）
                    trace.Add($"gen={genStep}: BeginSessionTransition");
                    switchable.BeginSessionTransition();

                    // 切局窗口期内探测：写入必须被 409 / 403 拦截，不得污染状态
                    foreach (var snap in staleSnapshots.Take(3))
                    {
                        using var winResp = await seatClients[snap.SeatIndex].PostAsJsonAsync(
                            "/tablet/say",
                            new { text = "切局窗口越权发言", sessionId = snap.SessionId, generation = snap.Generation, roleId = snap.RoleId },
                            ct);
                        Assert.False(winResp.IsSuccessStatusCode, $"切局过渡期不应放行旧发言 (seed={seed}, gen={genStep})");
                    }

                    currentPkg = CreateSixSeatPackage(gen: genStep);
                    currentSession = StartVoteReadySession(currentPkg, $"sim-{seed}-g{genStep}");
                    await store.SaveSessionAsync(currentSession, ct);

                    switchable.Set(new SimTabletContent(gen: genStep, cardCount: 6));
                    switchable.EndSessionTransition();
                    await WaitForGenerationSyncAsync(spikeState, expectedMinGen: genStep - 1, ct);
                    trace.Add($"gen={genStep}: SwitchComplete ContentGeneration={spikeState.ContentGeneration}");

                    // 1) 未重新认领前：旧快照探测 /tablet/say & /tablet/whisper 必返回 409 STALE_SESSION
                    foreach (var snap in staleSnapshots)
                    {
                        using var sayResp = await seatClients[snap.SeatIndex].PostAsJsonAsync(
                            "/tablet/say",
                            new { text = "旧局残余发言", sessionId = snap.SessionId, generation = snap.Generation, roleId = snap.RoleId },
                            ct);
                        Assert.Equal(HttpStatusCode.Conflict, sayResp.StatusCode);
                        stale409Count++;

                        using var whResp = await seatClients[snap.SeatIndex].PostAsJsonAsync(
                            "/tablet/whisper",
                            new { text = "旧局残余私聊", sessionId = snap.SessionId, generation = snap.Generation, roleId = snap.RoleId },
                            ct);
                        Assert.Equal(HttpStatusCode.Conflict, whResp.StatusCode);
                        stale409Count++;
                    }
                }

                var currentGen = spikeState.ContentGeneration;

                // 2) 随机顺序 6 席认领角色 + 并发抢占检测（被占用必返回 409 TAKEN）
                var claimOrder = Enumerable.Range(0, 6).ToList();
                rng.Shuffle(claimOrder);
                foreach (var seat in claimOrder)
                {
                    var roleId = $"r{seat + 1}";
                    using var claimResp = await seatClients[seat].PostAsync($"/tablet/claim?roleId={roleId}", null, ct);
                    Assert.Equal(HttpStatusCode.OK, claimResp.StatusCode);
                    virtualTime.Advance(TimeSpan.FromMilliseconds(200));

                    // 另一个席位故意抢占同一角色 -> 必返回 409 Conflict
                    var thiefSeat = (seat + 1) % 6;
                    using var stealResp = await seatClients[thiefSeat].PostAsync($"/tablet/claim?roleId={roleId}", null, ct);
                    Assert.Equal(HttpStatusCode.Conflict, stealResp.StatusCode);
                }
                trace.Add($"gen={genStep}: All 6 seats claimed (currentGen={currentGen})");

                // 3) 重新认领后：全接口旧代次写入 100% 被 409 拦截（含 submission / card view / card inspect / say / whisper）
                foreach (var snap in staleSnapshots)
                {
                    var client = seatClients[snap.SeatIndex];

                    using var oldSay = await client.PostAsJsonAsync("/tablet/say",
                        new { text = "跨局旧tab发言", sessionId = snap.SessionId, generation = snap.Generation, roleId = snap.RoleId }, ct);
                    Assert.Equal(HttpStatusCode.Conflict, oldSay.StatusCode);
                    stale409Count++;

                    using var oldWh = await client.PostAsJsonAsync("/tablet/whisper",
                        new { text = "跨局旧tab私聊", sessionId = snap.SessionId, generation = snap.Generation, roleId = snap.RoleId }, ct);
                    Assert.Equal(HttpStatusCode.Conflict, oldWh.StatusCode);
                    stale409Count++;


                    using var oldSub = await client.PostAsJsonAsync("/tablet/submissions/sub-secret", new
                    {
                        values = new[] { "stale-secret" },
                        sessionId = snap.SessionId,
                        generation = snap.Generation,
                        roleId = snap.RoleId,
                        phaseId = snap.PhaseId,
                        revision = snap.Revision,
                    }, ct);
                    Assert.Equal(HttpStatusCode.Conflict, oldSub.StatusCode);
                    stale409Count++;

                    using var oldView = await client.PostAsJsonAsync("/tablet/cards/card-01/view", new
                    {
                        seen = true,
                        showBack = false,
                        expectedVersion = 0L,
                        sessionId = snap.SessionId,
                        generation = snap.Generation,
                    }, ct);
                    Assert.Equal(HttpStatusCode.Conflict, oldView.StatusCode);
                    stale409Count++;

                    using var oldInspect = await client.PostAsJsonAsync("/tablet/cards/card-01/inspect", new
                    {
                        source = "cards",
                        claimEpoch = snap.ClaimEpoch,
                        sessionId = snap.SessionId,
                        generation = snap.Generation,
                    }, ct);
                    Assert.Equal(HttpStatusCode.Conflict, oldInspect.StatusCode);
                    stale409Count++;
                }

                // 4) 6 席同时点击未缓存线索卡 -> Singleflight 严格只触发 1 次底层缩图/读盘
                var simContent = (SimTabletContent)switchable.Snapshot.Inner!;
                var targetCardId = $"card-0{genStep}";
                var targetHash = simContent.GetCardHash(targetCardId);
                var barrier = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                var fetchTasks = seatClients.Select(async client =>
                {
                    await barrier.Task;
                    using var resp = await client.GetAsync($"/tablet/cards/{targetCardId}/front?generation={currentGen}", ct);
                    var bytes = await resp.Content.ReadAsByteArrayAsync(ct);
                    return (resp.StatusCode, bytes);
                }).ToArray();

                barrier.SetResult();
                var fetchResults = await Task.WhenAll(fetchTasks);
                Assert.All(fetchResults, r => Assert.Equal(HttpStatusCode.OK, r.StatusCode));
                var expectedBytes = fetchResults[0].bytes;
                Assert.NotEmpty(expectedBytes);
                Assert.All(fetchResults, r => Assert.Equal(expectedBytes, r.bytes));
                Assert.Equal(1, scaler.GetScaleCalls(targetHash));
                Assert.Equal(1, simContent.GetReadCount(targetCardId));
                singleflightCount++;
                trace.Add($"gen={genStep}: Singleflight 6-seat card={targetCardId} ok (scaleCalls=1)");

                // 5) 随机挑 1 席掉线（推进虚拟时钟 >45s 使之离线，并模拟设备掉线替换重连）
                var disconnectedSeat = rng.NextInt(0, 6);
                var disconnectedRole = $"r{disconnectedSeat + 1}";
                trace.Add($"gen={genStep}: Seat {disconnectedSeat} ({disconnectedRole}) disconnects");

                // 其余 5 席保持在线心跳，推进虚拟时间超过 PresenceTimeout (45s)
                virtualTime.Advance(TimeSpan.FromSeconds(46));
                for (var s = 0; s < 6; s++)
                {
                    if (s == disconnectedSeat) continue;
                    using var cat = await seatClients[s].GetAsync("/tablet/catalog", ct);
                    Assert.Equal(HttpStatusCode.OK, cat.StatusCode);
                }

                // 校验：在线席位心跳正常且离线席位标记 Online=false；同时在线 5 席不被阻塞，照常完成私聊、私密提交。
                using (var catCheck = JsonDocument.Parse(await seatClients[(disconnectedSeat + 1) % 6].GetStringAsync("/tablet/catalog", ct)))
                {
                    var devs = catCheck.RootElement.GetProperty("devices").EnumerateArray().ToArray();
                    Assert.Contains(devs, d => d.GetProperty("roleName").GetString() == $"角色{disconnectedSeat + 1}" && !d.GetProperty("online").GetBoolean());
                }

                // 在线 5 席随机交错执行：私密提交 + 私聊
                var onlineSeats = Enumerable.Range(0, 6).Where(s => s != disconnectedSeat).ToList();
                rng.Shuffle(onlineSeats);

                foreach (var seat in onlineSeats)
                {
                    var roleId = $"r{seat + 1}";
                    var secretValue = $"secret-s{seed}-g{genStep}-seat{seat}";
                    expectedSecretsBySeat[seat].Add(secretValue);

                    using var uiDoc = JsonDocument.Parse(await seatClients[seat].GetStringAsync("/tablet/ui", ct));
                    Assert.False(uiDoc.RootElement.TryGetProperty("voteProgress", out _));

                    using var subResp = await seatClients[seat].PostAsJsonAsync("/tablet/submissions/sub-secret", new
                    {
                        values = new[] { secretValue },
                        sessionId = currentSession.SessionId,
                        generation = currentGen,
                        roleId,
                        phaseId = currentSession.CurrentPhaseId,
                        revision = currentSession.Revision,
                    }, ct);
                    Assert.Equal(HttpStatusCode.OK, subResp.StatusCode);

                    var whisperText = $"whisper-s{seed}-g{genStep}-seat{seat}";
                    expectedSecretsBySeat[seat].Add(whisperText);
                    using var whResp = await seatClients[seat].PostAsJsonAsync("/tablet/whisper", new
                    {
                        text = whisperText,
                        sessionId = currentSession.SessionId,
                        generation = currentGen,
                        roleId,
                    }, ct);
                    Assert.Equal(HttpStatusCode.OK, whResp.StatusCode);

                }

                // 6) 掉线席位重连（模拟 Cookie/设备更换并由主机释放旧席位或原设备重连）
                if (rng.NextInt(0, 2) == 0)
                {
                    spikeState.ReleaseRole(disconnectedRole);
                    seatClients[disconnectedSeat].Dispose();
                    seatClients[disconnectedSeat] = NewSeatClient(
                        port,
                        $"app-chaos-{seed}-{disconnectedSeat:D2}-rec-g{genStep}",
                        new string((char)('m' + disconnectedSeat), 32));
                    using var reclaim = await seatClients[disconnectedSeat].PostAsync($"/tablet/claim?roleId={disconnectedRole}", null, ct);
                    Assert.Equal(HttpStatusCode.OK, reclaim.StatusCode);
                    trace.Add($"gen={genStep}: Seat {disconnectedSeat} replaced & reclaimed {disconnectedRole}");
                }
                else
                {
                    using var pingBack = await seatClients[disconnectedSeat].GetAsync("/tablet/ping", ct);
                    Assert.Equal(HttpStatusCode.OK, pingBack.StatusCode);
                    trace.Add($"gen={genStep}: Seat {disconnectedSeat} reconnected with original device");
                }

                // 重连席位补交私密提交
                var discSecret = $"secret-s{seed}-g{genStep}-seat{disconnectedSeat}";
                expectedSecretsBySeat[disconnectedSeat].Add(discSecret);
                using (var subLast = await seatClients[disconnectedSeat].PostAsJsonAsync("/tablet/submissions/sub-secret", new
                {
                    values = new[] { discSecret },
                    sessionId = currentSession.SessionId,
                    generation = currentGen,
                    roleId = disconnectedRole,
                    phaseId = currentSession.CurrentPhaseId,
                    revision = currentSession.Revision,
                }, ct))
                {
                    Assert.Equal(HttpStatusCode.OK, subLast.StatusCode);
                }

                // 7) 零跨角色秘密泄漏检查：每个席位只看到自己的 submissions 与 whispers
                for (var seat = 0; seat < 6; seat++)
                {
                    var subJson = await seatClients[seat].GetStringAsync("/tablet/submissions", ct);
                    var whJson = await seatClients[seat].GetStringAsync("/tablet/whisper", ct);
                    foreach (var otherSeat in Enumerable.Range(0, 6))
                    {
                        if (otherSeat == seat) continue;
                        foreach (var otherSecret in expectedSecretsBySeat[otherSeat])
                        {
                            Assert.DoesNotContain(otherSecret, subJson, StringComparison.Ordinal);
                            Assert.DoesNotContain(otherSecret, whJson, StringComparison.Ordinal);
                        }
                    }

                    var catJson = await seatClients[seat].GetStringAsync("/tablet/catalog", ct);
                    using var catDoc = JsonDocument.Parse(catJson);
                    var epoch = catDoc.RootElement.GetProperty("taskIdentity").GetProperty("claimEpoch").GetInt64();
                    staleSnapshots.Add(new StaleClientSnapshot(
                        seat,
                        currentSession.SessionId,
                        currentGen,
                        currentSession.CurrentPhaseId!,
                        currentSession.Revision,
                        $"r{seat + 1}",
                        epoch));
                }

                // 仅保留最近两代旧快照以免探测集随代次线性膨胀
                if (staleSnapshots.Count > 12)
                {
                    staleSnapshots.RemoveRange(0, staleSnapshots.Count - 12);
                }
            }
        }
        finally
        {
            foreach (var c in seatClients)
            {
                c.Dispose();
            }

            await app.StopAsync(ct);
            await app.DisposeAsync();
        }

        return (stale409Count, singleflightCount);
    }

    private static async Task WaitForGenerationSyncAsync(TabletSpikeState state, int expectedMinGen, CancellationToken ct)
    {
        for (var i = 0; i < 50 && state.ContentGeneration <= expectedMinGen; i++)
        {
            await Task.Delay(5, ct);
        }
    }

    private static HttpClient NewSeatClient(int port, string deviceId, string secret)
    {
        var handler = new HttpClientHandler { CookieContainer = new CookieContainer() };
        var client = new HttpClient(handler) { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
        client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, deviceId);
        client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, secret);
        return client;
    }

    private static ScriptPackage CreateSixSeatPackage(int gen)
    {
        var basePkg = SyntheticPackage.Create();
        var roles = Enumerable.Range(1, 6)
            .Select(i => new RoleIndex { RoleId = $"r{i}", PrivateMaterialRef = $"角色{i}本", SourceSpanIds = ["s6"] })
            .ToArray();
        var votePhase = basePkg.Phases[3] with
        {
            Submissions =
            [
                new PhaseSubmissionPrompt
                {
                    SubmissionId = "sub-secret",
                    Title = "秘密线索推理",
                    Kind = PhaseSubmissionKind.SecretText,
                    RequiredCount = 6,
                },
            ],
        };
        return basePkg with
        {
            PackageId = $"pkg-chaos-g{gen}",
            PlayerCount = 6,
            Roles = roles,
            Phases = [votePhase, basePkg.Phases[4]],
        };
    }

    private static Session StartVoteReadySession(ScriptPackage pkg, string sessionId) =>
        GameEngine.Apply(
            SyntheticPackage.NewSession(sessionId) with
            {
                PackageId = pkg.PackageId,
                PackageVersion = pkg.Version,
                ManifestHash = pkg.ManifestHash,
            },
            pkg,
            SyntheticPackage.Command(GameCommandType.Start, 0, $"op-start-{sessionId}", sessionId: sessionId));

    private sealed class SimTabletContent : ITabletContent
    {
        private readonly Dictionary<string, byte[]> _cardBytes = new(StringComparer.Ordinal);
        private readonly Dictionary<string, string> _cardHashes = new(StringComparer.Ordinal);
        private readonly ConcurrentDictionary<string, int> _reads = new(StringComparer.Ordinal);

        public SimTabletContent(int gen, int cardCount)
        {
            StoryTitle = $"混沌仿真剧本 G{gen}";
            Roles = Enumerable.Range(1, 6).Select(i => new TabletRole($"r{i}", $"角色{i}")).ToArray();
            RoleBooks = Roles.ToDictionary(r => r.RoleId, r => new RoleBookText { RoleId = r.RoleId, Chapters = [] }, StringComparer.Ordinal);
            var catalog = new List<TabletCatalogItem>(cardCount);
            for (var i = 1; i <= cardCount; i++)
            {
                var id = $"card-{i:D2}";
                var payload = Encoding.UTF8.GetBytes($"chaos-img-gen{gen}-card{i}-" + new string('X', 2048));
                _cardBytes[id] = payload;
                _cardHashes[id] = Convert.ToHexStringLower(SHA256.HashData(payload));
                catalog.Add(new TabletCatalogItem
                {
                    CardId = id,
                    DisplayName = $"线索 {i}",
                    Label = $"线索 {i}",
                    GroupName = "第一幕",
                    SourceOrder = i,
                    IsAvailable = true,
                    HasBack = false,
                });
            }
            Cards = catalog;
        }

        public string StoryTitle { get; }
        public IReadOnlyList<TabletRole> Roles { get; }
        public IReadOnlyList<TabletCatalogItem> Cards { get; }
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; }

        public int GetReadCount(string cardId) => _reads.GetValueOrDefault(cardId);
        public string GetCardHash(string cardId) => _cardHashes[cardId];

        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        {
            if (side == TabletCardSide.Front && _cardBytes.TryGetValue(cardId, out var raw))
            {
                _reads.AddOrUpdate(cardId, 1, static (_, c) => c + 1);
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

    private sealed class ChaosImageScaler : ITabletImageScaler
    {
        private readonly ConcurrentDictionary<string, int> _callsByHash = new(StringComparer.OrdinalIgnoreCase);

        public int GetScaleCalls(string sourceHash) => _callsByHash.GetValueOrDefault(sourceHash);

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
            var hash = knownSourceHash ?? Convert.ToHexStringLower(SHA256.HashData(sourceBytes));
            _callsByHash.AddOrUpdate(hash, 1, static (_, c) => c + 1);
            Thread.Sleep(25);
            var jpeg = new byte[Math.Min(1024, sourceBytes.Length)];
            jpeg[0] = 0xFF;
            jpeg[1] = 0xD8;
            Buffer.BlockCopy(sourceBytes, 0, jpeg, 2, Math.Min(sourceBytes.Length, jpeg.Length - 2));
            return new TabletScaledImage(jpeg, "image/jpeg");
        }
    }

    private sealed class HeldPoll : IPublicFeedSource
    {
        public readonly TaskCompletionSource Started = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public readonly TaskCompletionSource Resume = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public async Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken)
        {
            if (after == 73)
            {
                Started.TrySetResult();
                await Resume.Task.WaitAsync(cancellationToken);
            }

            return new PublicFeedSnapshot { SessionId = "test", Messages = [], NextSequence = after };
        }
    }

    [Fact]
    public async Task Delayed_poll_during_speech_does_not_reopen_or_rollback_a_page()
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(TestContext.Current.CancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(15));
        var ct = timeout.Token;
        var feed = new HeldPoll();
        var content = new SpikeTabletContent(new TabletSpikeData
        {
            Roles = [new("r1", "A")], Cards = [], AssetRoot = Path.GetTempPath(), StoryTitle = "test",
            RoleBooks = new Dictionary<string, RoleBookText>
            {
                ["r1"] = new() { RoleId = "r1", Chapters = [], SourcePageAssetIds = ["1", "2"] },
            },
        });
        await using var app = TabletWebHost.Create(content, feed, ["--urls", TabletTestEndpoint.ListenUrl],
            Path.GetTempPath(), speech: new ChaosTabletSpeech { IsSpeaking = true });
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var client = NewSeatClient(port, new string('d', 20), new string('b', 48));
            using var claim = await client.PostAsync("/tablet/claim?roleId=r1", null, ct);
            claim.EnsureSuccessStatusCode();
            var poll = client.GetStringAsync("/tablet/public?after=73", ct);
            await feed.Started.Task.WaitAsync(ct);
            try
            {
                var attempts = await Task.WhenAll(client.PostAsync("/tablet/role/open/1", null, ct),
                    client.PostAsync("/tablet/role/open/1", null, ct));
                using var first = attempts[0];
                using var second = attempts[1];
                Assert.Single(attempts, r => r.StatusCode == HttpStatusCode.OK);
                Assert.Single(attempts, r => r.StatusCode == HttpStatusCode.Conflict);
                using var next = await client.PostAsync("/tablet/role/open/2", null, ct);
                next.EnsureSuccessStatusCode();
            }
            finally
            {
                feed.Resume.TrySetResult();
            }
            using var result = JsonDocument.Parse(await poll);
            Assert.True(result.RootElement.GetProperty("host").GetProperty("speaking").GetBoolean());
            using var book = JsonDocument.Parse(await client.GetStringAsync("/tablet/role/book", ct));
            Assert.Equal(2, book.RootElement.GetProperty("openedPages").GetInt32());
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }

    private sealed class ChaosTabletSpeech : ITabletSpeech
    {
        public bool IsBusy => false;
        public bool IsSpeaking { get; init; }
        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text) =>
            Task.FromResult(new TabletSpeechAck(TabletSpeechOutcome.Accepted, Task.CompletedTask));
        public bool StopSpeaking() => false;
    }

    private sealed class ChaosTabletWhisper(IPrivateMessageStore store) : ITabletWhisper
    {
        public Task<IReadOnlyList<PrivateMessage>> ReadAsync(string sessionId, string roleId, CancellationToken cancellationToken) =>
            store.ReadPrivateMessagesAsync(sessionId, roleId, cancellationToken);

        public Task<PrivateMessage?> ReplyAsync(
            string sessionId,
            string roleId,
            string text,
            ConditionalWhisperCommit commitIfCurrent,
            CancellationToken cancellationToken) =>
            commitIfCurrent((isCurrent, commit) => store.TryAppendPrivateTurnAsync(
                sessionId, roleId, text, $"私聊回执:{roleId}", isCurrent, commit, cancellationToken));
    }

    private sealed class ChaosFeedSource(SessionStore store, Func<Session> getSession, Func<ScriptPackage> getPkg)
        : IPublicFeedSource, IAuthoritativeSessionSource, ISessionSnapshotReader, ISecretSubmissionStore
    {
        public event Action<SecretSubmissionsChanged>? SecretSubmissionsChanged
        {
            add => store.SecretSubmissionsChanged += value;
            remove => store.SecretSubmissionsChanged -= value;
        }

        public async Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken)
        {
            var s = getSession();
            var msgs = await store.ReadPublicMessagesAsync(s.SessionId, after, 200, cancellationToken);
            var phase = getPkg().Phases.First(p => p.PhaseId == s.CurrentPhaseId);
            return new PublicFeedSnapshot
            {
                SessionId = s.SessionId,
                PhaseId = phase.PhaseId,
                PhaseTitle = phase.Title,
                Messages = msgs,
                NextSequence = msgs.Count > 0 ? msgs[^1].Sequence : after,
            };
        }

        public Task<T> InvokeWithCurrentSessionAsync<T>(Func<string, T> action, CancellationToken cancellationToken) =>
            Task.FromResult(action(getSession().SessionId));

        public (ScriptPackage? Package, Session? Session) ReadCurrentSessionSnapshot() => (getPkg(), getSession());

        public Task<IReadOnlyList<SecretSubmissionRecord>> ReadSecretSubmissionsAsync(
            string sessionId, string phaseId, CancellationToken cancellationToken) =>
            store.ReadSecretSubmissionsAsync(sessionId, phaseId, cancellationToken);

        public Task<bool> TryUpsertSecretSubmissionAsync(
            SecretSubmissionRecord submission,
            int expectedRevision,
            Func<bool> isCurrent,
            ConditionalSecretSubmissionCommit commitIfCurrent,
            CancellationToken cancellationToken) =>
            store.TryUpsertSecretSubmissionAsync(submission, expectedRevision, isCurrent, commitIfCurrent, cancellationToken);

        public Task<bool> TryRevealSecretSubmissionsAsync(
            string sessionId,
            string phaseId,
            string submissionId,
            int expectedRevision,
            Func<bool> isCurrent,
            ConditionalSecretSubmissionCommit commitIfCurrent,
            CancellationToken cancellationToken) =>
            store.TryRevealSecretSubmissionsAsync(sessionId, phaseId, submissionId, expectedRevision, isCurrent, commitIfCurrent, cancellationToken);
    }

    private sealed class ChaosUiSource(IPublicFeedSource feed, Func<ScriptPackage> getPkg, Func<Session> getSession) : ITabletUiSource
    {
        public async Task<TabletUiProjection?> ReadAsync(long after, bool hostBusy, bool hostSpeaking, CancellationToken cancellationToken)
        {
            var snap = await feed.ReadAsync(after, cancellationToken);
            var s = getSession();
            if (!string.Equals(snap.SessionId, s.SessionId, StringComparison.Ordinal))
            {
                return null;
            }
            return TabletUiProjector.Project(getPkg(), s, snap, hostBusy, hostSpeaking);
        }
    }

    private sealed class ChaosFlow : ITabletFlow
    {
        public Task<TabletFlowActionResult> ExecuteAsync(
            TabletUiControlKind kind,
            TabletActionContext context,
            string actorLabel,
            CancellationToken cancellationToken) =>
            Task.FromResult(new TabletFlowActionResult(true, "OK", "已执行", 200));
    }
}
