using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

public sealed class TabletActionsAndVoteTests
{
    private sealed class FakeTabletContent : ITabletContent
    {
        public string StoryTitle => "测试剧本";
        public IReadOnlyList<TabletRole> Roles { get; } =
        [
            new("r1", "角色一"),
            new("r2", "角色二"),
            new("r3", "角色三"),
        ];
        public IReadOnlyList<TabletCatalogItem> Cards => [];
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = new Dictionary<string, RoleBookText>
        {
            ["r1"] = new() { RoleId = "r1", Chapters = [] },
            ["r2"] = new() { RoleId = "r2", Chapters = [] },
            ["r3"] = new() { RoleId = "r3", Chapters = [] },
        };
        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        {
            bytes = []; contentType = "application/octet-stream"; failure = TabletQueryFailure.NotFound; return false;
        }
        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        {
            bytes = []; contentType = "application/octet-stream"; return false;
        }
    }

    private sealed class RecordingSpeech : ITabletSpeech
    {
        public List<(string Role, string Text)> Calls { get; } = [];
        public bool IsBusy => false;
        public bool IsSpeaking => false;

        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text)
        {
            Calls.Add((roleName, text));
            return Task.FromResult(new TabletSpeechAck(TabletSpeechOutcome.Accepted, Task.CompletedTask));
        }

