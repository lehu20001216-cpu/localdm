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

    /// <summary>带可选玩家附带线索卡的私聊提交入口，兼容未重写该重载的测试替身。</summary>
    Task<PrivateMessage?> ReplyAsync(
        string sessionId,
        string roleId,
        string text,
        IReadOnlyList<ClueCardRef>? attachedCards,
        ConditionalWhisperCommit commitIfCurrent,
        CancellationToken cancellationToken) =>
        ReplyAsync(sessionId, roleId, text, commitIfCurrent, cancellationToken);

    /// <summary>带可选逐字预览回调的私聊提交入口，兼容未重写该重载的测试替身。</summary>
    Task<PrivateMessage?> ReplyAsync(
        string sessionId,
        string roleId,
        string text,
        IReadOnlyList<ClueCardRef>? attachedCards,
        ConditionalWhisperCommit commitIfCurrent,
        Action<string>? onStreamText,
        CancellationToken cancellationToken) =>
        ReplyAsync(sessionId, roleId, text, attachedCards, commitIfCurrent, cancellationToken);
}
