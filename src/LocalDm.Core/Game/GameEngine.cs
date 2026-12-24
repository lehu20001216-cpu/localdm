using LocalDm.Core.Domain;

namespace LocalDm.Core.Game;

/// <summary>
/// 规则核心：阶段迁移、材料释放与揭秘。
/// 模型没有状态写权限；所有外部输入先验证再交这里。
/// </summary>
public static class GameEngine
{
    /// <summary>
    /// 计算一次命令的新会话状态。不合法时抛 DomainRuleException，且调用方不得产生事件。
    /// </summary>
    public static Session Apply(Session current, ScriptPackage package, GameCommand command) =>
        Apply(current, package, command, DateTimeOffset.UtcNow, checkpointProgress: null, autonomyMode: HostAutonomyMode.Assisted);

    public static Session Apply(Session current, ScriptPackage package, GameCommand command, DateTimeOffset now) =>
        Apply(current, package, command, now, checkpointProgress: null, autonomyMode: HostAutonomyMode.Assisted);

    public static Session Apply(
        Session current,
        ScriptPackage package,
        GameCommand command,
        DateTimeOffset now,
        IReadOnlyList<CheckpointProgress>? checkpointProgress,
        HostAutonomyMode autonomyMode = HostAutonomyMode.Assisted)
    {
        command.Validate();
        current.ValidateBindings(package.PackageId, package.Version, package.ManifestHash);

        if (current.Revision != command.ExpectedRevision)
        {
            throw new DomainRuleException(DomainErrorCode.STALE_REVISION, "当前 revision 已变化，请重新读取阶段。");
        }

        var autonomy = AutonomyPolicy.ValidateCommand(command, autonomyMode, package, current);
        if (!autonomy.Allowed)
        {
            throw new DomainRuleException(autonomy.ErrorCode ?? DomainErrorCode.AUTONOMY_FORBIDDEN, autonomy.Reason);
        }

        var next = command.Type switch
        {
            GameCommandType.Start => Start(current, package, now),
            GameCommandType.Advance => Advance(current, package, command, checkpointProgress),
            GameCommandType.Reveal => Reveal(current, package, now),
            GameCommandType.Pause => Pause(current, now),
            GameCommandType.Resume => Resume(current, package, now),
            GameCommandType.Complete => Complete(current, package),
            GameCommandType.RevertPhase => RevertPhase(current, package),
            _ => throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "未知命令类型。"),
        };

