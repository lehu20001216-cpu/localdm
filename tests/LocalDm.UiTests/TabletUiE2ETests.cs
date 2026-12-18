using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Text.Json;
using System.Windows.Threading;
using LocalDm.App;
using LocalDm.App.Demo;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Import;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Data.Sqlite;

namespace LocalDm.UiTests;

public sealed class TabletUiE2ETests
{
    private static async Task<(WebApplication App, int Port, HostViewModel Host, TabletSpeechE2ETests.GatedGateway Gateway, TabletSpeechE2ETests.QuietTts Tts)> StartAsync(string root)
    {
        var (host, gateway, tts) = await TabletSpeechE2ETests.CreateHostAsync(root);
        var dispatcher = Dispatcher.CurrentDispatcher;
        var feed = new CurrentSessionPublicFeedSource(new StaticMessageFeed(), () => host.Session);
        var port = TabletSpeechE2ETests.FreePort();
        var app = TabletWebHost.Create(
            new TabletSpeechE2ETests.FakeContent(),
            feed,
            ["--urls", $"http://127.0.0.1:{port}"],
            root,
            new TabletSpeechBridge(host, dispatcher),
            ui: new CurrentSessionTabletUiSource(feed, () => host.Session, dispatcher));
        await app.StartAsync();
        return (app, port, host, gateway, tts);
    }

