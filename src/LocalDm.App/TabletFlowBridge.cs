using System.Windows.Threading;
using LocalDm.App.ViewModels;
using LocalDm.Core.Tablet;

namespace LocalDm.App;

/// <summary>
/// 平板流程控制桥接：通过 Dispatcher 串行化到 UI 线程的 SessionViewModel，
/// 原样传递权威上下文以便在状态机边界核对是否过期。
/// </summary>
public sealed class TabletFlowBridge(SessionViewModel session, Dispatcher dispatcher) : ITabletFlow
{
    public async Task<TabletFlowActionResult> ExecuteAsync(
        TabletUiControlKind kind,
        TabletActionContext context,
        string actorLabel,
        CancellationToken cancellationToken)
    {
        if (dispatcher.CheckAccess())
        {
            return await session.ExecuteFromTabletAsync(kind, context, cancellationToken: cancellationToken);
        }

        var task = await dispatcher.InvokeAsync(
            () => session.ExecuteFromTabletAsync(kind, context, cancellationToken: cancellationToken),
            DispatcherPriority.Normal,
            cancellationToken);
        return await task;
    }
}
