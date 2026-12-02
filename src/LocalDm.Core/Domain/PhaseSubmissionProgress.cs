namespace LocalDm.Core.Domain;

/// <summary>主持台可见的私密提交匿名进度，不包含任何角色答案。</summary>
public sealed record PhaseSubmissionProgress(
    string SubmissionId,
    string Title,
    int SubmittedCount,
    int RequiredCount,
    bool AllCollected,
    bool Revealed,
    IReadOnlyList<string> UnlockMaterialIds);