        public bool StopSpeaking() => false;
    }

    private sealed class RecordingFlow : ITabletFlow
    {
        public List<(TabletUiControlKind Kind, TabletActionContext Context, string Actor)> FlowCalls { get; } = [];
        public List<(IReadOnlyDictionary<string, int> Counts, TabletActionContext Context)> VoteCalls { get; } = [];

        public Task<TabletFlowActionResult> ExecuteAsync(
            TabletUiControlKind kind,
            TabletActionContext context,
            string actorLabel,
            CancellationToken cancellationToken)
        {
            FlowCalls.Add((kind, context, actorLabel));
            return Task.FromResult(new TabletFlowActionResult(true, "COMMITTED", "已执行", 200));
        }

        public Task<TabletFlowActionResult> SubmitVoteAsync(
            IReadOnlyDictionary<string, int> counts,
            TabletActionContext context,
            string actorLabel,
            CancellationToken cancellationToken)
        {
            VoteCalls.Add((counts, context));
            return Task.FromResult(new TabletFlowActionResult(true, "COMMITTED", "投票已汇总", 200));
        }
    }

    private sealed class FakeUiSource(TabletUiProjection projection) : ITabletUiSource
    {
        public Task<TabletUiProjection?> ReadAsync(long after, bool hostBusy, bool hostSpeaking, CancellationToken cancellationToken) =>
            Task.FromResult<TabletUiProjection?>(projection with { HostBusy = hostBusy, HostSpeaking = hostSpeaking });
    }

    [Fact]
    public async Task Admin_toggle_allows_all_speaker_and_forged_non_admin_is_rejected_403()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-act-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var content = new FakeTabletContent();
            var roles = content.Roles;
            var speech = new RecordingSpeech();
            var port = FreePort();
            var app = TabletWebHost.Create(content, new EmptyPublicFeedSource(), ["--urls", $"http://127.0.0.1:{port}"], root, speech);
            await app.StartAsync(ct);
            try
            {
                var state = app.Services.GetRequiredService<TabletSpikeState>();
                using var adminClient = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                adminClient.DefaultRequestHeaders.Add("X-LocalDm-Device", "admin-device-1234567890");
                using var normalClient = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                normalClient.DefaultRequestHeaders.Add("X-LocalDm-Device", "normal-device-1234567890");

                Assert.Equal(HttpStatusCode.OK, (await adminClient.PostAsync($"/tablet/claim?roleId={Uri.EscapeDataString(roles[0].RoleId)}", null, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await normalClient.PostAsync($"/tablet/claim?roleId={Uri.EscapeDataString(roles[1].RoleId)}", null, ct)).StatusCode);

                // 未授权前两者均不能使用 speakerMode=all
                var forgedBefore = await adminClient.PostAsJsonAsync("/tablet/say", new { text = "大家好", speakerMode = "all" }, ct);
                Assert.Equal(HttpStatusCode.Forbidden, forgedBefore.StatusCode);

                // 桌面端授予角色 0 管理员权限
                Assert.True(state.SetRoleAdmin(roles[0].RoleId, true));
                var okAll = await adminClient.PostAsJsonAsync("/tablet/say", new { text = "请推进下一环节", speakerMode = "all" }, ct);
                Assert.Equal(HttpStatusCode.Accepted, okAll.StatusCode);
                Assert.Contains(speech.Calls, c => c.Role == TabletSpeechIdentity.All && c.Text == "请推进下一环节");

                // 非管理员伪造 speakerMode=all 仍被 403 拒绝
                var forgedNormal = await normalClient.PostAsJsonAsync("/tablet/say", new { text = "冒充全体", speakerMode = "all" }, ct);
                Assert.Equal(HttpStatusCode.Forbidden, forgedNormal.StatusCode);
            }
            finally
            {
                await app.StopAsync(ct);
                await app.DisposeAsync();
            }
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Admin_switching_to_another_role_loses_admin()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-act-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var content = new FakeTabletContent();
            var roles = content.Roles;
            var port = FreePort();
            var app = TabletWebHost.Create(content, new EmptyPublicFeedSource(), ["--urls", $"http://127.0.0.1:{port}"], root, new RecordingSpeech());
            await app.StartAsync(ct);
            try
            {
                var state = app.Services.GetRequiredService<TabletSpikeState>();
                using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                client.DefaultRequestHeaders.Add("X-LocalDm-Device", "admin-device-1234567890");

                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync($"/tablet/claim?roleId={Uri.EscapeDataString(roles[0].RoleId)}", null, ct)).StatusCode);
                Assert.True(state.SetRoleAdmin(roles[0].RoleId, true));
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync($"/tablet/claim?roleId={Uri.EscapeDataString(roles[1].RoleId)}", null, ct)).StatusCode);

                Assert.Empty(state.AdminRoles);
                var forged = await client.PostAsJsonAsync("/tablet/say", new { text = "冒充全体", speakerMode = "all" }, ct);
                Assert.Equal(HttpStatusCode.Forbidden, forged.StatusCode);
            }
            finally
            {
                await app.StopAsync(ct);
                await app.DisposeAsync();
            }
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Flow_and_independent_vote_collect_one_ballot_per_role_and_auto_submit_when_all_voted()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-vote-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var content = new FakeTabletContent();
            var roles = content.Roles;
            var flow = new RecordingFlow();
            var projection = new TabletUiProjection
            {
                SessionId = "s-vote",
                Title = "测试剧本",
                State = "Playing",
                Revision = 4,
                PhaseId = "vote",
                PhaseTitle = "投票",
                PhaseIndex = 4,
                PhaseCount = 5,
                Phases = [],
                Controls =
                [
                    new TabletUiControl { Kind = TabletUiControlKind.SubmitVote, Label = "投票", Visible = true, Enabled = true },
                    new TabletUiControl { Kind = TabletUiControlKind.RevertPhase, Label = "退回上一环", Visible = true, Enabled = true },
                ],
                ControlsNote = "可在平板或电脑上操作",
                PendingMaterialCount = 0,
                ReleasedMaterialCount = 0,
                PreviousPhaseTitle = "讨论",
                Messages = [],
                NextSequence = 0,
                HostBusy = false,
                HostSpeaking = false,
            };

            var port = FreePort();
            var app = TabletWebHost.Create(
                content,
                new EmptyPublicFeedSource(),
                ["--urls", $"http://127.0.0.1:{port}"],
                root,
                ui: new FakeUiSource(projection),
                flow: flow);
            await app.StartAsync(ct);
            try
            {
                var clients = new List<HttpClient>();
                for (var i = 0; i < roles.Count; i++)
                {
                    var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                    client.DefaultRequestHeaders.Add("X-LocalDm-Device", $"vote-device-{i:D10}");
                    Assert.Equal(HttpStatusCode.OK, (await client.PostAsync($"/tablet/claim?roleId={Uri.EscapeDataString(roles[i].RoleId)}", null, ct)).StatusCode);
                    clients.Add(client);
                }

                // 任意已认领角色可执行流程操作（需携带权威上下文）；过期上下文被 409 拒绝
                var staleResp = await clients[0].PostAsJsonAsync("/tablet/flow", new
                {
                    kind = TabletUiControlKind.RevertPhase,
                    operationId = "op-rev-stale",
                    sessionId = "s-vote",
                    contentGeneration = 0,
                    phaseId = "vote",
                    expectedRevision = 999,
                }, ct);
                Assert.Equal(HttpStatusCode.Conflict, staleResp.StatusCode);

                var revertResp = await clients[0].PostAsJsonAsync("/tablet/flow", new
                {
                    kind = TabletUiControlKind.RevertPhase,
                    operationId = "op-rev-1",
                    sessionId = "s-vote",
                    contentGeneration = 0,
                    phaseId = "vote",
                    expectedRevision = 4,
                }, ct);
                Assert.Equal(HttpStatusCode.OK, revertResp.StatusCode);
                Assert.Single(flow.FlowCalls);
                Assert.Equal(TabletUiControlKind.RevertPhase, flow.FlowCalls[0].Kind);

                // 投第 1 票与幂等重试：不应提前汇总提交，也不得泄露阶段性得票分布；新 operationId 重复改票必须 409 拒绝
                var target = roles[0].RoleId;
                object VoteBody(string t, string op) => new
                {
                    targetRoleId = t,
                    operationId = op,
                    sessionId = "s-vote",
                    contentGeneration = 0,
                    phaseId = "vote",
                    expectedRevision = 4,
                };
                var firstVote = await clients[0].PostAsJsonAsync("/tablet/vote", VoteBody(target, "op-v1"), ct);
                Assert.Equal(HttpStatusCode.OK, firstVote.StatusCode);
                var dupVote = await clients[0].PostAsJsonAsync("/tablet/vote", VoteBody(target, "op-v1"), ct);
                Assert.Equal(HttpStatusCode.OK, dupVote.StatusCode);
                var revote = await clients[0].PostAsJsonAsync("/tablet/vote", VoteBody(roles[1].RoleId, "op-v1-overwrite"), ct);
                Assert.Equal(HttpStatusCode.Conflict, revote.StatusCode);
                Assert.Empty(flow.VoteCalls);

                using var midUi = JsonDocument.Parse(await clients[1].GetStringAsync("/tablet/ui", ct));
                var progress = midUi.RootElement.GetProperty("voteProgress");
                Assert.Equal(1, progress.GetProperty("submittedCount").GetInt32());
                Assert.Equal(roles.Count, progress.GetProperty("requiredCount").GetInt32());

                // 其余角色陆续投票，最后一人投完自动触发 SubmitVoteAsync
                for (var i = 1; i < clients.Count; i++)
                {
                    var resp = await clients[i].PostAsJsonAsync("/tablet/vote", VoteBody(target, $"op-v-{i}"), ct);
                    Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
                }

                Assert.Single(flow.VoteCalls);
                Assert.Equal(roles.Count, flow.VoteCalls[0].Counts[target]);

                foreach (var c in clients)
                {
                    c.Dispose();
                }
            }
            finally
            {
                await app.StopAsync(ct);
                await app.DisposeAsync();
            }
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Operation_id_reused_by_other_voter_and_concurrent_final_ballot_enforce_strict_idempotency()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-vote-idem-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var content = new FakeTabletContent();
            var roles = content.Roles;
            var flow = new RecordingFlow();
            var projection = new TabletUiProjection
            {
                SessionId = "s-vote-idem",
                Title = "测试剧本",
                State = "Playing",
                Revision = 4,
                PhaseId = "vote",
                PhaseTitle = "投票",
                PhaseIndex = 4,
                PhaseCount = 5,
                Phases = [],
                Controls =
                [
                    new TabletUiControl { Kind = TabletUiControlKind.SubmitVote, Label = "投票", Visible = true, Enabled = true },
                ],
                ControlsNote = "可在平板或电脑上操作",
                PendingMaterialCount = 0,
                ReleasedMaterialCount = 0,
                Messages = [],
                NextSequence = 0,
                HostBusy = false,
                HostSpeaking = false,
            };

            var port = FreePort();
            var app = TabletWebHost.Create(content, new EmptyPublicFeedSource(), ["--urls", $"http://127.0.0.1:{port}"], root, ui: new FakeUiSource(projection), flow: flow);
            await app.StartAsync(ct);
            try
            {
                var clients = new List<HttpClient>();
                for (var i = 0; i < roles.Count; i++)
                {
                    var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                    client.DefaultRequestHeaders.Add("X-LocalDm-Device", $"idem-device-{i:D10}");
                    Assert.Equal(HttpStatusCode.OK, (await client.PostAsync($"/tablet/claim?roleId={Uri.EscapeDataString(roles[i].RoleId)}", null, ct)).StatusCode);
                    clients.Add(client);
                }

                object VoteBody(string t, string op) => new
                {
                    targetRoleId = t,
                    operationId = op,
                    sessionId = "s-vote-idem",
                    contentGeneration = 0,
                    phaseId = "vote",
                    expectedRevision = 4,
                };
                // 角色 0 用 op-shared 投给 roles[0]
                Assert.Equal(HttpStatusCode.OK, (await clients[0].PostAsJsonAsync("/tablet/vote", VoteBody(roles[0].RoleId, "op-shared"), ct)).StatusCode);
                // 角色 1 复用相同 operationId 必须 409
                Assert.Equal(HttpStatusCode.Conflict, (await clients[1].PostAsJsonAsync("/tablet/vote", VoteBody(roles[0].RoleId, "op-shared"), ct)).StatusCode);
                // 角色 0 用同一个 operationId 换成另一个 target 必须 409
                Assert.Equal(HttpStatusCode.Conflict, (await clients[0].PostAsJsonAsync("/tablet/vote", VoteBody(roles[1].RoleId, "op-shared"), ct)).StatusCode);
                // 角色 0 被拒绝的改票 op-rejected 重试仍必须保持 409
                Assert.Equal(HttpStatusCode.Conflict, (await clients[0].PostAsJsonAsync("/tablet/vote", VoteBody(roles[1].RoleId, "op-rejected"), ct)).StatusCode);
                Assert.Equal(HttpStatusCode.Conflict, (await clients[0].PostAsJsonAsync("/tablet/vote", VoteBody(roles[1].RoleId, "op-rejected"), ct)).StatusCode);

                // 其余角色投完，最后一人同 op-final 重试两次：汇总只允许提交一次
                Assert.Equal(HttpStatusCode.OK, (await clients[1].PostAsJsonAsync("/tablet/vote", VoteBody(roles[0].RoleId, "op-r1"), ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await clients[2].PostAsJsonAsync("/tablet/vote", VoteBody(roles[0].RoleId, "op-final"), ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await clients[2].PostAsJsonAsync("/tablet/vote", VoteBody(roles[0].RoleId, "op-final"), ct)).StatusCode);

                Assert.Single(flow.VoteCalls);

                foreach (var c in clients)
                {
                    c.Dispose();
                }
            }
            finally
            {
                await app.StopAsync(ct);
                await app.DisposeAsync();
            }
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Pause_and_resume_during_vote_preserves_existing_ballots()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-vote-pause-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var basePkg = SyntheticPackage.Create();
            var votePhase = basePkg.Phases.First(p => p.IsVotePhase);
            var revealPhase = basePkg.Phases.First(p => p.IsRevealPhase);
            var pkg = basePkg with { Phases = [votePhase, revealPhase] };
            var session = new Session
            {
                SessionId = "s-vote-pause",
                PackageId = pkg.PackageId,
                PackageVersion = pkg.Version,
                ManifestHash = pkg.ManifestHash,
                State = SessionState.Prepared,
                CurrentPhaseId = null,
                Revision = 0,
                ReleasedMaterialIds = [],
            };
            session = GameEngine.Apply(session, pkg, new GameCommand
            {
                SessionId = session.SessionId,
                OperationId = "op-start",
                Type = GameCommandType.Start,
                ExpectedRevision = 0,
            });

            var content = new FakeTabletContent();
            var roles = content.Roles;
            var flow = new RecordingFlow();
            var feed = new PublicFeedSnapshot { SessionId = session.SessionId, Messages = [], NextSequence = 0 };
            TabletUiProjection BuildProj() => TabletUiProjector.Project(pkg, session, feed, false, false);
            var dynamicUi = new DynamicUiSource(() => BuildProj());

            var port = FreePort();
            var app = TabletWebHost.Create(content, new EmptyPublicFeedSource(), ["--urls", $"http://127.0.0.1:{port}"], root, ui: dynamicUi, flow: flow);
            await app.StartAsync(ct);
            try
            {
                using var client0 = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                client0.DefaultRequestHeaders.Add("X-LocalDm-Device", "pause-device-0001");
                Assert.Equal(HttpStatusCode.OK, (await client0.PostAsync($"/tablet/claim?roleId={Uri.EscapeDataString(roles[0].RoleId)}", null, ct)).StatusCode);

                var uiBefore = await client0.GetFromJsonAsync<JsonDocument>("/tablet/ui", ct);
                var roundBefore = uiBefore!.RootElement.GetProperty("voteRoundId").GetString();

                var voteResp = await client0.PostAsJsonAsync("/tablet/vote", new
                {
                    targetRoleId = roles[1].RoleId,
                    operationId = "op-before-pause",
                    sessionId = session.SessionId,
                    contentGeneration = 0,
                    phaseId = votePhase.PhaseId,
                    expectedRevision = session.Revision,
                    voteRoundId = roundBefore,
                }, ct);
                Assert.Equal(HttpStatusCode.OK, voteResp.StatusCode);

                // 暂停再恢复：Revision 增加了 2，但仍在同一轮投票中
                session = GameEngine.Apply(session, pkg, new GameCommand { SessionId = session.SessionId, OperationId = "op-pause", Type = GameCommandType.Pause, ExpectedRevision = session.Revision });
                session = GameEngine.Apply(session, pkg, new GameCommand { SessionId = session.SessionId, OperationId = "op-resume", Type = GameCommandType.Resume, ExpectedRevision = session.Revision });

                var uiAfter = await client0.GetFromJsonAsync<JsonDocument>("/tablet/ui", ct);
                var roundAfter = uiAfter!.RootElement.GetProperty("voteRoundId").GetString();
                var progressAfter = uiAfter.RootElement.GetProperty("voteProgress");

                Assert.Equal(roundBefore, roundAfter);
                Assert.Equal(1, progressAfter.GetProperty("submittedCount").GetInt32());
            }
            finally
            {
                await app.StopAsync(ct);
                await app.DisposeAsync();
            }
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    private sealed class DynamicUiSource(Func<TabletUiProjection> factory) : ITabletUiSource
    {
        public Task<TabletUiProjection?> ReadAsync(long after, bool hostBusy, bool hostSpeaking, CancellationToken cancellationToken) =>
            Task.FromResult<TabletUiProjection?>(factory() with { HostBusy = hostBusy, HostSpeaking = hostSpeaking });
    }

    private static int FreePort()
    {
        using var listener = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, 0);
        listener.Start();
        var port = ((System.Net.IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();
        return port;
    }
}
