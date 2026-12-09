using LocalDm.Core.Tablet;
using LocalDm.Core.Ports;

namespace LocalDm.Tablet;

/// <summary>
/// 独立平板匿名投票协调器：
/// 1) 每个投票轮次（VoteRoundId）每位已认领角色严格一票，不可改票；
/// 2) 严格幂等：operationId 绑定 (VoteRoundId, VoterRoleId, TargetRoleId)，被拒绝的改票不进已接受集合；
/// 3) 汇总状态机（NotReady -> Pending -> Committed/Failed）：投齐时仅一个请求获得提交资格，绝不重复提交。
/// </summary>
public sealed class TabletVoteCoordinator
{
    public enum AggregationState
    {
        NotReady = 0,
        Pending = 1,
        Committed = 2,
        Failed = 3,
    }

    public sealed record BallotResult(
        bool Accepted,
        bool Duplicate,
        bool AlreadyVoted,
        bool OperationConflict,
        int SubmittedCount,
        int RequiredCount,
        bool ShouldAggregateNow,
        string? SummaryOperationId,
        IReadOnlyDictionary<string, int>? AggregatedCounts);

    public sealed record AggregationRequest(
        string RoundKey,
        string SummaryOperationId,
        IReadOnlyDictionary<string, int> Counts);

    private readonly object _gate = new();
    private string? _roundKey;
    private AggregationState _aggState = AggregationState.NotReady;
    private long _version;
    private readonly Dictionary<string, string> _ballots = new(StringComparer.Ordinal);
    private readonly Dictionary<string, (string RoundKey, string VoterRoleId, string TargetRoleId)> _seenOperations = new(StringComparer.Ordinal);

    public long Version => Volatile.Read(ref _version);

    public TabletVoteProgress? GetProgress(TabletUiProjection projection, IReadOnlyList<string> allRoles)
    {
        var submitControl = projection.Controls.FirstOrDefault(c => c.Kind == TabletUiControlKind.SubmitVote);
        if (submitControl is null || !submitControl.Visible || projection.VoteSummary is not null)
        {
            return null;
        }

        var roundKey = RoundKeyOf(projection);
        lock (_gate)
        {
            EnsureRoundLocked(roundKey);
            return new TabletVoteProgress(_ballots.Count, allRoles.Count, CanVote: allRoles.Count > 0, allRoles);
        }
    }

    public void RestoreBallots(
        string roundKey,
        string sessionId,
        string voteRoundId,
        string phaseId,
        IReadOnlyList<TabletVoteBallot> ballots,
        IReadOnlyList<string> allRoles)
    {
        var knownRoles = allRoles.ToHashSet(StringComparer.Ordinal);
        lock (_gate)
        {
            EnsureRoundLocked(roundKey);
            foreach (var ballot in ballots)
            {
                if (!string.Equals(ballot.SessionId, sessionId, StringComparison.Ordinal)
                    || !string.Equals(ballot.VoteRoundId, voteRoundId, StringComparison.Ordinal)
                    || !string.Equals(ballot.PhaseId, phaseId, StringComparison.Ordinal)
                    || !knownRoles.Contains(ballot.VoterRoleId)
                    || !knownRoles.Contains(ballot.TargetRoleId))
                {
                    continue;
                }

                if (_ballots.TryGetValue(ballot.VoterRoleId, out var existingTarget)
                    && !string.Equals(existingTarget, ballot.TargetRoleId, StringComparison.Ordinal))
                {
                    continue;
                }

                var operation = (roundKey, ballot.VoterRoleId, ballot.TargetRoleId);
                if (_seenOperations.TryGetValue(ballot.OperationId, out var existingOperation)
                    && existingOperation != operation)
                {
                    continue;
                }

                _ballots[ballot.VoterRoleId] = ballot.TargetRoleId;
                _seenOperations[ballot.OperationId] = operation;
                Interlocked.Increment(ref _version);
            }
        }
    }

    public AggregationRequest? TryBeginAggregation(string roundKey, IReadOnlyList<string> allRoles)
    {
        lock (_gate)
        {
            EnsureRoundLocked(roundKey);
            if (allRoles.Count == 0
                || _ballots.Count != allRoles.Count
                || allRoles.Any(role => !_ballots.ContainsKey(role))
                || _aggState is not (AggregationState.NotReady or AggregationState.Failed))
            {
                return null;
            }

            _aggState = AggregationState.Pending;
            return new AggregationRequest(roundKey, SummaryOpId(roundKey), AggregateLocked(allRoles));
        }
    }

