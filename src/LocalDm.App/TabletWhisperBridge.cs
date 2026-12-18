using System.Windows.Threading;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.App;

/// <summary>把 Kestrel 上的私聊请求直接路由到主持台私聊链路，不阻塞或排队等待 WPF UI 线程。</summary>
public sealed class TabletWhisperBridge : ITabletWhisper
{
    private readonly HostViewModel _host;

    public TabletWhisperBridge(HostViewModel host, Dispatcher? dispatcher = null)
    {
        _host = host ?? throw new ArgumentNullException(nameof(host));
        _ = dispatcher;
    }

    public Task<IReadOnlyList<PrivateMessage>> ReadAsync(
        string sessionId,
        string roleId,
        CancellationToken cancellationToken) =>
        _host.ReadWhispersAsync(sessionId, roleId, cancellationToken);

    public Task<PrivateMessage?> ReplyAsync(
        string sessionId,
        string roleId,
        string text,
        ConditionalWhisperCommit commitIfCurrent,
        CancellationToken cancellationToken) =>
        _host.ReplyWhisperForTabletAsync(
            sessionId, roleId, text, null, commitIfCurrent, cancellationToken);

    public Task<PrivateMessage?> ReplyAsync(
        string sessionId,
        string roleId,
        string text,
        IReadOnlyList<ClueCardRef>? attachedCards,
        ConditionalWhisperCommit commitIfCurrent,
        CancellationToken cancellationToken) =>
        _host.ReplyWhisperForTabletAsync(
            sessionId, roleId, text, attachedCards, commitIfCurrent, cancellationToken);

    public Task<PrivateMessage?> ReplyAsync(
        string sessionId,
        string roleId,
        string text,
        IReadOnlyList<ClueCardRef>? attachedCards,
        ConditionalWhisperCommit commitIfCurrent,
        Action<string>? onStreamText,
        CancellationToken cancellationToken) =>
        _host.ReplyWhisperForTabletAsync(
            sessionId, roleId, text, attachedCards, commitIfCurrent, onStreamText, cancellationToken);

    public Task<TabletShareCardMessages?> ShareCardAsync(
        string sessionId,
        string senderRoleId,
        string senderRoleName,
        string targetRoleId,
        string targetRoleName,
        ClueCardRef card,
        ConditionalShareCardCommit commitIfCurrent,
        CancellationToken cancellationToken) =>
        _host.ShareCardWhisperForTabletAsync(
            sessionId,
            senderRoleId,
            senderRoleName,
            targetRoleId,
            targetRoleName,
            card,
            commitIfCurrent,
            cancellationToken);
}
