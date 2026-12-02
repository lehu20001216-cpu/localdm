using LocalDm.Core.Domain;

namespace LocalDm.Core.Ports;

public delegate bool ConditionalSecretSubmissionCommit(Func<bool> isCurrent, Action commit);

/// <summary>按局、环节、提交项和角色隔离的私密提交存储。</summary>
public interface ISecretSubmissionStore
{
    event Action<SecretSubmissionsChanged>? SecretSubmissionsChanged;

    Task<IReadOnlyList<SecretSubmissionRecord>> ReadSecretSubmissionsAsync(
        string sessionId,
        string phaseId,
        CancellationToken cancellationToken);

    Task<bool> TryUpsertSecretSubmissionAsync(
        SecretSubmissionRecord submission,
        int expectedRevision,
        Func<bool> isCurrent,
        ConditionalSecretSubmissionCommit commitIfCurrent,
        CancellationToken cancellationToken);

    Task<bool> TryRevealSecretSubmissionsAsync(
        string sessionId,
        string phaseId,
        string submissionId,
        int expectedRevision,
        Func<bool> isCurrent,
        ConditionalSecretSubmissionCommit commitIfCurrent,
        CancellationToken cancellationToken);
}
