using LocalDm.Core.Domain;

namespace LocalDm.Core.Tablet;

/// <summary>平板私聊端口：历史与回复都按本局和已认领角色读取。</summary>
public interface ITabletWhisper
{
    Task<IReadOnlyList<PrivateMessage>> ReadAsync(
        string sessionId,
        string roleId,
        CancellationToken cancellationToken);

    Task<PrivateMessage?> ReplyAsync(
        string sessionId,
        string roleId,
        string text,
        Func<Func<Task<PrivateMessage?>>, Task<PrivateMessage?>> commitIfCurrent,
        CancellationToken cancellationToken);
}
