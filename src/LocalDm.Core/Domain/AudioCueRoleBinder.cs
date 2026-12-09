using System.IO;

namespace LocalDm.Core.Domain;

/// <summary>
/// 按文件名给音频预填 <see cref="PhaseAudioCue.TargetRoleId"/>。
///
/// 规则对所有剧本一致，不认任何特定剧本的文件名或措辞：
/// 文件名里恰好出现一个已识别角色名 → 填这个角色；出现多个角色名或一个都没有 → 留空（不猜）。
/// 留空仍是全桌公放，行为与加这个字段之前一样。
/// </summary>
public static class AudioCueRoleBinder
{
    public static IReadOnlyList<PhaseAudioCue> Bind(IReadOnlyList<PhaseAudioCue>? cues, IReadOnlyList<string>? roleIds)
    {
        if (cues is null || cues.Count == 0) return [];
        if (roleIds is null || roleIds.Count == 0) return cues;

        var known = roleIds
            .Where(id => !string.IsNullOrWhiteSpace(id))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToArray();
        if (known.Length == 0) return cues;

        var bound = new List<PhaseAudioCue>(cues.Count);
        foreach (var cue in cues)
        {
            bound.Add(cue.IsPrivateCue || string.IsNullOrWhiteSpace(cue.RelativePath) ? cue : BindOne(cue, known));
        }

        return bound;
    }

    private static PhaseAudioCue BindOne(PhaseAudioCue cue, IReadOnlyList<string> known)
    {
        var match = FindSingleRoleInFileName(cue.RelativePath, known);
        return match is null ? cue : cue with { TargetRoleId = match };
    }

    internal static string? FindSingleRoleInFileName(string? relativePath, IReadOnlyList<string> known)
    {
        if (string.IsNullOrWhiteSpace(relativePath) || known.Count == 0) return null;

        // 只看文件名：目录名里的角色名不能当成证据，同名目录下放着全桌共用的音乐很常见。
        var fileName = Path.GetFileName(relativePath.Replace('\\', '/'));
        if (fileName.Length == 0) return null;

        string? match = null;
        foreach (var roleId in known)
        {
            if (string.IsNullOrWhiteSpace(roleId)) continue;
            if (!fileName.Contains(roleId, StringComparison.OrdinalIgnoreCase)) continue;
            if (match is not null) return null; // 命中多个角色：当作没匹配，留空。
            match = roleId;
        }

        return match;
    }
}
