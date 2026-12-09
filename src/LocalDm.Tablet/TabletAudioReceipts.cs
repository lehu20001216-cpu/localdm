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
    private readonly HashSet<(int Generation, string SessionId, string CueId, string RoleId, long DeliveryId)> _played = [];
    private int _generation = int.MinValue;
    private string? _sessionId;

    public event Action<string, string, string>? AudioPlayed;

    /// <summary>按本局、角色、投递记一次听完；重复上报同一次投递不改变状态。</summary>
    public bool MarkPlayed(int generation, string sessionId, string cueId, string roleId, long deliveryId)
    {
        if (string.IsNullOrWhiteSpace(cueId) || string.IsNullOrWhiteSpace(roleId) || deliveryId < 0) return false;
        bool added;
        lock (_gate)
        {
            if (_generation != generation || !string.Equals(_sessionId, sessionId, StringComparison.Ordinal))
            {
                _played.Clear();
                _generation = generation;
                _sessionId = sessionId;
            }

            added = _played.Add((generation, sessionId, cueId, roleId, deliveryId));
        }

        if (added)
        {
            AudioPlayed?.Invoke(sessionId, cueId, roleId);
        }

        return added;
    }

    /// <summary>已经听完该局该音频至少一次投递的角色快照。</summary>
    public IReadOnlyList<string> PlayedRoles(int generation, string sessionId, string cueId)
    {
        lock (_gate)
        {
            return _generation == generation && string.Equals(_sessionId, sessionId, StringComparison.Ordinal)
                ? _played.Where(item => item.CueId == cueId).Select(item => item.RoleId)
                    .Distinct(StringComparer.Ordinal).OrderBy(role => role, StringComparer.Ordinal).ToArray()
                : [];
        }
    }
}
