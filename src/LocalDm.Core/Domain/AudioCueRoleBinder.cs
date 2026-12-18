using System.IO;

namespace LocalDm.Core.Domain;

/// <summary>文件名角色匹配结果类型。</summary>
public enum AudioCueRoleMatchKind
{
    None = 0,
    Single = 1,
    Ambiguous = 2,
}

/// <summary>文件名角色匹配结果：明确区分无命中、唯一命中与多角色歧义。</summary>
public sealed record AudioCueRoleMatch(
    AudioCueRoleMatchKind Kind,
    string? RoleId,
    IReadOnlyList<string> MatchedRoleIds);

/// <summary>音频角色绑定阶段发现的歧义问题。</summary>
public sealed record AudioCueBindingIssue(
    string Code,
    string CueId,
    string RelativePath,
    IReadOnlyList<string> MatchedRoleIds,
    string Message);

/// <summary>带诊断信息的音频绑定结果。</summary>
public sealed record AudioCueBindResult(
    IReadOnlyList<PhaseAudioCue> Cues,
    IReadOnlyList<AudioCueBindingIssue> Issues)
{
    public bool HasErrors => Issues.Count > 0;
}

/// <summary>
/// 按文件名给音频预填 <see cref="PhaseAudioCue.TargetRoleId"/>。
///
/// 规则对所有剧本一致，不认任何特定剧本的文件名或措辞：
/// 按角色名长度从长到短匹配并感知词边界（如「林晓明_独白.mp3」唯一归属「林晓明」，
/// 不会被前缀角色「林晓」截断或制造假冲突）；若仍同时命中多个独立角色，则通过诊断与
/// 静态校验显式报错，绝不悄悄把角色专属音频降级为全桌公放。
/// </summary>
public static class AudioCueRoleBinder
{
    public const string AmbiguousRoleErrorCode = "AMBIGUOUS_AUDIO_CUE_ROLE";

    public static IReadOnlyList<PhaseAudioCue> Bind(IReadOnlyList<PhaseAudioCue>? cues, IReadOnlyList<string>? roleIds) =>
        BindWithDiagnostics(cues, roleIds).Cues;

    public static AudioCueBindResult BindWithDiagnostics(IReadOnlyList<PhaseAudioCue>? cues, IReadOnlyList<string>? roleIds)
    {
        if (cues is null || cues.Count == 0) return new AudioCueBindResult([], []);
        if (roleIds is null || roleIds.Count == 0) return new AudioCueBindResult(cues, []);

        var known = roleIds
            .Where(id => !string.IsNullOrWhiteSpace(id))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .OrderByDescending(id => id.Length)
            .ThenBy(id => id, StringComparer.OrdinalIgnoreCase)
            .ToArray();
        if (known.Length == 0) return new AudioCueBindResult(cues, []);

        var bound = new List<PhaseAudioCue>(cues.Count);
        var issues = new List<AudioCueBindingIssue>();
        foreach (var cue in cues)
        {
            if (cue.IsPrivateCue || string.IsNullOrWhiteSpace(cue.RelativePath))
            {
                bound.Add(cue);
                continue;
            }

            var match = MatchRoleInFileName(cue.RelativePath, known);
            if (match.Kind == AudioCueRoleMatchKind.Single && match.RoleId is not null)
            {
                bound.Add(cue with { TargetRoleId = match.RoleId });
                continue;
            }

            if (match.Kind == AudioCueRoleMatchKind.Ambiguous)
            {
                issues.Add(new AudioCueBindingIssue(
                    AmbiguousRoleErrorCode,
                    cue.CueId,
                    cue.RelativePath,
                    match.MatchedRoleIds,
                    $"音频「{cue.CueId}」文件名同时命中多个角色（{string.Join("、", match.MatchedRoleIds)}），无法唯一绑定且禁止静默降级为全桌公放，请显式指定 TargetRoleId。"));
            }

            bound.Add(cue);
        }

        return new AudioCueBindResult(bound, issues);
    }

