using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;

namespace LocalDm.Core.Tablet;

public enum TabletUiPhaseStatus { Done = 0, Current = 1, Upcoming = 2 }

public enum TabletUiControlKind { Start = 0, Advance = 1, ReleaseMaterials = 2, SubmitVote = 3, Reveal = 4, Complete = 5, PauseResume = 6, RevertPhase = 7, BackfillMaterials = 8 }

public sealed record TabletUiPhaseItem
{
    public required string PhaseId { get; init; }
    public required string Title { get; init; }
    public required TabletUiPhaseStatus Status { get; init; }
}

public sealed record TabletUiControl
{
    public required TabletUiControlKind Kind { get; init; }
    public required string Label { get; init; }
    public required bool Visible { get; init; }
    public required bool Enabled { get; init; }
}

public sealed record TabletHostActions(bool Opening, bool AskStatus, bool AskRules, bool Replay,
    bool ConfirmCorrection, bool DismissCorrection, string? CorrectionId, string? CorrectionText);

public sealed record TabletPalettePair(RuntimePalette Dark, RuntimePalette Light);

public sealed record TabletUiProjection
{
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public TabletPalettePair? PaletteOverrides { get; init; }

    // Only the optional public display name, never the configured provider ID.
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public string? HostModelLabel { get; init; }

    public required string SessionId { get; init; }
    public required string Title { get; init; }
    public required string State { get; init; }
    public required int Revision { get; init; }
    public required string PhaseId { get; init; }
    public required string PhaseTitle { get; init; }
    public required int PhaseIndex { get; init; }
    public required int PhaseCount { get; init; }
    public string? Hint { get; init; }
    public required IReadOnlyList<TabletUiPhaseItem> Phases { get; init; }
    public required IReadOnlyList<TabletUiControl> Controls { get; init; }
    public required string ControlsNote { get; init; }
    public int RemainingCheckpoints { get; init; }
    public IReadOnlyList<string> RemainingCheckpointLabels { get; init; } = [];
    public bool CanOverrideCheckpointGate { get; init; }
    public bool CanAdvanceNow { get; init; }
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<PhaseClueGroupItem>? PhaseNewClueGroups { get; init; }
    public IReadOnlyList<string> AdminRoleNames { get; init; } = [];
    public required int ReleasedMaterialCount { get; init; }
    public int ContentGeneration { get; init; }
    public string? PreviousPhaseTitle { get; init; }
    public int PublicGuideCount { get; init; }
    public bool ReviewUnlocked { get; init; }
    public int ReviewPageCount { get; init; }
    public IReadOnlyList<string>? RevealedTexts { get; init; }
    public required IReadOnlyList<PublicMessage> Messages { get; init; }
    public required long NextSequence { get; init; }
    public required bool HostBusy { get; init; }
    public required bool HostSpeaking { get; init; }
    public bool HostPaused { get; init; }
    public TabletHostActions? HostActions { get; init; }
    public HostAutonomyMode HostAutonomyMode { get; init; } = HostAutonomyMode.Assisted;
    public CuePlaybackCursor? CuePlaybackCursor { get; init; }
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public RoundCountdownSnapshot? Countdown { get; init; }
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public long? PhaseElapsedSeconds { get; init; }
    public IReadOnlyList<string> HintTopics { get; init; } = [];
    public IReadOnlyList<HintTopicState> HintTopicStates { get; init; } = [];
}
