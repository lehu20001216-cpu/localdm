using LocalDm.Core.Domain;

namespace LocalDm.Core.Game;

/// <summary>
/// 规则核心：阶段迁移、材料释放、票数汇总与揭秘。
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
            GameCommandType.ReleaseMaterials => ReleaseMaterials(current, package, command),
            GameCommandType.BackfillMaterials => BackfillMaterials(current, command),
            GameCommandType.SubmitVoteSummary => SubmitVoteSummary(current, package, command),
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
        var released = ReleasePassiveMaterialsForEntry(first, current.ReleasedMaterialIds);
        return SessionClock.Start(current, now) with
        {
            State = SessionState.Playing,
            CurrentPhaseId = first.PhaseId,
            ReleasedMaterialIds = released,
            BackfillableMaterialIds = current.BackfillableMaterialIds
                .Where(id => !released.Contains(id, StringComparer.Ordinal))
                .ToArray(),
            ResumeState = null,
            VoteRoundSequence = first.IsVotePhase ? current.VoteRoundSequence + 1 : current.VoteRoundSequence,
        };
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

        // 投票环节必须提交「属于这一轮」的汇总：上一轮的汇总不能带过来。
        if (phase.IsVotePhase && !HasSummaryFor(current, package, phase))
        {
            throw new DomainRuleException(DomainErrorCode.PHASE_CONDITION_UNMET, "这一轮投票还没有提交汇总。");
        }

        if (phase.Checkpoints is { Count: > 0 } checkpoints)
        {
            var progressById = (checkpointProgress ?? [])
                .Where(p => string.Equals(p.PhaseId, phase.PhaseId, StringComparison.Ordinal))
                .ToDictionary(p => p.CheckpointId, p => p.Status, StringComparer.Ordinal);
            var unmetCount = checkpoints.Count(cp =>
                cp.RequiredToAdvance
                && (!progressById.TryGetValue(cp.CheckpointId, out var status) || status != CheckpointStatus.Solved));
            if (unmetCount > 0 && !command.OverrideCheckpointGate)
            {
                throw new DomainRuleException(
                    DomainErrorCode.CHECKPOINT_GATE_UNMET,
                    $"本环节还有 {unmetCount} 个必过暗表卡点未解决。");
            }
        }

        var index = IndexOfPhase(package, phase.PhaseId);
        if (index < 0 || index + 1 >= package.Phases.Count)
        {
            throw new DomainRuleException(DomainErrorCode.PHASE_CONDITION_UNMET, "已经是最后一个阶段。");
        }

        var next = package.Phases[index + 1];
        var released = current.ReleasedMaterialIds;
        var backfillable = current.BackfillableMaterialIds;

        // 允许手动发放的阶段（真实剧本的搜证阶段）：材料不在「进入阶段时」整批并入，
        // 否则主持人一进搜证就看到全部牌堆已发放，逐个发牌的按钮全程灰显。
        // 改为由主持人在本阶段内按需发放。
        if (phase.AllowedActions.Contains(PublicAction.ReleaseMaterials))
        {
            var pending = phase.MaterialIds
                .Where(id => !released.Contains(id, StringComparer.Ordinal))
                .ToArray();

            // 剧本声明「本轮材料必须发完才能继续」时，这是机器条件：
            // 少发一份就拒绝推进，而不是替主持人补发。
            if (phase.RequiresAllMaterials && pending.Length > 0)
            {
                throw new DomainRuleException(
                    DomainErrorCode.PHASE_CONDITION_UNMET,
                    $"本环节还有 {pending.Length} 份材料没有发放。");
            }

            if (pending.Length > 0)
            {
                var policy = phase.ResidualPolicy ?? MaterialResidualPolicy.AutoDumpOnExit;
                switch (policy)
                {
                    case MaterialResidualPolicy.AutoDumpOnExit:
                        released = [.. released.Union(pending, StringComparer.Ordinal)];
                        break;
                    case MaterialResidualPolicy.CarryToBackfill:
                        backfillable = [.. backfillable.Union(pending, StringComparer.Ordinal)];
                        break;
                    case MaterialResidualPolicy.DiscardUnused:
                        break;
                    default:
                        throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "未知发牌残余策略。");
                }
            }
        }

        released = ReleasePassiveMaterialsForEntry(next, released);
        backfillable = backfillable
            .Where(id => !released.Contains(id, StringComparer.Ordinal))
            .ToArray();

        return current with
        {
            CurrentPhaseId = next.PhaseId,
            ReleasedMaterialIds = released,
            BackfillableMaterialIds = backfillable,
            VoteRoundSequence = next.IsVotePhase ? current.VoteRoundSequence + 1 : current.VoteRoundSequence,
        };
    }

    private static IReadOnlyList<string> ReleasePassiveMaterialsForEntry(
        ScriptPhase phase,
        IReadOnlyList<string> released)
    {
        // 无手动发放动作的阶段，其材料随进入阶段公开；手动发放阶段保留逐条发放。
        return phase.MaterialIds.Count > 0 && !phase.AllowedActions.Contains(PublicAction.ReleaseMaterials)
            ? [.. released.Union(phase.MaterialIds, StringComparer.Ordinal)]
            : released;
    }

    /// <summary>
    /// 退回上一环节（ADR 0010）：只在游戏中；已揭秘（Revealed/Completed）与暂停都不行。
    /// 已发放的材料和票数记录不动：实体卡已经发到桌上了，票数改正另走重新提交。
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
            VoteRoundSequence = prev.IsVotePhase ? current.VoteRoundSequence + 1 : current.VoteRoundSequence,
        };
    }

    private static Session ReleaseMaterials(Session current, ScriptPackage package, GameCommand command)
    {
        if (current.State != SessionState.Playing)
        {
            throw new DomainRuleException(DomainErrorCode.PHASE_CONDITION_UNMET, "当前不在游戏中。");
        }

        var phase = CurrentPhase(current, package);
        if (!phase.AllowedActions.Contains(PublicAction.ReleaseMaterials))
        {
            throw new DomainRuleException(DomainErrorCode.PHASE_CONDITION_UNMET, "本阶段原本不允许发放材料。");
        }

        if (command.MaterialIds.Count == 0)
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "未指定材料编号。");
        }

        foreach (var id in command.MaterialIds)
        {
            if (!phase.MaterialIds.Contains(id, StringComparer.Ordinal))
            {
                throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "材料编号不属于当前阶段。");
            }
        }

        return current with
        {
            ReleasedMaterialIds = [.. current.ReleasedMaterialIds.Union(command.MaterialIds, StringComparer.Ordinal)],
            BackfillableMaterialIds = current.BackfillableMaterialIds
                .Where(id => !command.MaterialIds.Contains(id, StringComparer.Ordinal))
                .ToArray(),
        };
    }

    private static Session BackfillMaterials(Session current, GameCommand command)
    {
        if (current.State != SessionState.Playing)
        {
            throw new DomainRuleException(DomainErrorCode.PHASE_CONDITION_UNMET, "当前不在游戏中。");
        }

        if (command.MaterialIds.Count == 0)
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "未指定要补发的材料编号。");
        }

        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var id in command.MaterialIds)
        {
            if (string.IsNullOrWhiteSpace(id))
            {
                throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "补发材料编号不能为空。");
            }

            if (!seen.Add(id))
            {
                throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, $"不能重复指定补发材料「{id}」。");
            }

            if (current.ReleasedMaterialIds.Contains(id, StringComparer.Ordinal))
            {
                throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, $"材料「{id}」已发放，不能重复补发。");
            }

            if (!current.BackfillableMaterialIds.Contains(id, StringComparer.Ordinal))
            {
                throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, $"材料「{id}」不在可补发残余池中。");
            }
        }

        return current with
        {
            ReleasedMaterialIds = [.. current.ReleasedMaterialIds.Union(command.MaterialIds, StringComparer.Ordinal)],
            BackfillableMaterialIds = current.BackfillableMaterialIds
                .Where(id => !seen.Contains(id))
                .ToArray(),
        };
    }

    private static Session SubmitVoteSummary(Session current, ScriptPackage package, GameCommand command)
    {
        if (current.State != SessionState.Playing)
        {
            throw new DomainRuleException(DomainErrorCode.PHASE_CONDITION_UNMET, "当前不在游戏中。");
        }

        var phase = CurrentPhase(current, package);
        if (!phase.IsVotePhase)
        {
            throw new DomainRuleException(DomainErrorCode.PHASE_CONDITION_UNMET, "本阶段原本不包含投票。");
        }

        var votes = (command.Votes ?? throw new DomainRuleException(DomainErrorCode.VOTE_INVALID, "缺少票数。"))
            .Validate(package.PlayerCount);

        // 汇总绑定到这一轮：下一轮投票必须重新提交，历史按顺序留着。
        var record = new PhaseVoteRecord { PhaseId = phase.PhaseId, Summary = votes };
        var replaced = current.VoteHistory.Any(r => r.PhaseId == phase.PhaseId);
        // 同一轮重新提交是改正：原位替换，历史里每一轮只留一条。
        return current with
        {
            VoteSummary = votes,
            VoteSummaryPhaseId = phase.PhaseId,
            VoteHistory = replaced
                ? [.. current.VoteHistory.Select(r => r.PhaseId == phase.PhaseId ? record : r)]
                : [.. current.VoteHistory, record],
        };
    }

    /// <summary>
    /// 这个投票环节是否已经有属于它自己的合法汇总。
    ///
    /// 判据是历史里有没有这一轮的记录 —— 只看「最新汇总」会把第二轮顶掉第一轮，
    /// 于是揭秘时第一轮看起来又没投过。
    /// 旧存档没有历史（当时只支持单个投票环节）：那种剧本按「属于本轮」处理，不会卡死。
    /// </summary>
    internal static bool HasSummaryFor(Session session, ScriptPackage package, ScriptPhase phase)
    {
        if (session.VoteHistory.Any(r => string.Equals(r.PhaseId, phase.PhaseId, StringComparison.Ordinal)))
        {
            return true;
        }

        if (session.VoteSummary is null)
        {
            return false;
        }

        if (session.VoteSummaryPhaseId is not null)
        {
            return string.Equals(session.VoteSummaryPhaseId, phase.PhaseId, StringComparison.Ordinal);
        }

        return package.Phases.Count(p => p.IsVotePhase) == 1;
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

        // 已经过去的每一轮投票都必须有自己的合法汇总，不能拿第一轮的票数顶第二轮。
        var revealIndex = IndexOfPhase(package, phase.PhaseId);
        for (var i = 0; i < revealIndex; i++)
        {
            var earlier = package.Phases[i];
            if (earlier.IsVotePhase && !HasSummaryFor(current, package, earlier))
            {
                throw new DomainRuleException(DomainErrorCode.VOTE_INVALID, "还有一轮投票没有合法汇总，不能揭秘。");
            }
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
