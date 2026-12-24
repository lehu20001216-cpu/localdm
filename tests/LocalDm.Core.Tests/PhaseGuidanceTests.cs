using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Tablet;

namespace LocalDm.Tests;

public sealed class PhaseGuidanceTests
{
    private static ScriptPackage BuildThreePhasePackage(
        IReadOnlyDictionary<string, TabletGroupPreparationState>? groups = null,
        IReadOnlyList<PhaseCheckpoint>? phase1Checkpoints = null)
    {
        var basePkg = SyntheticPackage.Create();
        var phases = new[]
        {
            new ScriptPhase
            {
                PhaseId = "p1",
                Title = "第一环",
                Hint = "先看第一批材料",
                PublicSegmentIds = [],
                Conditions = [],
                IsVotePhase = false,
                IsRevealPhase = false,
                SourceSpanIds = [],
                AllowedActions = [PublicAction.Start, PublicAction.Advance],
                MaterialIds = ["2.线索/上 10/甲组", "2.线索/上 10/乙组"],
                AdvanceLabel = "进入第二环",
                Checkpoints = phase1Checkpoints,
            },
            new ScriptPhase
            {
                PhaseId = "p2",
                Title = "第二环",
                Hint = "补充看看新材料",
                PublicSegmentIds = [],
                Conditions = [],
                IsVotePhase = false,
                IsRevealPhase = false,
                SourceSpanIds = [],
                AllowedActions = [PublicAction.Advance],
                MaterialIds = ["2.线索/上 10/乙组", "2.线索/下 20/甲组"],
                AdvanceLabel = "进入第三环",
            },
            new ScriptPhase
            {
                PhaseId = "p3",
                Title = "第三环",
                Hint = "整理已知信息",
                PublicSegmentIds = [],
                Conditions = [],
                IsVotePhase = false,
                IsRevealPhase = false,
                SourceSpanIds = [],
                AllowedActions = [PublicAction.Advance],
                MaterialIds = ["2.线索/上 10/甲组", "2.线索/下 20/甲组"],
                AdvanceLabel = "进入复盘",
            },
        };

        var cardMap = new Dictionary<string, TabletCard>(StringComparer.Ordinal)
        {
            ["c1"] = new TabletCard
            {
                CardId = "c1",
                DisplayName = "卡片一",
                GroupName = "2.线索/上 10/甲组",
                FrontAssetId = "a1",
                SourceOrder = 1,
                PreparationState = TabletCardPreparationState.Ready,
            },
            ["c2"] = new TabletCard
            {
                CardId = "c2",
                DisplayName = "卡片二",
                GroupName = "2.线索/上 10/乙组",
                FrontAssetId = "a2",
                SourceOrder = 1,
                PreparationState = TabletCardPreparationState.Ready,
            },
            ["c3"] = new TabletCard
            {
                CardId = "c3",
                DisplayName = "卡片三",
                GroupName = "2.线索/下 20/甲组",
                FrontAssetId = "a3",
                SourceOrder = 1,
                PreparationState = TabletCardPreparationState.Ready,
            },
        };

        var manifest = new TabletManifest
        {
            ManifestVersion = TabletManifest.CurrentManifestVersion,
            AssetRootFingerprint = new string('0', 64),
            Assets = new Dictionary<string, TabletAsset>(StringComparer.Ordinal),
            Groups = groups ?? new Dictionary<string, TabletGroupPreparationState>(StringComparer.Ordinal)
            {
                ["2.线索/上 10/甲组"] = new TabletGroupPreparationState { GroupName = "2.线索/上 10/甲组", Readiness = TabletGroupReadiness.Ready, DisplayName = "第一轮甲组", SortOrder = 0 },
                ["2.线索/上 10/乙组"] = new TabletGroupPreparationState { GroupName = "2.线索/上 10/乙组", Readiness = TabletGroupReadiness.Ready, DisplayName = "第一轮乙组", SortOrder = 1 },
                ["2.线索/下 20/甲组"] = new TabletGroupPreparationState { GroupName = "2.线索/下 20/甲组", Readiness = TabletGroupReadiness.Ready, DisplayName = "第二轮甲组", SortOrder = 2 },
            },
            Cards = cardMap,
        };

        return basePkg with
        {
            Phases = phases,
            Tablet = manifest,
        };
    }

    private static Session StartSession(ScriptPackage pkg)
    {
        var s = new Session
        {
            SessionId = "s-guidance",
            PackageId = pkg.PackageId,
            PackageVersion = pkg.Version,
            ManifestHash = pkg.ManifestHash,
            State = SessionState.Prepared,
            Revision = 0,
            CurrentPhaseId = pkg.Phases[0].PhaseId,
            ReleasedMaterialIds = [],
        };
        return GameEngine.Apply(s, pkg, new GameCommand
        {
            SessionId = s.SessionId,
            Type = GameCommandType.Start,
            ExpectedRevision = 0,
            OperationId = "op-start",
        });
    }

