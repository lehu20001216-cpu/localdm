using System.Text.Json.Serialization;

namespace LocalDm.Core.Domain;

/// <summary>主持台可见的私密提交匿名进度；答案只在整项揭晓后进入专用结果字段。</summary>
public sealed record PhaseSubmissionProgress(
    string SubmissionId,
    string Title,
    int SubmittedCount,
    int RequiredCount,
    bool AllCollected,
    bool Revealed,
    IReadOnlyList<string> UnlockMaterialIds)
{
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<PhaseSubmissionSeatStatus>? SeatStatuses { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<PhaseSubmissionChoiceResult>? ChoiceResults { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<PhaseSubmissionPasscode>? Passcodes { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<PhaseSubmissionTextAnswer>? TextAnswers { get; init; }

    public static PhaseSubmissionProgress FromRecords(
        PhaseSubmissionPrompt prompt,
        IReadOnlyList<SecretSubmissionRecord> records,
        int playerCount,
        IReadOnlyList<RoleIndex> roles)
    {
        var submissions = records.Where(record => record.SubmissionId == prompt.SubmissionId).ToArray();
        var submittedRoles = submissions.Select(record => record.RoleId).ToHashSet(StringComparer.Ordinal);
        var submittedCount = submittedRoles.Count;
        var revealed = submissions.Length > 0 && submissions.All(record => record.Revealed);
        var seatStatuses = roles
            .Select((role, index) => new PhaseSubmissionSeatStatus(index, role.RoleId, submittedRoles.Contains(role.RoleId)))
            .ToArray();
        var progress = new PhaseSubmissionProgress(
            prompt.SubmissionId,
            prompt.Title,
            submittedCount,
            prompt.RequiredCount ?? playerCount,
            submittedCount >= (prompt.RequiredCount ?? playerCount),
            revealed,
            prompt.UnlockMaterialIds ?? [])
        {
            SeatStatuses = seatStatuses,
        };
        if (!revealed) return progress;

        return prompt.Kind switch
        {
            PhaseSubmissionKind.SecretChoice => progress with
            {
                ChoiceResults = (prompt.Options ?? []).Select(option => new PhaseSubmissionChoiceResult(
                    option,
                    submissions.Count(record => record.Values.Contains(option, StringComparer.Ordinal)))).ToArray(),
            },
            PhaseSubmissionKind.Passcode => progress with
            {
                Passcodes = submissions
                    .Select(record => (RoleIndex: IndexOfRole(roles, record.RoleId), Code: string.Concat(record.Values)))
                    .Where(result => result.RoleIndex >= 0)
                    .OrderBy(result => result.RoleIndex)
                    .Select(result => new PhaseSubmissionPasscode(result.RoleIndex, result.Code)).ToArray(),
            },
            PhaseSubmissionKind.SecretText => progress with
            {
                TextAnswers = submissions
                    .Select(record => (RoleIndex: IndexOfRole(roles, record.RoleId), Answer: string.Concat(record.Values)))
                    .Where(result => result.RoleIndex >= 0)
                    .OrderBy(result => result.RoleIndex)
                    .Select(result => new PhaseSubmissionTextAnswer(result.RoleIndex, result.Answer)).ToArray(),
            },
            _ => progress,
        };
    }

    private static int IndexOfRole(IReadOnlyList<RoleIndex> roles, string roleId)
    {
        for (var index = 0; index < roles.Count; index++)
        {
            if (string.Equals(roles[index].RoleId, roleId, StringComparison.Ordinal)) return index;
        }
        return -1;
    }
}

public sealed record PhaseSubmissionSeatStatus(int RoleIndex, string RoleId, bool Submitted);

public sealed record PhaseSubmissionChoiceResult(string Label, int Count);

public sealed record PhaseSubmissionPasscode(int RoleIndex, string Code);

public sealed record PhaseSubmissionTextAnswer(int RoleIndex, string Answer);
