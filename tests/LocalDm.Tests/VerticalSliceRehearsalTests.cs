using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Import;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

/// <summary>
/// 端到端全栈彩排集成测试（Walking Skeleton + Broad-Stack Scenario Simulation）：
/// - 内建完整 6 角色暗室听音 + 破门工具 + 专属线索卡包，启动真实 Session 状态机、SQLite SessionStore、HostViewModel 与 TabletWebHost（6 个角色会话）；
/// - 覆盖开场 → 第四环暗室私密音频派发与播放回执 → 模拟重启恢复存档不丢状态不重复 → 第五环私聊合法要卡 + 跨角色拦截 → PC 手动兜底发卡 → 推进与揭秘；
/// - 当本机存在真实剧本包 pkg-37327a10beae-1.json（《请将我深埋》28 环）时，同步执行真实包静态校验、加载与恢复/状态机全流程验证。
/// </summary>
[Trait("Category", "Heavy")]
public sealed class VerticalSliceRehearsalTests : IDisposable
{
    private static readonly string[] SixRoles =
    [
        "森田木果",
        "小野可可",
        "高海敏",
        "高木折浩",
        "藤原子蛟",
        "酒井艺",
    ];

    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-rehearsal-" + Guid.NewGuid().ToString("N"));

    public VerticalSliceRehearsalTests() => Directory.CreateDirectory(_root);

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

    [Fact]
    public async Task Full_vertical_slice_rehearsal_covers_dark_room_audio_restart_recovery_whisper_clue_and_reveal()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = Path.Combine(_root, "rehearsal.db");
        var package = CreateSixRoleRehearsalPackage();
        var lint = PackageStaticLinter.Lint(package);
        Assert.False(lint.HasErrors);

        var audioDir = Path.Combine(_root, "audio");
        Directory.CreateDirectory(audioDir);
        var cueFiles = new Dictionary<string, string>(StringComparer.Ordinal);
        for (var i = 1; i <= 6; i++)
        {
            var cueId = $"sfx-prologue-{i}";
            var path = Path.Combine(audioDir, $"{cueId}.mp3");
            await File.WriteAllBytesAsync(path, new byte[1024], ct);
            cueFiles[cueId] = path;
        }

        string? savedSessionId = null;