    public static AudioCueRoleMatch MatchRoleInFileName(string? relativePath, IReadOnlyList<string> known)
    {
        if (string.IsNullOrWhiteSpace(relativePath) || known.Count == 0)
        {
            return new AudioCueRoleMatch(AudioCueRoleMatchKind.None, null, []);
        }

        // 只看文件名（去扩展名）：目录名里的角色名不能当成证据，同名目录下放着全桌共用的音乐很常见。
        var fileName = Path.GetFileName(relativePath.Replace('\\', '/'));
        if (fileName.Length == 0)
        {
            return new AudioCueRoleMatch(AudioCueRoleMatchKind.None, null, []);
        }

        var stem = Path.GetFileNameWithoutExtension(fileName);
        if (stem.Length == 0)
        {
            stem = fileName;
        }

        var ordered = known
            .Where(id => !string.IsNullOrWhiteSpace(id))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .OrderByDescending(id => id.Length)
            .ThenBy(id => id, StringComparer.OrdinalIgnoreCase)
            .ToArray();
        if (ordered.Length == 0)
        {
            return new AudioCueRoleMatch(AudioCueRoleMatchKind.None, null, []);
        }

        var matchedRoles = new List<string>();
        var claimedSpans = new List<(int Start, int End, int RoleLength)>();

        foreach (var roleId in ordered)
        {
            var roleSpans = FindUnclaimedOccurrences(stem, roleId, claimedSpans);
            if (roleSpans.Count == 0)
            {
                continue;
            }

            matchedRoles.Add(roleId);
            foreach (var (start, end) in roleSpans)
            {
                claimedSpans.Add((start, end, roleId.Length));
            }
        }

        return matchedRoles.Count switch
        {
            0 => new AudioCueRoleMatch(AudioCueRoleMatchKind.None, null, []),
            1 => new AudioCueRoleMatch(AudioCueRoleMatchKind.Single, matchedRoles[0], matchedRoles),
            _ => new AudioCueRoleMatch(AudioCueRoleMatchKind.Ambiguous, null, matchedRoles),
        };
    }

    internal static string? FindSingleRoleInFileName(string? relativePath, IReadOnlyList<string> known)
    {
        var match = MatchRoleInFileName(relativePath, known);
        return match.Kind == AudioCueRoleMatchKind.Single ? match.RoleId : null;
    }

    private static List<(int Start, int End)> FindUnclaimedOccurrences(
        string stem,
        string roleId,
        List<(int Start, int End, int RoleLength)> claimedSpans)
    {
        var found = new List<(int Start, int End)>();
        var searchIndex = 0;

        while (searchIndex <= stem.Length - roleId.Length)
        {
            var idx = stem.IndexOf(roleId, searchIndex, StringComparison.OrdinalIgnoreCase);
            if (idx < 0)
            {
                break;
            }

            var end = idx + roleId.Length;
            searchIndex = idx + 1;

            if (!HasValidBoundary(stem, idx, end, roleId))
            {
                continue;
            }

            // 已被更长角色名完整覆盖的区间不再算作短角色名的命中（如「林晓明_独白」不再命中「林晓」）。
            var coveredByLonger = false;
            foreach (var span in claimedSpans)
            {
                if (span.RoleLength > roleId.Length && span.Start <= idx && end <= span.End)
                {
                    coveredByLonger = true;
                    break;
                }
            }

            if (!coveredByLonger)
            {
                found.Add((idx, end));
            }
        }

        return found;
    }

    private static bool HasValidBoundary(string stem, int start, int end, string roleId)
    {
        if (IsAsciiAlphaNumeric(roleId[0]) && start > 0 && IsAsciiAlphaNumeric(stem[start - 1]))
        {
            return false;
        }

        if (IsAsciiAlphaNumeric(roleId[^1]) && end < stem.Length && IsAsciiAlphaNumeric(stem[end]))
        {
            return false;
        }

        return true;
    }

    private static bool IsAsciiAlphaNumeric(char c) =>
        (c is >= '0' and <= '9')
        || (c is >= 'a' and <= 'z')
        || (c is >= 'A' and <= 'Z');
}
