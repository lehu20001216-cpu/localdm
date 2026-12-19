using System.Text.Json.Serialization;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.Tablet;

public sealed record TabletPublicPreviewRole(string Name, string Description, string? ImageUrl);
public sealed record TabletPackageOption(string Id, string Title, int PlayerCount,
    int? DurationMinutes = null, string? Synopsis = null,
    IReadOnlyList<TabletPublicPreviewRole>? Roles = null)
{
    [JsonIgnore]
    public string? PublicCoverBinding { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? PublicCoverUrl { get; init; }
}

/// <summary>仅用于内部定位当前本的已审核封面，不进入公开投影。</summary>
public sealed record TabletCoverPackageKey(string PackageId, string Version, string Identity)
{
    public static TabletCoverPackageKey From(ScriptPackage package) =>
        new(package.PackageId, package.Version, package.Identity);
}

/// <summary>审核过的去元数据 JPEG 衍生物，不能携带原图、审核记录或本机路径。</summary>
public sealed record TabletApprovedCover(string Binding, byte[] Jpeg, Func<bool> StillApproved);

public interface ITabletAdministration
{
    Task<IReadOnlyList<TabletPackageOption>> PackagesAsync(CancellationToken cancellationToken);
    bool HasWaitingPublicCover(TabletCoverPackageKey waitingPackage) => false;
    string? WaitingPublicCoverBinding(TabletCoverPackageKey waitingPackage) => null;
    Task<TabletApprovedCover?> ReadPublicCoverAsync(TabletCoverPackageKey? waitingPackage,
        string? lobbyPackageId, string? lobbyBinding, CancellationToken cancellationToken) =>
        Task.FromResult<TabletApprovedCover?>(null);
    Task<TabletFlowActionResult> ExecuteAsync(string action, string? packageId, TabletActionContext context,
        Func<bool> authorized, CancellationToken cancellationToken);
    Task<TabletFlowActionResult> SetDeviceAdminAsync(TabletActionContext context, Func<AdminChangeFailure> apply,
        CancellationToken cancellationToken) =>
        Task.FromResult(new TabletFlowActionResult(false, "UNAVAILABLE", "当前不支持调整平板管理员。", 409));
}