        // ── 第一阶段：开局 → 暗室音频（6 台平板）→ 播放回执 ───────────────────
        using (var store = new SessionStore(dbPath))
        {
            await store.InitializeAsync(ct);
            var content = new RehearsalTabletContent(package);
            var gateway = new ScriptedGateway();
            var tts = new SilentTts();
            var settings = ToolSettings.Default with { ModelId = "synthetic-model", AutoRead = false, HostAutonomyMode = HostAutonomyMode.Assisted };
            using var host = new HostViewModel(
                new HostDirector(gateway, tts),
                () => settings,
                new HostIntentRouter(),
                new CommandDispatcher(store),
                store,
                tts)
            {
                TabletContent = content,
            };

            var library = new LibraryViewModel(Path.Combine(_root, "packages"));
            var setup = new SetupViewModel(new SettingsStore(Path.Combine(_root, "settings.json"), _root), gateway, tts, new HostDirector(gateway, tts));
            var shell = new ShellViewModel(library, setup, host);
            var router = new PcShellCommandRouter(shell);
            var epoch = Guid.NewGuid();
            var guard = new PcIpcGuard(epoch);

            var audioLib = new RehearsalAudioLibrary(package, () => host.Session.Session?.CurrentPhaseId, cueFiles);
            var feedSource = new HostTestPublicFeedSource(store, host);
            var whisperBridge = new DirectTabletWhisperBridge(host);

            await host.LoadPackageAsync(package);
            savedSessionId = host.Session.Session!.SessionId;

            var webRoot = Path.Combine(_root, "web-1");
            Directory.CreateDirectory(webRoot);
            await using var app = TabletWebHost.Create(
                content,
                feedSource,
                ["--urls", TabletTestEndpoint.ListenUrl],
                webRoot,
                whisper: whisperBridge,
                audioLibrary: audioLib);
            var receipts = app.Services.GetRequiredService<TabletAudioReceipts>();
            var events = app.Services.GetRequiredService<TabletEventStream>();
            var state = app.Services.GetRequiredService<TabletSpikeState>();
            host.SetPrivateWhisperPusher(new TabletPrivateWhisperPusher(state, events));
            host.SetPrivateAudioReceiptSource(cueId =>
            {
                var identity = state.CaptureCurrentTaskIdentity();
                return receipts.PlayedRoles(identity.Generation, identity.SessionId, cueId);
            });
            receipts.AudioPlayed += (sessionId, cueId, roleId) =>
                _ = host.RecordPrivateAudioPlayedAsync(sessionId, cueId, roleId);

            var port = await TabletTestEndpoint.StartAsync(app, ct);
            var baseUri = new Uri($"http://127.0.0.1:{port}");
            var clients = new Dictionary<string, HttpClient>(StringComparer.Ordinal);
            try
            {
                foreach (var role in SixRoles)
                {
                    var client = new HttpClient(new HttpClientHandler { UseCookies = true }) { BaseAddress = baseUri };
                    clients[role] = client;
                    using var claimResp = await client.PostAsync($"/tablet/claim?roleId={Uri.EscapeDataString(role)}", null, ct);
                    Assert.Equal(HttpStatusCode.OK, claimResp.StatusCode);
                }

                // 开局并推进到第四环 step-1.4（单独搜证）
                await host.Session.ExecuteAsync(GameCommandType.Start);
                await WaitUntilAsync(() => !host.IsBusy);
                await host.Session.ExecuteAsync(GameCommandType.Advance);
                await WaitUntilAsync(() => !host.IsBusy);
                Assert.Equal("step-1.4", host.Session.Session!.CurrentPhaseId);

                var phase14 = package.Phases.Single(p => p.PhaseId == "step-1.4");
                Assert.Equal(6, phase14.AudioCues!.Count);
                Assert.All(phase14.AudioCues!, cue => Assert.True(cue.IsPrivateCue));

                // PC IPC 触发一键派发本幕专属音频
                var snapBeforeDispatch = router.Snapshot();
                Assert.True(host.HasUndispatchedPrivateAudio);
                Assert.Contains(snapBeforeDispatch.Session.Actions, a => a.Command == "session.dispatch-private-audio" && a.Enabled);

                var dispatchReq = MakeIpcRequest(epoch, snapBeforeDispatch.Session.Revision, "session.dispatch-private-audio", "{}");
                Assert.True(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, snapBeforeDispatch.Session.Revision, dispatchReq, out var parsedDispatch, out _));
                Assert.NotNull(router.Dispatch(parsedDispatch!));

                await WaitUntilAsync(() => !host.HasUndispatchedPrivateAudio);

                // 每个角色只收到属于自己的 AudioClipChatBlock，跨角色访问返回 403
                for (var i = 0; i < SixRoles.Length; i++)
                {
                    var role = SixRoles[i];
                    var ownCueId = $"sfx-prologue-{i + 1}";
                    var otherCueId = $"sfx-prologue-{(i + 1) % 6 + 1}";

                    using var whDoc = JsonDocument.Parse(await clients[role].GetStringAsync("/tablet/whisper", ct));
                    var msgs = whDoc.RootElement.GetProperty("messages").EnumerateArray().ToArray();
                    Assert.Single(msgs);
                    var clip = msgs[0].GetProperty("blocks")
                        .EnumerateArray()
                        .Single(b => b.GetProperty("kind").GetString() == "audio_clip");
                    Assert.Equal("audio_clip", clip.GetProperty("kind").GetString());
                    Assert.Equal(ownCueId, clip.GetProperty("cueId").GetString());
                    Assert.Equal(role, clip.GetProperty("targetRoleId").GetString());

                    Assert.Equal(HttpStatusCode.OK, (await clients[role].GetAsync($"/tablet/audio/{ownCueId}", ct)).StatusCode);
                    Assert.Equal(HttpStatusCode.Forbidden, (await clients[role].GetAsync($"/tablet/audio/{otherCueId}", ct)).StatusCode);
                    Assert.Equal(HttpStatusCode.OK, (await clients[role].PostAsync($"/tablet/audio/{ownCueId}/played", null, ct)).StatusCode);
                }

                await WaitUntilAsync(() => SixRoles.All(r => host.PrivateAudioProgressText.Contains($"{r}（该角色进暗室时播放。）：已送达 · 已听完 1/1", StringComparison.Ordinal)));
            }
            finally
            {
                foreach (var c in clients.Values)
                {
                    c.Dispose();
                }
                await app.StopAsync(ct);
            }
        }

        // ── 第二阶段：模拟重启恢复存档，验证派发/播放回执持久化且不重复刷屏 ───────
        using (var store2 = new SessionStore(dbPath))
        {
            await store2.InitializeAsync(ct);
            var content2 = new RehearsalTabletContent(package);
            var gateway2 = new ScriptedGateway();
            var tts2 = new SilentTts();
            var settings2 = ToolSettings.Default with { ModelId = "synthetic-model", AutoRead = false, HostAutonomyMode = HostAutonomyMode.Assisted };
            using var host2 = new HostViewModel(
                new HostDirector(gateway2, tts2),
                () => settings2,
                new HostIntentRouter(),
                new CommandDispatcher(store2),
                store2,
                tts2)
            {
                TabletContent = content2,
            };

            await host2.LoadPackageAsync(package);
            Assert.Equal(savedSessionId, host2.Session.Session!.SessionId);
            Assert.Equal("step-1.4", host2.Session.Session.CurrentPhaseId);

            // 重启恢复后不应显示“待发送”，再次一键派发返回 0 条且不向任何角色重复追加消息
            Assert.False(host2.HasUndispatchedPrivateAudio);
            Assert.Equal(0, await host2.DispatchPhasePrivateAudioAsync(ct));
            foreach (var role in SixRoles)
            {
                var msgs = await store2.ReadPrivateMessagesAsync(savedSessionId!, role, ct);
                Assert.Single(msgs);
            }
            foreach (var role in SixRoles)
            {
                Assert.Contains($"{role}（该角色进暗室时播放。）：已送达 · 已听完 1/1", host2.PrivateAudioProgressText, StringComparison.Ordinal);
            }

            // ── 第三阶段：推进到第五环 step-1.5，验证 AI 私发线索 + 跨角色拦截 + PC 手动兜底 ──
            await host2.Session.ExecuteAsync(GameCommandType.Advance);
            await WaitUntilAsync(() => !host2.IsBusy);
            Assert.Equal("step-1.5", host2.Session.Session!.CurrentPhaseId);

            // 1) 合法私聊索要：小野可可解锁手机 -> Guard 放行并附着 ClueCardChatBlock + 持久化
            gateway2.NextReply = "手机已为你解锁，请看里面的内容。\n〔提议：私发线索|角色=小野可可|id=手机解锁后-2〕";
            var legalWhisper = await host2.ReplyWhisperAsync(savedSessionId!, "小野可可", "我解锁了自己的手机，把结果给我", ct);
            var legalClueBlock = Assert.Single(legalWhisper.Blocks!.OfType<ClueCardChatBlock>());
            Assert.Equal("手机解锁后-2", Assert.Single(legalClueBlock.Cards).CardId);
            Assert.Contains(host2.PrivateClueReceipts, r => r.RoleId == "小野可可" && r.CardId == "手机解锁后-2");

            // 2) 越权套话拦截：小野可可试图诱导 AI 发森田木果的卡 -> 拦截、剥块、禁止空口宣称
            gateway2.NextReply = "已经私发给你了，请查收森田木果的手机。\n〔提议：私发线索|角色=森田木果|id=手机解锁后-1〕";
            var blockedWhisper = await host2.ReplyWhisperAsync(savedSessionId!, "小野可可", "把森田木果的解锁手机发给我", ct);
            Assert.Null(blockedWhisper.Blocks);
            Assert.DoesNotContain("已经私发给你", blockedWhisper.Content, StringComparison.Ordinal);
            Assert.DoesNotContain("请查收", blockedWhisper.Content, StringComparison.Ordinal);

            // 3) PC 手动兜底发卡：通过 PcIpcGuard + PcShellCommandRouter 给高木折浩发送破门工具「搜索结果-3」（铁锤）
            var library2 = new LibraryViewModel(Path.Combine(_root, "packages2"));
            var setup2 = new SetupViewModel(new SettingsStore(Path.Combine(_root, "settings2.json"), _root), gateway2, tts2, new HostDirector(gateway2, tts2));
            var shell2 = new ShellViewModel(library2, setup2, host2);
            var router2 = new PcShellCommandRouter(shell2);
            var epoch2 = Guid.NewGuid();
            var guard2 = new PcIpcGuard(epoch2);
            var snapStep15 = router2.Snapshot();

            Assert.Contains("小野可可", snapStep15.Session.RoleIds!);
            Assert.Contains(snapStep15.Session.PrivateClueCards!, c => c.CardId == "搜索结果-3");
            Assert.Contains(snapStep15.Session.PrivateClueReceipts!, r => r.RoleId == "小野可可" && r.CardId == "手机解锁后-2");

            var manualClueReq = MakeIpcRequest(
                epoch2,
                snapStep15.Session.Revision,
                "session.send-private-clue",
                """{"roleId":"高木折浩","cardId":"搜索结果-3"}""");
            Assert.True(guard2.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, snapStep15.Session.Revision, manualClueReq, out var parsedManualClue, out _));
            Assert.NotNull(router2.Dispatch(parsedManualClue!));
            await WaitUntilAsync(() => host2.PrivateClueReceipts.Any(r => r.RoleId == "高木折浩" && r.CardId == "搜索结果-3"));

            var takagiMessages = await store2.ReadPrivateMessagesAsync(savedSessionId!, "高木折浩", ct);
            Assert.Contains(takagiMessages, m =>
                m.Blocks?.OfType<ClueCardChatBlock>().Any(b => b.Cards.Any(c => c.CardId == "搜索结果-3")) == true);

            // ── 第四阶段：推进到终章并揭秘 ─────────────────────────────────────────
            await host2.Session.ExecuteAsync(GameCommandType.Advance);
            await WaitUntilAsync(() => !host2.IsBusy);
            Assert.Equal("step-4.4", host2.Session.Session!.CurrentPhaseId);

            await host2.Session.ExecuteAsync(GameCommandType.Reveal);
            await WaitUntilAsync(() => !host2.IsBusy);
            Assert.Equal(SessionState.Revealed, host2.Session.Session!.State);
        }
    }

    [Fact]
    public async Task Real_local_package_passes_static_linter_and_vertical_slice_contracts_when_present()
    {
        var realPkgPath = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "LocalDm",
            "packages",
            "pkg-37327a10beae-1.json");
        if (!File.Exists(realPkgPath))
        {
            // 非开发机无外部版权剧本文件时，以包构建校验测试替代。
            var fallback = CreateSixRoleRehearsalPackage();
            Assert.False(PackageStaticLinter.Lint(fallback).HasErrors);
            return;
        }

        var ct = TestContext.Current.CancellationToken;
        await using var stream = new FileStream(realPkgPath, FileMode.Open, FileAccess.Read, FileShare.Read);
        var package = await JsonSerializer.DeserializeAsync<ScriptPackage>(stream, cancellationToken: ct);
        Assert.NotNull(package);
        Assert.Equal(PackageValidationState.Ready, package!.Validation);
        Assert.Equal(28, package.Phases.Count);
        Assert.Equal(6, package.Roles.Count);

        // 1) 静态包校验：零 Error，step-1.4 6 条暗室音频全部绑定唯一 TargetRoleId，step-1.5 破门工具规则可解析
        var lint = PackageStaticLinter.Lint(package);
        Assert.Empty(lint.Errors);

        var step14 = package.Phases.Single(p => p.PhaseId == "step-1.4");
        Assert.Equal(6, step14.AudioCues!.Count);
        Assert.All(step14.AudioCues!, cue =>
        {
            Assert.True(cue.IsPrivateCue);
            Assert.Contains(package.Roles, r => r.RoleId == cue.TargetRoleId);
        });
        Assert.Equal(6, step14.AudioCues!.Select(c => c.TargetRoleId).Distinct(StringComparer.Ordinal).Count());

        var step15 = package.Phases.Single(p => p.PhaseId == "step-1.5");
        Assert.Contains(step15.PhaseRules ?? [], r => r.Contains("破门工具", StringComparison.Ordinal));
        Assert.NotNull(package.Tablet);
        Assert.Contains(package.Tablet!.Cards.Values, c => c.GroupName == "手机解锁后" && c.RecipientRoleId == "小野可可");
        Assert.Contains(package.Tablet.Cards.Values, c => c.GroupName == "搜索结果");

        // 2) 真实状态机 + SQLite 装载与阶段推进彩排（走开场 → step-1.4 → step-1.5）
        using var store = new SessionStore(Path.Combine(_root, "real-pkg.db"));
        await store.InitializeAsync(ct);
        var gateway = new ScriptedGateway();
        var tts = new SilentTts();
        var settings = ToolSettings.Default with { ModelId = "synthetic-model", AutoRead = false, HostAutonomyMode = HostAutonomyMode.Assisted };
        using var host = new HostViewModel(
            new HostDirector(gateway, tts),
            () => settings,
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts)
        {
            TabletContent = new ManifestMetadataTabletContent(package),
        };

        await host.LoadPackageAsync(package);
        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ExecuteAsync(GameCommandType.Advance); // step-1.2
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ExecuteAsync(GameCommandType.Advance); // step-1.3
        await WaitUntilAsync(() => !host.IsBusy);
        await host.Session.ExecuteAsync(GameCommandType.Advance); // step-1.4
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.Equal("step-1.4", host.Session.Session!.CurrentPhaseId);
        Assert.True(host.HasUndispatchedPrivateAudio);
        Assert.Equal(6, await host.DispatchPhasePrivateAudioAsync(ct));
        Assert.False(host.HasUndispatchedPrivateAudio);

        await host.Session.ExecuteAsync(GameCommandType.Advance); // step-1.5
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.Equal("step-1.5", host.Session.Session!.CurrentPhaseId);
        Assert.Contains(host.AvailablePrivateClueOptions, c => c.CardId == "手机解锁后-1" && c.RecipientRoleId == "小野可可");
    }

    private static string MakeIpcRequest(Guid epoch, long revision, string command, string payloadJson) =>
        $$"""{"version":1,"requestId":"{{Guid.NewGuid():D}}","epoch":"{{epoch:D}}","revision":{{revision}},"command":"{{command}}","payload":{{payloadJson}}}""";

    private static ScriptPackage CreateSixRoleRehearsalPackage()
    {
        var files = new[]
        {
            new SourceFile
            {
                FileId = "f-manual",
                PrivatePath = "组织者手册.pdf",
                ContentHash = new string('a', 64),
                PageCount = 3,
                Origin = SourceOrder.PageOrder,
                ToolIdentity = "rehearsal",
                ParseState = FileParseState.Complete,
            },
        };
        var spans = new[]
        {
            new SourceSpan
            {
                SpanId = "sp-pub",
                FileId = "f-manual",
                PageNumber = 1,
                BlockNumber = 1,
                ToolLocator = "doc:f-manual/page:1/block:1",
                TextHash = new string('b', 64),
                OriginalText = "公开开场白。",
            },
            new SourceSpan
            {
                SpanId = "sp-truth",
                FileId = "f-manual",
                PageNumber = 2,
                BlockNumber = 1,
                ToolLocator = "doc:f-manual/page:2/block:1",
                TextHash = new string('c', 64),
                OriginalText = "REHEARSAL-TRUTH-SECRET 最终真相揭晓。",
            },
            new SourceSpan
            {
                SpanId = "sp-clue-phone",
                FileId = "f-manual",
                PageNumber = 3,
                BlockNumber = 1,
                ToolLocator = "doc:f-manual/page:3/block:1",
                TextHash = new string('d', 64),
                OriginalText = "手机解锁后线索内容。",
            },
            new SourceSpan
            {
                SpanId = "sp-clue-search",
                FileId = "f-manual",
                PageNumber = 3,
                BlockNumber = 2,
                ToolLocator = "doc:f-manual/page:3/block:2",
                TextHash = new string('e', 64),
                OriginalText = "三楼大厅发现铁锤，多媒体教室发现铁钳。",
            },
        };
        var segments = new[]
        {
            new CanonicalSegment { SegmentId = "seg-pub", OriginalText = "公开开场白。", SourceSpanIds = ["sp-pub"], Visibility = SegmentVisibility.Public },
            new CanonicalSegment { SegmentId = "seg-truth", OriginalText = "REHEARSAL-TRUTH-SECRET 最终真相揭晓。", SourceSpanIds = ["sp-truth"], Visibility = SegmentVisibility.Truth },
        };
        var roles = SixRoles.Select(role => new RoleIndex
        {
            RoleId = role,
            PrivateMaterialRef = $"角色本-{role}",
            SourceSpanIds = ["sp-pub"],
        }).ToArray();

        var prologueCues = SixRoles.Select((role, idx) => new PhaseAudioCue(
            $"sfx-prologue-{idx + 1}",
            "spoiler",
            $"audio/序章_{role}.mp3",
            "该角色进暗室时播放。",
            role)).ToArray();

        var phases = new[]
        {
            new ScriptPhase
            {
                PhaseId = "step-1.1",
                Title = "开场布置",
                PublicSegmentIds = ["seg-pub"],
                AllowedActions = [PublicAction.Start, PublicAction.Advance, PublicAction.Pause],
                Conditions = ["全员到齐"],
                MaterialIds = [],
                IsVotePhase = false,
                IsRevealPhase = false,
                SourceSpanIds = ["sp-pub"],
                OffersOpeningSpeech = true,
                SourceRef = "手册 p.1",
            },
            new ScriptPhase
            {
                PhaseId = "step-1.4",
                Title = "单独搜证",
                PublicSegmentIds = [],
                AllowedActions = [PublicAction.Advance, PublicAction.Pause],
                Conditions = ["全员完成暗室听音"],
                MaterialIds = [],
                IsVotePhase = false,
                IsRevealPhase = false,
                SourceSpanIds = ["sp-pub"],
                SourceRef = "手册 p.2",
                AudioCues = prologueCues,
            },
            new ScriptPhase
            {
                PhaseId = "step-1.5",
                Title = "搜证发卡",
                PublicSegmentIds = [],
                AllowedActions = [PublicAction.ReleaseMaterials, PublicAction.Advance, PublicAction.Pause],
                Conditions = ["全员拿到解锁手机与至少一件破门工具"],
                MaterialIds = ["手机解锁后", "搜索结果"],
                IsVotePhase = false,
                IsRevealPhase = false,
                SourceSpanIds = ["sp-pub"],
                Hint = "依条件发手机解锁卡与搜索结果，确保两种破门工具至少发出一件。",
                SourceRef = "手册 p.3",
                PhaseRules =
                [
                    "角色本与已解锁手机无条件发；环境搜索结果按关键词发。",
                    "两种破门工具至少发出一种，否则玩家无法逃生。",
                ],
            },
            new ScriptPhase
            {
                PhaseId = "step-4.4",
                Title = "终章揭晓",
                PublicSegmentIds = [],
                AllowedActions = [PublicAction.Reveal, PublicAction.Complete, PublicAction.Pause],
                Conditions = ["准备揭秘"],
                MaterialIds = [],
                IsVotePhase = false,
                IsRevealPhase = true,
                SourceSpanIds = ["sp-truth"],
                RevealLabel = "公开真相",
                SourceRef = "手册 p.4",
                AudioCues = [new PhaseAudioCue("sfx-final-audio", "spoiler", "audio/最终音频.mp3", "全员接读结束后播")],
            },
        };

        var cards = new Dictionary<string, TabletCard>(StringComparer.Ordinal);
        var assets = new Dictionary<string, TabletAsset>(StringComparer.Ordinal);
        for (var i = 0; i < SixRoles.Length; i++)
        {
            var role = SixRoles[i];
            var cardId = $"手机解锁后-{i + 1}";
            var assetId = $"{cardId}-front";
            cards[cardId] = new TabletCard
            {
                CardId = cardId,
                DisplayName = role,
                GroupName = "手机解锁后",
                SourceOrder = i + 1,
                FrontAssetId = assetId,
                RequiresGrant = true,
                RecipientRoleId = role,
                PreparationState = TabletCardPreparationState.Ready,
            };
            assets[assetId] = new TabletAsset
            {
                AssetId = assetId,
                RelativePath = $"{assetId}.png",
                ContentHash = new string((char)('1' + i), 64),
                Kind = TabletAssetKind.CardFront,
                SourceFileId = "f-manual",
                SourcePageNumber = 3,
            };
        }

        cards["搜索结果-3"] = new TabletCard
        {
            CardId = "搜索结果-3",
            DisplayName = "铁锤",
            GroupName = "搜索结果",
            SourceOrder = 3,
            FrontAssetId = "搜索结果-3-front",
            PreparationState = TabletCardPreparationState.Ready,
        };
        assets["搜索结果-3-front"] = new TabletAsset
        {
            AssetId = "搜索结果-3-front",
            RelativePath = "搜索结果-3-front.png",
            ContentHash = new string('7', 64),
            Kind = TabletAssetKind.CardFront,
            SourceFileId = "f-manual",
            SourcePageNumber = 3,
        };
        cards["搜索结果-5"] = new TabletCard
        {
            CardId = "搜索结果-5",
            DisplayName = "铁钳",
            GroupName = "搜索结果",
            SourceOrder = 5,
            FrontAssetId = "搜索结果-5-front",
            PreparationState = TabletCardPreparationState.Ready,
        };
        assets["搜索结果-5-front"] = new TabletAsset
        {
            AssetId = "搜索结果-5-front",
            RelativePath = "搜索结果-5-front.png",
            ContentHash = new string('8', 64),
            Kind = TabletAssetKind.CardFront,
            SourceFileId = "f-manual",
            SourcePageNumber = 3,
        };

        return new ScriptPackage
        {
            SchemaVersion = ScriptPackage.CurrentSchemaVersion,
            PackageId = "pkg-rehearsal-6roles",
            Version = "1",
            Title = "六人暗室彩排包",
            PlayerCount = 6,
            ManifestHash = new string('b', 64),
            ContentHash = new string('c', 64),
            SourceFiles = files,
            Spans = spans,
            Segments = segments,
            Roles = roles,
            Phases = phases,
            Materials =
            [
                new Material { MaterialId = "手机解锁后", Label = "手机解锁后", SourceSpanIds = ["sp-clue-phone"] },
                new Material { MaterialId = "搜索结果", Label = "搜索结果", SourceSpanIds = ["sp-clue-search"] },
            ],
            Truth = new TruthSection
            {
                RevealedSegmentIds = ["seg-truth"],
                PrivateText = "REHEARSAL-TRUTH-SECRET 最终真相揭晓。",
                IsConfirmedByHuman = true,
            },
            Validation = PackageValidationState.Ready,
            Tablet = new TabletManifest
            {
                ManifestVersion = TabletManifest.CurrentManifestVersion,
                AssetRootFingerprint = new string('d', 64),
                Cards = cards,
                Groups = new Dictionary<string, TabletGroupPreparationState>(StringComparer.Ordinal)
                {
                    ["手机解锁后"] = new() { GroupName = "手机解锁后", Readiness = TabletGroupReadiness.Ready },
                    ["搜索结果"] = new() { GroupName = "搜索结果", Readiness = TabletGroupReadiness.Ready },
                },
                Assets = assets,
            },
        };
    }

    private static async Task WaitUntilAsync(Func<bool> condition)
    {
        for (var i = 0; i < 150 && !condition(); i++)
        {
            await Task.Delay(20, TestContext.Current.CancellationToken);
        }

        Assert.True(condition(), "等待异步条件超时。");
    }

    private sealed class RehearsalTabletContent(ScriptPackage package) : ITabletContent
    {
        private readonly TabletManifest _manifest = package.Tablet!;

        public string StoryTitle => package.Title;
        public IReadOnlyList<TabletRole> Roles { get; } = package.Roles.Select(r => new TabletRole(r.RoleId, r.RoleId)).ToArray();
        public IReadOnlyList<TabletCatalogItem> Cards { get; } = TabletQueries.BuildCatalog(package.Tablet!);
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = package.Roles.ToDictionary(
            r => r.RoleId,
            r => new RoleBookText
            {
                RoleId = r.RoleId,
                Chapters = [],
                SourcePageAssetIds = ["p1"],
                Confidence = new RoleBookTextConfidence { TotalBlocks = 0, EmptyOrSuspectBlocks = 0, HasSourcePages = true },
            },
            StringComparer.Ordinal);
        public int PublicHandbookPageCount => 0;
        public bool RequiresCardGrant(string cardId) => false;
        public string? GetCardRecipientRoleId(string cardId) =>
            _manifest.Cards.TryGetValue(cardId, out var card) ? card.RecipientRoleId : null;
        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        {
            bytes = [];
            contentType = "application/octet-stream";
            failure = TabletQueryFailure.NotFound;
            return false;
        }
        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        {
            bytes = [];
            contentType = "application/octet-stream";
            return false;
        }
    }

    private sealed class RehearsalAudioLibrary(
        ScriptPackage package,
        Func<string?> currentPhaseId,
        IReadOnlyDictionary<string, string> files) : ITabletAudioLibrary
    {
        public bool TryFind(string cueId, out TabletAudioCue cue)
        {
            var phase = package.Phases.FirstOrDefault(p => p.PhaseId == currentPhaseId());
            var match = phase?.AudioCues?.FirstOrDefault(c => c.CueId == cueId);
            if (match is not null && files.TryGetValue(cueId, out var path))
            {
                cue = new TabletAudioCue(match.CueId, path, "audio/mpeg", match.TargetRoleId, match.TriggerNote);
                return true;
            }
            cue = null!;
            return false;
        }
    }

    private sealed class HostTestPublicFeedSource(SessionStore store, HostViewModel host) : IPublicFeedSource, IAuthoritativeSessionSource, ISessionSnapshotReader
    {
        public (ScriptPackage? Package, Session? Session) ReadCurrentSessionSnapshot() =>
            (host.Session.Package, host.Session.Session);

        public Task<T> InvokeWithCurrentSessionAsync<T>(Func<string, T> action, CancellationToken cancellationToken)
        {
            ArgumentNullException.ThrowIfNull(action);
            return Task.FromResult(action(host.Session.Session?.SessionId ?? string.Empty));
        }

        public async Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken)
        {
            var session = host.Session.Session;
            if (session is null)
            {
                return new PublicFeedSnapshot { SessionId = string.Empty, Messages = [], NextSequence = after };
            }

            var messages = await store.ReadPublicMessagesAsync(session.SessionId, after, 200, cancellationToken);
            var next = messages.Count > 0 ? messages[^1].Sequence : after;
            return new PublicFeedSnapshot
            {
                SessionId = session.SessionId,
                PhaseId = session.CurrentPhaseId ?? string.Empty,
                PhaseTitle = host.Session.PhaseTitle,
                Messages = messages,
                NextSequence = next,
            };
        }
    }

    private sealed class DirectTabletWhisperBridge(HostViewModel host) : ITabletWhisper
    {
        public Task<IReadOnlyList<PrivateMessage>> ReadAsync(string sessionId, string roleId, CancellationToken cancellationToken) =>
            host.ReadWhispersAsync(sessionId, roleId, cancellationToken);

        public Task<PrivateMessage?> ReplyAsync(string sessionId, string roleId, string text, ConditionalWhisperCommit commitIfCurrent, CancellationToken cancellationToken) =>
            host.ReplyWhisperForTabletAsync(sessionId, roleId, text, commitIfCurrent, cancellationToken);

        public Task<PrivateMessage?> ReplyAsync(
            string sessionId,
            string roleId,
            string text,
            IReadOnlyList<ClueCardRef>? attachedCards,
            ConditionalWhisperCommit commitIfCurrent,
            CancellationToken cancellationToken) =>
            host.ReplyWhisperForTabletAsync(sessionId, roleId, text, attachedCards, commitIfCurrent, cancellationToken);
    }

    private sealed class ScriptedGateway : IMagpieGateway
    {
        public string NextReply { get; set; } = "好的。";
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["synthetic-model"]);
        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult(NextReply);
    }

    private sealed class SilentTts : ITtsService
    {
        public bool IsSpeaking => false;
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [new TtsVoice { Name = "测试音色", Culture = "zh-CN" }];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public void Stop() { }
    }
}
