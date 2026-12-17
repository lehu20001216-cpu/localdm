using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;
using LocalDm.Core.Import;

namespace LocalDm.Tests;

public sealed class TopicHintCoreTests
{
    private static ScriptPhase PhaseWith(params PhaseCheckpoint[] checkpoints) => new()
    {
        PhaseId = "phase-1",
        Title = "第一轮讨论",
        PublicSegmentIds = [],
        AllowedActions = [PublicAction.Advance],
        Conditions = [],
        MaterialIds = [],
        IsVotePhase = false,
        IsRevealPhase = false,
        SourceSpanIds = [],
        Checkpoints = checkpoints,
    };

    private static IReadOnlyDictionary<string, CheckpointProgress> Progress(
        params (string Id, CheckpointStatus Status, int Level)[] entries) =>
        entries.ToDictionary(
            e => e.Id,
            e => new CheckpointProgress("phase-1", e.Id, e.Status, e.Level, DateTimeOffset.UtcNow),
            StringComparer.Ordinal);

    [Fact]
    public void Exhausted_unsolved_first_checkpoint_falls_through_to_second()
    {
        var phase = PhaseWith(
            new PhaseCheckpoint("cp-1", "目标一", "轻1", "中1", "重1", RequiredToAdvance: true, TopicLabel: "动机"),
            new PhaseCheckpoint("cp-2", "目标二", "轻2", "中2", "重2", RequiredToAdvance: false, TopicLabel: "凶器"));

        var selection = PhaseHintSelector.SelectNextHint(
            phase,
            Progress(("cp-1", CheckpointStatus.OffTrack, 3)));

        Assert.Equal("cp-2", selection?.CheckpointId);
        Assert.Equal(1, selection?.HintLevel);
        Assert.Equal("轻2", selection?.Hint);
    }

    [Fact]
    public void All_checkpoints_exhausted_returns_null()
    {
        var phase = PhaseWith(
            new PhaseCheckpoint("cp-1", "目标一", "轻1", TopicLabel: "动机"),
            new PhaseCheckpoint("cp-2", "目标二", "轻2", TopicLabel: "凶器"));

        var selection = PhaseHintSelector.SelectNextHint(
            phase,
            Progress(
                ("cp-1", CheckpointStatus.OffTrack, 3),
                ("cp-2", CheckpointStatus.Untouched, 3)));

        Assert.Null(selection);
    }

    [Fact]
    public void Specified_topic_advances_only_that_topic_and_returns_null_when_exhausted_or_missing()
    {
        var phase = PhaseWith(
            new PhaseCheckpoint("cp-1", "目标一", "轻1", "中1", RequiredToAdvance: true, TopicLabel: "动机"),
            new PhaseCheckpoint("cp-2", "目标二", "轻2", "中2", RequiredToAdvance: false, TopicLabel: "凶器"));

        var s1 = PhaseHintSelector.SelectNextHint(phase, Progress(), "凶器");
        Assert.Equal("cp-2", s1?.CheckpointId);
        Assert.Equal(1, s1?.HintLevel);

        var s2 = PhaseHintSelector.SelectNextHint(
            phase,
            Progress(("cp-2", CheckpointStatus.Untouched, 1)),
            "凶器");
        Assert.Equal("cp-2", s2?.CheckpointId);
        Assert.Equal(2, s2?.HintLevel);

        // 凶器已给完（只有轻/中两档，已给到 2 档）：返回 null，不许改给「动机」
        var exhausted = PhaseHintSelector.SelectNextHint(
            phase,
            Progress(("cp-2", CheckpointStatus.Untouched, 2)),
            "凶器");
        Assert.Null(exhausted);

        // 不存在的议题也返回 null
        Assert.Null(PhaseHintSelector.SelectNextHint(phase, Progress(), "不存在的议题"));
    }

    [Fact]
    public void Available_hint_topics_filters_solved_exhausted_blank_and_deduplicates_in_declaration_order()
    {
        var phase = PhaseWith(
            new PhaseCheckpoint("cp-1", "目标一", "轻1", TopicLabel: "动机"),
            new PhaseCheckpoint("cp-2", "目标二", "轻2", TopicLabel: "凶器"),
            new PhaseCheckpoint("cp-3", "目标三", "轻3", TopicLabel: "凶器"),
            new PhaseCheckpoint("cp-4", "目标四", "轻4", TopicLabel: null),
            new PhaseCheckpoint("cp-5", "目标五", "轻5", TopicLabel: "   "),
            new PhaseCheckpoint("cp-6", "目标六", "轻6", TopicLabel: "不在场证明"),
            new PhaseCheckpoint("cp-7", "目标七", "轻7", TopicLabel: "作案时间"));

        var topics = PhaseHintSelector.AvailableHintTopics(
            phase,
            Progress(
                ("cp-1", CheckpointStatus.Solved, 0),
                ("cp-6", CheckpointStatus.OffTrack, 3)));

        Assert.Equal(["凶器", "作案时间"], topics);
    }

