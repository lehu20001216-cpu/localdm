using System.Windows.Threading;
using LocalDm.App.ViewModels;
using LocalDm.App.PcUi;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;

namespace LocalDm.App;

public sealed class TabletAdministrationBridge(
    LibraryViewModel library, SessionViewModel session, Dispatcher dispatcher,
    Func<ScriptPackage, Task> open, Func<ScriptPackage, Task> restart) : ITabletAdministration
{
    private readonly SemaphoreSlim _gate = new(1, 1);

    public async Task<IReadOnlyList<TabletPackageOption>> PackagesAsync(CancellationToken cancellationToken) =>
        await dispatcher.InvokeAsync<IReadOnlyList<TabletPackageOption>>(
            () => library.Packages.Where(p => p.CanStart && p.Package.Validation == PackageValidationState.Ready)
                .Select(LibraryPreviewProjection.CreateTabletOption).ToArray(),
            DispatcherPriority.Normal, cancellationToken);

    public async Task<TabletFlowActionResult> ExecuteAsync(string action, string? packageId, TabletActionContext context,
        Func<bool> authorized, CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            var task = await dispatcher.InvokeAsync(async () =>
            {
                var p = session.Projection;
                var lobby = p is null && action == "open" && context.SessionId.Length == 0 &&
                    context.PhaseId.Length == 0 && context.ExpectedRevision == 0;
                if (!authorized() || (!lobby && (p is null || p.SessionId != context.SessionId ||
                    p.CurrentPhase.PhaseId != context.PhaseId || p.Revision != context.ExpectedRevision)))
                    return new TabletFlowActionResult(false, "STALE_CONTEXT", "对局状态或管理员权限已变化，请刷新后重试。", 409);
                if (session.Busy)
                    return new TabletFlowActionResult(false, "BUSY", "主持正在忙，请稍候。", 409);
                var package = action == "restart" ? session.Package : library.Packages.FirstOrDefault(x => x.CanStart && x.PackageId == packageId)?.Package;
                if (package is null)
                    return new TabletFlowActionResult(false, "NOT_FOUND", "剧本不可用。", 404);
                if (action == "restart") await restart(package); else await open(package);
                return new TabletFlowActionResult(true, "COMMITTED", "操作完成，请重新认领角色。", 200);
            }, DispatcherPriority.Normal, cancellationToken);
            return await task;
        }
        finally { _gate.Release(); }
    }
}
