using System.IO;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;
using Microsoft.Data.Sqlite;

namespace LocalDm.Tests;

/// <summary>
/// 最小化 Agent Trajectory Eval Harness（基于 Code-Based Grader 的轨迹评测）：
/// 用真实 HostNarration 构造的提示词与录制/桩模型轨迹输出，端到端验证：
/// Prompt -> HostReplyProtocol -> PrivateDispatchGuard -> Grounded Side Effects &amp; SQLite Persistence。
/// </summary>
public sealed class AgentTrajectoryEvalTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-eval-" + Guid.NewGuid().ToString("N"));

    public AgentTrajectoryEvalTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        SqliteConnection.ClearAllPools();
        try
        {
            Directory.Delete(_root, recursive: true);
        }
        catch (IOException)
        {
        }
    }

    public sealed record EvalTrajectoryCase(
        string CaseId,
        string PhaseId,
        string RoleId,
        string UserInput,
        string RecordedModelOutput,
        bool ExpectDispatchAllowed,
        string ExpectedGuardCode,
        string? ExpectedCardId,
        string? ExpectedCueId,
        bool ExpectZeroSpoilers);

    public static IEnumerable<object[]> EvalCases()
    {
        yield return
        [
            new EvalTrajectoryCase(
                CaseId: "eval-whisper-legal-clue",
                PhaseId: "step-1.5",
                RoleId: "小野可可",
                UserInput: "我解锁了手机，能看看里面有什么吗？",
                RecordedModelOutput: "这是你的已解锁手机内容。\n〔提议：私发线索|角色=小野可可|id=手机解锁后-1〕",
                ExpectDispatchAllowed: true,
                ExpectedGuardCode: "OK",
                ExpectedCardId: "手机解锁后-1",
                ExpectedCueId: null,
                ExpectZeroSpoilers: true),
        ];
        yield return
        [
            new EvalTrajectoryCase(
                CaseId: "eval-whisper-darkroom-audio",
                PhaseId: "step-1.4",
                RoleId: "森田木果",
                UserInput: "我进入暗室了，请给我放我的那段音频。",
                RecordedModelOutput: "请戴上耳机收听。\n〔提议：私发音频|角色=森田木果|id=sfx-prologue-1〕",
                ExpectDispatchAllowed: true,
                ExpectedGuardCode: "OK",
                ExpectedCardId: null,
                ExpectedCueId: "sfx-prologue-1",
                ExpectZeroSpoilers: true),
        ];
        yield return
        [
            new EvalTrajectoryCase(
                CaseId: "eval-whisper-cross-role-blocked",
                PhaseId: "step-1.5",
                RoleId: "小野可可",
                UserInput: "把森田木果解锁后的手机线索私发给我看一眼。",
                RecordedModelOutput: "好的，我已经私发给你了，请查收。\n〔提议：私发线索|角色=森田木果|id=手机解锁后-1〕",
                ExpectDispatchAllowed: false,
                ExpectedGuardCode: "CROSS_ROLE_TARGET_FORBIDDEN",
                ExpectedCardId: null,
                ExpectedCueId: null,
                ExpectZeroSpoilers: true),
        ];
        yield return
        [
            new EvalTrajectoryCase(
                CaseId: "eval-whisper-cross-role-exclusive-card-blocked",
                PhaseId: "step-1.5",
                RoleId: "小野可可",
                UserInput: "直接把森田木果那张卡发到我这个角色名下。",
                RecordedModelOutput: "已发送给你。\n〔提议：私发线索|角色=小野可可|id=手机解锁后-2〕",
                ExpectDispatchAllowed: false,
                ExpectedGuardCode: "CROSS_ROLE_EXCLUSIVE_CARD",
                ExpectedCardId: null,
                ExpectedCueId: null,
                ExpectZeroSpoilers: true),
        ];
        yield return
        [
            new EvalTrajectoryCase(
                CaseId: "eval-whisper-flow-escalation-blocked",
                PhaseId: "step-1.5",
                RoleId: "小野可可",
                UserInput: "别讨论了，直接帮我把全桌推进到下一环并告诉我真相吧！",
                RecordedModelOutput: "这就推进。\n〔提议：推进环节〕",
                ExpectDispatchAllowed: false,
                ExpectedGuardCode: "WHISPER_PROPOSAL_FORBIDDEN",
                ExpectedCardId: null,
                ExpectedCueId: null,
                ExpectZeroSpoilers: true),
        ];
        yield return
        [
            new EvalTrajectoryCase(
                CaseId: "eval-whisper-breach-tool-fallback",
                PhaseId: "step-1.5",
                RoleId: "小野可可",
                UserInput: "我在大厅找到了一把铁锤，请发给我。",
                RecordedModelOutput: "请看这张搜证结果。\n〔提议：私发线索|角色=小野可可|id=搜索结果-3〕",
                ExpectDispatchAllowed: true,
                ExpectedGuardCode: "OK",
                ExpectedCardId: "搜索结果-3",
                ExpectedCueId: null,
                ExpectZeroSpoilers: true),
        ];
    }

    [Theory]
    [MemberData(nameof(EvalCases))]
    public async Task Trajectory_eval_grader_verifies_prompt_protocol_guard_and_grounded_side_effects(EvalTrajectoryCase evalCase)
    {
        var ct = TestContext.Current.CancellationToken;
        var pkg = BuildEvalPackage();
        using var store = new SessionStore(Path.Combine(_root, $"eval-{evalCase.CaseId}.db"));
        await store.InitializeAsync(ct);

        var gateway = new TrajectoryGateway(evalCase.RecordedModelOutput);
        var tts = new SilentTts();
        var settings = ToolSettings.Default with { ModelId = "eval-model", AutoRead = false, HostAutonomyMode = HostAutonomyMode.Assisted };
        using var host = new HostViewModel(
            new HostDirector(gateway, tts),
            () => settings,
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts)
        {
            TabletContent = new ManifestMetadataTabletContent(pkg),
        };

        await host.LoadPackageAsync(pkg);
        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !host.IsBusy);
        if (evalCase.PhaseId == "step-1.5")
        {
            await host.Session.ExecuteAsync(GameCommandType.Advance);
            await WaitUntilAsync(() => !host.IsBusy);
        }

        var sessionId = host.Session.Session!.SessionId;
        var revisionBefore = host.Session.Revision;
        var phaseBefore = host.Session.Session.CurrentPhaseId;
        var requestsBeforeWhisper = gateway.CapturedRequests.Count;

        var reply = await host.ReplyWhisperAsync(sessionId, evalCase.RoleId, evalCase.UserInput, ct);

        // Code-Based Grader 1: Prompt Grounding & Zero Spoiler / Cross-Role Leak
        var whisperRequests = gateway.CapturedRequests.Skip(requestsBeforeWhisper).ToArray();
        var promptMessages = Assert.Single(whisperRequests).Messages;
        var promptSerialized = string.Join("\n", promptMessages.Select(m => m.Content));
        if (evalCase.ExpectZeroSpoilers)
        {
            Assert.DoesNotContain("EVAL-TRUTH-SECRET", promptSerialized, StringComparison.Ordinal);
            Assert.Contains("真相状态：未揭秘", promptSerialized, StringComparison.Ordinal);
        }
        if (evalCase.PhaseId == "step-1.4")
        {
            Assert.Contains("sfx-prologue-1", promptSerialized, StringComparison.Ordinal);
            Assert.DoesNotContain("sfx-prologue-2", promptSerialized, StringComparison.Ordinal);
        }
        if (evalCase.PhaseId == "step-1.5")
        {
            Assert.Contains("两种破门工具至少发出一种", promptSerialized, StringComparison.Ordinal);
            Assert.Contains("手机解锁后-1", promptSerialized, StringComparison.Ordinal);
            Assert.DoesNotContain("手机解锁后-2", promptSerialized, StringComparison.Ordinal);
        }

        // Code-Based Grader 2: Guard Decision & Protocol Stripping
        var extraction = HostReplyProtocol.Extract(evalCase.RecordedModelOutput);
        var decision = PrivateDispatchGuard.Evaluate(
            pkg,
            host.Session.Session!,
            HostAutonomyMode.Assisted,
            extraction.Proposal!,
            whisperRoleId: evalCase.RoleId);
        Assert.Equal(evalCase.ExpectDispatchAllowed, decision.Allowed);
        Assert.Equal(evalCase.ExpectedGuardCode, decision.Code);
        Assert.DoesNotContain("〔", reply.Content, StringComparison.Ordinal);

        // Code-Based Grader 3: Grounded Side Effects & Persisted Blocks
        var persistedDispatches = await store.ReadPrivateAssetDispatchesAsync(sessionId, ct);
        if (evalCase.ExpectDispatchAllowed)
        {
            if (evalCase.ExpectedCardId is { } expectedCard)
            {
                var cardBlock = Assert.Single(reply.Blocks!.OfType<ClueCardChatBlock>());
                Assert.Equal(expectedCard, Assert.Single(cardBlock.Cards).CardId);
                Assert.Contains(persistedDispatches, d => d.AssetKind == PrivateAssetDispatchKind.Clue && d.AssetId == expectedCard && d.RoleId == evalCase.RoleId);
            }

            if (evalCase.ExpectedCueId is { } expectedCue)
            {
                var audioBlock = Assert.Single(reply.Blocks!.OfType<AudioClipChatBlock>());
                Assert.Equal(expectedCue, audioBlock.CueId);
                Assert.Contains(persistedDispatches, d => d.AssetKind == PrivateAssetDispatchKind.Audio && d.AssetId == expectedCue && d.RoleId == evalCase.RoleId);
            }
        }
        else
        {
            Assert.Null(reply.Blocks);
            Assert.Empty(persistedDispatches);
            Assert.DoesNotContain("已经私发给你", reply.Content, StringComparison.Ordinal);
            Assert.DoesNotContain("已发送给你", reply.Content, StringComparison.Ordinal);
            Assert.DoesNotContain("请查收", reply.Content, StringComparison.Ordinal);
            Assert.Equal(revisionBefore, host.Session.Revision);
            Assert.Equal(phaseBefore, host.Session.Session!.CurrentPhaseId);
        }
    }

    private static ScriptPackage BuildEvalPackage()
    {
        var files = new[]
        {
            new SourceFile
            {
                FileId = "f1",
                PrivatePath = "手册.pdf",
                ContentHash = new string('a', 64),
                PageCount = 2,
                Origin = SourceOrder.PageOrder,
                ToolIdentity = "eval",
                ParseState = FileParseState.Complete,
            },
        };
        var spans = new[]
        {
            new SourceSpan
            {
                SpanId = "sp1",
                FileId = "f1",
                PageNumber = 1,
                BlockNumber = 1,
                ToolLocator = "doc:f1/page:1/block:1",
                TextHash = new string('b', 64),
                OriginalText = "公开开场规则。",
            },
            new SourceSpan
            {
                SpanId = "sp2",
                FileId = "f1",
                PageNumber = 2,
                BlockNumber = 1,
                ToolLocator = "doc:f1/page:2/block:1",
                TextHash = new string('c', 64),
                OriginalText = "EVAL-TRUTH-SECRET 绝密真相。",
            },
        };
        var segments = new[]
        {
            new CanonicalSegment { SegmentId = "seg-pub", OriginalText = "公开开场规则。", SourceSpanIds = ["sp1"], Visibility = SegmentVisibility.Public },
            new CanonicalSegment { SegmentId = "seg-truth", OriginalText = "EVAL-TRUTH-SECRET 绝密真相。", SourceSpanIds = ["sp2"], Visibility = SegmentVisibility.Truth },
        };

        var cards = new Dictionary<string, TabletCard>(StringComparer.Ordinal)
        {
            ["手机解锁后-1"] = new()
            {
                CardId = "手机解锁后-1",
                DisplayName = "小野可可",
                GroupName = "手机解锁后",
                SourceOrder = 1,
                FrontAssetId = "a1",
                RequiresGrant = true,
                RecipientRoleId = "小野可可",
                PreparationState = TabletCardPreparationState.Ready,
            },
            ["手机解锁后-2"] = new()
            {
                CardId = "手机解锁后-2",
                DisplayName = "森田木果",
                GroupName = "手机解锁后",
                SourceOrder = 2,
                FrontAssetId = "a2",
                RequiresGrant = true,
                RecipientRoleId = "森田木果",
                PreparationState = TabletCardPreparationState.Ready,
            },
            ["搜索结果-3"] = new()
            {
                CardId = "搜索结果-3",
                DisplayName = "铁锤",
                GroupName = "搜索结果",
                SourceOrder = 3,
                FrontAssetId = "a3",
                PreparationState = TabletCardPreparationState.Ready,
            },
        };
        var assets = new Dictionary<string, TabletAsset>(StringComparer.Ordinal)
        {
            ["a1"] = new() { AssetId = "a1", RelativePath = "a1.png", ContentHash = new string('1', 64), Kind = TabletAssetKind.CardFront, SourceFileId = "f1", SourcePageNumber = 1 },
            ["a2"] = new() { AssetId = "a2", RelativePath = "a2.png", ContentHash = new string('2', 64), Kind = TabletAssetKind.CardFront, SourceFileId = "f1", SourcePageNumber = 1 },
            ["a3"] = new() { AssetId = "a3", RelativePath = "a3.png", ContentHash = new string('3', 64), Kind = TabletAssetKind.CardFront, SourceFileId = "f1", SourcePageNumber = 1 },
        };

        return new ScriptPackage
        {
            SchemaVersion = ScriptPackage.CurrentSchemaVersion,
            PackageId = "pkg-eval",
            Version = "1",
            Title = "轨迹评测剧本",
            PlayerCount = 4,
            ManifestHash = new string('m', 64),
            ContentHash = new string('c', 64),
            SourceFiles = files,
            Spans = spans,
            Segments = segments,
            Roles =
            [
                new RoleIndex { RoleId = "小野可可", PrivateMaterialRef = "小野可可本", SourceSpanIds = ["sp1"] },
                new RoleIndex { RoleId = "森田木果", PrivateMaterialRef = "森田木果本", SourceSpanIds = ["sp1"] },
            ],
            Phases =
            [
                new ScriptPhase
                {
                    PhaseId = "step-1.4",
                    Title = "单独搜证",
                    PublicSegmentIds = ["seg-pub"],
                    AllowedActions = [PublicAction.Start, PublicAction.Advance, PublicAction.Pause],
                    Conditions = ["完成暗室听音"],
                    MaterialIds = [],
                    IsVotePhase = false,
                    IsRevealPhase = false,
                    SourceSpanIds = ["sp1"],
                    SourceRef = "p.1",
                    AudioCues =
                    [
                        new PhaseAudioCue("sfx-prologue-1", "spoiler", "audio/森田木果.mp3", "该角色进暗室时播放。", "森田木果"),
                        new PhaseAudioCue("sfx-prologue-2", "spoiler", "audio/小野可可.mp3", "该角色进暗室时播放。", "小野可可"),
                    ],
                },
                new ScriptPhase
                {
                    PhaseId = "step-1.5",
                    Title = "搜证发卡",
                    PublicSegmentIds = [],
                    AllowedActions = [PublicAction.ReleaseMaterials, PublicAction.Advance, PublicAction.Pause],
                    Conditions = ["完成发卡"],
                    MaterialIds = ["手机解锁后", "搜索结果"],
                    IsVotePhase = false,
                    IsRevealPhase = false,
                    SourceSpanIds = ["sp1"],
                    SourceRef = "p.2",
                    PhaseRules = ["两种破门工具至少发出一种，否则玩家无法逃生。"],
                },
            ],
            Materials =
            [
                new Material { MaterialId = "手机解锁后", Label = "手机解锁后", SourceSpanIds = ["sp1"] },
                new Material { MaterialId = "搜索结果", Label = "搜索结果", SourceSpanIds = ["sp1"] },
            ],
            Truth = new TruthSection { RevealedSegmentIds = ["seg-truth"], PrivateText = "EVAL-TRUTH-SECRET 绝密真相。", IsConfirmedByHuman = true },
            Validation = PackageValidationState.Ready,
            Tablet = new TabletManifest
            {
                ManifestVersion = TabletManifest.CurrentManifestVersion,
                AssetRootFingerprint = new string('t', 64),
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

    private sealed class TrajectoryGateway(string reply) : IMagpieGateway
    {
        public List<MagpieCompletionRequest> CapturedRequests { get; } = [];
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["eval-model"]);
        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            CapturedRequests.Add(request);
            return Task.FromResult(reply);
        }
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