        // revision 从 0 开始，每次提交恰加 1
        return next with { Revision = current.Revision + 1 };
    }

    private static Session Start(Session current, ScriptPackage package, DateTimeOffset now)
    {
        if (package.Validation != PackageValidationState.Ready)
        {
            throw new DomainRuleException(DomainErrorCode.NOT_READY, "剧本包尚未 Ready，不能开局。");
        }

        if (current.State != SessionState.Prepared)
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "只有准备完成的一局可以开始。");
        }

        var first = package.Phases.FirstOrDefault()
                    ?? throw new DomainRuleException(DomainErrorCode.NOT_READY, "剧本包没有阶段。");
        var released = PublicMaterialsOnEntry(first, current);
        return SessionClock.Start(current, now) with
        {
            State = SessionState.Playing,
            CurrentPhaseId = first.PhaseId,
            ReleasedMaterialIds = released,
            BackfillableMaterialIds = [],
            ResumeState = null,
        };
    }

    public static int RemainingRequired(ScriptPhase phase, IEnumerable<CheckpointProgress>? progress) =>
        UnsolvedRequired(phase, progress).Count();

    /// <summary>还没过的必过卡点里，有公开议题名的那些。其余字段都可能剧透，没有公开名的不列。</summary>
    public static IReadOnlyList<string> RemainingRequiredLabels(ScriptPhase phase, IEnumerable<CheckpointProgress>? progress) =>
        UnsolvedRequired(phase, progress).Where(cp => !string.IsNullOrWhiteSpace(cp.TopicLabel))
            .Select(cp => cp.TopicLabel!.Trim()).ToArray();

    private static IEnumerable<PhaseCheckpoint> UnsolvedRequired(ScriptPhase phase, IEnumerable<CheckpointProgress>? progress)
    {
        var solved = (progress ?? []).Where(p => p.PhaseId == phase.PhaseId && p.Status == CheckpointStatus.Solved)
            .Select(p => p.CheckpointId).ToHashSet(StringComparer.Ordinal);
        return (phase.Checkpoints ?? []).Where(cp => cp.RequiredToAdvance && !solved.Contains(cp.CheckpointId));
    }

    private static Session Advance(
        Session current,
        ScriptPackage package,
        GameCommand command,
        IReadOnlyList<CheckpointProgress>? checkpointProgress)
    {
        if (current.State != SessionState.Playing)
        {
            throw new DomainRuleException(DomainErrorCode.PHASE_CONDITION_UNMET, "当前不在游戏中，不能推进。");
        }

        var phase = CurrentPhase(current, package);
        if (!phase.AllowedActions.Contains(PublicAction.Advance))
        {
            throw new DomainRuleException(DomainErrorCode.PHASE_CONDITION_UNMET, "原本条件不允许在此阶段推进。");
        }

        var unmetCount = RemainingRequired(phase, checkpointProgress);
        if (unmetCount > 0 && !command.OverrideCheckpointGate)
        {
            throw new DomainRuleException(
                DomainErrorCode.CHECKPOINT_GATE_UNMET,
                $"本环节还有 {unmetCount} 个必过暗表卡点未解决。");
        }

        var index = IndexOfPhase(package, phase.PhaseId);
        if (index < 0 || index + 1 >= package.Phases.Count)
        {
            throw new DomainRuleException(DomainErrorCode.PHASE_CONDITION_UNMET, "已经是最后一个阶段。");
        }

        var next = package.Phases[index + 1];

        return current with
        {
            CurrentPhaseId = next.PhaseId,
            ReleasedMaterialIds = PublicMaterialsOnEntry(next, current),
            BackfillableMaterialIds = [],
        };
    }

    private static IReadOnlyList<string> PublicMaterialsOnEntry(ScriptPhase phase, Session current) =>
        [.. current.ReleasedMaterialIds.Union(current.BackfillableMaterialIds, StringComparer.Ordinal)
            .Union(phase.MaterialIds, StringComparer.Ordinal)];

    // Apply legacy pending ids only where an old save is bound to its validated package.
    // These ids are not card grants, audio cues, or evidence that a player opened anything.
    public static Session RestoreMaterials(Session session, ScriptPackage package)
    {
        if (session.State is SessionState.Prepared || session.CurrentPhaseId is null) return session;
        var phase = package.Phases.FirstOrDefault(p => p.PhaseId == session.CurrentPhaseId);
        if (phase is null || (session.BackfillableMaterialIds.Count == 0
            && phase.MaterialIds.All(id => session.ReleasedMaterialIds.Contains(id, StringComparer.Ordinal))))
            return session;
        return session with
        {
            ReleasedMaterialIds = PublicMaterialsOnEntry(phase, session),
            BackfillableMaterialIds = [],
        };
    }

    /// <summary>
    /// 退回上一环节（ADR 0010）：只在游戏中；已揭秘（Revealed/Completed）与暂停都不行。
    /// 已公开的材料记录不动。
    /// </summary>
    private static Session RevertPhase(Session current, ScriptPackage package)
    {
        if (current.State != SessionState.Playing)
        {
            throw new DomainRuleException(DomainErrorCode.PHASE_CONDITION_UNMET, "当前不在游戏中，不能退回。");
        }

        var index = IndexOfPhase(package, CurrentPhase(current, package).PhaseId);
        if (index <= 0)
        {
            throw new DomainRuleException(DomainErrorCode.PHASE_CONDITION_UNMET, "已经是第一个环节，不能再退回。");
        }

        var prev = package.Phases[index - 1];
        return current with
        {
            CurrentPhaseId = prev.PhaseId,
            ReleasedMaterialIds = PublicMaterialsOnEntry(prev, current),
            BackfillableMaterialIds = [],
        };
    }

    private static Session Reveal(Session current, ScriptPackage package, DateTimeOffset now)
    {
        if (current.State is not SessionState.Playing)
        {
            throw new DomainRuleException(DomainErrorCode.PHASE_CONDITION_UNMET, "只有游戏进行中可以揭秘。");
        }

        var phase = CurrentPhase(current, package);
        if (!phase.IsRevealPhase)
        {
            throw new DomainRuleException(DomainErrorCode.PHASE_CONDITION_UNMET, "本阶段原本不允许揭秘。");
        }

        return SessionClock.Stop(current, now) with { State = SessionState.Revealed, ResumeState = null };
    }

    private static Session Pause(Session current, DateTimeOffset now)
    {
        if (current.State is not (SessionState.Playing or SessionState.Revealed))
        {
            throw new DomainRuleException(DomainErrorCode.PHASE_CONDITION_UNMET, "当前状态不能暂停。");
        }

        return SessionClock.Pause(current, now) with { State = SessionState.Paused, ResumeState = current.State };
    }

    private static Session Resume(Session current, ScriptPackage package, DateTimeOffset now)
    {
        if (current.State != SessionState.Paused)
        {
            throw new DomainRuleException(DomainErrorCode.PHASE_CONDITION_UNMET, "当前不在暂停状态。");
        }

        current.ValidateBindings(package.PackageId, package.Version, package.ManifestHash);

        // 恢复先前的状态（Playing 或 Revealed），不能覆盖揭秘状态
        var resumedState = current.ResumeState ?? SessionState.Playing;
        var resumed = resumedState == SessionState.Playing
            ? SessionClock.Resume(current, now)
            : current with { ActiveSinceUtc = null };
        return resumed with
        {
            State = resumedState,
            ResumeState = null,
        };
    }

    private static Session Complete(Session current, ScriptPackage package)
    {
        if (current.State != SessionState.Revealed
            && !(current.State == SessionState.Paused && current.ResumeState == SessionState.Revealed))
        {
            throw new DomainRuleException(DomainErrorCode.PHASE_CONDITION_UNMET, "需要先揭秘才能复盘。");
        }

        var nextPhaseId = current.CurrentPhaseId;
        if (!string.IsNullOrEmpty(current.CurrentPhaseId))
        {
            var index = IndexOfPhase(package, current.CurrentPhaseId);
            // 只在「下一阶段就是剧本的最后一个阶段」时才前进。
            // 复盘是终态，不能指向一个仍可继续推进的中间阶段（否则投影会按那个阶段
            // 的标题与公开段渲染，公开内容与真相错位）。剧本没有复盘阶段时保持原阶段。
            if (index >= 0 && index + 2 == package.Phases.Count)
            {
                nextPhaseId = package.Phases[index + 1].PhaseId;
            }
        }

        return current with
        {
            State = SessionState.Completed,
            CurrentPhaseId = nextPhaseId,
            ResumeState = null
        };
    }

    private static ScriptPhase CurrentPhase(Session current, ScriptPackage package)
    {
        if (string.IsNullOrWhiteSpace(current.CurrentPhaseId))
        {
            throw new DomainRuleException(DomainErrorCode.PHASE_CONDITION_UNMET, "当前没有阶段。");
        }

        return package.Phases.FirstOrDefault(p => p.PhaseId == current.CurrentPhaseId)
               ?? throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "当前阶段不属于该剧本包。");
    }

    private static int IndexOfPhase(ScriptPackage package, string phaseId)
    {
        for (var i = 0; i < package.Phases.Count; i++)
        {
            if (package.Phases[i].PhaseId == phaseId)
            {
                return i;
            }
        }

        return -1;
    }
}
