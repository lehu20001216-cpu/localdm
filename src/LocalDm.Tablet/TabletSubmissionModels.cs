using LocalDm.Core.Domain;

namespace LocalDm.Tablet;

public sealed record TabletSubmissionItemView(
    string SubmissionId,
    string Title,
    PhaseSubmissionKind Kind,
    IReadOnlyList<string> Options,
    bool AllowMultiple,
    TabletSubmissionOwnView? MySubmission,
    int SubmittedCount,
    int RequiredCount,
    bool AllCollected,
    bool Revealed);

public sealed record TabletSubmissionOwnView(IReadOnlyList<string> Values, string SubmittedAt);

public sealed record TabletSubmissionsView(
    bool Ok,
    string Code,
    string Message,
    string? SessionId = null,
    int? Generation = null,
    string? PhaseId = null,
    int? Revision = null,
    IReadOnlyList<TabletSubmissionItemView>? Items = null,
    TabletSubmissionItemView? Item = null);

public sealed record TabletSubmissionHttpResult(int StatusCode, TabletSubmissionsView Body);

public sealed record TabletSubmissionRequest(
    IReadOnlyList<string>? Values,
    string? SessionId,
    int? Generation,
    string? PhaseId,
    int? Revision,
    string? RoleId);
