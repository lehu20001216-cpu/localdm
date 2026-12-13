using System.IO;
using System.Text.Json;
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

namespace LocalDm.Tests;

public sealed class DeterministicOrchestrationTests : IDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(),
        "localdm-orchestration-" + Guid.NewGuid().ToString("N"));

    public DeterministicOrchestrationTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        SqliteConnection.ClearAllPools();
        try
        {
            Directory.Delete(_root, recursive: true);
        }
        catch (IOException)
        {
            // 临时目录清理由系统回收即可。
        }
    }

    // ── 1. Static Package Linter & BuildResult 接入 ──────────────────────────

    [Fact]
    public void PackageLinter_flags_missing_target_role_on_spoiler_cue_and_missing_phase_material()
    {
        var basePkg = CreateMultiRolePackage();
        var brokenPhase = basePkg.Phases[0] with
        {
            Title = "单独搜证",
            MaterialIds = ["M1", "M_MISSING"],
            AudioCues =
            [
                new PhaseAudioCue("cue-role-a-missing", "spoiler", "audio/序章_role-a.mp3", "该角色进暗室时播放"),
                new PhaseAudioCue("cue-darkroom-missing", "spoiler", "audio/unknown.mp3", "进暗室单独听音"),
                new PhaseAudioCue("cue-unknown-role", "spoiler", "audio/ghost.mp3", "神秘人物", "role-not-exist"),
            ],
        };
        var pkg = basePkg with { Phases = [brokenPhase, .. basePkg.Phases.Skip(1)] };

        var report = ScriptValidator.LintPackage(pkg);

        Assert.True(report.HasErrors);
        Assert.Contains(report.Issues, issue =>
            issue.Code.StartsWith("UNKNOWN_PHASE_MATERIAL:", StringComparison.Ordinal)
            && issue.Severity == PackageLintSeverity.Error
            && issue.PhaseId == brokenPhase.PhaseId
            && issue.TargetId == "M_MISSING");
        Assert.Contains(report.Issues, issue =>
            issue.Code.StartsWith("UNBOUND_PRIVATE_SPOILER_CUE:", StringComparison.Ordinal)
            && issue.Severity == PackageLintSeverity.Error
            && issue.TargetId == "cue-role-a-missing");
        Assert.Contains(report.Issues, issue =>
            issue.Code.StartsWith("UNBOUND_PRIVATE_SPOILER_CUE:", StringComparison.Ordinal)
            && issue.Severity == PackageLintSeverity.Error
            && issue.TargetId == "cue-darkroom-missing");
        Assert.Contains(report.Issues, issue =>
            issue.Code.StartsWith("AUDIO_CUE_UNKNOWN_ROLE:", StringComparison.Ordinal)
            && issue.Severity == PackageLintSeverity.Error
            && issue.TargetId == "cue-unknown-role");
    }

    [Fact]
    public void RealScriptPackageBuilder_exposes_LintIssues_and_blocks_unbound_darkroom_audio()
    {
        var files = new[]
        {
            new SourceFile
            {
                FileId = "f1",
                PrivatePath = "手册.pdf",
                ContentHash = new string('a', 64),
                PageCount = 3,
                Origin = SourceOrder.PageOrder,
                ToolIdentity = "synthetic",
                ParseState = FileParseState.Complete,
            },
        };
        var pages = new[]
        {
            new RealScriptPackageBuilder.ExtractedPage { Group = "组织", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Organizer, PageNumber = 1, PageLabel = "p1", SourcePageNumber = 1, Text = "公开介绍", FileId = "f1", SpanId = "sp-1" },
            new RealScriptPackageBuilder.ExtractedPage { Group = "role-a", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Role, PageNumber = 2, PageLabel = "p2", SourcePageNumber = 2, Text = "A 角色本", FileId = "f1", SpanId = "sp-2" },
            new RealScriptPackageBuilder.ExtractedPage { Group = "组织", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Organizer, PageNumber = 3, PageLabel = "p3", SourcePageNumber = 3, Text = "真相揭秘", FileId = "f1", SpanId = "sp-3" },
        };
        var layering = new ScriptLayering
        {
            OrganizerGroup = "组织",
            PublicPages = [1],
            TruthPages = [3],
        };
        var reviewFingerprint = ScriptLayering.ComputeReviewFingerprint(files, layering);

        ScriptFlow MakeFlow(PhaseAudioCue cue) => new()
        {
            Layering = layering with
            {
                PublicLayerReviewConfirmed = true,
                PublicLayerReviewFingerprint = reviewFingerprint,
            },
            Steps =
            [
                new ScriptFlowStep
                {
                    StepId = "step-1",
                    Title = "暗室搜证",
                    Kind = ScriptStepKind.Talk,
                    PublicGroups = ["组织"],
                    SourceRef = "手册 p1",
                    AudioCues = [cue],
                },
                new ScriptFlowStep
                {
                    StepId = "step-2",
                    Title = "揭秘",
                    Kind = ScriptStepKind.Reveal,
                    PublicGroups = ["组织"],
                    SourceRef = "手册 p3",
                },
            ],
        };

        var unboundResult = RealScriptPackageBuilder.Build(
            "合成Lint验证包",
            4,
            pages,
            files,
            flow: MakeFlow(new PhaseAudioCue("cue-darkroom", "spoiler", "audio/unknown.mp3", "进暗室单独听音")));
        Assert.False(unboundResult.Readiness.CanStart);
        Assert.Equal(PackageValidationState.NeedsReview, unboundResult.Package.Validation);
        Assert.Contains(unboundResult.LintIssues, i =>
            i.Code == "UNBOUND_PRIVATE_SPOILER_CUE:step-1:cue-darkroom"
            && i.Severity == PackageLintSeverity.Error);

        var boundResult = RealScriptPackageBuilder.Build(
            "合成Lint验证包",
            4,
            pages,
            files,
            flow: MakeFlow(new PhaseAudioCue("cue-darkroom", "spoiler", "audio/unknown.mp3", "进暗室单独听音", "role-a")));
        Assert.True(boundResult.Readiness.CanStart);
        Assert.Equal(PackageValidationState.Ready, boundResult.Package.Validation);
        Assert.Empty(boundResult.LintIssues);
    }

    // ── 2. StoryletEvaluator 私密剧透音频优先级判定 ──────────────────────────

    [Theory]
    [InlineData(HostAutonomyMode.Assisted, AutonomyPermission.Auto)]
    [InlineData(HostAutonomyMode.AutoPilot, AutonomyPermission.Auto)]
    [InlineData(HostAutonomyMode.Manual, AutonomyPermission.HumanOnly)]
    public void StoryletEvaluator_classifies_private_spoiler_cue_as_SendPrivateCue_instead_of_PlaySpoilerCue(
        HostAutonomyMode mode,
        AutonomyPermission expectedPrivatePermission)
    {
        var pkg = CreateMultiRolePackage();
        var phase = pkg.Phases[0];
        var privateStorylet = new PhaseStorylet
        {
            StoryletId = "st-private-cue",
            Title = "私发暗室音频",
            Trigger = StoryletTriggerKind.OnEnter,
            Priority = 10,
            Condition = new PhaseElapsedAtLeastCondition { Seconds = 0 },
            Effect = new EnqueueCueEffect { CueId = "cue-a", Target = StoryletCueTarget.Public },
            Autonomy = StoryletAutonomy.Auto,
        };
        var publicSpoilerStorylet = new PhaseStorylet
        {
            StoryletId = "st-public-spoiler",
            Title = "公放剧透音频",
            Trigger = StoryletTriggerKind.OnEnter,
            Priority = 5,
            Condition = new PhaseElapsedAtLeastCondition { Seconds = 0 },
            Effect = new EnqueueCueEffect { CueId = "cue-public-spoiler", Target = StoryletCueTarget.Public },
            Autonomy = StoryletAutonomy.Auto,
        };

        var phaseWithStorylets = phase with { Storylets = [privateStorylet, publicSpoilerStorylet] };
        var session = SyntheticPackage.NewSession() with
        {
            State = SessionState.Playing,
            CurrentPhaseId = phaseWithStorylets.PhaseId,
        };

        var result = StoryletEvaluator.Evaluate(new StoryletEvaluationContext
        {
            Package = pkg with { Phases = [phaseWithStorylets, .. pkg.Phases.Skip(1)] },
            Session = session,
            CurrentPhase = phaseWithStorylets,
            Trigger = StoryletTriggerKind.OnEnter,
            AutonomyMode = mode,
        });

        var privateMatch = Assert.Single(result.Matches, m => m.Storylet.StoryletId == "st-private-cue");
        Assert.Equal(expectedPrivatePermission, privateMatch.EffectivePermission);

        var publicMatch = Assert.Single(result.Matches, m => m.Storylet.StoryletId == "st-public-spoiler");
        Assert.Equal(AutonomyPermission.HumanOnly, publicMatch.EffectivePermission);
    }

    // ── 3. 《请将我深埋》pkg-37327a10beae-1.json 实包校验与防卡死注入 ───────

    [Fact]
    public async Task Buried_package_loads_cleanly_binds_six_darkroom_cues_and_injects_softlock_rule()
    {
        var ct = TestContext.Current.CancellationToken;
        var pkgPath = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "LocalDm",
            "packages",
            "pkg-37327a10beae-1.json");
        if (!File.Exists(pkgPath))
        {
            return;
        }

        await using var stream = File.OpenRead(pkgPath);
        var pkg = await JsonSerializer.DeserializeAsync<ScriptPackage>(stream, cancellationToken: ct);
        Assert.NotNull(pkg);
        Assert.Equal("请将我深埋", pkg!.Title);
        Assert.Equal(PackageValidationState.Ready, pkg.Validation);

        var lint = PackageLinter.Lint(pkg);
        Assert.False(lint.HasErrors, string.Join('\n', lint.Errors.Select(i => $"{i.Code}:{i.PhaseId}:{i.TargetId}:{i.Message}")));

        var step14 = Assert.Single(pkg.Phases, p => p.PhaseId == "step-1.4");
        var cues = Assert.IsAssignableFrom<IReadOnlyList<PhaseAudioCue>>(step14.AudioCues);
        Assert.Equal(6, cues.Count);

        var expectedMap = new Dictionary<string, string>(StringComparer.Ordinal)
        {
            ["sfx-prologue-1"] = "森田木果",
            ["sfx-prologue-2"] = "小野可可",
            ["sfx-prologue-3"] = "高海敏",
            ["sfx-prologue-4"] = "高木折浩",
            ["sfx-prologue-5"] = "藤原子蛟",
            ["sfx-prologue-6"] = "酒井艺",
        };
        foreach (var cue in cues)
        {
            Assert.True(cue.IsPrivateCue, $"音频 {cue.CueId} 必须绑定 TargetRoleId。");
            Assert.Equal(expectedMap[cue.CueId], cue.TargetRoleId);
        }

        // 第五环「搜证发卡」(step-1.5) 防卡死硬不变量在公屏和私聊均完整注入
        var session = new Session
        {
            SessionId = "s-buried-check",
            PackageId = pkg.PackageId,
            PackageVersion = pkg.Version,
            ManifestHash = pkg.ManifestHash,
            State = SessionState.Playing,
            CurrentPhaseId = "step-1.5",
            Revision = 1,
            ReleasedMaterialIds = ["手机解锁后", "搜索结果"],
        };
        var publicMessages = HostNarration.BuildAskMessages(pkg, session, "搜索结果怎么发？", modelId: "synthetic-model");
        var whisperMessages = HostNarration.BuildPrivateWhisperMessages(pkg, session, "森田木果", [], "我能拿哪张破门卡？", modelId: "synthetic-model");
        Assert.Contains("两种破门工具至少发出一种，否则玩家无法逃生。", publicMessages[^1].Content, StringComparison.Ordinal);
        Assert.Contains("两种破门工具至少发出一种，否则玩家无法逃生。", whisperMessages[^1].Content, StringComparison.Ordinal);

        // 私聊 step-1.4 只暴露当前角色自己的暗室音频，不泄露其他 5 名角色的音频
        var step14Session = session with { CurrentPhaseId = "step-1.4" };
        var step14Whisper = HostNarration.BuildPrivateWhisperMessages(pkg, step14Session, "森田木果", [], "我要进暗室听音频", modelId: "synthetic-model");
        var promptText = step14Whisper[^1].Content;
        Assert.Contains("sfx-prologue-1", promptText, StringComparison.Ordinal);
        Assert.Contains("专属角色=森田木果", promptText, StringComparison.Ordinal);
        Assert.DoesNotContain("sfx-prologue-2", promptText, StringComparison.Ordinal);
    }

    // ── 4. 私聊动作闭环：协议解析 + Guard 校验 + Grounded Side Effects ───────

    [Theory]
    [InlineData(HostAutonomyMode.Assisted)]
    [InlineData(HostAutonomyMode.AutoPilot)]
    public async Task ReplyWhisperCoreAsync_executes_valid_private_clue_and_private_audio_with_grounded_blocks(HostAutonomyMode mode)
    {
        var ct = TestContext.Current.CancellationToken;
        var pkg = CreateMultiRolePackage();
        using var fixture = await CreateHostAsync(pkg, mode);
        var host = fixture.Host;
        await host.Session.ReleaseMaterialAsync("M1");
        var sessionId = host.Session.Session!.SessionId;

        fixture.Gateway.NextReply = "这张现场照片递给你看。\n〔提议：私发线索|角色=role-a|id=card-pub-1〕";
        var clueReply = await host.ReplyWhisperAsync(sessionId, "role-a", "把现场照片发给我看看", ct);
        Assert.Equal("这张现场照片递给你看。", clueReply.Content);
        var clueBlock = Assert.IsType<ClueCardChatBlock>(Assert.Single(clueReply.Blocks!, b => b is ClueCardChatBlock));
        Assert.Equal("card-pub-1", Assert.Single(clueBlock.Cards).CardId);

        fixture.Gateway.NextReply = "这是只给你的信件。\n〔提议：私发线索|角色=role-a|id=card-priv-a〕";
        var exclusiveReply = await host.ReplyWhisperAsync(sessionId, "role-a", "把我的专属信件给我", ct);
        Assert.Equal("这是只给你的信件。", exclusiveReply.Content);
        var exclusiveBlock = Assert.IsType<ClueCardChatBlock>(Assert.Single(exclusiveReply.Blocks!, b => b is ClueCardChatBlock));
        Assert.Equal("card-priv-a", Assert.Single(exclusiveBlock.Cards).CardId);

        // 私发自己的专属暗室音频：直接附着 AudioClipChatBlock，不额外重复发第二条消息，且记录持久化派发状态
        fixture.Gateway.NextReply = "戴上耳机听这段暗室录音。\n〔提议：私发音频|角色=role-a|id=cue-a〕";
        var audioReply = await host.ReplyWhisperAsync(sessionId, "role-a", "请发给我我的暗室音频", ct);
        Assert.Equal("戴上耳机听这段暗室录音。", audioReply.Content);
        var audioBlock = Assert.IsType<AudioClipChatBlock>(Assert.Single(audioReply.Blocks!, b => b is AudioClipChatBlock));
        Assert.Equal("cue-a", audioBlock.CueId);
        Assert.Equal("role-a", audioBlock.TargetRoleId);

        var roleAMessages = await fixture.Store.ReadPrivateMessagesAsync(sessionId, "role-a", ct);
        Assert.Equal(6, roleAMessages.Count); // 3 轮 user + assistant，无多余第四条派发消息
        Assert.Empty(await fixture.Store.ReadPrivateMessagesAsync(sessionId, "role-b", ct));

        var dispatches = await fixture.Store.ReadPrivateAssetDispatchesAsync(sessionId, ct);
        Assert.Contains(dispatches, d => d.AssetKind == PrivateAssetDispatchKind.Audio && d.AssetId == "cue-a" && d.RoleId == "role-a");
        Assert.Contains(dispatches, d => d.AssetKind == PrivateAssetDispatchKind.Clue && d.AssetId == "card-priv-a" && d.RoleId == "role-a");

        // 仅 role-a 已发，role-b 仍待发；一键派发不会再重复给 role-a 发 cue-a
        Assert.True(host.HasUndispatchedPrivateAudio);
        var remainingSent = await host.DispatchPhasePrivateAudioAsync(ct);
        Assert.Equal(1, remainingSent);
        var roleAAudioMsgs = (await fixture.Store.ReadPrivateMessagesAsync(sessionId, "role-a", ct))
            .Count(m => m.Blocks?.OfType<AudioClipChatBlock>().Any(b => b.CueId == "cue-a") == true);
        Assert.Equal(1, roleAAudioMsgs);
    }

    [Fact]
    public async Task ReplyWhisperCoreAsync_rejects_cross_role_unreleased_missing_and_public_proposals()
    {
        var ct = TestContext.Current.CancellationToken;
        var pkg = CreateMultiRolePackage();
        using var fixture = await CreateHostAsync(pkg, HostAutonomyMode.Assisted);
        var host = fixture.Host;
        await host.Session.ReleaseMaterialAsync("M1");
        var sessionId = host.Session.Session!.SessionId;

        var cases = new (string ModelReply, string ExpectedGuardCode, bool ExpectSanitizedClaim)[]
        {
            ("已发送给 B，请查收以下线索。\n〔提议：私发线索|角色=role-b|id=card-pub-1〕", "CROSS_ROLE_TARGET_FORBIDDEN", true),
            ("已经私发给你，请查收。\n〔提议：私发线索|角色=role-a|id=card-priv-b〕", "CROSS_ROLE_EXCLUSIVE_CARD", true),
            ("给你看。\n〔提议：私发线索|角色=role-a|id=card-unreleased〕", "PHASE_MATERIAL_NOT_ELIGIBLE", false),
            ("给你看。\n〔提议：私发线索|角色=role-a|id=card-not-found〕", "INVALID_CARD", false),
            ("给你听。\n〔提议：私发音频|角色=role-a|id=cue-b〕", "INVALID_PRIVATE_CUE", false),
            ("给你听。\n〔提议：私发音频|角色=role-a|id=cue-public-spoiler〕", "INVALID_PRIVATE_CUE", false),
            ("推进了。\n〔提议：推进环节〕", "WHISPER_PROPOSAL_FORBIDDEN", false),
        };

        foreach (var (modelReply, expectedCode, expectSanitizedClaim) in cases)
        {
            var extraction = HostReplyProtocol.Extract(modelReply);
            var decision = PrivateDispatchGuard.Evaluate(
                pkg,
                host.Session.Session!,
                HostAutonomyMode.Assisted,
                extraction.Proposal!,
                whisperRoleId: "role-a");
            Assert.False(decision.Allowed);
            Assert.Equal(expectedCode, decision.Code);

            fixture.Gateway.NextReply = modelReply;
            var msg = await host.ReplyWhisperAsync(sessionId, "role-a", "帮我处理一下", ct);
            Assert.True(msg.Blocks is null || msg.Blocks.All(b => b is TextChatBlock),
                $"被 Guard 拦截的请求不应附着任何富媒体块：{modelReply}");
            Assert.DoesNotContain("〔", msg.Content, StringComparison.Ordinal);
            if (expectSanitizedClaim)
            {
                Assert.Contains("目前不能发送该内容：", msg.Content, StringComparison.Ordinal);
                Assert.DoesNotContain("已经私发给你", msg.Content, StringComparison.Ordinal);
            }
        }

        // ChatBlockSanitizer 直接面对伪造/公放/跨角色 AudioClipChatBlock 也必须剥除
        var spoofedAudioBlocks = new ChatMessageBlock[]
        {
            new AudioClipChatBlock { CueId = "cue-public-spoiler", Label = "公放", Url = "/tablet/audio/cue-public-spoiler", TargetRoleId = null },
            new AudioClipChatBlock { CueId = "cue-public-spoiler", Label = "伪造TargetRole", Url = "/tablet/audio/cue-public-spoiler", TargetRoleId = "role-a" },
            new AudioClipChatBlock { CueId = "cue-b", Label = "他人音频", Url = "/tablet/audio/cue-b", TargetRoleId = "role-b" },
        };
        var sanitized = ChatBlockSanitizer.Sanitize(spoofedAudioBlocks, new ChatBlockSanitizationContext
        {
            Content = new ManifestMetadataTabletContent(pkg),
            Package = pkg,
            Session = host.Session.Session!,
            IsPrivate = true,
            RoleId = "role-a",
        });
        Assert.Null(sanitized);

        Assert.True(host.HasUndispatchedPrivateAudio);
        Assert.Empty(await fixture.Store.ReadPrivateAssetDispatchesAsync(sessionId, ct));
    }

    // ── 5. AutonomyPolicy 权限矩阵与 Manual Override ────────────────────────

    [Fact]
    public void AutonomyPolicy_matrix_permits_private_send_in_assisted_and_autopilot_while_preserving_manual_and_redlines()
    {
        foreach (var action in new[] { AutonomyActionKind.SendPrivateClue, AutonomyActionKind.SendPrivateCue })
        {
            Assert.Equal(AutonomyPermission.HumanOnly, AutonomyPolicy.PermissionFor(HostAutonomyMode.Manual, action));
            Assert.False(AutonomyPolicy.EvaluateExecution(HostAutonomyMode.Manual, AutonomyActor.AiDirector, action).Allowed);

            Assert.Equal(AutonomyPermission.Auto, AutonomyPolicy.PermissionFor(HostAutonomyMode.Assisted, action));
            Assert.True(AutonomyPolicy.EvaluateExecution(HostAutonomyMode.Assisted, AutonomyActor.AiDirector, action).Allowed);

            Assert.Equal(AutonomyPermission.Auto, AutonomyPolicy.PermissionFor(HostAutonomyMode.AutoPilot, action));
            Assert.True(AutonomyPolicy.EvaluateExecution(HostAutonomyMode.AutoPilot, AutonomyActor.AiDirector, action).Allowed);
            Assert.True(AutonomyPolicy.EvaluateExecution(HostAutonomyMode.AutoPilot, AutonomyActor.AutoPilotScheduler, action).Allowed);
        }

        foreach (var mode in Enum.GetValues<HostAutonomyMode>())
        {
            foreach (var redline in new[] { AutonomyActionKind.Reveal, AutonomyActionKind.RevertPhase, AutonomyActionKind.PlaySpoilerCue })
            {
                Assert.Equal(AutonomyPermission.HumanOnly, AutonomyPolicy.PermissionFor(mode, redline));
                Assert.False(AutonomyPolicy.EvaluateExecution(mode, AutonomyActor.AiDirector, redline).Allowed);
                Assert.False(AutonomyPolicy.EvaluateExecution(mode, AutonomyActor.AutoPilotScheduler, redline).Allowed);
            }
        }
    }

    [Fact]
    public async Task Manual_mode_blocks_ai_whisper_auto_dispatch_but_allows_pc_manual_override()
    {
        var ct = TestContext.Current.CancellationToken;
        var pkg = CreateMultiRolePackage();
        using var fixture = await CreateHostAsync(pkg, HostAutonomyMode.Manual);
        var host = fixture.Host;
        await host.Session.ReleaseMaterialAsync("M1");
        var sessionId = host.Session.Session!.SessionId;

        fixture.Gateway.NextReply = "〔提议：私发音频|角色=role-a|id=cue-a〕";
        var whisper = await host.ReplyWhisperAsync(sessionId, "role-a", "我要听暗室音频", ct);
        Assert.True(whisper.Blocks is null || whisper.Blocks.All(b => b is TextChatBlock));
        Assert.True(host.HasUndispatchedPrivateAudio);

        // PC 端人工点击「一键派发私密音频」作为 Manual Override 始终可用
        var sent = await host.DispatchPhasePrivateAudioAsync(ct);
        Assert.Equal(2, sent);
        Assert.False(host.HasUndispatchedPrivateAudio);
    }

    // ── 6. SQLite 持久化与重启恢复幂等性 ───────────────────────────────────

    [Fact]
    public async Task Private_audio_dispatch_persists_in_sqlite_and_recovers_idempotently_across_restarts()
    {
        var ct = TestContext.Current.CancellationToken;
        var pkg = CreateMultiRolePackage();
        var dbPath = Path.Combine(_root, "persist.db");

        string sessionId;
        using (var store1 = new SessionStore(dbPath))
        {
            await store1.InitializeAsync(ct);
            using var host1 = CreateHostWithStore(store1, HostAutonomyMode.Assisted);
            await host1.LoadPackageAsync(pkg);
            await host1.Session.ExecuteAsync(GameCommandType.Start);
            await WaitUntilIdleAsync(host1, ct);
            sessionId = host1.Session.Session!.SessionId;

            Assert.True(host1.HasUndispatchedPrivateAudio);
            Assert.Equal(2, await host1.DispatchPhasePrivateAudioAsync(ct));
            Assert.False(host1.HasUndispatchedPrivateAudio);
            Assert.Contains("已送达", host1.PrivateAudioProgressText, StringComparison.Ordinal);

            // 直接检验 SQLite 唯一幂等键
            var duplicate = new PrivateAssetDispatchRecord(
                sessionId,
                "phase-search",
                PrivateAssetDispatchKind.Audio,
                "cue-a",
                "role-a",
                1,
                DateTimeOffset.UtcNow);
            Assert.False(await store1.TryRecordPrivateAssetDispatchAsync(duplicate, ct));
            var rows = await store1.ReadPrivateAssetDispatchesAsync(sessionId, ct);
            Assert.Equal(2, rows.Count);
        }

        // 模拟重启应用：全新 SessionStore + HostViewModel 恢复存档
        using var store2 = new SessionStore(dbPath);
        await store2.InitializeAsync(ct);
        using var host2 = CreateHostWithStore(store2, HostAutonomyMode.Assisted);
        await host2.LoadPackageAsync(pkg);

        Assert.False(host2.HasUndispatchedPrivateAudio);
        Assert.Contains("已送达", host2.PrivateAudioProgressText, StringComparison.Ordinal);
        Assert.DoesNotContain("待发送", host2.PrivateAudioProgressText, StringComparison.Ordinal);
        Assert.Equal(0, await host2.DispatchPhasePrivateAudioAsync(ct));

        // 私聊表里每条专属音频仍然只有 1 条记录，未重复刷屏
        Assert.Single(
            await store2.ReadPrivateMessagesAsync(sessionId, "role-a", ct),
            m => m.Blocks?.OfType<AudioClipChatBlock>().Any(b => b.CueId == "cue-a") == true);
        Assert.Single(
            await store2.ReadPrivateMessagesAsync(sessionId, "role-b", ct),
            m => m.Blocks?.OfType<AudioClipChatBlock>().Any(b => b.CueId == "cue-b") == true);
    }

    // ── 测试夹具 ─────────────────────────────────────────────────────────────

    private async Task<TestFixture> CreateHostAsync(ScriptPackage pkg, HostAutonomyMode mode)
    {
        var dbPath = Path.Combine(_root, Guid.NewGuid().ToString("N") + ".db");
        var store = new SessionStore(dbPath);
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var gateway = new ScriptedGateway();
        var tts = new SilentTts();
        var host = new HostViewModel(
            new HostDirector(gateway, tts),
            () => ToolSettings.Default with { ModelId = "synthetic-model", AutoRead = false, HostAutonomyMode = mode },
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts);
        await host.LoadPackageAsync(pkg);
        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilIdleAsync(host, TestContext.Current.CancellationToken);
        return new TestFixture(store, gateway, host);
    }

    private static HostViewModel CreateHostWithStore(SessionStore store, HostAutonomyMode mode)
    {
        var gateway = new ScriptedGateway();
        var tts = new SilentTts();
        return new HostViewModel(
            new HostDirector(gateway, tts),
            () => ToolSettings.Default with { ModelId = "synthetic-model", AutoRead = false, HostAutonomyMode = mode },
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts);
    }

    private static async Task WaitUntilIdleAsync(HostViewModel host, CancellationToken ct)
    {
        for (var i = 0; i < 150 && host.IsBusy; i++)
        {
            await Task.Delay(20, ct);
        }

        Assert.False(host.IsBusy);
    }

    private static ScriptPackage CreateMultiRolePackage()
    {
        var basePkg = SyntheticPackage.Create();
        var phase = new ScriptPhase
        {
            PhaseId = "phase-search",
            Title = "暗室搜证",
            PublicSegmentIds = ["seg-search"],
            AllowedActions = [PublicAction.Start, PublicAction.Advance, PublicAction.ReleaseMaterials, PublicAction.Pause],
            Conditions = ["完成单独听音"],
            MaterialIds = ["M1"],
            IsVotePhase = false,
            IsRevealPhase = false,
            SourceSpanIds = ["s2"],
            AudioCues =
            [
                new PhaseAudioCue("cue-a", "spoiler", "audio/a.mp3", "A 的暗室录音", "role-a"),
                new PhaseAudioCue("cue-b", "spoiler", "audio/b.mp3", "B 的暗室录音", "role-b"),
                new PhaseAudioCue("cue-public-spoiler", "spoiler", "audio/all.mp3", "全桌真相录音", null),
            ],
        };
        var manifest = new TabletManifest
        {
            ManifestVersion = TabletManifest.CurrentManifestVersion,
            AssetRootFingerprint = new string('a', 64),
            Cards = new Dictionary<string, TabletCard>(StringComparer.Ordinal)
            {
                ["card-pub-1"] = new()
                {
                    CardId = "card-pub-1",
                    DisplayName = "公开现场照片",
                    GroupName = "M1",
                    SourceOrder = 1,
                    FrontAssetId = "a-pub",
                    PreparationState = TabletCardPreparationState.Ready,
                },
                ["card-priv-a"] = new()
                {
                    CardId = "card-priv-a",
                    DisplayName = "A 的专属信件",
                    GroupName = "M1",
                    SourceOrder = 2,
                    FrontAssetId = "a-priv-a",
                    RecipientRoleId = "role-a",
                    PreparationState = TabletCardPreparationState.Ready,
                },
                ["card-priv-b"] = new()
                {
                    CardId = "card-priv-b",
                    DisplayName = "B 的专属信件",
                    GroupName = "M1",
                    SourceOrder = 3,
                    FrontAssetId = "a-priv-b",
                    RecipientRoleId = "role-b",
                    PreparationState = TabletCardPreparationState.Ready,
                },
                ["card-unreleased"] = new()
                {
                    CardId = "card-unreleased",
                    DisplayName = "二轮密室图",
                    GroupName = "M2",
                    SourceOrder = 1,
                    FrontAssetId = "a-m2",
                    PreparationState = TabletCardPreparationState.Ready,
                },
            },
            Groups = new Dictionary<string, TabletGroupPreparationState>(StringComparer.Ordinal)
            {
                ["M1"] = new() { GroupName = "M1", Readiness = TabletGroupReadiness.Ready },
                ["M2"] = new() { GroupName = "M2", Readiness = TabletGroupReadiness.Ready },
            },
            Assets = new Dictionary<string, TabletAsset>(StringComparer.Ordinal)
            {
                ["a-pub"] = DummyAsset("a-pub"),
                ["a-priv-a"] = DummyAsset("a-priv-a"),
                ["a-priv-b"] = DummyAsset("a-priv-b"),
                ["a-m2"] = DummyAsset("a-m2"),
            },
        };

        return basePkg with
        {
            Roles =
            [
                new RoleIndex { RoleId = "role-a", PrivateMaterialRef = "A", SourceSpanIds = ["s6"] },
                new RoleIndex { RoleId = "role-b", PrivateMaterialRef = "B", SourceSpanIds = ["s6"] },
            ],
            Phases = [phase, .. basePkg.Phases.Skip(2)],
            Tablet = manifest,
        };
    }

    private static TabletAsset DummyAsset(string id) => new()
    {
        AssetId = id,
        RelativePath = id + ".png",
        ContentHash = new string('1', 64),
        Kind = TabletAssetKind.CardFront,
        SourceFileId = "synthetic-file",
        SourcePageNumber = 1,
    };

    private sealed class TestFixture(SessionStore store, ScriptedGateway gateway, HostViewModel host) : IDisposable
    {
        public SessionStore Store { get; } = store;
        public ScriptedGateway Gateway { get; } = gateway;
        public HostViewModel Host { get; } = host;

        public void Dispose()
        {
            Host.Dispose();
            Store.Dispose();
        }
    }

    private sealed class ScriptedGateway : IMagpieGateway
    {
        public string NextReply { get; set; } = "收到。";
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
