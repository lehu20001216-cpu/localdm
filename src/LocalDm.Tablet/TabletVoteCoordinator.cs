using LocalDm.Core.Tablet;

namespace LocalDm.Tablet;

/// <summary>
/// 独立平板匿名投票协调器：每个投票环节每个已认领角色一票，
/// 投齐前只返回进度人数，不泄露阶段性得票分布；投齐后一次性汇总提交给引擎。
/// </summary>
public sealed class TabletVoteCoordinator
{
    public sealed record BallotResult(
        bool Accepted,
        bool AlreadyRecorded,
        bool AlreadyVoted,
        int SubmittedCount,
        int RequiredCount,
        bool IsComplete,
        IReadOnlyDictionary<string, int>? AggregatedCounts);

    private readonly object _gate = new();
    private string? _scopeKey;
    private readonly Dictionary<string, string> _ballots = new(StringComparer.Ordinal);
    private readonly HashSet<string> _seenOperations = new(StringComparer.Ordinal);

    public TabletVoteProgress? GetProgress(TabletUiProjection projection, IReadOnlyList<string> allRoles)
    {
        var submitControl = projection.Controls.FirstOrDefault(c => c.Kind == TabletUiControlKind.SubmitVote);
        if (submitControl is null || !submitControl.Visible || projection.VoteSummary is not null)
        {
            return null;
        }

        var scope = ScopeOf(projection.SessionId, projection.PhaseId);
        lock (_gate)
        {
            EnsureScopeLocked(scope);
            return new TabletVoteProgress(_ballots.Count, allRoles.Count, CanVote: allRoles.Count > 0, allRoles);
        }
    }

    public BallotResult SubmitBallot(
        string sessionId,
        string phaseId,
        string voterRoleId,
        string targetRoleId,
        string? operationId,
        IReadOnlyList<string> allRoles)
    {
        var scope = ScopeOf(sessionId, phaseId);
        lock (_gate)
        {
            EnsureScopeLocked(scope);

            if (!string.IsNullOrWhiteSpace(operationId) && !_seenOperations.Add(operationId))
            {
                var done = _ballots.Count >= allRoles.Count && allRoles.Count > 0;
                return new BallotResult(
                    Accepted: true,
                    AlreadyRecorded: true,
                    AlreadyVoted: false,
                    SubmittedCount: _ballots.Count,
                    RequiredCount: allRoles.Count,
                    IsComplete: done,
                    AggregatedCounts: done ? AggregateLocked(allRoles) : null);
            }

            if (_ballots.ContainsKey(voterRoleId))
            {
                var done = _ballots.Count >= allRoles.Count && allRoles.Count > 0;
                return new BallotResult(
                    Accepted: false,
                    AlreadyRecorded: false,
                    AlreadyVoted: true,
                    SubmittedCount: _ballots.Count,
                    RequiredCount: allRoles.Count,
                    IsComplete: done,
                    AggregatedCounts: null);
            }

            _ballots[voterRoleId] = targetRoleId;
            var complete = _ballots.Count >= allRoles.Count && allRoles.Count > 0;
            return new BallotResult(
                Accepted: true,
                AlreadyRecorded: false,
                AlreadyVoted: false,
                SubmittedCount: _ballots.Count,
                RequiredCount: allRoles.Count,
                IsComplete: complete,
                AggregatedCounts: complete ? AggregateLocked(allRoles) : null);
        }
    }

    public void Reset()
    {
        lock (_gate)
        {
            _scopeKey = null;
            _ballots.Clear();
            _seenOperations.Clear();
        }
    }

    private void EnsureScopeLocked(string scope)
    {
        if (!string.Equals(_scopeKey, scope, StringComparison.Ordinal))
        {
            _scopeKey = scope;
            _ballots.Clear();
            _seenOperations.Clear();
        }
    }

    private Dictionary<string, int> AggregateLocked(IReadOnlyList<string> allRoles)
    {
        var counts = allRoles.ToDictionary(r => r, _ => 0, StringComparer.Ordinal);
        foreach (var target in _ballots.Values)
        {
            counts[target] = counts.GetValueOrDefault(target) + 1;
        }

        return counts;
    }

    private static string ScopeOf(string sessionId, string phaseId) => $"{sessionId}::{phaseId}";
}
