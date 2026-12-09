using LocalDm.Core.Domain;

namespace LocalDm.Core.Game;

public sealed record StoryletEvaluationContext
{
    public required ScriptPackage Package { get; init; }

    public required Session Session { get; init; }

    public required ScriptPhase CurrentPhase { get; init; }

    public StoryletTriggerKind Trigger { get; init; } = StoryletTriggerKind.OnConditionMet;

    public IReadOnlyList<CheckpointProgress> Checkpoints { get; init; } = [];

    public IReadOnlyList<SecretSubmissionRecord> Submissions { get; init; } = [];

    public long PhaseElapsedSeconds { get; init; }

    public bool AllPlayersReady { get; init; }

    public HostAutonomyMode AutonomyMode { get; init; } = HostAutonomyMode.Assisted;
}

public sealed record TriggeredStorylet(
    PhaseStorylet Storylet,
    AutonomyPermission EffectivePermission);

public sealed record StoryletEvaluationResult(
    IReadOnlyList<TriggeredStorylet> Matches,
    IReadOnlyList<string> NewlyFiredIds,
    IReadOnlyList<string> UpdatedFiredStoryletIds);

/// <summary>
/// Storylets 确定性求值器：只读求值结构化谓词，按 Priority 降序输出命中项，
/// 并通过 Session.FiredStoryletIds 严格保证 Once=true 单元一局最多触发一次（幂等防重）。
/// </summary>
public static class StoryletEvaluator
{
    public static StoryletEvaluationResult Evaluate(StoryletEvaluationContext context)
    {
        ArgumentNullException.ThrowIfNull(context);

        var fired = new HashSet<string>(context.Session.FiredStoryletIds, StringComparer.Ordinal);
        var candidates = Enumerable.Empty<PhaseStorylet>()
            .Concat(context.CurrentPhase.Storylets ?? [])
            .Concat(context.Package.Storylets ?? [])
            .Where(s => s.Trigger == context.Trigger)
            .Where(s => !s.Once || !fired.Contains(s.StoryletId))
            .OrderByDescending(s => s.Priority);

        var matches = new List<TriggeredStorylet>();
        var newlyFired = new List<string>();
        var updatedFired = new List<string>(context.Session.FiredStoryletIds);

        foreach (var storylet in candidates)
        {
            if (storylet.Once && fired.Contains(storylet.StoryletId))
            {
                continue;
            }

            if (!EvaluateCondition(storylet.Condition, context, depth: 1))
            {
                continue;
            }

            var effectivePermission = ResolvePermission(storylet, context);
            matches.Add(new TriggeredStorylet(storylet, effectivePermission));

            if (storylet.Once && fired.Add(storylet.StoryletId))
            {
                newlyFired.Add(storylet.StoryletId);
                updatedFired.Add(storylet.StoryletId);
            }
        }

        return new StoryletEvaluationResult(matches, newlyFired, updatedFired);
    }

    public static bool EvaluateCondition(
        StoryletCondition condition,
        StoryletEvaluationContext context,
        int depth = 1)
    {
        if (depth > StoryletCondition.MaxDepth)
        {
            return false;
        }

        return condition switch
        {
            AllOfCondition all => all.Conditions.Count > 0
                && all.Conditions.All(c => EvaluateCondition(c, context, depth + 1)),
            AnyOfCondition any => any.Conditions.Any(c => EvaluateCondition(c, context, depth + 1)),
            NotCondition not => !EvaluateCondition(not.Condition, context, depth + 1),
            MaterialReleasedCondition released =>
                context.Session.ReleasedMaterialIds.Contains(released.MaterialId, StringComparer.Ordinal),
            PhaseElapsedAtLeastCondition elapsed =>
                context.PhaseElapsedSeconds >= elapsed.Seconds,
            AllPlayersReadyCondition =>
                context.AllPlayersReady,
            CheckpointInStateCondition cp => EvaluateCheckpoint(cp, context),
            SubmissionCollectedCondition collected => EvaluateSubmissionCollected(collected, context),
            SubmissionPasscodeAcceptedCondition passcode => EvaluatePasscodeAccepted(passcode, context),
            _ => false,
        };
    }

    private static bool EvaluateCheckpoint(CheckpointInStateCondition condition, StoryletEvaluationContext context)
    {
        var row = context.Checkpoints.FirstOrDefault(p =>
            string.Equals(p.PhaseId, context.CurrentPhase.PhaseId, StringComparison.Ordinal)
            && string.Equals(p.CheckpointId, condition.CheckpointId, StringComparison.Ordinal));
        var actual = row?.Status ?? CheckpointStatus.Untouched;
        return actual == condition.Status;
    }

