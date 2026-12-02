namespace LocalDm.Core.Domain;

/// <summary>私密提交的持久化记录；只由服务端与主持上下文读取。</summary>
public sealed record SecretSubmissionRecord
{
    public required string SessionId { get; init; }
    public required string PhaseId { get; init; }
    public required string SubmissionId { get; init; }
    public required string RoleId { get; init; }
    public required IReadOnlyList<string> Values { get; init; }
    public required DateTimeOffset SubmittedAt { get; init; }
    public bool Revealed { get; init; }
}

public sealed record SecretSubmissionsChanged(string SessionId, string PhaseId);
