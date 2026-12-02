using LocalDm.Core.Domain;
using LocalDm.Core.Ports;

namespace LocalDm.Tablet;

internal sealed class EmptySecretSubmissionStore : ISecretSubmissionStore
{
    public event Action<SecretSubmissionsChanged>? SecretSubmissionsChanged
    {
        add { }
        remove { }
    }

    public Task<IReadOnlyList<SecretSubmissionRecord>> ReadSecretSubmissionsAsync(
        string sessionId,
        string phaseId,
        CancellationToken cancellationToken) => Task.FromResult<IReadOnlyList<SecretSubmissionRecord>>([]);

    public Task<bool> TryUpsertSecretSubmissionAsync(
        SecretSubmissionRecord submission,
        int expectedRevision,
        Func<bool> isCurrent,
        ConditionalSecretSubmissionCommit commitIfCurrent,
        CancellationToken cancellationToken) => Task.FromResult(false);

    public Task<bool> TryRevealSecretSubmissionsAsync(
        string sessionId,
        string phaseId,
        string submissionId,
        int expectedRevision,
        Func<bool> isCurrent,
        ConditionalSecretSubmissionCommit commitIfCurrent,
        CancellationToken cancellationToken) => Task.FromResult(false);
}
