using System.IO;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;
using LocalDm.Infrastructure.Storage;
using Microsoft.Data.Sqlite;

namespace LocalDm.Tests;

/// <summary>
/// 阶段暗表 + 三级渐进提示 + 阶段切片软内容 + 单轮协议扩展的后端验证：
/// ① 〔记进度：…〕与〔提议：播音频|id=…〕的解析、流式暂扣与正文零泄漏；
/// ② 提示选择器逐档推进（轻→中→重、不跳档、已解跳过、全解返回 null）；
/// ③ 主持上下文只注入当前环节的规则/勘误/暗表；
/// ④ 暗表进度的落盘、幂等覆盖与按局隔离。
/// </summary>
public sealed class PhaseChecklistAndHintTests : IDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(),
        "localdm-phasecheck-" + Guid.NewGuid().ToString("N"));

    public PhaseChecklistAndHintTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        SqliteConnection.ClearAllPools();
        try
        {
            Directory.Delete(_root, recursive: true);
        }
        catch (IOException)
        {
            // 清理失败不影响断言结论
        }
    }

    // ── ① 协议增量：解析、暂扣、零泄漏 ────────────────────────────────

    [Theory]
    [InlineData("untouched", CheckpointStatus.Untouched)]
    [InlineData("off_track", CheckpointStatus.OffTrack)]
    [InlineData("solved", CheckpointStatus.Solved)]
    public void Progress_tag_is_parsed_and_stripped_from_the_reply(string state, CheckpointStatus expected)
    {
        var result = HostReplyProtocol.Extract($"好的，我记下了。\n〔记进度：id=cp-1|state={state}〕\n");

        Assert.Equal("好的，我记下了。", result.Text);
        Assert.True(result.HadProtocolLine);
        Assert.Null(result.Proposal);
        var update = Assert.Single(result.ProgressUpdates);
        Assert.Equal("cp-1", update.CheckpointId);
        Assert.Equal(expected, update.Status);
    }

    [Fact]
    public void Malformed_progress_tag_is_removed_without_recording_anything()
    {
        // 少了 state：整行被剥掉（绝不泄漏到屏幕），但不登记进度，也不报错。
        var result = HostReplyProtocol.Extract("我们还在第一幕。\n〔记进度：id=cp-1〕");

        Assert.Equal("我们还在第一幕。", result.Text);
        Assert.Empty(result.ProgressUpdates);
    }

    [Fact]
    public void Repeated_state_for_the_same_checkpoint_keeps_the_last_line()
    {
        var result = HostReplyProtocol.Extract(
            "〔记进度：id=cp-1|state=off_track〕\n〔记进度：id=cp-1|state=solved〕\n〔记进度：id=cp-2|state=untouched〕");

        Assert.Equal(string.Empty, result.Text);
        Assert.Equal(2, result.ProgressUpdates.Count);
        Assert.Equal(CheckpointStatus.Solved, result.ProgressUpdates[0].Status);
        Assert.Equal("cp-2", result.ProgressUpdates[1].CheckpointId);
    }

    [Fact]
    public void Streaming_preview_holds_back_an_unclosed_progress_tag()
    {
        // 流式中间态：尾部这一行还没闭合，必须整行暂扣，不能把半截标签漏到屏幕上。
        var preview = HostReplyProtocol.ExtractPreview("好的，我记下了。\n〔记进度：id=cp-1|state=sol");

        Assert.Equal("好的，我记下了。", preview);
    }

    [Fact]
    public void Spoiler_cue_proposal_parses_and_maps_to_an_action_card()
    {
        var result = HostProposal.Extract("这一段可以放真相录音。\n〔提议：播音频|id=cue-truth-1〕");

        Assert.Equal("这一段可以放真相录音。", result.Text);
        Assert.Equal(HostProposalKind.PlaySpoilerCue, result.Proposal?.Kind);
        Assert.Equal("cue-truth-1", result.Proposal?.CueId);
        Assert.Null(result.Proposal?.MaterialId);

        var block = HostReplyProtocol.ToActionCardBlock(result.Proposal!);
        Assert.Equal(nameof(HostProposalKind.PlaySpoilerCue), block.ProposalKind);
        Assert.Equal("播放音频 cue-truth-1", block.Label);
    }

    [Fact]
    public void Progress_tag_never_reaches_tts_or_memory_text()
    {
        // 屏幕、TTS 与记忆都吃 Extract 之后的 Text：这里断言它逐字只剩正文。
        const string reply = "你们已经查到走廊了，可以继续。\n〔记进度：id=cp-2|state=solved〕";
        var result = HostReplyProtocol.Extract(reply);

        Assert.DoesNotContain("〔", result.Text, StringComparison.Ordinal);
        Assert.DoesNotContain("记进度", result.Text, StringComparison.Ordinal);
        Assert.DoesNotContain("state=", result.Text, StringComparison.Ordinal);
    }

    [Fact]
    public void New_phase_slice_fields_stay_out_of_the_serialized_package_when_unset()
    {
        // 旧剧本包反序列化：没写这一段就是 null，写出来的 JSON 里也不出现这些键。
        var phase = new ScriptPhase
        {
            PhaseId = "phase-1",
            Title = "第一幕",
            PublicSegmentIds = [],
            AllowedActions = [],
            Conditions = [],
            MaterialIds = [],
            IsVotePhase = false,
            IsRevealPhase = false,
            SourceSpanIds = [],
        };

        var json = JsonSerializer.Serialize(phase);

        Assert.DoesNotContain("Checkpoints", json, StringComparison.Ordinal);
        Assert.DoesNotContain("PhaseErrata", json, StringComparison.Ordinal);
        Assert.DoesNotContain("PhaseRules", json, StringComparison.Ordinal);
        Assert.DoesNotContain("AudioCues", json, StringComparison.Ordinal);
        Assert.Null(phase.Checkpoints);
    }

    // ── ② 三级渐进提示：逐档推进 ───────────────────────────────────

    [Fact]
    public void Hint_progression_walks_light_then_medium_then_heavy_without_skipping()
    {
        var phase = HintPhase();

        var level1 = PhaseHintSelector.SelectNextHint(phase, EmptyProgress());
        Assert.Equal(1, level1?.HintLevel);
        Assert.Equal("轻提示", level1?.Hint);

        var level2 = PhaseHintSelector.SelectNextHint(phase, Progress(("cp-1", CheckpointStatus.Untouched, 1)));
        Assert.Equal(2, level2?.HintLevel);
        Assert.Equal("中提示", level2?.Hint);

        var level3 = PhaseHintSelector.SelectNextHint(phase, Progress(("cp-1", CheckpointStatus.OffTrack, 2)));
        Assert.Equal(3, level3?.HintLevel);
        Assert.Equal("重提示", level3?.Hint);

        // 重档已经给过：这一环没有别的问题可给了，返回 null，不重复同一句话。
        Assert.Null(PhaseHintSelector.SelectNextHint(phase, Progress(("cp-1", CheckpointStatus.OffTrack, 3))));
    }

    [Fact]
    public void Solved_checkpoints_are_skipped()
    {
        var phase = HintPhase(
            new PhaseCheckpoint("cp-1", "第一个目标", "轻提示", "中提示", "重提示"),
            new PhaseCheckpoint("cp-2", "第二个目标", "第二目标轻提示"));

        var selection = PhaseHintSelector.SelectNextHint(
            phase,
            Progress(("cp-1", CheckpointStatus.Solved, 3), ("cp-2", CheckpointStatus.Untouched, 0)));

        Assert.Equal("cp-2", selection?.CheckpointId);
        Assert.Equal(1, selection?.HintLevel);
        Assert.Equal("第二目标轻提示", selection?.Hint);
    }

    [Fact]
    public void Required_checkpoint_wins_over_declaration_order()
    {
        var phase = HintPhase(
            new PhaseCheckpoint("cp-first", "先声明但不必须", "可选轻提示"),
            new PhaseCheckpoint("cp-required", "必过目标", "必过轻提示", RequiredToAdvance: true));

        var selection = PhaseHintSelector.SelectNextHint(phase, EmptyProgress());

        Assert.Equal("cp-required", selection?.CheckpointId);
        Assert.Equal("必过轻提示", selection?.Hint);
    }

    [Fact]
    public void All_checkpoints_solved_returns_null()
    {
        var phase = HintPhase(
            new PhaseCheckpoint("cp-1", "第一个目标", "轻提示", RequiredToAdvance: true),
            new PhaseCheckpoint("cp-2", "第二个目标", "另一条轻提示"));

        var selection = PhaseHintSelector.SelectNextHint(
            phase,
            Progress(("cp-1", CheckpointStatus.Solved, 3), ("cp-2", CheckpointStatus.Solved, 1)));

        Assert.Null(selection);
    }

    [Fact]
    public void Empty_hint_tier_is_skipped_and_missing_hints_return_null()
    {
        var phase = HintPhase(
            new PhaseCheckpoint("cp-1", "只写了重档的目标", HeavyHint: "重提示"),
            new PhaseCheckpoint("cp-2", "一档都没写的目标"));

        // 轻档没写：直接给写了的重档，不编中间那一档。
        var selection = PhaseHintSelector.SelectNextHint(phase, EmptyProgress());
        Assert.Equal("cp-1", selection?.CheckpointId);
        Assert.Equal(3, selection?.HintLevel);

        // 重档给过就没得给了：不重复，也不越到别的节点硬凑一句话。
        var afterHeavy = PhaseHintSelector.SelectNextHint(
            phase,
            Progress(("cp-1", CheckpointStatus.Untouched, 3)));
        Assert.Null(afterHeavy);
    }

    // ── ③ 阶段切片隔离 ──────────────────────────────────────────────

    [Fact]
    public void Host_context_only_carries_the_current_phase_slice()
    {
        var package = TwoActPackage();
        var session = SyntheticPackage.NewSession() with
        {
            State = SessionState.Playing,
            CurrentPhaseId = "phase-read",
        };

        var messages = HostNarration.BuildAskMessages(
            package,
            session,
            "我们查到走廊了。",
            checkpointProgress: Progress(("act1-cp1", CheckpointStatus.OffTrack, 1)));

        var combined = string.Join("\n", messages.Select(message => message.Content));

        // 第一幕的规则、勘误、暗表、音频都在。
        Assert.Contains("ACT1-RULE", combined, StringComparison.Ordinal);
        Assert.Contains("ACT1-ERRATA", combined, StringComparison.Ordinal);
        Assert.Contains("ACT1-GOAL", combined, StringComparison.Ordinal);
        Assert.Contains("act1-bgm", combined, StringComparison.Ordinal);
        // 暗表带上了当前进度与已给档位。
        Assert.Contains("走偏了", combined, StringComparison.Ordinal);
        Assert.Contains("已给提示：1 档", combined, StringComparison.Ordinal);

        // 第二幕的一切都不提前注入：勘误、规则、暗表、音频都不能出现。
        Assert.DoesNotContain("ACT2-RULE", combined, StringComparison.Ordinal);
        Assert.DoesNotContain("ACT2-ERRATA", combined, StringComparison.Ordinal);
        Assert.DoesNotContain("ACT2-GOAL", combined, StringComparison.Ordinal);
        Assert.DoesNotContain("act2-spoiler", combined, StringComparison.Ordinal);
        Assert.DoesNotContain("ACT2-LIGHT", combined, StringComparison.Ordinal);
    }

    [Fact]
    public void Hint_messages_carry_exactly_one_hint_and_forbid_going_further()
    {
        var package = TwoActPackage();
        var session = SyntheticPackage.NewSession() with
        {
            State = SessionState.Playing,
            CurrentPhaseId = "phase-read",
        };
        var phase = package.Phases.First(candidate => candidate.PhaseId == "phase-read");
        var selection = PhaseHintSelector.SelectNextHint(
            phase,
            Progress(("act1-cp1", CheckpointStatus.OffTrack, 1)));

        Assert.NotNull(selection);
        var messages = HostNarration.BuildHintMessages(package, session, selection!);
        var combined = string.Join("\n", messages.Select(message => message.Content));

        Assert.Contains("ACT1-MEDIUM", combined, StringComparison.Ordinal);
        Assert.DoesNotContain("ACT1-HEAVY", combined, StringComparison.Ordinal);
        Assert.DoesNotContain("ACT2-LIGHT", combined, StringComparison.Ordinal);
        Assert.Contains("不越档", combined, StringComparison.Ordinal);
    }

    [Fact]
    public void Progress_tags_are_documented_in_the_fixed_prompt()
    {
        // 提示词是固定模板：玩家汇报进度时要用〔记进度：…〕后台登记、正文中性回应。
        var prompt = HostNarration.FixedPromptTemplate;

        Assert.Contains("〔记进度：id=<节点编号>|state=untouched|off_track|solved〕", prompt, StringComparison.Ordinal);
        Assert.Contains("〔提议：播音频|id=<cueId>〕", prompt, StringComparison.Ordinal);
        Assert.Contains("不要主动纠正", prompt, StringComparison.Ordinal);
    }

    // ── ④ 暗表进度持久化 ─────────────────────────────────────────────

    [Fact]
    public async Task Checkpoint_progress_round_trips_and_upsert_overwrites_in_place()
    {
        var path = Path.Combine(_root, "sessions.db");
        var token = TestContext.Current.CancellationToken;
        var session = SyntheticPackage.NewSession();

        using (var store = new SessionStore(path))
        {
            await store.SaveSessionAsync(session, token);

            var first = new DateTimeOffset(2026, 1, 2, 3, 4, 5, TimeSpan.Zero);
            await store.UpsertCheckpointProgressAsync(
                session.SessionId,
                new CheckpointProgress("phase-read", "cp-1", CheckpointStatus.OffTrack, 1, first),
                token);

            var stored = Assert.Single(await store.ReadCheckpointProgressAsync(session.SessionId, token));
            Assert.Equal("phase-read", stored.PhaseId);
            Assert.Equal("cp-1", stored.CheckpointId);
            Assert.Equal(CheckpointStatus.OffTrack, stored.Status);
            Assert.Equal(1, stored.HintLevelGiven);
            Assert.Equal(first, stored.UpdatedAt);

            // 同一节点再写一次：只有一行，值被覆盖（幂等，不新增记录）。
            var second = first.AddMinutes(5);
            await store.UpsertCheckpointProgressAsync(
                session.SessionId,
                new CheckpointProgress("phase-read", "cp-1", CheckpointStatus.Solved, 3, second),
                token);

            var overwritten = Assert.Single(await store.ReadCheckpointProgressAsync(session.SessionId, token));
            Assert.Equal(CheckpointStatus.Solved, overwritten.Status);
            Assert.Equal(3, overwritten.HintLevelGiven);
            Assert.Equal(second, overwritten.UpdatedAt);
        }

        // 换一个实例重开同一个库：进度还在（真的落盘了，不是内存里的）。
        using (var reopened = new SessionStore(path))
        {
            var persisted = Assert.Single(await reopened.ReadCheckpointProgressAsync(session.SessionId, token));
            Assert.Equal(CheckpointStatus.Solved, persisted.Status);
            Assert.Equal(3, persisted.HintLevelGiven);
        }
    }

    [Fact]
    public async Task Checkpoint_progress_is_isolated_per_session_and_ordered()
    {
        var path = Path.Combine(_root, "sessions.db");
        var token = TestContext.Current.CancellationToken;
        var sessionA = SyntheticPackage.NewSession("session-a");
        var sessionB = SyntheticPackage.NewSession("session-b");
        var at = new DateTimeOffset(2026, 2, 3, 4, 5, 6, TimeSpan.Zero);

        using var store = new SessionStore(path);
        await store.SaveSessionAsync(sessionA, token);
        await store.SaveSessionAsync(sessionB, token);

        await store.UpsertCheckpointProgressAsync(
            sessionA.SessionId,
            new CheckpointProgress("phase-search", "cp-2", CheckpointStatus.Solved, 2, at),
            token);
        await store.UpsertCheckpointProgressAsync(
            sessionA.SessionId,
            new CheckpointProgress("phase-read", "cp-1", CheckpointStatus.Untouched, 0, at),
            token);

        var forA = await store.ReadCheckpointProgressAsync(sessionA.SessionId, token);
        Assert.Equal(2, forA.Count);
        // 按环节 + 节点排序：读出来就是稳定顺序，调用方不用自己再排。
        Assert.Equal("phase-read", forA[0].PhaseId);
        Assert.Equal("phase-search", forA[1].PhaseId);

        Assert.Empty(await store.ReadCheckpointProgressAsync(sessionB.SessionId, token));
    }

    // ── 夹具 ────────────────────────────────────────────────────────

    private static ScriptPhase HintPhase(params PhaseCheckpoint[] checkpoints)
    {
        var basePhase = SyntheticPackage.Create().Phases[0];
        return basePhase with
        {
            PhaseId = "phase-hint",
            Checkpoints = checkpoints.Length > 0
                ? checkpoints
                : [new PhaseCheckpoint("cp-1", "唯一目标", "轻提示", "中提示", "重提示")],
        };
    }

    private static IReadOnlyDictionary<string, CheckpointProgress> EmptyProgress() =>
        new Dictionary<string, CheckpointProgress>(StringComparer.Ordinal);

    private static IReadOnlyDictionary<string, CheckpointProgress> Progress(
        params (string CheckpointId, CheckpointStatus Status, int HintLevel)[] entries)
    {
        var progress = new Dictionary<string, CheckpointProgress>(StringComparer.Ordinal);
        foreach (var (checkpointId, status, hintLevel) in entries)
        {
            progress[checkpointId] = new CheckpointProgress(
                "phase-hint",
                checkpointId,
                status,
                hintLevel,
                DateTimeOffset.UnixEpoch);
        }

        return progress;
    }

    private static ScriptPackage TwoActPackage()
    {
        var basePackage = SyntheticPackage.Create();
        var actOne = basePackage.Phases[0] with
        {
            PhaseRules = ["ACT1-RULE 第一幕的主持规则"],
            PhaseErrata = ["ACT1-ERRATA 第一幕的勘误"],
            Checkpoints =
            [
                new PhaseCheckpoint(
                    "act1-cp1",
                    "ACT1-GOAL 第一幕的目标",
                    "ACT1-LIGHT 第一幕轻提示",
                    "ACT1-MEDIUM 第一幕中提示",
                    "ACT1-HEAVY 第一幕重提示",
                    RequiredToAdvance: true),
            ],
            AudioCues = [new PhaseAudioCue("act1-bgm", "bgm", "audio/act1-bgm.mp3")],
        };
        var actTwo = basePackage.Phases[1] with
        {
            PhaseRules = ["ACT2-RULE 第二幕的主持规则"],
            PhaseErrata = ["ACT2-ERRATA 第二幕的勘误"],
            Checkpoints =
            [
                new PhaseCheckpoint("act2-cp1", "ACT2-GOAL 第二幕的目标", "ACT2-LIGHT 第二幕轻提示"),
            ],
            AudioCues = [new PhaseAudioCue("act2-spoiler", "spoiler", "audio/act2-spoiler.mp3", "揭秘后才能播")],
        };

        return basePackage with
        {
            Phases = [actOne, actTwo, .. basePackage.Phases.Skip(2)],
        };
    }
}
