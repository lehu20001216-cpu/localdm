using LocalDm.Core.Tablet;

namespace LocalDm.Tablet;

public sealed record TabletPackageOption(string Id, string Title, int PlayerCount);

public interface ITabletAdministration
{
    Task<IReadOnlyList<TabletPackageOption>> PackagesAsync(CancellationToken cancellationToken);
    Task<TabletFlowActionResult> ExecuteAsync(string action, string? packageId, TabletActionContext context,
        Func<bool> authorized, CancellationToken cancellationToken);
}
