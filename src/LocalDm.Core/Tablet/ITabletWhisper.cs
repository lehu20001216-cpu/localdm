using LocalDm.Core.Domain;

namespace LocalDm.Core.Tablet;

public delegate Task<PrivateMessage?> ConditionalPrivateMessageWrite(
    Func<bool> isCurrent,
    ConditionalPrivateMessageCommit commitIfCurrent);
public delegate bool ConditionalPrivateMessageCommit(Func<bool> isCurrent, Action commit);
public delegate Task<PrivateMessage?> ConditionalWhisperCommit(ConditionalPrivateMessageWrite write);

public sealed record TabletShareCardMessages(
    PrivateMessage TargetMessage,
    PrivateMessage? SenderMessage = null);

public sealed record PrivateMessageTail(int Count, long LastSequence);

public delegate Task<TabletShareCardMessages?> ConditionalShareCardWrite(
    Func<bool> isCurrent,
    ConditionalPrivateMessageCommit commitIfCurrent);
public delegate Task<TabletShareCardMessages?> ConditionalShareCardCommit(ConditionalShareCardWrite write);

/// <summary>平板私聊端口：历史与回复都按本局和已认领角色读取。</summary>
public interface ITabletWhisper
{
    Task<IReadOnlyList<PrivateMessage>> ReadAsync(
        string sessionId,
        string roleId,
        CancellationToken cancellationToken);

    /// <summary>按游标读取 sequence 大于 afterSeq 的新增私聊消息，默认回退到全量过滤以兼容未重写实现。</summary>
    async Task<IReadOnlyList<PrivateMessage>> ReadAfterAsync(
        string sessionId,
        string roleId,
        long afterSeq,
        CancellationToken cancellationToken)
    {
        var all = await ReadAsync(sessionId, roleId, cancellationToken).ConfigureAwait(false);
        if (afterSeq <= 0 || all.Count == 0)
        {
            return all;
        }

        return all.Where(m => m.Sequence > afterSeq).ToList();
    }

    /// <summary>查询私聊轻量尾部元数据（条数与末条序号），供 304 判定避免全量读盘；未实现时返回 null。</summary>
    Task<PrivateMessageTail?> TryGetTailAsync(
        string sessionId,
        string roleId,
        CancellationToken cancellationToken) =>
        Task.FromResult<PrivateMessageTail?>(null);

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

    /// <summary>玩家向同局另一位角色私聊出示线索卡：落入目标角色私聊并同步发送方记录，绝不触发 AI 主持人回复。</summary>
    Task<TabletShareCardMessages?> ShareCardAsync(
        string sessionId,
        string senderRoleId,
        string senderRoleName,
        string targetRoleId,
        string targetRoleName,
        ClueCardRef card,
        ConditionalShareCardCommit commitIfCurrent,
        CancellationToken cancellationToken) =>
        Task.FromException<TabletShareCardMessages?>(
            new DomainRuleException(DomainErrorCode.NOT_READY, "电脑还没有准备好私聊出示线索卡。"));
}
