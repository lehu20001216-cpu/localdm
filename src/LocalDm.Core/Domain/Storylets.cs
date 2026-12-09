using System.Text.Json.Serialization;

namespace LocalDm.Core.Domain;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum StoryletTriggerKind
{
    OnEnter = 0,
    OnConditionMet = 1,
    OnExit = 2,
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum StoryletAutonomy
{
    Auto = 0,
    Propose = 1,
    HumanOnly = 2,
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum StoryletEffectScope
{
    Public = 0,
    RoleBySubmission = 1,
    RoleId = 2,
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum StoryletCueTarget
{
    Public = 0,
    PrivateRole = 1,
}

/// <summary>条件剧情单元（Storylet）：结构化可机检前置条件 + 白名单原子效果，不含自由脚本。</summary>
public sealed record PhaseStorylet
{
    public required string StoryletId { get; init; }

    /// <summary>无剧透公开标题，必须通过 FlowSpoilerCheck。</summary>
    public required string Title { get; init; }

    public StoryletTriggerKind Trigger { get; init; } = StoryletTriggerKind.OnConditionMet;

    public required StoryletCondition Condition { get; init; }

    public required StoryletEffect Effect { get; init; }

    public StoryletAutonomy Autonomy { get; init; } = StoryletAutonomy.Propose;

    public bool Once { get; init; } = true;

    public int Priority { get; init; }
}

[JsonPolymorphic(TypeDiscriminatorPropertyName = "kind")]
[JsonDerivedType(typeof(AllOfCondition), "allOf")]
[JsonDerivedType(typeof(AnyOfCondition), "anyOf")]
[JsonDerivedType(typeof(NotCondition), "not")]
[JsonDerivedType(typeof(SubmissionCollectedCondition), "submissionCollected")]
[JsonDerivedType(typeof(SubmissionPasscodeAcceptedCondition), "submissionPasscodeAccepted")]
[JsonDerivedType(typeof(CheckpointInStateCondition), "checkpointInState")]
[JsonDerivedType(typeof(MaterialReleasedCondition), "materialReleased")]
[JsonDerivedType(typeof(PhaseElapsedAtLeastCondition), "phaseElapsedAtLeast")]
[JsonDerivedType(typeof(AllPlayersReadyCondition), "allPlayersReady")]
public abstract record StoryletCondition
{
    public const int MaxDepth = 3;

    private protected StoryletCondition() { }

    public int ComputeDepth() => this switch
    {
        AllOfCondition all => 1 + (all.Conditions.Count == 0 ? 0 : all.Conditions.Max(c => c.ComputeDepth())),
        AnyOfCondition any => 1 + (any.Conditions.Count == 0 ? 0 : any.Conditions.Max(c => c.ComputeDepth())),
        NotCondition not => 1 + not.Condition.ComputeDepth(),
        _ => 1,
    };
}

public sealed record AllOfCondition : StoryletCondition
{
    public required IReadOnlyList<StoryletCondition> Conditions { get; init; }
}

public sealed record AnyOfCondition : StoryletCondition
{
    public required IReadOnlyList<StoryletCondition> Conditions { get; init; }
}

public sealed record NotCondition : StoryletCondition
{
    public required StoryletCondition Condition { get; init; }
}

public sealed record SubmissionCollectedCondition : StoryletCondition
{
    public required string SubmissionId { get; init; }
}

public sealed record SubmissionPasscodeAcceptedCondition : StoryletCondition
{
    public required string SubmissionId { get; init; }
}

public sealed record CheckpointInStateCondition : StoryletCondition
{
    public required string CheckpointId { get; init; }

    public required CheckpointStatus Status { get; init; }
}

public sealed record MaterialReleasedCondition : StoryletCondition
{
    public required string MaterialId { get; init; }
}

public sealed record PhaseElapsedAtLeastCondition : StoryletCondition
{
    public required long Seconds { get; init; }
}

public sealed record AllPlayersReadyCondition : StoryletCondition;

[JsonPolymorphic(TypeDiscriminatorPropertyName = "kind")]
[JsonDerivedType(typeof(ReleaseMaterialEffect), "releaseMaterial")]
[JsonDerivedType(typeof(SelectPhaseTransitionEffect), "selectPhaseTransition")]
[JsonDerivedType(typeof(EnqueueCueEffect), "enqueueCue")]
[JsonDerivedType(typeof(RevealSubmissionEffect), "revealSubmission")]
public abstract record StoryletEffect
{
    private protected StoryletEffect() { }
}

public sealed record ReleaseMaterialEffect : StoryletEffect
{
    public required IReadOnlyList<string> MaterialIds { get; init; }

    public StoryletEffectScope TargetScope { get; init; } = StoryletEffectScope.Public;

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? TargetRoleId { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? FromSubmissionId { get; init; }
}

public sealed record SelectPhaseTransitionEffect : StoryletEffect
{
    public required string TargetPhaseId { get; init; }
}

public sealed record EnqueueCueEffect : StoryletEffect
{
    public required string CueId { get; init; }

    public StoryletCueTarget Target { get; init; } = StoryletCueTarget.Public;

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? TargetRoleId { get; init; }
}

public sealed record RevealSubmissionEffect : StoryletEffect
{
    public required string SubmissionId { get; init; }
}