    private static PublicFeedSnapshot EmptyFeed(string sessionId) => new()
    {
        SessionId = sessionId,
        Messages = [],
        NextSequence = 0,
    };

    [Fact]
    public void Remaining_checkpoint_labels_match_public_source_and_clear_when_solved()
    {
        var checkpoints = new[]
        {
            new PhaseCheckpoint("cp1", "内部目标一", RequiredToAdvance: true, TopicLabel: "时间线核对"),
            new PhaseCheckpoint("cp2", "内部目标二", RequiredToAdvance: true, TopicLabel: null),
            new PhaseCheckpoint("cp3", "可选目标", RequiredToAdvance: false, TopicLabel: "附加事项"),
        };
        var pkg = BuildThreePhasePackage(phase1Checkpoints: checkpoints);
        var session = StartSession(pkg);

        var blocked = TabletUiProjector.Project(pkg, session, EmptyFeed(session.SessionId), false, false, null);
        Assert.Equal(2, blocked.RemainingCheckpoints);
        // 没有公开议题名的不列名字，也绝不拿内部目标顶上。
        Assert.Equal(["时间线核对"], blocked.RemainingCheckpointLabels);
        Assert.True(blocked.CanOverrideCheckpointGate);
        Assert.False(blocked.CanAdvanceNow);
        Assert.DoesNotContain("内部目标", string.Join(" ", blocked.RemainingCheckpointLabels));

        var partial = new Dictionary<string, CheckpointProgress>
        {
            ["cp1"] = new CheckpointProgress("p1", "cp1", CheckpointStatus.Solved, 0, DateTimeOffset.UtcNow),
        };
        var half = TabletUiProjector.Project(pkg, session, EmptyFeed(session.SessionId), false, false, partial);
        Assert.Equal(1, half.RemainingCheckpoints);
        Assert.Empty(half.RemainingCheckpointLabels);

        var allSolved = new Dictionary<string, CheckpointProgress>
        {
            ["cp1"] = new CheckpointProgress("p1", "cp1", CheckpointStatus.Solved, 0, DateTimeOffset.UtcNow),
            ["cp2"] = new CheckpointProgress("p1", "cp2", CheckpointStatus.Solved, 0, DateTimeOffset.UtcNow),
        };
        var clear = TabletUiProjector.Project(pkg, session, EmptyFeed(session.SessionId), false, false, allSolved);
        Assert.Equal(0, clear.RemainingCheckpoints);
        Assert.Empty(clear.RemainingCheckpointLabels);
        Assert.False(clear.CanOverrideCheckpointGate);
        Assert.True(clear.CanAdvanceNow);
    }

    [Fact]
    public void Phase_new_clue_groups_only_include_newly_added_groups_across_phases()
    {
        var pkg = BuildThreePhasePackage();
        var s1 = StartSession(pkg);
        var p1 = TabletUiProjector.Project(pkg, s1, EmptyFeed(s1.SessionId), false, false);
        Assert.NotNull(p1.PhaseNewClueGroups);
        Assert.Equal(
            [("2.线索/上 10/甲组", "第一轮甲组"), ("2.线索/上 10/乙组", "第一轮乙组")],
            p1.PhaseNewClueGroups!.Select(g => (g.GroupName, g.DisplayName)).ToArray());

        var s2 = GameEngine.Apply(s1, pkg, new GameCommand
        {
            SessionId = s1.SessionId,
            Type = GameCommandType.Advance,
            ExpectedRevision = s1.Revision,
            OperationId = "op-adv-2",
        });
        var p2 = TabletUiProjector.Project(pkg, s2, EmptyFeed(s2.SessionId), false, false);
        Assert.Equal(
            [("2.线索/下 20/甲组", "第二轮甲组")],
            p2.PhaseNewClueGroups!.Select(g => (g.GroupName, g.DisplayName)).ToArray());

        var s3 = GameEngine.Apply(s2, pkg, new GameCommand
        {
            SessionId = s2.SessionId,
            Type = GameCommandType.Advance,
            ExpectedRevision = s2.Revision,
            OperationId = "op-adv-3",
        });
        var p3 = TabletUiProjector.Project(pkg, s3, EmptyFeed(s3.SessionId), false, false);
        Assert.NotNull(p3.PhaseNewClueGroups);
        Assert.Empty(p3.PhaseNewClueGroups!);
    }

