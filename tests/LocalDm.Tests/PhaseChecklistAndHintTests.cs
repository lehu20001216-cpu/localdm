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
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;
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

    // ── ⑤ 端到端接线：HostViewModel + PC 路由 + 平板 /tablet/hint ──

    [Fact]
    public async Task HostViewModel_injects_current_phase_progress_and_persists_silent_updates()
    {
        var package = TwoActPackage();
        using var fixture = await CreateHostFixtureAsync(package, autoRead: true);
        var host = fixture.Host;
        var sessionId = host.Session.Session!.SessionId;
        var ct = TestContext.Current.CancellationToken;

        // 预先在第一幕节点放一条 1 档提示记录；第二幕放一条同类型记录以验证隔离
        await fixture.Store.UpsertCheckpointProgressAsync(
            sessionId,
            new CheckpointProgress("phase-read", "act1-cp1", CheckpointStatus.Untouched, 1, DateTimeOffset.UtcNow),
            ct);

        // 先放一个待确认提议，验证后续只带〔记进度：…〕的回复不会误清它
        fixture.Gateway.NextReply = "可以先倒计时。\n〔提议：倒计时|分钟=2〕";
        host.InputText = "先开两分钟倒计时";
        await host.SendAsync();
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.True(host.HasPendingCorrection);

        // 第二轮玩家汇报进度：模型回复带〔记进度：id=act1-cp1|state=off_track〕
        fixture.Tts.SpokenTexts.Clear();
        fixture.Gateway.NextReply = "好的，我记下你们目前的思路了。\n〔记进度：id=act1-cp1|state=off_track〕";
        host.InputText = "我们怀疑凶手在花园里";
        await host.SendAsync();
        await WaitUntilAsync(() => !host.IsBusy);

        // 1) 上下文仅含当前阶段暗表与进度，不含第二幕
        var lastPrompt = string.Join("\n", fixture.Gateway.Requests[^1].Messages.Select(m => m.Content));
        Assert.Contains("ACT1-RULE", lastPrompt, StringComparison.Ordinal);
        Assert.Contains("已给提示：1 档", lastPrompt, StringComparison.Ordinal);
        Assert.DoesNotContain("ACT2-RULE", lastPrompt, StringComparison.Ordinal);
        Assert.DoesNotContain("act2-spoiler", lastPrompt, StringComparison.Ordinal);

        // 2) 〔记进度：…〕静默落盘且保留已有 HintLevelGiven=1，不弹确认卡、不上屏、不进 TTS/记忆、不误清未确认提议
        Assert.True(host.HasPendingCorrection);
        Assert.Equal(["好的，我记下你们目前的思路了。"], fixture.Tts.SpokenTexts);
        var latestReply = host.Messages.Last(m => m.IsModelReply);
        Assert.Equal("好的，我记下你们目前的思路了。", latestReply.Text);
        Assert.DoesNotContain("记进度", latestReply.Text, StringComparison.Ordinal);

        var stored = Assert.Single(await fixture.Store.ReadCheckpointProgressAsync(sessionId, ct));
        Assert.Equal("phase-read", stored.PhaseId);
        Assert.Equal("act1-cp1", stored.CheckpointId);
        Assert.Equal(CheckpointStatus.OffTrack, stored.Status);
        Assert.Equal(1, stored.HintLevelGiven);

        var conversation = await fixture.Store.LoadDmConversationAsync(sessionId, ct);
        Assert.NotNull(conversation);
        Assert.DoesNotContain(conversation!.Turns, t => t.Content.Contains("记进度", StringComparison.Ordinal));
    }

    [Fact]
    public async Task RequestProgressiveHintAsync_walks_tiers_persists_level_and_handles_exhaustion_and_failure()
    {
        var package = TwoActPackage();
        using var fixture = await CreateHostFixtureAsync(package, autoRead: true);
        var host = fixture.Host;
        var sessionId = host.Session.Session!.SessionId;
        var ct = TestContext.Current.CancellationToken;

        // 先模拟一次模型失败：失败时 HintLevelGiven 不能递增
        fixture.Gateway.FailNext = true;
        await host.RequestProgressiveHintAsync();
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.Empty(await fixture.Store.ReadCheckpointProgressAsync(sessionId, ct));

        // 第 1 档（轻提示）
        fixture.Gateway.NextReply = "可以留意门边留下的脚印。";
        await host.RequestProgressiveHintAsync();
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.Contains("ACT1-LIGHT", fixture.Gateway.Requests[^1].Messages.Last().Content, StringComparison.Ordinal);
        Assert.DoesNotContain("ACT1-MEDIUM", fixture.Gateway.Requests[^1].Messages.Last().Content, StringComparison.Ordinal);
        Assert.Contains("可以留意门边留下的脚印。", fixture.Tts.SpokenTexts);
        var after1 = Assert.Single(await fixture.Store.ReadCheckpointProgressAsync(sessionId, ct));
        Assert.Equal(1, after1.HintLevelGiven);

        // 第 2 档（中提示）
        fixture.Gateway.NextReply = "脚印指向书房窗口。";
        await host.RequestProgressiveHintAsync();
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.Contains("ACT1-MEDIUM", fixture.Gateway.Requests[^1].Messages.Last().Content, StringComparison.Ordinal);
        var after2 = Assert.Single(await fixture.Store.ReadCheckpointProgressAsync(sessionId, ct));
        Assert.Equal(2, after2.HintLevelGiven);

        // 第 3 档（重提示）
        fixture.Gateway.NextReply = "窗锁是从里面反锁的。";
        await host.RequestProgressiveHintAsync();
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.Contains("ACT1-HEAVY", fixture.Gateway.Requests[^1].Messages.Last().Content, StringComparison.Ordinal);
        var after3 = Assert.Single(await fixture.Store.ReadCheckpointProgressAsync(sessionId, ct));
        Assert.Equal(3, after3.HintLevelGiven);

        // After the last authored tier, change the explanation rather than silently dropping the question.
        var requestsBefore = fixture.Gateway.Requests.Count;
        await host.RequestProgressiveHintAsync();
        Assert.Equal(requestsBefore + 1, fixture.Gateway.Requests.Count);
        Assert.Contains("换例子", fixture.Gateway.Requests[^1].Messages.Last().Content);
    }

    [Fact]
    public async Task PlaySpoilerCue_requires_manual_confirmation_and_handles_missing_cue_neutrally()
    {
        var package = TwoActPackage();
        var actOneWithSpoiler = package.Phases[0] with
        {
            AudioCues =
            [
                new PhaseAudioCue("act1-bgm", "bgm", "audio/act1-bgm.mp3"),
                new PhaseAudioCue("act1-spoiler", "spoiler", "audio/act1-spoiler.mp3", "确认后播放"),
            ],
        };
        package = package with { Phases = [actOneWithSpoiler, .. package.Phases.Skip(1)] };

        using var fixture = await CreateHostFixtureAsync(package, autoRead: false);
        var host = fixture.Host;

        fixture.Gateway.NextReply = "这段录音可以放给玩家听。\n〔提议：播音频|id=act1-spoiler〕";
        host.InputText = "可以放真相录音了吗";
        await host.SendAsync();
        await WaitUntilAsync(() => !host.IsBusy);

        // 进环节只自动投递 BGM，剧透音频仍需人工确认。
        Assert.True(host.HasPendingCorrection);
        Assert.Equal([new ShowControlCue(ShowControlCueKind.Bgm, "audio/act1-bgm.mp3")], fixture.Bus.Published);
        Assert.DoesNotContain(fixture.Bus.Published, cue => cue.Kind == ShowControlCueKind.Sfx);

        host.ConfirmCorrectionCommand.Execute(null);
        var published = Assert.Single(fixture.Bus.Published, cue => cue.Kind == ShowControlCueKind.Sfx);
        Assert.Equal(ShowControlCueKind.Sfx, published.Kind);
        Assert.Equal("audio/act1-spoiler.mp3", published.Target);
        Assert.False(host.HasPendingCorrection);

        // 找不到 cueId 时中性提示，不崩溃也不投递
        fixture.Gateway.NextReply = "尝试播放未知音频。\n〔提议：播音频|id=unknown-cue〕";
        host.InputText = "放不存在的音频";
        await host.SendAsync();
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.True(host.HasPendingCorrection);

        host.ConfirmCorrectionCommand.Execute(null);
        Assert.Equal(2, fixture.Bus.Published.Count);
        Assert.Contains("未找到", host.Status, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Private_audio_cue_never_reaches_the_show_bus_and_only_lands_in_the_target_role_chat()
    {
        var twoAct = TwoActPackage();
        var withSecondRole = twoAct with
        {
            Roles =
            [
                .. twoAct.Roles,
                new RoleIndex { RoleId = "role-2", PrivateMaterialRef = "合成角色2材料", SourceSpanIds = [] },
            ],
        };
        var actOne = withSecondRole.Phases[0] with
        {
            AudioCues =
            [
                new PhaseAudioCue("act1-bgm", "bgm", "audio/act1-bgm.mp3"),
                new PhaseAudioCue("act1-private", "sfx", "audio/act1-role-1.mp3", "只给 role-1", "role-1"),
            ],
        };
        var package = withSecondRole with { Phases = [actOne, .. withSecondRole.Phases.Skip(1)] };

        using var fixture = await CreateHostFixtureAsync(package, autoRead: false);
        var host = fixture.Host;
        var pusher = new RecordingPrivateWhisperPusher();
        host.SetPrivateWhisperPusher(pusher);
        var sessionId = host.Session.Session!.SessionId;
        var ct = TestContext.Current.CancellationToken;

        // DM 提议播这段专属音频：确认后同样不能进电脑公放。
        fixture.Gateway.NextReply = "我准备放一段只给 role-1 的录音。\n〔提议：播音频|id=act1-private〕";
        host.InputText = "放录音";
        await host.SendAsync();
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.True(host.HasPendingCorrection);

        host.ConfirmCorrectionCommand.Execute(null);
        await WaitUntilAsync(() => pusher.Messages.Count == 1);

        // 关键断言：私有音频一次都没进电脑音箱（进幕自动切公放 BGM 允许存在）。
        Assert.DoesNotContain(fixture.Bus.Published, cue =>
            cue.Target.Contains("act1-role-1", StringComparison.OrdinalIgnoreCase)
            || cue.Kind != ShowControlCueKind.Bgm);

        var delivered = Assert.Single(pusher.Messages);
        Assert.Equal("role-1", delivered.RoleId);
        var audio = Assert.IsType<AudioClipChatBlock>(Assert.Single(delivered.Message.Blocks!));
        Assert.Equal("act1-private", audio.CueId);
        Assert.Equal("/tablet/audio/act1-private", audio.Url);
        Assert.Equal("role-1", audio.TargetRoleId);

        // 定向隔离：另一个角色拉自己的私聊看不到；目标角色自己拉得到。
        Assert.Empty(await fixture.Store.ReadPrivateMessagesAsync(sessionId, "role-2", ct));
        var own = await fixture.Store.ReadPrivateMessagesAsync(sessionId, "role-1", ct);
        Assert.Contains(own, message =>
            message.Blocks?.OfType<AudioClipChatBlock>().Any(block => block.CueId == "act1-private") == true);
    }

    [Fact]
    public async Task One_click_private_audio_dispatch_is_idempotent_and_private_clue_push_stays_private()
    {
        var twoAct = TwoActPackage();
        var withSecondRole = twoAct with
        {
            Roles =
            [
                .. twoAct.Roles,
                new RoleIndex { RoleId = "role-2", PrivateMaterialRef = "合成角色2材料", SourceSpanIds = [] },
            ],
        };
        var actOne = withSecondRole.Phases[0] with
        {
            AudioCues =
            [
                new PhaseAudioCue("act1-bgm", "bgm", "audio/act1-bgm.mp3"),
                new PhaseAudioCue("act1-private", "sfx", "audio/act1-role-1.mp3", "只给 role-1", "role-1"),
            ],
        };
        var package = withSecondRole with { Phases = [actOne, .. withSecondRole.Phases.Skip(1)] };

        using var fixture = await CreateHostFixtureAsync(package, autoRead: false);
        var host = fixture.Host;
        var pusher = new RecordingPrivateWhisperPusher();
        host.SetPrivateWhisperPusher(pusher);
        var sessionId = host.Session.Session!.SessionId;
        var ct = TestContext.Current.CancellationToken;

        Assert.True(host.HasUndispatchedPrivateAudio);
        Assert.Contains("只给 role-1：待发送 · 已听完 0/1", host.PrivateAudioProgressText, StringComparison.Ordinal);
        Assert.Equal(1, await host.DispatchPhasePrivateAudioAsync(ct));
        // 幂等：再点一次不重发。
        Assert.False(host.HasUndispatchedPrivateAudio);
        Assert.Equal(0, await host.DispatchPhasePrivateAudioAsync(ct));
        Assert.Contains("只给 role-1：已送达 · 已听完 0/1", host.PrivateAudioProgressText, StringComparison.Ordinal);
        host.SetPrivateAudioReceiptSource(cueId => cueId == "act1-private" ? ["role-1"] : []);
        Assert.Contains("只给 role-1：已送达 · 已听完 1/1", host.PrivateAudioProgressText, StringComparison.Ordinal);
        Assert.Single(pusher.Messages);
        Assert.DoesNotContain(fixture.Bus.Published, cue =>
            cue.Target.Contains("act1-role-1", StringComparison.OrdinalIgnoreCase)
            || cue.Kind != ShowControlCueKind.Bgm);

        var own = await fixture.Store.ReadPrivateMessagesAsync(sessionId, "role-1", ct);
        Assert.Single(own, message =>
            message.Blocks?.OfType<AudioClipChatBlock>().Any(block => block.CueId == "act1-private") == true);

        // 定向推送线索卡：只进目标角色私聊，不进公屏。
        await host.SendPrivateClueAsync("role-1", "card-secret-1", ct);
        var afterClue = await fixture.Store.ReadPrivateMessagesAsync(sessionId, "role-1", ct);
        Assert.Contains(afterClue, message =>
            message.Blocks?.OfType<ClueCardChatBlock>().Any(block => block.Cards.Any(card => card.CardId == "card-secret-1")) == true);
        Assert.Empty(await fixture.Store.ReadPrivateMessagesAsync(sessionId, "role-2", ct));
        Assert.Equal(2, pusher.Messages.Count);
    }

    [Fact]
    public async Task PcShellCommandRouter_and_PcIpcGuard_expose_and_dispatch_request_hint()
    {
        var package = TwoActPackage();
        using var fixture = await CreateHostFixtureAsync(package, autoRead: false, startSession: false);
        var library = new LibraryViewModel(Path.Combine(_root, "packages"));
        var settingsStore = new SettingsStore(Path.Combine(_root, "settings.json"), _root);
        var setup = new SetupViewModel(settingsStore, fixture.Gateway, fixture.Tts, fixture.Director);
        var shell = new ShellViewModel(library, setup, fixture.Host);
        var router = new PcShellCommandRouter(shell);
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);

        // 未开始（Prepared）时不暴露 host.request-hint
        var prepared = router.Snapshot();
        Assert.DoesNotContain(prepared.Host.Actions, a => a.Command == "host.request-hint");

        // 开始对局后暴露「要一条提示」
        await fixture.Host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !fixture.Host.IsBusy);

        var playing = router.Snapshot();
        var hintAction = Assert.Single(playing.Host.Actions, a => a.Command == "host.request-hint");
        Assert.Equal("要一条提示", hintAction.Label);
        Assert.True(hintAction.Enabled);

        var ipcOk = guard.TryAccept(
            PcIpcGuard.DocumentUri,
            PcIpcGuard.DocumentUri,
            playing.Session.Revision,
            JsonSerializer.Serialize(new
            {
                version = 1,
                requestId = Guid.NewGuid(),
                epoch,
                revision = playing.Session.Revision,
                command = "host.request-hint",
                payload = new { },
            }),
            out var request,
            out _);
        Assert.True(ipcOk);
        Assert.Equal(PcCommand.HostRequestHint, request!.Command);

        fixture.Gateway.NextReply = "PC 端触发的轻提示。";
        var receipt = router.Dispatch(request);
        Assert.NotNull(receipt);
        await WaitUntilAsync(() => !fixture.Host.IsBusy);
        Assert.Contains(fixture.Host.Messages, m => m.Text == "PC 端触发的轻提示。");
    }

    [Fact]
    public async Task Pc_session_label_counts_active_time_and_freezes_while_paused()
    {
        var package = TwoActPackage();
        using var fixture = await CreateHostFixtureAsync(package, autoRead: false, startSession: false);
        var shell = new ShellViewModel(
            new LibraryViewModel(Path.Combine(_root, "packages")),
            new SetupViewModel(new SettingsStore(Path.Combine(_root, "settings.json"), _root), fixture.Gateway, fixture.Tts, fixture.Director),
            fixture.Host);
        var router = new PcShellCommandRouter(shell);
        var ct = TestContext.Current.CancellationToken;

        await fixture.Host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !fixture.Host.IsBusy);
        var started = router.Snapshot().Session;
        Assert.Equal("0:00", started.Label);
        Assert.Equal(true, started.SessionClockRunning);
        Assert.Equal(0, started.SessionElapsedBaseSeconds);
        Assert.False(string.IsNullOrWhiteSpace(started.SessionActiveSinceUtc));

        await Task.Delay(1100, ct);
        await fixture.Host.Session.ExecuteAsync(GameCommandType.Pause);
        await WaitUntilAsync(() => !fixture.Host.IsBusy);
        var paused = router.Snapshot().Session;
        Assert.Equal(false, paused.SessionClockRunning);
        Assert.Null(paused.SessionActiveSinceUtc);
        Assert.True(paused.SessionElapsedBaseSeconds >= 1, $"Expected >= 1s active elapsed after playing, got {paused.SessionElapsedBaseSeconds}");
        Assert.NotEqual("0:00", paused.Label);

        var pausedBase = paused.SessionElapsedBaseSeconds;
        var pausedLabel = paused.Label;
        await Task.Delay(1100, ct);
        var stillPaused = router.Snapshot().Session;
        Assert.Equal(pausedBase, stillPaused.SessionElapsedBaseSeconds);
        Assert.Equal(pausedLabel, stillPaused.Label);

        await fixture.Host.Session.ExecuteAsync(GameCommandType.Resume);
        await WaitUntilAsync(() => !fixture.Host.IsBusy);
        var resumed = router.Snapshot().Session;
        Assert.Equal(true, resumed.SessionClockRunning);
        Assert.False(string.IsNullOrWhiteSpace(resumed.SessionActiveSinceUtc));

        await Task.Delay(1100, ct);
        await fixture.Host.Session.ExecuteAsync(GameCommandType.Pause);
        await WaitUntilAsync(() => !fixture.Host.IsBusy);
        var pausedAgain = router.Snapshot().Session;
        Assert.Equal(false, pausedAgain.SessionClockRunning);
        Assert.Null(pausedAgain.SessionActiveSinceUtc);
        Assert.True(pausedAgain.SessionElapsedBaseSeconds > pausedBase, $"Expected elapsed seconds to advance past {pausedBase}, got {pausedAgain.SessionElapsedBaseSeconds}");
        Assert.NotEqual(pausedLabel, pausedAgain.Label);
    }

    [Fact]
    public async Task Tablet_hint_endpoint_enforces_role_cooldown_and_broadcasts_to_public_and_tts()
    {
        var package = TwoActPackage();
        using var fixture = await CreateHostFixtureAsync(package, autoRead: true);
        var host = fixture.Host;
        var sessionId = host.Session.Session!.SessionId;
        var ct = TestContext.Current.CancellationToken;

        var content = new HintTestTabletContent(package);
        var feedSource = new HintTestPublicFeedSource(fixture.Store, host);
        var speechBridge = new HintTestTabletSpeechBridge(host);
        var time = new SteppingTimeProvider();
        var contentRoot = Path.Combine(_root, "tablet-hint");
        Directory.CreateDirectory(contentRoot);

        await using var app = TabletWebHost.Create(
            content,
            feedSource,
            ["--urls", TabletTestEndpoint.ListenUrl],
            contentRoot,
            speech: speechBridge,
            time: time);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var client = new HttpClient(new HttpClientHandler { UseCookies = true })
            {
                BaseAddress = new Uri($"http://127.0.0.1:{port}"),
            };
            client.DefaultRequestHeaders.Add("X-LocalDm-Device", "hinttabletdevice123456");

            // 未认领角色请求 /tablet/hint -> 403 NO_ROLE
            var noRoleResp = await client.PostAsJsonAsync("/tablet/hint", new { }, ct);
            Assert.Equal(HttpStatusCode.Forbidden, noRoleResp.StatusCode);

            // 认领角色后请求 /tablet/hint -> 202 ACCEPTED，且提示上公屏并朗读
            var roleId = package.Roles[0].RoleId;
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync($"/tablet/claim?roleId={Uri.EscapeDataString(roleId)}", null, ct)).StatusCode);

            fixture.Gateway.NextReply = "平板请求的轻提示内容。";
            var okResp = await client.PostAsJsonAsync("/tablet/hint", new { }, ct);
            Assert.Equal(HttpStatusCode.Accepted, okResp.StatusCode);

            // 冷却期内防连点 -> 429 TOO_FAST（不触发第二次请求）
            var fastResp = await client.PostAsJsonAsync("/tablet/hint", new { }, ct);
            Assert.True(fastResp.StatusCode is HttpStatusCode.TooManyRequests or HttpStatusCode.Conflict);

            await WaitUntilAsync(() => !host.IsBusy);
            await WaitUntilAsync(async () =>
                (await fixture.Store.ReadPublicMessagesAsync(sessionId, 0, 50, ct)).Any(m => m.Text == "平板请求的轻提示内容。"));

            Assert.Contains("平板请求的轻提示内容。", fixture.Tts.SpokenTexts);
            var stored = Assert.Single(await fixture.Store.ReadCheckpointProgressAsync(sessionId, ct));
            Assert.Equal(1, stored.HintLevelGiven);
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }

    private async Task<HintHostFixture> CreateHostFixtureAsync(
        ScriptPackage package,
        bool autoRead,
        bool startSession = true)
    {
        var dbRoot = Path.Combine(_root, "host-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dbRoot);
        var store = new SessionStore(Path.Combine(dbRoot, "sessions.db"));
        var ct = TestContext.Current.CancellationToken;
        await store.InitializeAsync(ct);

        var settings = ToolSettings.Default with { ModelId = "test-model", AutoRead = autoRead };
        var gateway = new RecordingGateway();
        var tts = new RecordingSilentTts();
        var bus = new RecordingShowControlBus();
        var director = new HostDirector(gateway, tts, bus);
        var host = new HostViewModel(
            director,
            () => settings,
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts,
            showControlBus: bus);

        await host.LoadPackageAsync(package);
        if (startSession)
        {
            await host.Session.ExecuteAsync(GameCommandType.Start);
            await WaitUntilAsync(() => !host.IsBusy);
            // 清空开场自动播报产生的记忆/TTS，专注测当前断言
            tts.SpokenTexts.Clear();
            gateway.Requests.Clear();
        }

        return new HintHostFixture(dbRoot, host, store, gateway, tts, bus, director);
    }

    private static async Task WaitUntilAsync(Func<bool> condition)
    {
        for (var i = 0; i < 150 && !condition(); i++)
        {
            await Task.Delay(20, TestContext.Current.CancellationToken);
        }

        Assert.True(condition(), "等待异步状态变化超时。");
    }

    private static async Task WaitUntilAsync(Func<Task<bool>> condition)
    {
        for (var i = 0; i < 150 && !await condition(); i++)
        {
            await Task.Delay(20, TestContext.Current.CancellationToken);
        }

        Assert.True(await condition(), "等待异步条件超时。");
    }

    private sealed class HintHostFixture(
        string root,
        HostViewModel host,
        SessionStore store,
        RecordingGateway gateway,
        RecordingSilentTts tts,
        RecordingShowControlBus bus,
        HostDirector director) : IDisposable
    {
        public HostViewModel Host { get; } = host;
        public SessionStore Store { get; } = store;
        public RecordingGateway Gateway { get; } = gateway;
        public RecordingSilentTts Tts { get; } = tts;
        public RecordingShowControlBus Bus { get; } = bus;
        public HostDirector Director { get; } = director;

        public void Dispose()
        {
            Host.Dispose();
            Store.Dispose();
            try { Directory.Delete(root, recursive: true); } catch (IOException) { }
        }
    }

    private sealed class RecordingPrivateWhisperPusher : IPrivateWhisperPusher
    {
        public List<(string SessionId, string RoleId, PrivateMessage Message)> Messages { get; } = [];

        public void Publish(string sessionId, string roleId, PrivateMessage message) =>
            Messages.Add((sessionId, roleId, message));
    }

    private sealed class RecordingShowControlBus : IShowControlBus
    {
        public List<ShowControlCue> Published { get; } = [];
        public bool TryPublish(ShowControlCue cue) { Published.Add(cue); return true; }
        public IDisposable Subscribe(Action<ShowControlCue> subscriber) => new NoopDisposable();
        private sealed class NoopDisposable : IDisposable { public void Dispose() { } }
    }

    private sealed class RecordingGateway : IMagpieGateway
    {
        public List<MagpieCompletionRequest> Requests { get; } = [];
        public string NextReply { get; set; } = "默认测试回复。";
        public bool FailNext { get; set; }

        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["test-model"]);

        public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
            MagpieCompletionRequest request,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken)
        {
            Requests.Add(request);
            await Task.Yield();
            if (FailNext)
            {
                FailNext = false;
                yield return new MagpieStreamChunk(string.Empty);
                yield break;
            }

            yield return new MagpieStreamChunk(NextReply);
        }

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            Requests.Add(request);
            return Task.FromResult(NextReply);
        }
    }

    private sealed class RecordingSilentTts : ITtsService
    {
        public bool IsSpeaking => false;
        public List<string> SpokenTexts { get; } = [];
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [new TtsVoice { Name = "测试音色", Culture = "zh-CN" }];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken)
        {
            SpokenTexts.Add(item.SafeText);
            return Task.CompletedTask;
        }
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public void Stop() { }
    }

    private sealed class HintTestTabletContent(ScriptPackage package) : ITabletContent
    {
        public string StoryTitle => package.Title;
        public IReadOnlyList<TabletRole> Roles { get; } = package.Roles
            .Select(r => new TabletRole(r.RoleId, r.RoleId))
            .ToArray();
        public IReadOnlyList<TabletCatalogItem> Cards => [];
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = package.Roles.ToDictionary(
            r => r.RoleId,
            r => new RoleBookText
            {
                RoleId = r.RoleId,
                Chapters = [],
                SourcePageAssetIds = [],
                Confidence = new RoleBookTextConfidence { TotalBlocks = 0, EmptyOrSuspectBlocks = 0, HasSourcePages = false },
            },
            StringComparer.Ordinal);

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

    private sealed class HintTestPublicFeedSource(IPublicMessageFeed feed, HostViewModel host) : IPublicFeedSource, IAuthoritativeSessionSource
    {
        public Task<T> InvokeWithCurrentSessionAsync<T>(Func<string, T> action, CancellationToken cancellationToken) =>
            Task.FromResult(action(host.Session.Session?.SessionId ?? string.Empty));

        public async Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken)
        {
            var session = host.Session.Session;
            if (session is null)
            {
                return new PublicFeedSnapshot { SessionId = string.Empty, Messages = [], NextSequence = after };
            }

            var messages = await feed.ReadPublicMessagesAsync(session.SessionId, after, 200, cancellationToken);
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

    private sealed class HintTestTabletSpeechBridge(HostViewModel host) : ITabletSpeech
    {
        public bool IsBusy => host.IsBusy;
        public bool IsSpeaking => host.IsSpeaking;
        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text) =>
            Task.FromResult(host.SubmitTabletSpeech(roleName, text));
        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text, Func<string?, bool> isCurrent) =>
            Task.FromResult(isCurrent(host.Session.Session?.SessionId)
                ? host.SubmitTabletSpeech(roleName, text)
                : TabletSpeechAck.Rejected(TabletSpeechOutcome.StaleSession));
        public Task<TabletSpeechAck> RequestHintAsync(string roleName, Func<string?, bool> isCurrent) =>
            Task.FromResult(isCurrent(host.Session.Session?.SessionId)
                ? host.SubmitTabletHint(roleName)
                : TabletSpeechAck.Rejected(TabletSpeechOutcome.StaleSession));
        public bool StopSpeaking() => host.StopSpeakingForTablet();
    }

    private sealed class SteppingTimeProvider : TimeProvider
    {
        private DateTimeOffset _now = new(2026, 12, 1, 12, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => _now;
        public void Advance(TimeSpan delta) => _now += delta;
    }
}
