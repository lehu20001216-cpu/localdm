using LocalDm.Core.Domain;

namespace LocalDm.Core.Tablet;

public delegate Task<PrivateMessage?> ConditionalPrivateMessageWrite(
    Func<bool> isCurrent,
    ConditionalPrivateMessageCommit commitIfCurrent);
public delegate bool ConditionalPrivateMessageCommit(Func<bool> isCurrent, Action commit);
public delegate Task<PrivateMessage?> ConditionalWhisperCommit(ConditionalPrivateMessageWrite write);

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
        ConditionalWhisperCommit commitIfCurrent,
        CancellationToken cancellationToken);
}