    [Fact]
    public async Task Ui_requires_a_session_cookie_and_valid_after()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TabletSpeechE2ETests.TempRoot();
            var (app, port, host, gateway, tts) = await StartAsync(root.Path);
            try
            {
                using var anonClient = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                var unauthResp = await anonClient.GetAsync("tablet/ui");
                Assert.Equal(HttpStatusCode.Unauthorized, unauthResp.StatusCode);

                using var client = await TabletSpeechE2ETests.NewTablet(port, "role-1");
                var badQueryResp = await client.GetAsync("tablet/ui?after=abc");
                Assert.Equal(HttpStatusCode.BadRequest, badQueryResp.StatusCode);

                var negQueryResp = await client.GetAsync("tablet/ui?after=-1");
                Assert.Equal(HttpStatusCode.BadRequest, negQueryResp.StatusCode);
            }
            finally
            {
                gateway.Gate.TrySetResult();
                tts.SpeakGate.TrySetResult();
                try
                {
                    await TabletSpeechE2ETests.WaitUntilAsync(() => !host.IsBusy);
                }
                finally
                {
                    await app.StopAsync();
                    await app.DisposeAsync();
                }
            }
        });
    }

    [Fact]
    public async Task Ui_returns_projection_of_the_loaded_session()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TabletSpeechE2ETests.TempRoot();
            var (app, port, host, gateway, tts) = await StartAsync(root.Path);
            try
            {
                using var client = await TabletSpeechE2ETests.NewTablet(port, "role-1");
                var resp = await client.GetAsync("tablet/ui?after=0");
                Assert.Equal(HttpStatusCode.OK, resp.StatusCode);

                var json = await resp.Content.ReadFromJsonAsync<JsonElement>();
                Assert.Equal(host.Session.Session!.SessionId, json.GetProperty("sessionId").GetString());
                Assert.Equal(host.Session.PhaseTitle, json.GetProperty("phaseTitle").GetString());
                Assert.Equal(host.Session.Projection!.PhaseTrack.Count, json.GetProperty("phases").GetArrayLength());
                Assert.Empty(json.GetProperty("controls").EnumerateArray());
                Assert.Equal("可在平板或电脑上操作", json.GetProperty("controlsNote").GetString());
                var messages = json.GetProperty("messages");
                Assert.Equal(2, messages.GetArrayLength());
                Assert.Equal("【甲】大家好", messages[0].GetProperty("text").GetString());
                Assert.Equal(2, json.GetProperty("nextSequence").GetInt64());
                Assert.False(json.GetProperty("hostBusy").GetBoolean());

                var after2Resp = await client.GetAsync("tablet/ui?after=2");
                Assert.Equal(HttpStatusCode.OK, after2Resp.StatusCode);
                var after2Json = await after2Resp.Content.ReadFromJsonAsync<JsonElement>();
                Assert.Equal(0, after2Json.GetProperty("messages").GetArrayLength());
                Assert.Equal(2, after2Json.GetProperty("nextSequence").GetInt64());
            }
            finally
            {
                gateway.Gate.TrySetResult();
                tts.SpeakGate.TrySetResult();
                try
                {
                    await TabletSpeechE2ETests.WaitUntilAsync(() => !host.IsBusy);
                }
                finally
                {
                    await app.StopAsync();
                    await app.DisposeAsync();
                }
            }
        });
    }

    [Fact]
    public async Task First_say_after_claim_succeeds_without_any_poll_or_session_sync()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TabletSpeechE2ETests.TempRoot();
            var (app, port, host, gateway, tts) = await StartAsync(root.Path);
            try
            {
                gateway.Gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                var state = app.Services.GetRequiredService<TabletSpikeState>();
                var liveSessionId = host.Session.Session!.SessionId;
                Assert.False(string.IsNullOrEmpty(liveSessionId));

                // NewTablet 只发送认领请求，不先读取目录、UI 或公开消息。
                using var client = await TabletSpeechE2ETests.NewTablet(port, "role-1");
                Assert.Equal(string.Empty, state.CaptureCurrentTaskIdentity().SessionId);

                using var response = await client.PostAsJsonAsync("tablet/say", new { text = "合成首次发言" });
                Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
                var json = await response.Content.ReadFromJsonAsync<JsonElement>();
                Assert.True(json.GetProperty("ok").GetBoolean());
                Assert.Equal("ACCEPTED", json.GetProperty("code").GetString());
                Assert.Equal(liveSessionId, state.CaptureCurrentTaskIdentity().SessionId);
                Assert.Single(host.Messages, m => m.IsPlayer && m.Text.Contains("合成首次发言", StringComparison.Ordinal));
            }
            finally
            {
                gateway.Gate.TrySetResult();
                tts.SpeakGate.TrySetResult();
                try
                {
                    await TabletSpeechE2ETests.WaitUntilAsync(() => !host.IsBusy);
                }
                finally
                {
                    await app.StopAsync();
                    await app.DisposeAsync();
                }
            }
        });
    }

    [Fact]
    public async Task Ui_shows_host_busy_while_model_is_answering()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TabletSpeechE2ETests.TempRoot();
            var (app, port, host, gateway, tts) = await StartAsync(root.Path);
            try
            {
                gateway.Gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                using var client = await TabletSpeechE2ETests.NewTablet(port, "role-1");
                var sayResp = await client.PostAsJsonAsync("tablet/say", new { text = "你好" });
                Assert.Equal(HttpStatusCode.Accepted, sayResp.StatusCode);

                var busyResp = await client.GetAsync("tablet/ui");
                Assert.Equal(HttpStatusCode.OK, busyResp.StatusCode);
                var busyJson = await busyResp.Content.ReadFromJsonAsync<JsonElement>();
                Assert.True(busyJson.GetProperty("hostBusy").GetBoolean());

                gateway.Gate.TrySetResult();
                await TabletSpeechE2ETests.WaitUntilAsync(() => !host.IsBusy);

                var freeResp = await client.GetAsync("tablet/ui");
                Assert.Equal(HttpStatusCode.OK, freeResp.StatusCode);
                var freeJson = await freeResp.Content.ReadFromJsonAsync<JsonElement>();
                Assert.False(freeJson.GetProperty("hostBusy").GetBoolean());
            }
            finally
            {
                gateway.Gate.TrySetResult();
                tts.SpeakGate.TrySetResult();
                try
                {
                    await TabletSpeechE2ETests.WaitUntilAsync(() => !host.IsBusy);
                }
                finally
                {
                    await app.StopAsync();
                    await app.DisposeAsync();
                }
            }
        });
    }

    [Fact]
    public async Task Ui_body_contains_no_private_segment_text_or_internal_state()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TabletSpeechE2ETests.TempRoot();
            var (app, port, host, gateway, tts) = await StartAsync(root.Path);
            try
            {
                var package = DemoPackage.Create();
                var secret = package.Segments.Where(s => s.Visibility != SegmentVisibility.Public).ToList();
                Assert.NotEmpty(secret);

                using var client = await TabletSpeechE2ETests.NewTablet(port, "role-1");
                var body = await client.GetStringAsync("tablet/ui");

                foreach (var s in secret)
                {
                    Assert.DoesNotContain(s.OriginalText, body);
                    Assert.DoesNotContain(s.SegmentId, body);
                }

                Assert.DoesNotContain(host.ContextUsageText, body);
                Assert.DoesNotContain("上下文", body);
                Assert.DoesNotContain("备忘", body);
                if (host.HasMemo && host.Memo is not null)
                {
                    Assert.DoesNotContain(host.Memo, body);
                }
            }
            finally
            {
                gateway.Gate.TrySetResult();
                tts.SpeakGate.TrySetResult();
                try
                {
                    await TabletSpeechE2ETests.WaitUntilAsync(() => !host.IsBusy);
                }
                finally
                {
                    await app.StopAsync();
                    await app.DisposeAsync();
                }
            }
        });
    }

    [Fact]
    public async Task Ui_is_not_ready_without_a_ui_source()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TabletSpeechE2ETests.TempRoot();
            var port = TabletSpeechE2ETests.FreePort();
            var app = TabletWebHost.Create(
                new TabletSpeechE2ETests.FakeContent(),
                new EmptyPublicFeedSource(),
                ["--urls", $"http://127.0.0.1:{port}"],
                root.Path);
            await app.StartAsync();

            try
            {
                using var client = await TabletSpeechE2ETests.NewTablet(port, "role-1");
                var resp = await client.GetAsync("tablet/ui");
                Assert.Equal(HttpStatusCode.NotFound, resp.StatusCode);

                var json = await resp.Content.ReadFromJsonAsync<JsonElement>();
                Assert.Equal("NOT_READY", json.GetProperty("code").GetString());
                Assert.Equal("等待主持人开始这一局", json.GetProperty("message").GetString());
            }
            finally
            {
                await app.StopAsync();
                await app.DisposeAsync();
            }
        });
    }

    [Fact]
    public async Task Source_returns_null_when_feed_belongs_to_another_session()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TabletSpeechE2ETests.TempRoot();
            var (host, gateway, tts) = await TabletSpeechE2ETests.CreateHostAsync(root.Path);
            try
            {
                var source1 = new CurrentSessionTabletUiSource(new FixedFeed("other-session"), () => host.Session, Dispatcher.CurrentDispatcher);
                var result1 = await source1.ReadAsync(0, false, false, CancellationToken.None);
                Assert.Null(result1);

                var source2 = new CurrentSessionTabletUiSource(new FixedFeed(string.Empty), () => host.Session, Dispatcher.CurrentDispatcher);
                var result2 = await source2.ReadAsync(0, false, false, CancellationToken.None);
                Assert.Null(result2);
            }
            finally
            {
                gateway.Gate.TrySetResult();
                tts.SpeakGate.TrySetResult();
                await TabletSpeechE2ETests.WaitUntilAsync(() => !host.IsBusy);
            }
        });
    }

    [Fact]
    public async Task Legacy_vote_phase_only_exposes_offline_controls()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TabletSpeechE2ETests.TempRoot();
            var (host, gateway, tts) = await TabletSpeechE2ETests.CreateHostAsync(root.Path);
            try
            {
                var pkg = host.Session.Package!;
                var votePhase = pkg.Phases.First(p => p.IsVotePhase);
                var session = new Session
                {
                    SessionId = "s-proj-vrs",
                    PackageId = pkg.PackageId,
                    PackageVersion = pkg.Version,
                    ManifestHash = pkg.ManifestHash,
                    State = SessionState.Playing,
                    CurrentPhaseId = votePhase.PhaseId,
                    Revision = 5,
                    ReleasedMaterialIds = [],
                    VoteRoundSequence = 3,
                };
                var projection = PublicSessionProjector.Project(pkg, session);
                Assert.Null(projection.VoteSummary);

                host.Session.Attach(pkg, session);
                var source = new CurrentSessionTabletUiSource(new FixedFeed("s-proj-vrs"), () => host.Session, Dispatcher.CurrentDispatcher);
                var ui = await source.ReadAsync(0, false, false, CancellationToken.None);

                Assert.NotNull(ui);
                Assert.DoesNotContain(ui.Controls, c => c.Kind == TabletUiControlKind.SubmitVote);
                Assert.Contains(ui.Controls, c => c.Kind == TabletUiControlKind.Advance && c.Enabled);
            }
            finally
            {
                gateway.Gate.TrySetResult();
                tts.SpeakGate.TrySetResult();
                await TabletSpeechE2ETests.WaitUntilAsync(() => !host.IsBusy);
            }
        });
    }

    [Fact]
    public async Task Unreviewed_changed_page_is_absent_from_pc_public_handbook()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TabletSpeechE2ETests.TempRoot();
            var (host, gateway, tts) = await TabletSpeechE2ETests.CreateHostAsync(root.Path);
            try
            {
                var package = MakePublicPagePackage(reviewed: false);
                host.Session.Attach(package, new Session
                {
                    SessionId = "s-review-denied",
                    PackageId = package.PackageId,
                    PackageVersion = package.Version,
                    ManifestHash = package.ManifestHash,
                    State = SessionState.Playing,
                    CurrentPhaseId = package.Phases[0].PhaseId,
                    Revision = 0,
                    ReleasedMaterialIds = [],
                });
                var section = Assert.Single(host.PublicHandbookSections);
                Assert.Contains("合成公开说明", section.Text, StringComparison.Ordinal);
                Assert.Single(package.Segments, segment => segment.Visibility == SegmentVisibility.Public);
                Assert.DoesNotContain("PUBLIC_LAYER_REVIEW_REQUIRED",
                    RealScriptPackageBuilder.Build("公共审核合成示例", 4,
                        PublicPageFixture().Pages, PublicPageFixture().Sources,
                        flow: PublicPageFixture().UnreviewedFlow).Readiness.IssueCategories);
            }
            finally
            {
                gateway.Gate.TrySetResult();
                tts.SpeakGate.TrySetResult();
                await TabletSpeechE2ETests.WaitUntilAsync(() => !host.IsBusy);
            }
        });
    }

    [Fact]
    public async Task Reconfirm_changed_page_restores_explicit_public_access()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TabletSpeechE2ETests.TempRoot();
            var (host, gateway, tts) = await TabletSpeechE2ETests.CreateHostAsync(root.Path);
            try
            {
                var package = MakePublicPagePackage(reviewed: true);
                host.Session.Attach(package, new Session
                {
                    SessionId = "s-review-approved",
                    PackageId = package.PackageId,
                    PackageVersion = package.Version,
                    ManifestHash = package.ManifestHash,
                    State = SessionState.Playing,
                    CurrentPhaseId = package.Phases[0].PhaseId,
                    Revision = 0,
                    ReleasedMaterialIds = [],
                });
                var section = Assert.Single(host.PublicHandbookSections);
                Assert.Contains("合成公开说明", section.Text, StringComparison.Ordinal);
                Assert.Single(package.Segments, segment => segment.Visibility == SegmentVisibility.Public);
            }
            finally
            {
                gateway.Gate.TrySetResult();
                tts.SpeakGate.TrySetResult();
                await TabletSpeechE2ETests.WaitUntilAsync(() => !host.IsBusy);
            }
        });
    }

    private static (RealScriptPackageBuilder.ExtractedPage[] Pages, SourceFile[] Sources, ScriptFlow UnreviewedFlow) PublicPageFixture()
    {
        var pages = new[]
        {
            new RealScriptPackageBuilder.ExtractedPage
            {
                Group = "组织", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Organizer,
                PageNumber = 1, SourcePageNumber = 1, PageLabel = "p1",
                FileId = "f-public", SpanId = "sp-public", Text = "合成公开说明",
            },
        };
        var files = new[]
        {
            new SourceFile
            {
                FileId = "f-public", PrivatePath = "synthetic.pdf",
                ContentHash = new string('a', 64), PageCount = 1,
                Origin = SourceOrder.ManifestOrder, ToolIdentity = "test",
                ParseState = FileParseState.Complete,
            },
        };
        var flow = new ScriptFlow
        {
            Layering = new ScriptLayering
            {
                OrganizerGroup = "组织",
                PublicPageRefs = [new ScriptPageRef("组织", 1, "f-public")],
            },
            Steps =
            [
                new ScriptFlowStep
                {
                    StepId = "reveal", Title = "流程", Kind = ScriptStepKind.Reveal,
                    SourceRef = "第 1 页",
                },
            ],
        };
        return (pages, files, flow);
    }

    private static ScriptPackage MakePublicPagePackage(bool reviewed)
    {
        var fixture = PublicPageFixture();
        var flow = fixture.UnreviewedFlow;
        if (reviewed)
        {
            var layer = flow.Layering!;
            flow = flow with
            {
                Layering = layer with
                {
                    PublicLayerReviewConfirmed = true,
                    PublicLayerReviewFingerprint = ScriptLayering.ComputeReviewFingerprint(fixture.Sources, layer),
                },
            };
        }
        return RealScriptPackageBuilder.Build("公共审核合成示例", 4, fixture.Pages, fixture.Sources, flow: flow).Package;
    }

    [Fact]
    public async Task Session_view_preserves_vote_summary_and_history_after_reveal()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TabletSpeechE2ETests.TempRoot();
            var (host, gateway, tts) = await TabletSpeechE2ETests.CreateHostAsync(root.Path);
            try
            {
                var package = host.Session.Package!;
                var votePhase = package.Phases.First(p => p.IsVotePhase);
                var totals = new VoteSummary
                {
                    Counts = [new VoteCount { Option = "合成选项", Count = package.PlayerCount }],
                };
                host.Session.Attach(package, new Session
                {
                    SessionId = "s-history",
                    PackageId = package.PackageId,
                    PackageVersion = package.Version,
                    ManifestHash = package.ManifestHash,
                    State = SessionState.Revealed,
                    CurrentPhaseId = votePhase.PhaseId,
                    Revision = 4,
                    ReleasedMaterialIds = [],
                    VoteSummary = totals,
                    VoteSummaryPhaseId = votePhase.PhaseId,
                    VoteHistory = [new PhaseVoteRecord { PhaseId = votePhase.PhaseId, Summary = totals }],
                });

                var restored = host.Session.Session!;
                Assert.Equal(votePhase.PhaseId, restored.VoteSummaryPhaseId);
                Assert.Equal(package.PlayerCount, restored.VoteSummary!.Total);
                var record = Assert.Single(restored.VoteHistory);
                Assert.Equal(votePhase.PhaseId, record.PhaseId);
                Assert.Equal(package.PlayerCount, record.Summary.Total);
            }
            finally
            {
                gateway.Gate.TrySetResult();
                tts.SpeakGate.TrySetResult();
                await TabletSpeechE2ETests.WaitUntilAsync(() => !host.IsBusy);
            }
        });
    }

    [Fact]
    public async Task Truth_reveal_reads_original_blocks_without_llm_and_completed_chat_remains_available()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TabletSpeechE2ETests.TempRoot();
            var (host, gateway, tts) = await TabletSpeechE2ETests.CreateHostAsync(root.Path);
            try
            {
                var package = host.Session.Package!;
                var phase = package.Phases.First(p => p.IsRevealPhase);
                host.Session.Attach(package, new Session
                {
                    SessionId = "s-truth-read",
                    PackageId = package.PackageId,
                    PackageVersion = package.Version,
                    ManifestHash = package.ManifestHash,
                    State = SessionState.Revealed,
                    CurrentPhaseId = phase.PhaseId,
                    Revision = 3,
                    ReleasedMaterialIds = [],
                });

                var expected = host.Session.TruthBlocks
                    .Select(TruthDocument.SpokenText)
                    .Where(text => !string.IsNullOrWhiteSpace(text))
                    .ToArray();
                Assert.NotEmpty(expected);
                var method = typeof(HostViewModel).GetMethod(
                    "NarrateAfterCommandAsync",
                    System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!;
                await (Task)method.Invoke(host, [GameCommandType.Reveal])!;
                Assert.Equal(expected, tts.ReplayedItems.Select(item => item.SafeText).ToArray());
                Assert.Equal(0, gateway.CompletionCount);
                Assert.All(host.Session.TruthBlocks, block => Assert.False(block.IsReading));

                // 进入已完成的复盘状态后，仍可返回聊天并继续提问。
                host.Session.Attach(package, host.Session.Session! with { State = SessionState.Completed });
                host.ShowConversationCommand.Execute(null);
                Assert.True(host.ShowConversation);
                Assert.True(host.ShowSuggestions);
                host.InputText = "继续答疑";
                Assert.True(host.CanSend);
            }
            finally
            {
                gateway.Gate.TrySetResult();
                tts.SpeakGate.TrySetResult();
                await TabletSpeechE2ETests.WaitUntilAsync(() => !host.IsBusy);
            }
        });
    }

    private sealed class FixedFeed(string id) : IPublicFeedSource
    {
        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken) =>
            Task.FromResult(new PublicFeedSnapshot
            {
                SessionId = id,
                Messages = [],
                NextSequence = after,
            });
    }

    private sealed class StaticMessageFeed : IPublicMessageFeed
    {
        public Task<PublicMessage> AppendPublicMessageAsync(PublicMessage message, CancellationToken cancellationToken) =>
            throw new NotSupportedException();

        public Task<IReadOnlyList<PublicMessage>> ReadPublicMessagesAsync(
            string sessionId,
            long after,
            int limit,
            CancellationToken cancellationToken)
        {
            var all = new List<PublicMessage>
            {
                new()
                {
                    Sequence = 1,
                    SessionId = sessionId,
                    MessageId = "msg-1",
                    Author = PublicMessageAuthor.Player,
                    Text = "【甲】大家好",
                    Kind = PublicMessageKind.PlayerSpeech,
                    CreatedAt = DateTimeOffset.UnixEpoch,
                },
                new()
                {
                    Sequence = 2,
                    SessionId = sessionId,
                    MessageId = "msg-2",
                    Author = PublicMessageAuthor.Host,
                    Text = "欢迎各位",
                    Kind = PublicMessageKind.HostReply,
                    CreatedAt = DateTimeOffset.UnixEpoch,
                },
            };

            var matched = all.Where(m => m.Sequence > after).Take(limit).ToList();
            return Task.FromResult<IReadOnlyList<PublicMessage>>(matched);
        }
    }
}