    public BallotResult SubmitBallot(
        string voteRoundKey,
        string voterRoleId,
        string targetRoleId,
        string operationId,
        IReadOnlyList<string> allRoles)
    {
        lock (_gate)
        {
            EnsureRoundLocked(voteRoundKey);

            if (_seenOperations.TryGetValue(operationId, out var seen))
            {
                var samePayload = string.Equals(seen.RoundKey, voteRoundKey, StringComparison.Ordinal)
                    && string.Equals(seen.VoterRoleId, voterRoleId, StringComparison.Ordinal)
                    && string.Equals(seen.TargetRoleId, targetRoleId, StringComparison.Ordinal);
                if (!samePayload)
                {
                    return new BallotResult(false, false, false, true, _ballots.Count, allRoles.Count, false, null, null);
                }

                var retryAggregate = _ballots.Count >= allRoles.Count
                    && allRoles.Count > 0
                    && _aggState is AggregationState.NotReady or AggregationState.Failed;
                if (retryAggregate)
                {
                    _aggState = AggregationState.Pending;
                }

                return new BallotResult(
                    Accepted: true,
                    Duplicate: true,
                    AlreadyVoted: false,
                    OperationConflict: false,
                    SubmittedCount: _ballots.Count,
                    RequiredCount: allRoles.Count,
                    ShouldAggregateNow: retryAggregate,
                    SummaryOperationId: retryAggregate ? SummaryOpId(voteRoundKey) : null,
                    AggregatedCounts: retryAggregate ? AggregateLocked(allRoles) : null);
            }

            if (_ballots.ContainsKey(voterRoleId))
            {
                return new BallotResult(false, false, true, false, _ballots.Count, allRoles.Count, false, null, null);
            }

            _seenOperations[operationId] = (voteRoundKey, voterRoleId, targetRoleId);
            _ballots[voterRoleId] = targetRoleId;
            Interlocked.Increment(ref _version);

            var canAggregate = _ballots.Count >= allRoles.Count
                && allRoles.Count > 0
                && _aggState is AggregationState.NotReady or AggregationState.Failed;
            if (canAggregate)
            {
                _aggState = AggregationState.Pending;
            }

            return new BallotResult(
                Accepted: true,
                Duplicate: false,
                AlreadyVoted: false,
                OperationConflict: false,
                SubmittedCount: _ballots.Count,
                RequiredCount: allRoles.Count,
                ShouldAggregateNow: canAggregate,
                SummaryOperationId: canAggregate ? SummaryOpId(voteRoundKey) : null,
                AggregatedCounts: canAggregate ? AggregateLocked(allRoles) : null);
        }
    }

    public void MarkAggregationCommitted(string voteRoundKey)
    {
        lock (_gate)
        {
            if (string.Equals(_roundKey, voteRoundKey, StringComparison.Ordinal))
            {
                _aggState = AggregationState.Committed;
                Interlocked.Increment(ref _version);
            }
        }
    }

    public void MarkAggregationFailed(string voteRoundKey)
    {
        lock (_gate)
        {
            if (string.Equals(_roundKey, voteRoundKey, StringComparison.Ordinal)
                && _aggState == AggregationState.Pending)
            {
                _aggState = AggregationState.Failed;
                Interlocked.Increment(ref _version);
            }
        }
    }

    public void Reset()
    {
        lock (_gate)
        {
            _roundKey = null;
            _aggState = AggregationState.NotReady;
            _ballots.Clear();
            _seenOperations.Clear();
            Interlocked.Increment(ref _version);
        }
    }

    private void EnsureRoundLocked(string roundKey)
    {
        if (!string.Equals(_roundKey, roundKey, StringComparison.Ordinal))
        {
            _roundKey = roundKey;
            _aggState = AggregationState.NotReady;
            _ballots.Clear();
            _seenOperations.Clear();
            Interlocked.Increment(ref _version);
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

    private static string SummaryOpId(string roundKey) => $"vote-summary-{roundKey}";

    public static string RoundKeyOf(TabletUiProjection projection) =>
        !string.IsNullOrWhiteSpace(projection.VoteRoundId)
            ? $"{projection.ContentGeneration}::{projection.VoteRoundId}"
            : $"{projection.ContentGeneration}::{projection.SessionId}::{projection.PhaseId}::{projection.Revision}";

    public static string PersistentRoundIdOf(TabletUiProjection projection) =>
        !string.IsNullOrWhiteSpace(projection.VoteRoundId)
            ? projection.VoteRoundId
            : $"{projection.SessionId}::{projection.PhaseId}::{projection.Revision}";
}