    [Fact]
    public void Duplicate_display_names_are_disambiguated_and_missing_names_clean_slashes()
    {
        var groups = new Dictionary<string, TabletGroupPreparationState>(StringComparer.Ordinal)
        {
            ["2.线索/上 10/甲组"] = new TabletGroupPreparationState { GroupName = "2.线索/上 10/甲组", Readiness = TabletGroupReadiness.Ready, DisplayName = "同名线索", SortOrder = 0 },
            ["2.线索/上 10/乙组"] = new TabletGroupPreparationState { GroupName = "2.线索/上 10/乙组", Readiness = TabletGroupReadiness.Ready, DisplayName = "同名线索", SortOrder = 1 },
            ["2.线索/下 20/甲组"] = new TabletGroupPreparationState { GroupName = "2.线索/下 20/甲组", Readiness = TabletGroupReadiness.Ready, DisplayName = null, SortOrder = 2 },
        };
        var pkg = BuildThreePhasePackage(groups: groups);
        var s1 = StartSession(pkg);

        var p1 = TabletUiProjector.Project(pkg, s1, EmptyFeed(s1.SessionId), false, false);
        var p1Names = p1.PhaseNewClueGroups!.Select(g => g.DisplayName).ToArray();
        Assert.Equal(2, p1Names.Length);
        Assert.Equal(2, p1Names.Distinct(StringComparer.Ordinal).Count());

        var s2 = GameEngine.Apply(s1, pkg, new GameCommand
        {
            SessionId = s1.SessionId,
            Type = GameCommandType.Advance,
            ExpectedRevision = s1.Revision,
            OperationId = "op-adv-2",
        });
        var p2 = TabletUiProjector.Project(pkg, s2, EmptyFeed(s2.SessionId), false, false);
        var cleanName = Assert.Single(p2.PhaseNewClueGroups!).DisplayName;
        Assert.DoesNotContain("/", cleanName);
        Assert.DoesNotContain("\\", cleanName);
    }

    [Fact]
    public void Package_with_unorganized_groups_takes_the_names_the_tablet_catalog_shows()
    {
        var source = BuildThreePhasePackage();
        var organized = source with { Tablet = source.Tablet! with { Groups = source.Tablet.Groups.ToDictionary(
            g => g.Key, g => g.Value with { DisplayName = "整理" + g.Value.DisplayName![^2..^1] + g.Value.SortOrder }, StringComparer.Ordinal) } };
        var raw = BuildThreePhasePackage(groups: organized.Tablet!.Groups.ToDictionary(
            g => g.Key, g => g.Value with { DisplayName = null, SortOrder = null }, StringComparer.Ordinal));
        var catalog = TabletQueries.BuildCatalog(organized.Tablet);

        var named = TabletQueries.WithCatalogGroupNames(raw, catalog);

        Assert.Equal(["第一轮甲组", "第一轮乙组"],
            TabletQueries.ResolveCurrentPhaseNewClueGroups(raw, "p1").Select(g => g.DisplayName));
        Assert.Equal(catalog.Take(2).Select(c => c.GroupDisplayName),
            TabletQueries.ResolveCurrentPhaseNewClueGroups(named, "p1").Select(g => g.DisplayName));
        Assert.Equal(catalog.Select(c => (c.GroupName, c.GroupDisplayName)),
            TabletQueries.BuildCatalog(named.Tablet!).Select(c => (c.GroupName, c.GroupDisplayName)));
    }

    [Fact]
    public void Host_narration_context_uses_display_names_instead_of_raw_slash_paths()
    {
        var pkg = BuildThreePhasePackage();
        var s1 = StartSession(pkg);

        var grounding = HostNarration.BuildGroundingText(pkg, s1);
        Assert.Contains("第一轮甲组", grounding);
        Assert.Contains("第一轮乙组", grounding);
        Assert.DoesNotContain("2.线索/上 10/甲组", grounding);
        Assert.DoesNotContain("2.线索/上 10/乙组", grounding);

        var prompt = HostNarration.BuildAskUserMessage(
            pkg,
            s1,
            "现在看哪组线索？",
            modelId: null,
            memo: null);
        Assert.Contains("第一轮甲组", prompt);
        Assert.Contains("第一轮乙组", prompt);
        Assert.DoesNotContain("2.线索/上 10/甲组", prompt);
        Assert.DoesNotContain("2.线索/上 10/乙组", prompt);
    }

    [Fact]
    public void Legacy_json_without_new_fields_deserializes_safely()
    {
        const string legacyJson = """
        {
          "sessionId": "s1",
          "title": "旧局",
          "state": "Playing",
          "revision": 1,
          "phaseId": "p1",
          "phaseTitle": "第一环",
          "phaseIndex": 1,
          "phaseCount": 2,
          "phases": [],
          "controls": [],
          "controlsNote": "",
          "releasedMaterialCount": 0,
          "messages": [],
          "nextSequence": 0,
          "hostBusy": false,
          "hostSpeaking": false
        }
        """;
        var parsed = JsonSerializer.Deserialize<TabletUiProjection>(legacyJson, new JsonSerializerOptions
        {
            PropertyNameCaseInsensitive = true,
        });
        Assert.NotNull(parsed);
        Assert.Empty(parsed!.RemainingCheckpointLabels);
        Assert.Null(parsed.PhaseNewClueGroups);
    }
}
