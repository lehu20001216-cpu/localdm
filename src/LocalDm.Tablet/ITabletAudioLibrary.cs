namespace LocalDm.Tablet;

/// <summary>
/// 一段可下发给平板的音频。<see cref="TargetRoleId"/> 为空表示全桌公放音频；
/// 非空表示该角色的专属私有音频，只允许认领了同一角色的设备读取。
/// </summary>
public sealed record TabletAudioCue(
    string CueId,
    string FilePath,
    string ContentType,
    string? TargetRoleId = null,
    string? Label = null,
    double? DurationSeconds = null,
    string? PhaseId = null)
{
    public bool IsPrivate => !string.IsNullOrWhiteSpace(TargetRoleId);
}

/// <summary>专属音频已听完回执的异步持久化契约（由宿主接入 SQLite 存储）。</summary>
public interface IPrivateAudioReceiptPersistence
{
    Task RecordPrivateAudioPlayedAsync(
        string sessionId,
        string phaseId,
        string cueId,
        string roleId,
        CancellationToken cancellationToken);
}

internal sealed class DelegatePrivateAudioReceiptPersistence(
    Func<string, string, string, string, CancellationToken, Task> handler) : IPrivateAudioReceiptPersistence
{
    public Task RecordPrivateAudioPlayedAsync(
        string sessionId,
        string phaseId,
        string cueId,
        string roleId,
        CancellationToken cancellationToken) =>
        handler(sessionId, phaseId, cueId, roleId, cancellationToken);
}

/// <summary>按 cueId 找音频文件的只读索引；找不到就 404，不拿别的音频顶替。</summary>
public interface ITabletAudioLibrary
{
    bool TryFind(string cueId, out TabletAudioCue cue);
}

internal sealed class NoTabletAudioLibrary : ITabletAudioLibrary
{
    public bool TryFind(string cueId, out TabletAudioCue cue)
    {
        cue = null!;
        return false;
    }
}
