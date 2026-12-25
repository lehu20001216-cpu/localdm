using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;

namespace LocalDm.Tests;

public sealed class TabletSpeechTests
{
    private sealed class FakeSpeech : ITabletSpeech
    {
        public TabletSpeechOutcome Outcome { get; set; } = TabletSpeechOutcome.Accepted;
        public TabletSpeechOutcome HintOutcome { get; set; } = TabletSpeechOutcome.Accepted;
        public Exception? HintException { get; set; }
        public TabletSpeechOutcome ReplayOutcome { get; set; } = TabletSpeechOutcome.Accepted;
        public bool Busy { get; set; }
        public bool Speaking { get; set; }
        public bool IsBusy => Busy;
        public bool IsSpeaking => Speaking;

        public List<(string role, string text)> Calls { get; } = [];
        public List<string> HintCalls { get; } = [];
        public int StopCalls { get; private set; }

        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text)
        {
            if (Outcome is TabletSpeechOutcome.Accepted or TabletSpeechOutcome.Proposed)
            {
                lock (Calls)
                {
                    Calls.Add((roleName, text));
                }

                return Task.FromResult(new TabletSpeechAck(Outcome, Task.CompletedTask));
            }

            return Task.FromResult(TabletSpeechAck.Rejected(Outcome));
        }

        public Task<TabletSpeechAck> RequestHintAsync(string roleName, Func<string?, bool> isCurrent, string? topicLabel)
        {
            if (HintException is not null)
            {
                return Task.FromException<TabletSpeechAck>(HintException);
            }

            if (HintOutcome == TabletSpeechOutcome.Accepted)
            {
                lock (HintCalls)
                {
                    HintCalls.Add(roleName);
                }

                return Task.FromResult(new TabletSpeechAck(HintOutcome, Task.CompletedTask));
            }

            return Task.FromResult(TabletSpeechAck.Rejected(HintOutcome));
        }

        public Task<TabletSpeechAck> ReplayAsync(string messageId, Func<string?, bool> isCurrent) =>
            Task.FromResult(ReplayOutcome == TabletSpeechOutcome.Accepted
                ? new TabletSpeechAck(ReplayOutcome, Task.CompletedTask)
                : TabletSpeechAck.Rejected(ReplayOutcome));

