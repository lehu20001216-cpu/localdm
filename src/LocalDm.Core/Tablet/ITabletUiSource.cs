namespace LocalDm.Core.Tablet;

public interface ITabletUiSource
{
    /// <summary>取平板界面投影；本局还没装载（或消息所属局已换）时返回 null。</summary>
    Task<TabletUiProjection?> ReadAsync(long after, bool hostBusy, bool hostSpeaking, CancellationToken cancellationToken);

    /// <summary>
    /// 取平板界面投影；当 <paramref name="includeMessages"/> 为 false 时跳过公开消息查询与回传。
    /// 默认实现向后兼容所有既有实现。
    /// </summary>
    async Task<TabletUiProjection?> ReadAsync(
        long after,
        bool hostBusy,
        bool hostSpeaking,
        bool includeMessages,
        CancellationToken cancellationToken)
    {
        var projection = await ReadAsync(includeMessages ? after : long.MaxValue, hostBusy, hostSpeaking, cancellationToken);
        return projection is null || includeMessages
            ? projection
            : projection with { Messages = [], NextSequence = after };
    }
}
