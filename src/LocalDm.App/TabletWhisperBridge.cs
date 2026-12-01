using System.Windows.Threading;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.App;

/// <summary>把 Kestrel 上的私聊请求调度到主持台，再回到独立私聊模型链路。</summary>
public sealed class TabletWhisperBridge(HostViewModel host, Dispatcher dispatcher) : ITabletWhisper
{
    public Task<IReadOnlyList<PrivateMessage>> ReadAsync(
        string sessionId,
        string roleId,
        CancellationToken cancellationToken) =>
        dispatcher.InvokeAsync(() => host.ReadWhispersAsync(sessionId, roleId, cancellationToken)).Task.Unwrap();

    public Task<PrivateMessage?> ReplyAsync(
        string sessionId,
        string roleId,
        string text,
        Func<Func<Task<PrivateMessage?>>, Task<PrivateMessage?>> commitIfCurrent,
        CancellationToken cancellationToken) =>
        dispatcher.InvokeAsync(() => host.ReplyWhisperForTabletAsync(
            sessionId, roleId, text, commitIfCurrent, cancellationToken)).Task.Unwrap();
}