        public bool StopSpeaking()
        {
            StopCalls++;
            return true;
        }
    }

    private sealed class AtomicallyBusyFakeSpeech : ITabletSpeech
    {
        private int _isBusy;

        public bool IsBusy => Volatile.Read(ref _isBusy) == 1;
        public bool IsSpeaking => false;

        public List<(string role, string text)> Calls { get; } = [];

        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text)
        {
            // 第一个成功进入的调用把 busy 置为 1
            if (Interlocked.CompareExchange(ref _isBusy, 1, 0) == 0)
            {
                lock (Calls)
                {
                    Calls.Add((roleName, text));
                }

                return Task.FromResult(new TabletSpeechAck(TabletSpeechOutcome.Accepted, Task.CompletedTask));
            }

            return Task.FromResult(TabletSpeechAck.Rejected(TabletSpeechOutcome.Busy));
        }

        public bool StopSpeaking() => false;
    }

    private sealed class ManualTime(DateTimeOffset initial) : TimeProvider
    {
        private DateTimeOffset _now = initial;

        public override DateTimeOffset GetUtcNow() => _now;

        public void Advance(TimeSpan duration) => _now += duration;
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

        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        {
            bytes = [];
            contentType = string.Empty;
            return false;
        }
    }

    [Fact]
    public async Task Missing_key_is_rejected()
    {
        var content = new MinimalTabletContent();
        var state = new TabletSpikeState(content);
        var speech = new FakeSpeech();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        var service = new TabletSpeechService(state, speech, time);

        var nullResult = await service.SayAsync(null, "你好");
        var emptyResult = await service.SayAsync("", "你好");

        Assert.Equal(TabletSayCode.NoSessionKey, nullResult.Code);
        Assert.Equal(401, nullResult.HttpStatus);
        Assert.Equal("NO_SESSION_KEY", nullResult.CodeText);
        Assert.Equal("请先从电脑上的二维码或网址重新打开本页。", nullResult.Message);

        Assert.Equal(TabletSayCode.NoSessionKey, emptyResult.Code);
        Assert.Empty(speech.Calls);
    }

    [Fact]
    public async Task Unclaimed_session_cannot_speak()
    {
        var content = new MinimalTabletContent();
        var state = new TabletSpikeState(content);
        var speech = new FakeSpeech();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        var service = new TabletSpeechService(state, speech, time);

        var result = await service.SayAsync("session-1", "你好");

        Assert.Equal(TabletSayCode.NoRole, result.Code);
        Assert.Equal(403, result.HttpStatus);
        Assert.Equal("NO_ROLE", result.CodeText);
        Assert.Equal("请先认领角色", result.Message);
        Assert.Empty(speech.Calls);
    }

    [Fact]
    public async Task Empty_and_too_long_are_rejected()
    {
        var content = new MinimalTabletContent();
        var state = new TabletSpikeState(content);
        state.TryClaim("session-1", "role-1");
        var speech = new FakeSpeech();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        var service = new TabletSpeechService(state, speech, time);

        var empty = await service.SayAsync("session-1", "   ");
        Assert.Equal(TabletSayCode.Empty, empty.Code);
        Assert.Equal(400, empty.HttpStatus);
        Assert.Equal("EMPTY", empty.CodeText);
        Assert.Equal("说点什么再发送。", empty.Message);

        var overLimit = new string('字', 1001);
        var tooLong = await service.SayAsync("session-1", overLimit);
        Assert.Equal(TabletSayCode.TooLong, tooLong.Code);
        Assert.Equal(400, tooLong.HttpStatus);
        Assert.Equal("TOO_LONG", tooLong.CodeText);
        Assert.Equal("单条最多 1000 字。", tooLong.Message);

        var atLimit = new string('字', 1000);
        var accepted = await service.SayAsync("session-1", atLimit);
        Assert.Equal(TabletSayCode.Accepted, accepted.Code);
        Assert.Equal(202, accepted.HttpStatus);
        Assert.Equal("ACCEPTED", accepted.CodeText);
        Assert.Single(speech.Calls);
    }

    [Fact]
    public async Task Same_speaker_fast_consecutive_messages_both_queue_and_reply_in_order()
    {
        var state = new TabletSpikeState(new MinimalTabletContent());
        state.TryClaim("session-1", "role-1");
        var speech = new RefusesWhileBusySpeech();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        var service = new TabletSpeechService(state, speech, time);

        var first = await service.SayAsync("session-1", "第一句");
        Assert.Equal(TabletSayCode.Accepted, first.Code);

        // 0.1 秒内同一人连发第二句，不能被 2 秒限频丢掉
        time.Advance(TimeSpan.FromMilliseconds(100));
        var second = await service.SayAsync("session-1", "第二句");
        Assert.Equal(TabletSayCode.Accepted, second.Code);
        Assert.Single(speech.Said);

        speech.Finish();
        await first.Completion.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);
        for (var i = 0; i < 100 && speech.Said.Count < 2; i++) await Task.Delay(20, TestContext.Current.CancellationToken);
        Assert.Equal(["角色甲", "角色甲"], speech.Said);

        speech.Finish();
        await second.Completion.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);
        Assert.Equal(2, speech.Said.Count);
    }

    [Fact]
    public async Task Two_tablets_sending_simultaneously_both_queue_and_complete()
    {
        var state = new TabletSpikeState(new MinimalTabletContent());
        state.TryClaim("session-1", "role-1");
        state.TryClaim("session-2", "role-2");
        var speech = new RefusesWhileBusySpeech();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        var service = new TabletSpeechService(state, speech, time);

        var t1 = Task.Run(() => service.SayAsync("session-1", "同时第一句"));
        var t2 = Task.Run(() => service.SayAsync("session-2", "同时第二句"));
        var results = await Task.WhenAll(t1, t2);

        Assert.All(results, r => Assert.Equal(TabletSayCode.Accepted, r.Code));
        for (var i = 0; i < 2; i++)
        {
            for (var j = 0; j < 100 && speech.Said.Count < i + 1; j++) await Task.Delay(20, TestContext.Current.CancellationToken);
            speech.Finish();
        }

        await Task.WhenAll(results.Select(r => r.Completion)).WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);
        Assert.Equal(2, speech.Said.Count);
        Assert.Contains("角色甲", speech.Said);
        Assert.Contains("角色乙", speech.Said);
    }

    [Fact]
    public async Task Sending_while_host_is_speaking_queues_and_completes()
    {
        var state = new TabletSpikeState(new MinimalTabletContent());
        state.TryClaim("session-1", "role-1");
        var speech = new RefusesWhileBusySpeech();
        var service = new TabletSpeechService(state, speech, new ManualTime(DateTimeOffset.UtcNow));

        var speaking = await service.SayAsync("session-1", "正在播报的第一句");
        Assert.Equal(TabletSayCode.Accepted, speaking.Code);
        Assert.True(speech.IsBusy);

        var queued = await service.SayAsync("session-1", "播报期间发来的第二句");
        Assert.Equal(TabletSayCode.Accepted, queued.Code);

        speech.Finish();
        await speaking.Completion.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);
        for (var i = 0; i < 100 && speech.Said.Count < 2; i++) await Task.Delay(20, TestContext.Current.CancellationToken);
        Assert.Equal(2, speech.Said.Count);

        speech.Finish();
        await queued.Completion.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);
    }

    [Fact]
    public async Task Second_send_within_two_seconds_is_queued_instead_of_too_fast()
    {
        var content = new MinimalTabletContent();
        var state = new TabletSpikeState(content);
        state.TryClaim("session-1", "role-1");
        state.TryClaim("session-2", "role-2");

        var speech = new FakeSpeech();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        var service = new TabletSpeechService(state, speech, time);

        var first = await service.SayAsync("session-1", "第一句");
        Assert.Equal(TabletSayCode.Accepted, first.Code);

        time.Advance(TimeSpan.FromSeconds(1.9));
        var second = await service.SayAsync("session-1", "第二句");
        Assert.Equal(TabletSayCode.Accepted, second.Code);

        // 另一个平板不受影响，同样正常入队回应
        var other = await service.SayAsync("session-2", "另一台发");
        Assert.Equal(TabletSayCode.Accepted, other.Code);

        // 达到 2.0 秒后 session-1 同样正常
        time.Advance(TimeSpan.FromSeconds(0.1));
        var ok = await service.SayAsync("session-1", "第三句");
        Assert.Equal(TabletSayCode.Accepted, ok.Code);
        await Task.WhenAll(first.Completion, second.Completion, other.Completion, ok.Completion)
            .WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);
        Assert.Equal(4, speech.Calls.Count);
        Assert.Equal(["第一句", "第二句", "另一台发", "第三句"], speech.Calls.Select(c => c.text).ToArray());
    }

    [Fact]
    public async Task Host_busy_queues_and_delivers_when_host_becomes_idle()
    {
        var content = new MinimalTabletContent();
        var state = new TabletSpikeState(content);
        state.TryClaim("session-1", "role-1");

        var speech = new FakeSpeech { Outcome = TabletSpeechOutcome.Busy };
        var time = new ManualTime(DateTimeOffset.UtcNow);
        var service = new TabletSpeechService(state, speech, time);

        var queued = await service.SayAsync("session-1", "说话");
        Assert.Equal(TabletSayCode.Accepted, queued.Code);
        Assert.Equal(202, queued.HttpStatus);

        // 随后主持变空闲，排着的话自动送达且不丢
        speech.Outcome = TabletSpeechOutcome.Accepted;
        await queued.Completion.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);
        Assert.Contains(speech.Calls, c => c.text == "说话");
    }

    [Fact]
    public async Task Host_busy_is_checked_before_quota()
    {
        var content = new MinimalTabletContent();
        var state = new TabletSpikeState(content);
        state.TryClaim("session-1", "role-1");

        var speech = new FakeSpeech { Busy = true };
        var time = new ManualTime(DateTimeOffset.UtcNow);
        var service = new TabletSpeechService(state, speech, time);

        // REQ-0305：主持忙碌时排队受理，不再直接 409 BUSY 拒收
        var result = await service.SayAsync("session-1", "你好");
        Assert.Equal(TabletSayCode.Accepted, result.Code);
        Assert.Equal(202, result.HttpStatus);
        Assert.Equal("ACCEPTED", result.CodeText);
        Assert.Empty(speech.Calls);
    }

    /// <summary>主持人忙时照样会拒绝，和正式的主持台一样。</summary>
    private sealed class RefusesWhileBusySpeech : ITabletSpeech
    {
        public volatile bool Busy;
        public volatile bool RefuseOnce;
        public List<string> Said { get; } = [];
        public TaskCompletionSource Reply { get; private set; } = new();
        public bool IsBusy => Busy;
        public bool IsSpeaking => false;

        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text)
        {
            if (Busy || RefuseOnce)
            {
                RefuseOnce = false;
                return Task.FromResult(TabletSpeechAck.Rejected(TabletSpeechOutcome.Busy));
            }
            lock (Said) Said.Add(roleName);
            Busy = true;
            Reply = new(TaskCreationOptions.RunContinuationsAsynchronously);
            return Task.FromResult(new TabletSpeechAck(TabletSpeechOutcome.Accepted, Reply.Task));
        }

        public void Finish() { Busy = false; Reply.TrySetResult(); }
        public Task<TabletSpeechAck> RequestHintAsync(string roleName, Func<string?, bool> isCurrent, string? topicLabel) =>
            Task.FromResult(TabletSpeechAck.Rejected(TabletSpeechOutcome.Busy));
        public Task<TabletSpeechAck> ReplayAsync(string messageId, Func<string?, bool> isCurrent) =>
            Task.FromResult(TabletSpeechAck.Rejected(TabletSpeechOutcome.Busy));
        public bool StopSpeaking() => false;
    }

    [Fact]
    public async Task Asking_lists_who_is_waiting_in_order_and_a_refused_turn_is_not_lost()
    {
        var state = new TabletSpikeState(new MinimalTabletContent());
        state.TryClaim("session-1", "role-1");
        state.TryClaim("session-2", "role-2");
        var speech = new RefusesWhileBusySpeech();
        var service = new TabletSpeechService(state, speech, new ManualTime(DateTimeOffset.UtcNow));
        Assert.Empty(service.Asking);

        var first = await service.SayAsync("session-1", "先问的");
        Assert.Single(service.Asking);
        var second = await service.SayAsync("session-2", "后问的");
        Assert.Equal(TabletSayCode.Accepted, second.Code);
        Assert.Equal(2, service.Asking.Count);
        Assert.Equal(speech.Said[0], service.Asking[0]);

        // 轮到时主持人又忙了一下，排着的话要接着等，不能丢
        speech.RefuseOnce = true;
        speech.Finish();
        await first.Completion;
        for (var i = 0; i < 100 && speech.Said.Count < 2; i++) await Task.Delay(50, TestContext.Current.CancellationToken);
        Assert.Equal(2, speech.Said.Count);
        Assert.Equal([speech.Said[1]], service.Asking);

        speech.Finish();
        await second.Completion.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);
        for (var i = 0; i < 100 && service.Asking.Count > 0; i++) await Task.Delay(10, TestContext.Current.CancellationToken);
        Assert.Empty(service.Asking);
    }

    [Fact]
    public async Task Proposed_and_not_ready_map_to_the_right_codes()
    {
        var content = new MinimalTabletContent();
        var state = new TabletSpikeState(content);
        state.TryClaim("session-1", "role-1");

        var speech = new FakeSpeech();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        var service = new TabletSpeechService(state, speech, time);

        speech.Outcome = TabletSpeechOutcome.Proposed;
        var proposed = await service.SayAsync("session-1", "推进案");
        Assert.Equal(TabletSayCode.Proposed, proposed.Code);
        Assert.Equal(202, proposed.HttpStatus);
        Assert.Equal("PROPOSED", proposed.CodeText);
        Assert.Equal("已提议，等电脑确认", proposed.Message);

        time.Advance(TimeSpan.FromSeconds(3));
        speech.Outcome = TabletSpeechOutcome.NoSession;
        var noSession = await service.SayAsync("session-1", "发言");
        Assert.Equal(TabletSayCode.NotReady, noSession.Code);
        Assert.Equal(409, noSession.HttpStatus);
        Assert.Equal("NOT_READY", noSession.CodeText);
        Assert.Equal("电脑还没有开始本局。", noSession.Message);

        time.Advance(TimeSpan.FromSeconds(3));
        speech.Outcome = TabletSpeechOutcome.NoModel;
        var noModel = await service.SayAsync("session-1", "发言");
        Assert.Equal(TabletSayCode.NotReady, noModel.Code);
        Assert.Equal(409, noModel.HttpStatus);
        Assert.Equal("NOT_READY", noModel.CodeText);
        Assert.Equal("电脑还没有选好主持模型。", noModel.Message);
    }

    [Fact]
    public async Task Signature_role_name_comes_from_the_claimed_role()
    {
        var content = new MinimalTabletContent();
        var state = new TabletSpikeState(content);
        state.TryClaim("session-1", "role-1");

        var speech = new FakeSpeech();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        var service = new TabletSpeechService(state, speech, time);

        var result = await service.SayAsync("session-1", "我是角色甲");
        Assert.Equal(TabletSayCode.Accepted, result.Code);
        var call = Assert.Single(speech.Calls);
        Assert.Equal("角色甲", call.role);
        Assert.Equal("我是角色甲", call.text);
    }

    [Fact]
    public async Task Concurrent_double_tap_from_one_tablet_sends_once()
    {
        var content = new MinimalTabletContent();
        var state = new TabletSpikeState(content);
        state.TryClaim("session-1", "role-1");

        var speech = new FakeSpeech();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        var service = new TabletSpeechService(state, speech, time);

        var tasks = Enumerable.Range(0, 20)
            .Select(_ => Task.Run(() => service.SayAsync("session-1", "连点测试")))
            .ToArray();

        var results = await Task.WhenAll(tasks);
        Assert.Single(results, r => r.Code == TabletSayCode.Accepted);
        Assert.Equal(19, results.Count(r => r.Code == TabletSayCode.TooFast));
        Assert.Single(speech.Calls);

        // 过了 2 秒，有意再说一遍同一句，照样送到。
        time.Advance(TimeSpan.FromSeconds(2));
        Assert.Equal(TabletSayCode.Accepted, (await service.SayAsync("session-1", "连点测试")).Code);
        for (var i = 0; i < 100 && speech.Calls.Count < 2; i++) await Task.Delay(20, TestContext.Current.CancellationToken);
        Assert.Equal(2, speech.Calls.Count);
    }

    [Fact]
    public async Task Two_tablets_at_once_only_one_reaches_a_busy_host()
    {
        var content = new MinimalTabletContent();
        var state = new TabletSpikeState(content);
        state.TryClaim("session-1", "role-1");
        state.TryClaim("session-2", "role-2");

        var speech = new AtomicallyBusyFakeSpeech();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        var service = new TabletSpeechService(state, speech, time);

        var t1 = Task.Run(() => service.SayAsync("session-1", "平板1抢先"));
        var t2 = Task.Run(() => service.SayAsync("session-2", "平板2抢先"));

        var results = await Task.WhenAll(t1, t2);
        // 主持人忙时后到的一条排队（REQ-0305）；两条恰好同时到达时仍可能回「忙」。
        Assert.All(results, r => Assert.True(r.Code is TabletSayCode.Accepted or TabletSayCode.Busy));
        Assert.Contains(results, r => r.Code == TabletSayCode.Accepted);
        Assert.Single(speech.Calls);
    }

    [Fact]
    public async Task Say_endpoint_status_codes_and_public_host_state()
    {
        var content = new MinimalTabletContent();
        var fakeSpeech = new FakeSpeech();
        var manualTime = new ManualTime(DateTimeOffset.UtcNow);
        var tempDir = Path.Combine(Path.GetTempPath(), "localdm-say-test-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(tempDir);

        try
        {
            await using var app = TabletWebHost.Create(
                content,
                new EmptyPublicFeedSource(),
                ["--urls", TabletTestEndpoint.ListenUrl],
                tempDir,
                fakeSpeech,
                manualTime);

            var ct = TestContext.Current.CancellationToken;
            var freePort = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                var cookies = new CookieContainer();
                using var handler = new HttpClientHandler { CookieContainer = cookies };
                using var client = new HttpClient(handler) { BaseAddress = new Uri($"http://127.0.0.1:{freePort}") };

                // 1. 未认领状态 POST /tablet/say 返回 403 NO_ROLE
                // 直接 POST /tablet/say 会自动因为没有 session cookie 先被拒绝，或者若通过 claim 发 cookie
                var noCookieSay = await client.PostAsJsonAsync("/tablet/say", new { text = "你好" }, ct);
                Assert.Equal(HttpStatusCode.Unauthorized, noCookieSay.StatusCode);
                var noCookieJson = await noCookieSay.Content.ReadFromJsonAsync<System.Text.Json.Nodes.JsonObject>(cancellationToken: ct);
                Assert.Equal("NO_SESSION_KEY", noCookieJson?["code"]?.ToString());

                // 让服务发 Cookie：POST /tablet/claim?roleId=role-1 会发 Cookie 并认领，或者认领前测试 403
                // 先尝试认领一个不存在的，看是否发了 cookie
                // 参照 TabletSessions.Issue(context) 在 / 会发 cookie
                // 但如果 GET / 没有静态文件可能报 404/500，我们也可以用 GET /tablet/public 或 claim
                // 试一下 GET / 拿 Cookie
                try
                {
                    await client.GetAsync("/", ct);
                }
                catch
                {
                    // 若 GET / 渲染失败，由 claim 处理
                }

                // 如果此时有 cookie 了，但没认领角色，测试 POST /tablet/say → 403 NO_ROLE
                if (cookies.GetCookies(new Uri($"http://127.0.0.1:{freePort}")).Count == 0)
                {
                    // 通过让认领一个合法角色，然后 release，保留 cookie 但未认领角色
                    var claimTemp = await client.PostAsync("/tablet/claim?roleId=role-1", null, ct);
                    Assert.Equal(HttpStatusCode.OK, claimTemp.StatusCode);
                    var releaseTemp = await client.PostAsync("/tablet/release", null, ct);
                    Assert.Equal(HttpStatusCode.OK, releaseTemp.StatusCode);
                }

                var unclaimedSay = await client.PostAsJsonAsync("/tablet/say", new { text = "你好" }, ct);
                Assert.Equal(HttpStatusCode.Forbidden, unclaimedSay.StatusCode);
                var unclaimedJson = await unclaimedSay.Content.ReadFromJsonAsync<System.Text.Json.Nodes.JsonObject>(cancellationToken: ct);
                Assert.Equal("NO_ROLE", unclaimedJson?["code"]?.ToString());

                // 2. 认领后发 {"text":"你好"} → 202
                var claimResponse = await client.PostAsync("/tablet/claim?roleId=role-1", null, ct);
                Assert.Equal(HttpStatusCode.OK, claimResponse.StatusCode);

                var sayResponse = await client.PostAsJsonAsync("/tablet/say", new { text = "你好" }, ct);
                Assert.Equal(HttpStatusCode.Accepted, sayResponse.StatusCode);
                var sayJson = await sayResponse.Content.ReadFromJsonAsync<System.Text.Json.Nodes.JsonObject>(cancellationToken: ct);
                Assert.Equal(true, sayJson?["ok"]?.GetValue<bool>());
                Assert.Equal("ACCEPTED", sayJson?["code"]?.ToString());

                // 3. fakeSpeech.Busy = true 后 GET /tablet/public 的 host.busy == true
                fakeSpeech.Busy = true;
                var publicResponse = await client.GetFromJsonAsync<System.Text.Json.Nodes.JsonObject>("/tablet/public", ct);
                Assert.NotNull(publicResponse);
                var hostObj = publicResponse?["host"];
                Assert.NotNull(hostObj);
                Assert.Equal(true, hostObj?["busy"]?.GetValue<bool>());

                // 4. POST /tablet/say/stop → 200
                var stopResponse = await client.PostAsync("/tablet/say/stop", null, ct);
                Assert.Equal(HttpStatusCode.OK, stopResponse.StatusCode);
                var stopJson = await stopResponse.Content.ReadFromJsonAsync<System.Text.Json.Nodes.JsonObject>(cancellationToken: ct);
                Assert.Equal(true, stopJson?["stopped"]?.GetValue<bool>());
            }
            finally
            {
                await app.StopAsync(ct);
            }
        }
        finally
        {
            try
            {
                Directory.Delete(tempDir, recursive: true);
            }
            catch
            {
            }
        }
    }

    /// <summary>平板 App 不带 Cookie，只靠 <c>X-LocalDm-Device</c> 请求头发言（ADR 0012 决定 4 修订）。</summary>
    [Fact]
    public async Task App_device_header_can_say_after_claiming_and_gets_the_contract_fields()
    {
        var tempDir = Path.Combine(Path.GetTempPath(), "localdm-say-app-test-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(tempDir);

        try
        {
            await using var app = TabletWebHost.Create(
                new MinimalTabletContent(),
                new EmptyPublicFeedSource(),
                ["--urls", TabletTestEndpoint.ListenUrl],
                tempDir,
                new FakeSpeech(),
                new ManualTime(DateTimeOffset.UtcNow));
            var ct = TestContext.Current.CancellationToken;
            var freePort = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                using var handler = new HttpClientHandler { UseCookies = false };
                using var client = new HttpClient(handler) { BaseAddress = new Uri($"http://127.0.0.1:{freePort}") };
                client.DefaultRequestHeaders.Add("X-LocalDm-Device", "device0123456789abcdef");

                var unclaimed = await client.PostAsJsonAsync("/tablet/say", new { text = "你好" }, ct);
                Assert.Equal(HttpStatusCode.Forbidden, unclaimed.StatusCode);
                Assert.Equal("NO_ROLE", (await unclaimed.Content.ReadFromJsonAsync<System.Text.Json.Nodes.JsonObject>(cancellationToken: ct))?["code"]?.ToString());

                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);
                var said = await client.PostAsJsonAsync("/tablet/say", new { text = "你好" }, ct);
                Assert.Equal(HttpStatusCode.Accepted, said.StatusCode);
                var json = await said.Content.ReadFromJsonAsync<System.Text.Json.Nodes.JsonObject>(cancellationToken: ct);
                // 平板 App 读这三个字段
                Assert.Equal(true, json?["ok"]?.GetValue<bool>());
                Assert.Equal("ACCEPTED", json?["code"]?.ToString());
                Assert.Equal("已发送", json?["message"]?.ToString());

                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/say/stop", null, ct)).StatusCode);
            }
            finally
            {
                await app.StopAsync(ct);
            }
        }
        finally
        {
            try
            {
                Directory.Delete(tempDir, recursive: true);
            }
            catch
            {
            }
        }
    }

    [Fact]
    public async Task Spike_speech_accepts_once_then_is_busy_until_the_deadline()
    {
        var time = new ManualTime(DateTimeOffset.UtcNow);
        var speech = new SpikeTabletSpeech(time);

        var first = await speech.SubmitAsync("角色甲", "第一句");
        Assert.Equal(TabletSpeechOutcome.Accepted, first.Outcome);

        var second = await speech.SubmitAsync("角色甲", "第二句");
        Assert.Equal(TabletSpeechOutcome.Busy, second.Outcome);

        time.Advance(TimeSpan.FromSeconds(3));
        var third = await speech.SubmitAsync("角色甲", "第三句");
        Assert.Equal(TabletSpeechOutcome.Accepted, third.Outcome);
    }

    [Fact]
    public async Task RequestHint_enforces_too_fast_wording_and_rolls_back_quota_on_rejection_or_exception()
    {
        var content = new MinimalTabletContent();
        var state = new TabletSpikeState(content);
        state.TryClaim("session-1", "role-1");

        var speech = new FakeSpeech();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        var service = new TabletSpeechService(state, speech, time);

        // 1. 被宿主拒绝时回滚防连点配额，随后立即重试应成功
        speech.HintOutcome = TabletSpeechOutcome.Busy;
        var busy = await service.RequestHintAsync("session-1");
        Assert.Equal(TabletSayCode.Busy, busy.Code);
        Assert.Equal(409, busy.HttpStatus);
        Assert.Equal("BUSY", busy.CodeText);
        Assert.Equal("主持正在回应", busy.Message);

        // 2. 内部抛异常时也回滚防连点配额
        speech.HintException = new InvalidOperationException("boom");
        await Assert.ThrowsAsync<InvalidOperationException>(() => service.RequestHintAsync("session-1"));
        speech.HintException = null;

        // 3. 未被上述失败消耗配额，立即请求应成功并返回提示文案
        speech.HintOutcome = TabletSpeechOutcome.Accepted;
        var accepted = await service.RequestHintAsync("session-1");
        Assert.Equal(TabletSayCode.Accepted, accepted.Code);
        Assert.Equal(202, accepted.HttpStatus);
        Assert.Equal("ACCEPTED", accepted.CodeText);
        Assert.Equal("已请求提示", accepted.Message);

        // 4. 间隔不足时返回 RequestHint 专属 TooFast 中文提示
        time.Advance(TimeSpan.FromSeconds(1.5));
        var tooFast = await service.RequestHintAsync("session-1");
        Assert.Equal(TabletSayCode.TooFast, tooFast.Code);
        Assert.Equal(429, tooFast.HttpStatus);
        Assert.Equal("TOO_FAST", tooFast.CodeText);
        Assert.Equal("操作太快了，请稍等一下。", tooFast.Message);

        // 5. 超出间隔后，非预期结果应映射为 NotReady (409) 且不消耗配额
        time.Advance(TimeSpan.FromSeconds(1));
        speech.HintOutcome = TabletSpeechOutcome.NotReplayable;
        var unexpected = await service.RequestHintAsync("session-1");
        Assert.Equal(TabletSayCode.NotReady, unexpected.Code);
        Assert.Equal(409, unexpected.HttpStatus);
        Assert.Equal("NOT_READY", unexpected.CodeText);
        Assert.Equal("电脑还没有开始本局。", unexpected.Message);

        speech.HintOutcome = TabletSpeechOutcome.Accepted;
        var retry = await service.RequestHintAsync("session-1");
        Assert.Equal(TabletSayCode.Accepted, retry.Code);
    }

    [Fact]
    public void Stop_validates_session_key_and_claimed_role()
    {
        var content = new MinimalTabletContent();
        var state = new TabletSpikeState(content);
        var speech = new FakeSpeech();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        var service = new TabletSpeechService(state, speech, time);

        Assert.False(service.Stop(null, out var nullFailure));
        Assert.Equal(TabletSayCode.NoSessionKey, nullFailure);

        Assert.False(service.Stop("", out var emptyFailure));
        Assert.Equal(TabletSayCode.NoSessionKey, emptyFailure);

        Assert.False(service.Stop("session-1", out var unclaimedFailure));
        Assert.Equal(TabletSayCode.NoRole, unclaimedFailure);
        Assert.Equal(0, speech.StopCalls);

        state.TryClaim("session-1", "role-1");
        Assert.True(service.Stop("session-1", out var accepted));
        Assert.Equal(TabletSayCode.Accepted, accepted);
        Assert.Equal(1, speech.StopCalls);
    }

    [Fact]
    public async Task Stale_identity_with_missing_role_returns_NoRole_for_Replay_and_StaleSession_for_Say_and_Hint()
    {
        var content = new MinimalTabletContent();
        var state = new TabletSpikeState(content);
        state.TryClaim("session-1", "role-1");

        var speech = new FakeSpeech();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        var service = new TabletSpeechService(state, speech, time);

        var staleMissingRole = new TabletTaskIdentity(
            SessionId: "old-session",
            Generation: -1,
            RoleId: "missing-role",
            ClaimEpoch: -1,
            TransitionEpoch: -1,
            InstanceId: "old-instance");

        var sayResult = await service.SayAsync("session-1", "你好", capturedIdentity: staleMissingRole);
        Assert.Equal(TabletSayCode.StaleSession, sayResult.Code);
        Assert.Equal(409, sayResult.HttpStatus);
        Assert.Equal("STALE_SESSION", sayResult.CodeText);

        var hintResult = await service.RequestHintAsync("session-1", capturedIdentity: staleMissingRole);
        Assert.Equal(TabletSayCode.StaleSession, hintResult.Code);
        Assert.Equal(409, hintResult.HttpStatus);
        Assert.Equal("STALE_SESSION", hintResult.CodeText);

        var replayResult = await service.ReplayAsync(
            "session-1",
            requestSessionId: null,
            requestGeneration: null,
            requestRoleId: null,
            messageId: "msg-1",
            capturedIdentity: staleMissingRole,
            TestContext.Current.CancellationToken);
        Assert.Equal(TabletSayCode.NoRole, replayResult.Code);
        Assert.Equal(403, replayResult.HttpStatus);
        Assert.Equal("NO_ROLE", replayResult.CodeText);
        Assert.Equal("请先认领角色", replayResult.Message);
    }

}
