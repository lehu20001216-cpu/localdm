using System.IO;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Import;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Storage;
using Microsoft.Data.Sqlite;

namespace LocalDm.Tests;

public sealed class HybridFlowControlTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-hybrid-" + Guid.NewGuid().ToString("N"));

    public HybridFlowControlTests() => Directory.CreateDirectory(_root);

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

    private static ScriptPackage PackageWithResidualPolicy(MaterialResidualPolicy? policy, bool requiredCheckpoint = false)
    {
        var basePkg = SyntheticPackage.Create();
        var searchPhase = basePkg.Phases[1] with
        {
            RequiresAllMaterials = false,
            ResidualPolicy = policy,
            Checkpoints = requiredCheckpoint
                ? [new PhaseCheckpoint("cp-req", "必过节点", "轻提示", RequiredToAdvance: true)]
                : null,
        };
        return basePkg with
        {
            Phases = [basePkg.Phases[0], searchPhase, .. basePkg.Phases.Skip(2)],
        };
    }

    private static Session StartToSearch(ScriptPackage package)
    {
        var session = GameEngine.Apply(
            SyntheticPackage.NewSession() with
            {
                PackageId = package.PackageId,
                PackageVersion = package.Version,
                ManifestHash = package.ManifestHash,
                CurrentPhaseId = package.Phases[0].PhaseId,
            },
            package,
            SyntheticPackage.Command(GameCommandType.Start, 0, "op-start"));
        return GameEngine.Apply(
            session,
            package,
            SyntheticPackage.Command(GameCommandType.Advance, session.Revision, "op-to-search"));
    }

    // ── 1. MaterialResidualPolicy + BackfillMaterials ──────────────────────

    [Fact]
    public void Residual_policy_null_and_auto_dump_preserve_legacy_dump_behavior()
    {
        foreach (MaterialResidualPolicy? policy in new MaterialResidualPolicy?[] { null, MaterialResidualPolicy.AutoDumpOnExit })
        {
            var pkg = PackageWithResidualPolicy(policy);
            var search = StartToSearch(pkg);
            var afterSearch = GameEngine.Apply(
                search,
                pkg,
                SyntheticPackage.Command(GameCommandType.Advance, search.Revision, "op-leave-search"));

            Assert.Contains("M1", afterSearch.ReleasedMaterialIds);
            Assert.Contains("M2", afterSearch.ReleasedMaterialIds);
            Assert.Empty(afterSearch.BackfillableMaterialIds);
        }
    }

    [Fact]
    public void Carry_to_backfill_moves_pending_materials_to_backfill_pool_and_allows_explicit_backfill()
    {
        var pkg = PackageWithResidualPolicy(MaterialResidualPolicy.CarryToBackfill);
        var search = StartToSearch(pkg);
        var partial = GameEngine.Apply(
            search,
            pkg,
            SyntheticPackage.Command(GameCommandType.ReleaseMaterials, search.Revision, "op-rel-m1", materials: ["M1"]));

        var afterSearch = GameEngine.Apply(
            partial,
            pkg,
            SyntheticPackage.Command(GameCommandType.Advance, partial.Revision, "op-leave-search"));

        Assert.Contains("M1", afterSearch.ReleasedMaterialIds);
        Assert.DoesNotContain("M2", afterSearch.ReleasedMaterialIds);
        Assert.Equal(["M2"], afterSearch.BackfillableMaterialIds);

        // 显式补发 M2
        var backfilled = GameEngine.Apply(
            afterSearch,
            pkg,
            SyntheticPackage.Command(GameCommandType.BackfillMaterials, afterSearch.Revision, "op-backfill-m2", materials: ["M2"]));

        Assert.Contains("M2", backfilled.ReleasedMaterialIds);
        Assert.Empty(backfilled.BackfillableMaterialIds);

        // 重复补发 M2 被拒绝
        var dupEx = Assert.Throws<DomainRuleException>(() => GameEngine.Apply(
            backfilled,
            pkg,
            SyntheticPackage.Command(GameCommandType.BackfillMaterials, backfilled.Revision, "op-dup-m2", materials: ["M2"])));
        Assert.Equal(DomainErrorCode.INVALID_INPUT, dupEx.Code);
    }

    [Fact]
    public void Discard_unused_seals_pending_materials_and_rejects_backfill()
    {
        var pkg = PackageWithResidualPolicy(MaterialResidualPolicy.DiscardUnused);
        var search = StartToSearch(pkg);

        var afterSearch = GameEngine.Apply(
            search,
            pkg,
            SyntheticPackage.Command(GameCommandType.Advance, search.Revision, "op-leave-search"));

        Assert.DoesNotContain("M1", afterSearch.ReleasedMaterialIds);
        Assert.DoesNotContain("M2", afterSearch.ReleasedMaterialIds);
        Assert.Empty(afterSearch.BackfillableMaterialIds);

        var ex = Assert.Throws<DomainRuleException>(() => GameEngine.Apply(
            afterSearch,
            pkg,
            SyntheticPackage.Command(GameCommandType.BackfillMaterials, afterSearch.Revision, "op-illegal-backfill", materials: ["M1"])));
        Assert.Equal(DomainErrorCode.INVALID_INPUT, ex.Code);
    }

    [Fact]
    public async Task Backfillable_materials_and_fired_storylets_roundtrip_in_session_store()
    {
        var ct = TestContext.Current.CancellationToken;
        using var store = new SessionStore(Path.Combine(_root, "sessions.db"));
        await store.InitializeAsync(ct);

        var session = SyntheticPackage.NewSession() with
        {
            State = SessionState.Playing,
            CurrentPhaseId = "phase-discuss",
            Revision = 3,
            ReleasedMaterialIds = ["M1"],
            BackfillableMaterialIds = ["M2"],
            FiredStoryletIds = ["st-1"],
        };
        await store.SaveSessionAsync(session, ct);

        var loaded = await store.LoadSessionAsync(session.SessionId, ct);
        Assert.NotNull(loaded);
        Assert.Equal(["M1"], loaded!.ReleasedMaterialIds);
        Assert.Equal(["M2"], loaded.BackfillableMaterialIds);
        Assert.Equal(["st-1"], loaded.FiredStoryletIds);
    }

    // ── 2. HostAutonomyMode + AutonomyPolicy + OverrideCheckpointGate ──────

    [Theory]
    [InlineData(HostAutonomyMode.Manual)]
    [InlineData(HostAutonomyMode.Assisted)]
    [InlineData(HostAutonomyMode.AutoPilot)]
    public void Hard_human_only_actions_are_rejected_for_ai_and_autopilot_in_all_modes(HostAutonomyMode mode)
    {
        foreach (var actor in new[] { AutonomyActor.AiDirector, AutonomyActor.AutoPilotScheduler })
        {
            foreach (var action in new[] { AutonomyActionKind.Reveal, AutonomyActionKind.RevertPhase, AutonomyActionKind.PlaySpoilerCue })
            {
                Assert.Equal(AutonomyPermission.HumanOnly, AutonomyPolicy.PermissionFor(mode, action));

                var exec = AutonomyPolicy.EvaluateExecution(mode, actor, action);
                Assert.False(exec.Allowed);
                Assert.Equal(DomainErrorCode.AUTONOMY_FORBIDDEN, exec.ErrorCode);

                var prop = AutonomyPolicy.ValidateProposal(mode, actor, action);
                Assert.False(prop.Allowed);
                Assert.Equal(DomainErrorCode.AUTONOMY_FORBIDDEN, prop.ErrorCode);
            }
        }

        // 真人操作在任何模式下都允许
        Assert.True(AutonomyPolicy.EvaluateExecution(mode, AutonomyActor.HumanOperator, AutonomyActionKind.Reveal).Allowed);
        Assert.True(AutonomyPolicy.EvaluateExecution(mode, AutonomyActor.HumanOperator, AutonomyActionKind.RevertPhase).Allowed);
        Assert.True(AutonomyPolicy.EvaluateExecution(mode, AutonomyActor.HumanOperator, AutonomyActionKind.PlaySpoilerCue).Allowed);
    }

    [Fact]
    public void Autopilot_whitelist_permits_safe_actions_and_blocks_advancing_into_reveal()
    {
        Assert.True(AutonomyPolicy.EvaluateExecution(HostAutonomyMode.AutoPilot, AutonomyActor.AutoPilotScheduler, AutonomyActionKind.PlayNonSpoilerCue).Allowed);
        Assert.True(AutonomyPolicy.EvaluateExecution(HostAutonomyMode.AutoPilot, AutonomyActor.AutoPilotScheduler, AutonomyActionKind.UnlockPasscodeMaterials).Allowed);
        Assert.True(AutonomyPolicy.EvaluateExecution(HostAutonomyMode.AutoPilot, AutonomyActor.AutoPilotScheduler, AutonomyActionKind.PublishNonTerminalSubmissionSummary).Allowed);
        Assert.True(AutonomyPolicy.EvaluateExecution(HostAutonomyMode.AutoPilot, AutonomyActor.AutoPilotScheduler, AutonomyActionKind.AdvancePhase, nextPhaseIsReveal: false).Allowed);

        var intoReveal = AutonomyPolicy.EvaluateExecution(HostAutonomyMode.AutoPilot, AutonomyActor.AutoPilotScheduler, AutonomyActionKind.AdvancePhase, nextPhaseIsReveal: true);
        Assert.False(intoReveal.Allowed);
        Assert.Equal(DomainErrorCode.AUTONOMY_FORBIDDEN, intoReveal.ErrorCode);

        var privateClue = AutonomyPolicy.EvaluateExecution(HostAutonomyMode.AutoPilot, AutonomyActor.AutoPilotScheduler, AutonomyActionKind.SendPrivateClue);
        Assert.True(privateClue.Allowed);
        var privateCue = AutonomyPolicy.EvaluateExecution(HostAutonomyMode.Assisted, AutonomyActor.AiDirector, AutonomyActionKind.SendPrivateCue);
        Assert.True(privateCue.Allowed);
        var manualPrivateClue = AutonomyPolicy.EvaluateExecution(HostAutonomyMode.Manual, AutonomyActor.AiDirector, AutonomyActionKind.SendPrivateClue);
        Assert.False(manualPrivateClue.Allowed);
        var backfill = AutonomyPolicy.EvaluateExecution(HostAutonomyMode.AutoPilot, AutonomyActor.AutoPilotScheduler, AutonomyActionKind.BackfillMaterials);
        Assert.False(backfill.Allowed);
    }

    [Fact]
    public async Task Checkpoint_gate_blocks_advance_until_solved_or_human_override_and_rejects_ai_override()
    {
        var ct = TestContext.Current.CancellationToken;
        var pkg = PackageWithResidualPolicy(MaterialResidualPolicy.CarryToBackfill, requiredCheckpoint: true);
        using var store = new SessionStore(Path.Combine(_root, "gate.db"));
        await store.InitializeAsync(ct);

        var search = StartToSearch(pkg);
        await store.SaveSessionAsync(search, ct);
        var dispatcher = new CommandDispatcher(store);

        // 1. 必过暗表未解决且未覆写 -> CHECKPOINT_GATE_UNMET
        var blocked = await dispatcher.DispatchAsync(
            SyntheticPackage.Command(GameCommandType.Advance, search.Revision, "op-blocked"),
            pkg,
            ct);
        Assert.Equal(DispatchOutcome.Rejected, blocked.Outcome);
        Assert.Equal(DomainErrorCode.CHECKPOINT_GATE_UNMET, blocked.Rejection?.Code);

        // 2. AutoPilot 通道伪造 OverrideCheckpointGate=true -> AUTONOMY_FORBIDDEN
        var aiOverrideEx = Assert.Throws<DomainRuleException>(() => GameEngine.Apply(
            search,
            pkg,
            new GameCommand
            {
                SessionId = search.SessionId,
                OperationId = "op-ai-override",
                ExpectedRevision = search.Revision,
                Type = GameCommandType.Advance,
                OverrideCheckpointGate = true,
                Actor = AutonomyActor.AutoPilotScheduler,
            },
            DateTimeOffset.UtcNow,
            checkpointProgress: [],
            autonomyMode: HostAutonomyMode.AutoPilot));
        Assert.Equal(DomainErrorCode.AUTONOMY_FORBIDDEN, aiOverrideEx.Code);

        // 3. 真人显式覆写 -> 放行
        var overridden = await dispatcher.DispatchAsync(
            new GameCommand
            {
                SessionId = search.SessionId,
                OperationId = "op-human-override",
                ExpectedRevision = search.Revision,
                Type = GameCommandType.Advance,
                OverrideCheckpointGate = true,
                Actor = AutonomyActor.HumanOperator,
            },
            pkg,
            ct);
        Assert.Equal(DispatchOutcome.Committed, overridden.Outcome);
        Assert.Equal("phase-discuss", overridden.Projection?.CurrentPhase.PhaseId);

        // 4. 暗表解决后无需覆写也可推进
        var search2 = StartToSearch(pkg) with { SessionId = "session-solved" };
        await store.SaveSessionAsync(search2, ct);
        await store.UpsertCheckpointProgressAsync(
            search2.SessionId,
            new CheckpointProgress("phase-search", "cp-req", CheckpointStatus.Solved, 0, DateTimeOffset.UtcNow),
            ct);
        var solvedAdvance = await dispatcher.DispatchAsync(
            new GameCommand
            {
                SessionId = search2.SessionId,
                OperationId = "op-solved-adv",
                ExpectedRevision = search2.Revision,
                Type = GameCommandType.Advance,
            },
            pkg,
            ct);
        Assert.Equal(DispatchOutcome.Committed, solvedAdvance.Outcome);
    }

    // ── 3. QLab CuePlaybackCursor 断点续播 ────────────────────────────────

    [Fact]
    public async Task Scripted_cue_runner_supports_pause_resume_fault_retry_skip_one_skip_all_and_zero_duplicate_speech()
    {
        var ct = TestContext.Current.CancellationToken;
        var chatMessages = new List<string>();
        var ttsSpoken = new List<string>();
        var audioPlayed = new List<string>();

        var step1Blocked = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseStep1 = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var failSecondSpeech = true;

        var runner = new ScriptedCueRunner((_, _) => Task.CompletedTask);
        PerformanceStep[] sequence =
        [
            new SpeakPerformanceStep { Text = "第一句开场。" },
            new PlayAudioPerformanceStep { CueId = "bell" },
            new SpeakPerformanceStep { Text = "第二句提示。" },
            new SpeakPerformanceStep { Text = "第三句会被跳过。" },
            new SpeakPerformanceStep { Text = "第四句收尾。" },
        ];

        Task CommitSpeech(int idx, SpeakPerformanceStep s)
        {
            chatMessages.Add($"{idx}:{s.Text}");
            return Task.CompletedTask;
        }

        async Task Speak(int idx, SpeakPerformanceStep s, bool alreadyCommitted, CancellationToken token)
        {
            if (idx == 0 && !alreadyCommitted)
            {
                step1Blocked.TrySetResult();
                await releaseStep1.Task.WaitAsync(token);
            }

            if (idx == 2 && failSecondSpeech)
            {
                throw new DomainRuleException(DomainErrorCode.TTS_UNAVAILABLE, "模拟 TTS 断网故障");
            }

            ttsSpoken.Add($"{idx}:{s.Text}");
        }

        Task PlayAudio(int index, PlayAudioPerformanceStep a, CancellationToken token)
        {
            audioPlayed.Add(a.CueId);
            return Task.CompletedTask;
        }

        // 1. 启动并在第 0 步 TTS 播音中暂停 -> 停在 k=0，且已写入 0 号台词
        var firstRun = runner.PlayFromCursorAsync("p1", sequence, CommitSpeech, Speak, PlayAudio, cancellationToken: ct);
        await step1Blocked.Task.WaitAsync(TimeSpan.FromSeconds(2), ct);
        var paused = runner.Pause();
        var afterPause = await firstRun;
        Assert.Equal(CuePlayheadStatus.Paused, paused.PlayheadStatus);
        Assert.Equal(CuePlayheadStatus.Paused, afterPause.PlayheadStatus);
        Assert.Equal(0, afterPause.CurrentIndex);
        Assert.Equal([0], afterPause.CommittedSpeechIndices);
        Assert.Equal(["0:第一句开场。"], chatMessages);
        Assert.Empty(ttsSpoken);

        // 2. Resume 从 k=0 继续：第 0 步不重插 chatMessages，第 1 步播 bell，第 2 步注入 TTS 报错进入 Faulted
        var afterResume = await runner.ResumeAsync("p1", sequence, CommitSpeech, Speak, PlayAudio, cancellationToken: ct);
        Assert.Equal(CuePlayheadStatus.Faulted, afterResume.PlayheadStatus);
        Assert.Equal(2, afterResume.CurrentIndex);
        Assert.Contains("模拟 TTS 断网故障", afterResume.LastError);
        Assert.Equal([0, 2], afterResume.CommittedSpeechIndices);
        Assert.Equal(["0:第一句开场。", "2:第二句提示。"], chatMessages);
        Assert.Equal(["0:第一句开场。"], ttsSpoken);
        Assert.Equal(["bell"], audioPlayed);

        // 3. 修复 TTS 后原地重试（从 k=2 继续），并紧接着把第 3 步先跳过 -> 不重插第 2 句台词
        failSecondSpeech = false;
        // 单独暂停或跳过：先测试原地重试并在 k=3 之后正常走完，再额外测 SkipOne/SkipAll
        var afterRetry = await runner.ResumeAsync("p1", sequence, CommitSpeech, Speak, PlayAudio, cancellationToken: ct);
        Assert.Equal(CuePlayheadStatus.Completed, afterRetry.PlayheadStatus);
        Assert.Equal(5, afterRetry.CurrentIndex);
        Assert.Equal(["0:第一句开场。", "2:第二句提示。", "3:第三句会被跳过。", "4:第四句收尾。"], chatMessages);
        Assert.Equal(["0:第一句开场。", "2:第二句提示。", "3:第三句会被跳过。", "4:第四句收尾。"], ttsSpoken);

        // 4. ReplayAll 从头重播，绝不新增重复聊天记录
        var afterReplay = await runner.ReplayAllAsync("p1", sequence, CommitSpeech, Speak, PlayAudio, cancellationToken: ct);
        Assert.Equal(CuePlayheadStatus.Completed, afterReplay.PlayheadStatus);
        Assert.Equal(4, chatMessages.Count);
        Assert.Equal(8, ttsSpoken.Count);

        // 5. 测试 SkipOne（从 k=3 跳到 k=4）与 SkipAll
        runner.LoadCursor(new CuePlaybackCursor { PhaseId = "p1", CurrentIndex = 3, PlayheadStatus = CuePlayheadStatus.Faulted, CommittedSpeechIndices = [0, 2, 3] });
        var skippedOne = runner.SkipOne(sequence.Length);
        Assert.Equal(4, skippedOne.CurrentIndex);
        Assert.Equal(CuePlayheadStatus.Paused, skippedOne.PlayheadStatus);

        var skippedAll = runner.SkipAll(sequence.Length);
        Assert.Equal(5, skippedAll.CurrentIndex);
        Assert.Equal(CuePlayheadStatus.Skipped, skippedAll.PlayheadStatus);
    }

    [Fact]
    public async Task Cue_playback_cursor_persists_in_session_store()
    {
        var ct = TestContext.Current.CancellationToken;
        using var store = new SessionStore(Path.Combine(_root, "cue.db"));
        await store.InitializeAsync(ct);

        var cursor = new CuePlaybackCursor
        {
            PhaseId = "phase-1",
            CurrentIndex = 2,
            PlayheadStatus = CuePlayheadStatus.Faulted,
            CommittedSpeechIndices = [0, 2],
            LastError = "TTS offline",
        };
        await store.UpsertCuePlaybackCursorAsync("s-cue", cursor, ct);

        var loaded = await store.ReadCuePlaybackCursorAsync("s-cue", "phase-1", ct);
        Assert.NotNull(loaded);
        Assert.Equal(2, loaded!.CurrentIndex);
        Assert.Equal(CuePlayheadStatus.Faulted, loaded.PlayheadStatus);
        Assert.Equal([0, 2], loaded.CommittedSpeechIndices);
        Assert.Equal("TTS offline", loaded.LastError);
    }

    // ── 5. Storylets + StoryletEvaluator + FlowSpoilerCheck ────────────────

    [Fact]
    public void Storylet_evaluator_evaluates_all_conditions_respects_once_idempotency_and_clamps_autonomy()
    {
        var pkg = SyntheticPackage.Create();
        var phaseWithFeatures = pkg.Phases[1] with
        {
            Submissions =
            [
                new PhaseSubmissionPrompt
                {
                    SubmissionId = "sub-lock",
                    Title = "密码锁",
                    Kind = PhaseSubmissionKind.Passcode,
                    AcceptedAnswers = ["OPEN-42"],
                },
                new PhaseSubmissionPrompt
                {
                    SubmissionId = "sub-vote",
                    Title = "暗投",
                    Kind = PhaseSubmissionKind.SecretChoice,
                    RequiredCount = 2,
                    Options = ["A", "B"],
                },
            ],
            AudioCues = [new PhaseAudioCue("cue-spoiler", "spoiler", "sp.wav")],
            Storylets =
            [
                new PhaseStorylet
                {
                    StoryletId = "st-passcode",
                    Title = "密码解锁分支",
                    Trigger = StoryletTriggerKind.OnConditionMet,
                    Priority = 10,
                    Autonomy = StoryletAutonomy.Auto,
                    Condition = new AllOfCondition
                    {
                        Conditions =
                        [
                            new SubmissionPasscodeAcceptedCondition { SubmissionId = "sub-lock" },
                            new MaterialReleasedCondition { MaterialId = "M1" },
                        ],
                    },
                    Effect = new ReleaseMaterialEffect { MaterialIds = ["M2"] },
                },
                new PhaseStorylet
                {
                    StoryletId = "st-combo",
                    Title = "综合条件分支",
                    Trigger = StoryletTriggerKind.OnConditionMet,
                    Priority = 20,
                    Autonomy = StoryletAutonomy.Auto,
                    Condition = new AllOfCondition
                    {
                        Conditions =
                        [
                            new SubmissionCollectedCondition { SubmissionId = "sub-vote" },
                            new CheckpointInStateCondition { CheckpointId = "cp-1", Status = CheckpointStatus.Solved },
                            new AnyOfCondition
                            {
                                Conditions =
                                [
                                    new PhaseElapsedAtLeastCondition { Seconds = 60 },
                                    new AllPlayersReadyCondition(),
                                ],
                            },
                            new NotCondition { Condition = new MaterialReleasedCondition { MaterialId = "M99" } },
                        ],
                    },
                    Effect = new EnqueueCueEffect { CueId = "cue-spoiler" },
                },
            ],
        };
        var fullPkg = pkg with { Phases = [pkg.Phases[0], phaseWithFeatures, .. pkg.Phases.Skip(2)] };
        var session = StartToSearch(fullPkg) with { ReleasedMaterialIds = ["M1"] };

        var ctx = new StoryletEvaluationContext
        {
            Package = fullPkg,
            Session = session,
            CurrentPhase = phaseWithFeatures,
            Trigger = StoryletTriggerKind.OnConditionMet,
            AutonomyMode = HostAutonomyMode.AutoPilot,
            PhaseElapsedSeconds = 75,
            AllPlayersReady = false,
            Checkpoints =
            [
                new CheckpointProgress(phaseWithFeatures.PhaseId, "cp-1", CheckpointStatus.Solved, 0, DateTimeOffset.UtcNow),
            ],
            Submissions =
            [
                new SecretSubmissionRecord { SessionId = session.SessionId, PhaseId = phaseWithFeatures.PhaseId, SubmissionId = "sub-lock", RoleId = "r1", Values = ["open-42"], SubmittedAt = DateTimeOffset.UtcNow },
                new SecretSubmissionRecord { SessionId = session.SessionId, PhaseId = phaseWithFeatures.PhaseId, SubmissionId = "sub-vote", RoleId = "r1", Values = ["A"], SubmittedAt = DateTimeOffset.UtcNow },
                new SecretSubmissionRecord { SessionId = session.SessionId, PhaseId = phaseWithFeatures.PhaseId, SubmissionId = "sub-vote", RoleId = "r2", Values = ["B"], SubmittedAt = DateTimeOffset.UtcNow },
            ],
        };

        var eval1 = StoryletEvaluator.Evaluate(ctx);
        Assert.Equal(["st-combo", "st-passcode"], eval1.Matches.Select(m => m.Storylet.StoryletId).ToArray());
        // st-combo 触发剧透 Cue，即便配置 Auto 也会被 AutonomyPolicy 钳位成 HumanOnly
        Assert.Equal(AutonomyPermission.HumanOnly, eval1.Matches[0].EffectivePermission);
        // st-passcode 在 AutoPilot 下密码解锁材料允许 Auto
        Assert.Equal(AutonomyPermission.Auto, eval1.Matches[1].EffectivePermission);
        Assert.Equal(["st-combo", "st-passcode"], eval1.NewlyFiredIds);

        // 幂等二次求值：Once=true 不再重复命中
        var sessionAfter = session with { FiredStoryletIds = eval1.UpdatedFiredStoryletIds };
        var eval2 = StoryletEvaluator.Evaluate(ctx with { Session = sessionAfter });
        Assert.Empty(eval2.Matches);
        Assert.Empty(eval2.NewlyFiredIds);
    }

    [Fact]
    public void Flow_spoiler_check_and_validation_cover_storylets()
    {
        const string truthPage = "真相：凶手在书房暗格里藏了半张烧焦的遗嘱。";
        var storylet = new PhaseStorylet
        {
            StoryletId = "st-leak",
            Title = "书房暗格里藏了半张烧焦的遗嘱",
            Condition = new AllPlayersReadyCondition(),
            Effect = new SelectPhaseTransitionEffect { TargetPhaseId = "missing-phase" },
        };

        var flow = new ScriptFlow
        {
            Steps =
            [
                new ScriptFlowStep
                {
                    StepId = "s1",
                    Title = "开场",
                    Kind = ScriptStepKind.Intro,
                    SourceRef = "第 1 页",
                    Storylets = [storylet],
                },
            ],
            Storylets =
            [
                new PhaseStorylet
                {
                    StoryletId = "st-global-deep",
                    Title = "全局安全标题",
                    Condition = new AllOfCondition
                    {
                        Conditions =
                        [
                            new AllOfCondition
                            {
                                Conditions =
                                [
                                    new AllOfCondition
                                    {
                                        Conditions = [new AllPlayersReadyCondition()],
                                    },
                                ],
                            },
                        ],
                    },
                    Effect = new RevealSubmissionEffect { SubmissionId = "sub-1" },
                },
            ],
        };

        var hits = FlowSpoilerCheck.Check(flow, [truthPage]);
        Assert.Contains(hits, h => h.Field.Contains("st-leak", StringComparison.Ordinal));

        var issues = flow.ValidationIssues;
        Assert.Contains(issues, i => i.StartsWith("FLOW_STORYLET_UNKNOWN_TARGET:st-leak:", StringComparison.Ordinal));
        Assert.Contains(issues, i => i == "FLOW_STORYLET_CONDITION_TOO_DEEP:st-global-deep");
    }

    [Fact]
    public async Task Host_view_model_pauses_resumes_and_retries_faulted_scripted_sequence_without_duplicate_messages()
    {
        var ct = TestContext.Current.CancellationToken;
        using var store = new SessionStore(Path.Combine(_root, "host-cue.db"));
        await store.InitializeAsync(ct);

        var tts = new FaultableScriptTts();
        var gateway = new MinimalHostGateway();
        var settings = ToolSettings.Default with { ModelId = "test-model", AutoRead = false };
        using var host = new HostViewModel(
            new HostDirector(gateway, tts),
            () => settings,
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts);

        var basePkg = SyntheticPackage.Create();
        var scriptedPhase = basePkg.Phases[0] with
        {
            ScriptedSequence =
            [
                new SpeakPerformanceStep { Text = "第一段台词。" },
                new SpeakPerformanceStep { Text = "第二段故障台词。" },
                new SpeakPerformanceStep { Text = "第三段收尾台词。" },
            ],
        };
        var pkg = basePkg with { Phases = [scriptedPhase, .. basePkg.Phases.Skip(1)] };
        await host.LoadPackageAsync(pkg);

        // 1. 开局自动开演并在第 0 步 TTS 阻断时暂停
        tts.HoldFirstCall = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        await host.Session.ExecuteAsync(GameCommandType.Start);
        await tts.FirstSpeakEntered.Task.WaitAsync(TimeSpan.FromSeconds(3), ct);

        host.PauseScriptedPerformance();
        for (var i = 0; i < 100 && host.IsBusy; i++) await Task.Delay(20, ct);

        Assert.Equal(CuePlayheadStatus.Paused, host.CuePlaybackCursor.PlayheadStatus);
        Assert.Equal(0, host.CuePlaybackCursor.CurrentIndex);
        Assert.Equal([0], host.CuePlaybackCursor.CommittedSpeechIndices);

        // 2. 从断点恢复：第 0 步成功，第 1 步注入 TTS 报错进入 Faulted
        tts.HoldFirstCall = null;
        tts.FailText = "第二段故障台词。";
        await host.ResumeScriptedPerformanceAsync();
        for (var i = 0; i < 100 && host.IsBusy; i++) await Task.Delay(20, ct);

        Assert.Equal(CuePlayheadStatus.Faulted, host.CuePlaybackCursor.PlayheadStatus);
        Assert.Equal(1, host.CuePlaybackCursor.CurrentIndex);
        Assert.Equal([0, 1], host.CuePlaybackCursor.CommittedSpeechIndices);

        // 3. 修复 TTS 后原地重试直到完成：3 句台词各自只在对话记录出现 1 次
        tts.FailText = null;
        await host.ResumeScriptedPerformanceAsync();
        for (var i = 0; i < 100 && host.IsBusy; i++) await Task.Delay(20, ct);

        Assert.Equal(CuePlayheadStatus.Completed, host.CuePlaybackCursor.PlayheadStatus);
        Assert.Equal(3, host.CuePlaybackCursor.CurrentIndex);
        Assert.Single(host.Messages, m => m.Text == "第一段台词。");
        Assert.Single(host.Messages, m => m.Text == "第二段故障台词。");
        Assert.Single(host.Messages, m => m.Text == "第三段收尾台词。");

        var conv = await store.LoadDmConversationAsync(host.Session.Session!.SessionId, ct);
        Assert.NotNull(conv);
        Assert.Single(conv!.Turns, t => t.Content == "第一段台词。");
        Assert.Single(conv.Turns, t => t.Content == "第二段故障台词。");
        Assert.Single(conv.Turns, t => t.Content == "第三段收尾台词。");
    }

    private sealed class MinimalHostGateway : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["test-model"]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult("ok");
    }

    private sealed class FaultableScriptTts : ITtsService
    {
        public bool IsSpeaking => false;
        public TaskCompletionSource FirstSpeakEntered { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource? HoldFirstCall { get; set; }
        public string? FailText { get; set; }

        public IReadOnlyList<TtsVoice> GetChineseVoices() =>
            [new TtsVoice { Name = "测试音色", Culture = "zh-CN" }];

        public async Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken)
        {
            FirstSpeakEntered.TrySetResult();
            if (HoldFirstCall is { } gate)
            {
                await gate.Task.WaitAsync(cancellationToken);
            }

            if (FailText is not null && string.Equals(item.SafeText, FailText, StringComparison.Ordinal))
            {
                throw new DomainRuleException(DomainErrorCode.TTS_UNAVAILABLE, "模拟 TTS 故障");
            }
        }

        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) =>
            Task.CompletedTask;

        public void Stop() { }
    }
}
