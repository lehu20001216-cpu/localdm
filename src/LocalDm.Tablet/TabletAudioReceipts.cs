namespace LocalDm.Tablet;

/// <summary>
/// 轻量收听回执：记录「哪个角色已经听完本环节的哪段专属音频」。
///
/// 只存在内存里（换剧本/重新开始随内容代次一起作废），重复上报同一角色同一次
/// 不重复计数；不落盘、不进入任何公开投影或剧本包。
/// </summary>
public sealed class TabletAudioReceipts
{
    private readonly object _gate = new();
    private readonly Dictionary<(int Generation, string CueId), HashSet<string>> _played = new();

    /// <summary>记一次听完；返回 true 表示这是第一次记到（重复上报不改变状态）。</summary>
    public bool MarkPlayed(int generation, string cueId, string roleId)
    {
        if (string.IsNullOrWhiteSpace(cueId) || string.IsNullOrWhiteSpace(roleId)) return false;
        lock (_gate)
        {
            var key = (generation, cueId);
            if (!_played.TryGetValue(key, out var roles))
            {
                roles = new HashSet<string>(StringComparer.Ordinal);
                _played[key] = roles;
            }

            return roles.Add(roleId);
        }
    }

    /// <summary>已经听完该音频的角色快照。</summary>
    public IReadOnlyList<string> PlayedRoles(int generation, string cueId)
    {
        lock (_gate)
        {
            return _played.TryGetValue((generation, cueId), out var roles)
                ? roles.OrderBy(role => role, StringComparer.Ordinal).ToArray()
                : [];
        }
    }
}
