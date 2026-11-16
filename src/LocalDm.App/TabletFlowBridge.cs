using System.Windows.Threading;
using LocalDm.App.ViewModels;
using LocalDm.Core.Tablet;

namespace LocalDm.App;

/// <summary>
/// 平板流程控制与投票汇总桥接：通过 Dispatcher 串行化到 UI 线程的 SessionViewModel。
/// </summary>
public sealed class TabletFlowBridge(SessionViewModel session, Dispatcher dispatcher) : ITabletFlow
{
    public async Task<TabletFlowActionResult> ExecuteAsync(
        TabletUiControlKind kind,
        string? operationId,
        string actorLabel,
        CancellationToken cancellationToken)
    {
        if (dispatcher.CheckAccess())
        {
            return await session.ExecuteFromTabletAsync(kind, operationId, cancellationToken: cancellationToken);
        }

        var task = await dispatcher.InvokeAsync(
            () => session.ExecuteFromTabletAsync(kind, operationId, cancellationToken: cancellationToken),
            DispatcherPriority.Normal,
            cancellationToken);
        return await task;
    }

    public async Task<TabletFlowActionResult> SubmitVoteAsync(
        IReadOnlyDictionary<string, int> counts,
        string? operationId,
        string actorLabel,
        CancellationToken cancellationToken)
    {
        if (dispatcher.CheckAccess())
        {
            return await session.ExecuteFromTabletAsync(
                TabletUiControlKind.SubmitVote,
                operationId,
                votes: counts,
                cancellationToken: cancellationToken);
        }

        var task = await dispatcher.InvokeAsync(
            () => session.ExecuteFromTabletAsync(
                TabletUiControlKind.SubmitVote,
                operationId,
                votes: counts,
                cancellationToken: cancellationToken),
            DispatcherPriority.Normal,
            cancellationToken);
        return await task;
    }
}
