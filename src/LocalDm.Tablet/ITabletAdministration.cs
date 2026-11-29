using LocalDm.Core.Tablet;

namespace LocalDm.Tablet;

public sealed record TabletPublicPreviewRole(string Name, string Description, string? ImageUrl);
public sealed record TabletPackageOption(string Id, string Title, int PlayerCount,
    int? DurationMinutes = null, string? Synopsis = null,
    IReadOnlyList<TabletPublicPreviewRole>? Roles = null);

public interface ITabletAdministration
{
    Task<IReadOnlyList<TabletPackageOption>> PackagesAsync(CancellationToken cancellationToken);
    Task<TabletFlowActionResult> ExecuteAsync(string action, string? packageId, TabletActionContext context,
        Func<bool> authorized, CancellationToken cancellationToken);
}
