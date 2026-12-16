namespace LocalDm.Core.Tablet;

/// <summary>平板向桌面会话报告已公开的卡片、角色看卡回执与角色本拆封页数。</summary>
public interface IEpistemicLedgerWriter
{
    Task<bool> SetPublicCardOpenedAsync(
        string sessionId,
        string cardId,
        bool opened,
        long version,
        CancellationToken cancellationToken);

    Task<bool> SetRoleBookPageProgressAsync(
        string sessionId,
        string roleId,
        int openedPages,
        CancellationToken cancellationToken);

    Task<bool> RecordCardInspectedByRoleAsync(
        string sessionId, string roleId, string cardId, DateTimeOffset? firstSeenAt, CancellationToken cancellationToken) =>
        RecordCardInspectedByRoleAsync(sessionId, roleId, cardId, cancellationToken);

    Task<bool> RecordCardInspectedByRoleAsync(
        string sessionId,
        string roleId,
        string cardId,
        CancellationToken cancellationToken) => Task.FromResult(true);
}
