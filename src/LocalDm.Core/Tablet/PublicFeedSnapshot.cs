namespace LocalDm.Core.Tablet;

/// <summary>
/// 平板要的一段公开消息：当前环节、这一段的消息、下一序号。
///
/// 浏览器按序号去重、按序号补发：断线重连时带着上次的序号来要，就只拿新的。
/// </summary>
public sealed record PublicFeedSnapshot
{
    /// <summary>本局 ID。不同局的序号互不相干。</summary>
    public required string SessionId { get; init; }

    /// <summary>当前环节的编号；没有环节时为空。</summary>
    public string PhaseId { get; init; } = string.Empty;

    /// <summary>当前环节的名字，给平板显示。</summary>
    public string PhaseTitle { get; init; } = string.Empty;

    /// <summary>这一段的消息，按序号升序。</summary>
    public required IReadOnlyList<PublicMessage> Messages { get; init; }

    /// <summary>
    /// 下一序号：浏览器下次带着它来要。
    /// 没有新消息时就是它带来的那个序号，不会跳号。
    /// </summary>
    public required long NextSequence { get; init; }
}

/// <summary>
/// 公开消息的来源。
///
/// 桌面那边把这一局的公开消息交给平板；平板只读，不自己存，
/// 也不碰给模型看的对话记忆（那里面有备忘）。
/// </summary>
public interface IPublicFeedSource
{
    /// <summary>取本局在 after 之后的公开消息，以及当前环节。</summary>
    Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken);
}

/// <summary>
/// 能在桌面会话切换的同一串行上下文（例如 WPF UI Dispatcher）内读取实时对局 ID 并同步完成校验的能力，
/// 避免异步读取公开消息期间桌面端切换新局引起的跨局写入竞争。
/// </summary>
public interface IAuthoritativeSessionSource
{
    /// <summary>在对局切换的同一串行边界内读取当前实时对局 ID（无对局时为空串）并执行 <paramref name="action"/>。</summary>
    Task<T> InvokeWithCurrentSessionAsync<T>(Func<string, T> action, CancellationToken cancellationToken);

    /// <summary>在对局切换的同一串行边界内同时读取实时对局 ID 与真相解锁状态（用于真相页等服务端访问隔离）。</summary>
    Task<T> InvokeWithLiveSessionAsync<T>(Func<string, bool, T> action, CancellationToken cancellationToken) =>
        InvokeWithCurrentSessionAsync(sessionId => action(sessionId, false), cancellationToken);
}

/// <summary>为平板服务端校验块权限提供当前剧本与对局快照（已发放材料等）。</summary>
public interface ISessionSnapshotReader
{
    (LocalDm.Core.Domain.ScriptPackage? Package, LocalDm.Core.Domain.Session? Session) ReadCurrentSessionSnapshot();
}