    [Fact]
    public void Legacy_checkpoint_json_without_topic_label_deserializes_and_omits_null_on_serialize()
    {
        const string legacyJson = """
            {
              "CheckpointId": "cp-legacy",
              "Goal": "确认作案手法",
              "LightHint": "看看门锁",
              "MediumHint": null,
              "HeavyHint": null,
              "RequiredToAdvance": true
            }
            """;

        var cp = JsonSerializer.Deserialize<PhaseCheckpoint>(legacyJson);
        Assert.NotNull(cp);
        Assert.Null(cp!.TopicLabel);

        var reserialized = JsonSerializer.Serialize(cp);
        Assert.DoesNotContain("TopicLabel", reserialized, StringComparison.Ordinal);
    }

    [Fact]
    public void Flow_spoiler_check_flags_topic_label_copying_truth()
    {
        var flow = new ScriptFlow
        {
            Steps =
            [
                new ScriptFlowStep
                {
                    StepId = "talk-1",
                    Title = "第一轮讨论",
                    Kind = ScriptStepKind.Talk,
                    SourceRef = "组织手册 第 1 页",
                    Checkpoints =
                    [
                        new PhaseCheckpoint("cp-1", "无剧透目标", TopicLabel: "书房暗格里的毒药瓶")
                    ]
                }
            ]
        };

        var hits = FlowSpoilerCheck.Check(flow, ["凶手把药粉藏在书房暗格里的毒药瓶中。"]);
        Assert.NotEmpty(hits);
    }

    [Fact]
    public void Hint_topic_states_reports_tiers_exhausted_and_solved_while_keeping_available_topics_compatible()
    {
        var phase = PhaseWith(
            new PhaseCheckpoint("cp-secret-1", "绝密目标一", "轻1", "中1", "重1", TopicLabel: "动机"),
            new PhaseCheckpoint("cp-secret-2", "绝密目标二", "轻2", "中2", null, TopicLabel: "凶器"),
            new PhaseCheckpoint("cp-secret-3", "绝密目标三", "轻3", null, "重3", TopicLabel: "时间线"),
            new PhaseCheckpoint("cp-secret-4", "绝密目标四", "轻4", "中4", "重4", TopicLabel: "不在场证明"),
            new PhaseCheckpoint("cp-secret-5", "绝密目标五", null, null, null, TopicLabel: "无提示项"),
            new PhaseCheckpoint("cp-secret-6", "绝密目标六", "轻6", TopicLabel: "   "));

        var progress = Progress(
            ("cp-secret-1", CheckpointStatus.Untouched, 1),
            ("cp-secret-2", CheckpointStatus.OffTrack, 2),
            ("cp-secret-3", CheckpointStatus.Untouched, 1),
            ("cp-secret-4", CheckpointStatus.Solved, 1));

        var states = PhaseHintSelector.HintTopicStates(phase, progress);
        Assert.Equal(
            [
                new HintTopicState("动机", 1, 3, IsExhausted: false, IsSolved: false),
                new HintTopicState("凶器", 2, 2, IsExhausted: true, IsSolved: false),
                new HintTopicState("时间线", 1, 2, IsExhausted: false, IsSolved: false),
                new HintTopicState("不在场证明", 1, 3, IsExhausted: false, IsSolved: true),
            ],
            states);

        // AvailableHintTopics keeps backward compatibility: drops solved and exhausted topics
        var available = PhaseHintSelector.AvailableHintTopics(phase, progress);
        Assert.Equal(["动机", "时间线"], available);
    }

    [Fact]
    public void Hint_topic_states_serialization_never_leaks_checkpoint_id_goal_or_hint_text()
    {
        var phase = PhaseWith(
            new PhaseCheckpoint(
                "cp-ultra-secret-id",
                "真凶在书房调包了毒药瓶",
                "绝密轻提示内容",
                "绝密中提示内容",
                "绝密重提示内容",
                TopicLabel: "书房线索"));

        var states = PhaseHintSelector.HintTopicStates(
            phase,
            Progress(("cp-ultra-secret-id", CheckpointStatus.Untouched, 1)));

        var state = Assert.Single(states);
        var propNames = typeof(HintTopicState).GetProperties().Select(p => p.Name).OrderBy(n => n).ToArray();
        Assert.Equal(
            ["HintLevelGiven", "IsExhausted", "IsSolved", "MaxHintLevel", "TopicLabel"],
            propNames);

        var json = JsonSerializer.Serialize(state, new JsonSerializerOptions
        {
            Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        });
        Assert.Contains("书房线索", json, StringComparison.Ordinal);
        Assert.DoesNotContain("cp-ultra-secret-id", json, StringComparison.Ordinal);
        Assert.DoesNotContain("真凶在书房调包了毒药瓶", json, StringComparison.Ordinal);
        Assert.DoesNotContain("绝密轻提示内容", json, StringComparison.Ordinal);
        Assert.DoesNotContain("绝密中提示内容", json, StringComparison.Ordinal);
        Assert.DoesNotContain("绝密重提示内容", json, StringComparison.Ordinal);
    }
}