    private static bool EvaluateSubmissionCollected(SubmissionCollectedCondition condition, StoryletEvaluationContext context)
    {
        var prompt = context.CurrentPhase.Submissions?.FirstOrDefault(p =>
            string.Equals(p.SubmissionId, condition.SubmissionId, StringComparison.Ordinal));
        var required = prompt?.RequiredCount ?? context.Package.PlayerCount;
        if (required <= 0)
        {
            return false;
        }

        var distinctRoles = context.Submissions
            .Where(r => string.Equals(r.PhaseId, context.CurrentPhase.PhaseId, StringComparison.Ordinal)
                        && string.Equals(r.SubmissionId, condition.SubmissionId, StringComparison.Ordinal))
            .Select(r => r.RoleId)
            .Distinct(StringComparer.Ordinal)
            .Count();
        return distinctRoles >= required;
    }

    private static bool EvaluatePasscodeAccepted(SubmissionPasscodeAcceptedCondition condition, StoryletEvaluationContext context)
    {
        var prompt = context.CurrentPhase.Submissions?.FirstOrDefault(p =>
            string.Equals(p.SubmissionId, condition.SubmissionId, StringComparison.Ordinal));
        if (prompt is null || prompt.Kind != PhaseSubmissionKind.Passcode || prompt.AcceptedAnswers is not { Count: > 0 })
        {
            return false;
        }

        var accepted = prompt.AcceptedAnswers
            .Select(NormalizePasscode)
            .Where(a => a.Length > 0)
            .ToHashSet(StringComparer.Ordinal);
        if (accepted.Count == 0)
        {
            return false;
        }

        return context.Submissions.Any(r =>
            string.Equals(r.PhaseId, context.CurrentPhase.PhaseId, StringComparison.Ordinal)
            && string.Equals(r.SubmissionId, condition.SubmissionId, StringComparison.Ordinal)
            && r.Values.Any(v => accepted.Contains(NormalizePasscode(v))));
    }

    private static string NormalizePasscode(string? value) =>
        string.Concat((value ?? string.Empty).Where(ch => !char.IsWhiteSpace(ch))).ToUpperInvariant();

    private static AutonomyPermission ResolvePermission(PhaseStorylet storylet, StoryletEvaluationContext context)
    {
        var nextIsReveal = false;
        var action = storylet.Effect switch
        {
            ReleaseMaterialEffect => ContainsPasscodeCondition(storylet.Condition)
                ? AutonomyActionKind.UnlockPasscodeMaterials
                : AutonomyActionKind.ReleaseMaterial,
            SelectPhaseTransitionEffect transition => ResolveTransitionAction(transition, context, out nextIsReveal),
            EnqueueCueEffect cue => ResolveCueAction(cue, context.CurrentPhase),
            RevealSubmissionEffect => AutonomyActionKind.PublishNonTerminalSubmissionSummary,
            _ => AutonomyActionKind.ReleaseMaterial,
        };

        var policyLevel = AutonomyPolicy.PermissionFor(context.AutonomyMode, action, nextIsReveal);
        var declaredLevel = storylet.Autonomy switch
        {
            StoryletAutonomy.HumanOnly => AutonomyPermission.HumanOnly,
            StoryletAutonomy.Propose => AutonomyPermission.Propose,
            _ => AutonomyPermission.Auto,
        };

        // 取两者中更严格的权限档位（HumanOnly=2 > Propose=1 > Auto=0）。
        return (AutonomyPermission)Math.Max((int)policyLevel, (int)declaredLevel);
    }

    private static AutonomyActionKind ResolveTransitionAction(
        SelectPhaseTransitionEffect transition,
        StoryletEvaluationContext context,
        out bool nextIsReveal)
    {
        var target = context.Package.Phases.FirstOrDefault(p =>
            string.Equals(p.PhaseId, transition.TargetPhaseId, StringComparison.Ordinal));
        nextIsReveal = target?.IsRevealPhase == true;
        return AutonomyActionKind.AdvancePhase;
    }

    private static AutonomyActionKind ResolveCueAction(EnqueueCueEffect cue, ScriptPhase phase)
    {
        var audioCue = phase.AudioCues?.FirstOrDefault(c =>
            string.Equals(c.CueId, cue.CueId, StringComparison.Ordinal));
        if (audioCue?.IsSpoilerCue == true)
        {
            return AutonomyActionKind.PlaySpoilerCue;
        }

        if (cue.Target == StoryletCueTarget.PrivateRole || audioCue?.IsPrivateCue == true)
        {
            return AutonomyActionKind.SendPrivateCue;
        }

        return AutonomyActionKind.PlayNonSpoilerCue;
    }

    private static bool ContainsPasscodeCondition(StoryletCondition condition, int depth = 1)
    {
        if (depth > StoryletCondition.MaxDepth)
        {
            return false;
        }

        return condition switch
        {
            SubmissionPasscodeAcceptedCondition => true,
            AllOfCondition all => all.Conditions.Any(c => ContainsPasscodeCondition(c, depth + 1)),
            AnyOfCondition any => any.Conditions.Any(c => ContainsPasscodeCondition(c, depth + 1)),
            NotCondition not => ContainsPasscodeCondition(not.Condition, depth + 1),
            _ => false,
        };
    }
}
