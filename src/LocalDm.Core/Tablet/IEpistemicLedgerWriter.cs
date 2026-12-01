namespace LocalDm.Core.Tablet;

/// <summary>平板向桌面会话报告已公开的卡片与角色本拆封页数。</summary>
public interface IEpistemicLedgerWriter
{
    Task SetPublicCardOpenedAsync(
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
}
