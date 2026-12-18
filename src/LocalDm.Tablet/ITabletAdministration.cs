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

/// <summary>平板断线重连后提交的权威对齐请求：以平板当前激活的剧本与阶段为准，避免 PC 旧状态反向覆盖平板。</summary>
public sealed record TabletReconcileRequest(
    string? PackageId,
    string? StoryId,
    string? SessionId,
    string? PhaseId,
    string? StoryState,
    string OperationId);

/// <summary>重连对齐结果，附带对齐后的权威剧本与阶段上下文。</summary>
public sealed record TabletReconcileResult(
    bool Ok,
    string Code,
    string Message,
    int HttpStatus,
    bool Aligned = false,
    string? PackageId = null,
    string? StoryId = null,
    string? SessionId = null,
    string? PhaseId = null,
    string? StoryState = null);

public interface ITabletAdministration
{
    Task<IReadOnlyList<TabletPackageOption>> PackagesAsync(CancellationToken cancellationToken);
    bool HasWaitingPublicCover(TabletCoverPackageKey waitingPackage) => false;
    Task<TabletApprovedCover?> ReadPublicCoverAsync(TabletCoverPackageKey? waitingPackage,
        string? lobbyPackageId, string? lobbyBinding, CancellationToken cancellationToken) =>
        Task.FromResult<TabletApprovedCover?>(null);
    Task<TabletFlowActionResult> ExecuteAsync(string action, string? packageId, TabletActionContext context,
        Func<bool> authorized, CancellationToken cancellationToken);
    Task<TabletReconcileResult> ReconcileAsync(TabletReconcileRequest request, Func<bool> authorized,
        CancellationToken cancellationToken) =>
        Task.FromResult(new TabletReconcileResult(false, "UNAVAILABLE", "当前不支持重连状态对齐。", 409));
    Task<TabletFlowActionResult> SetDeviceAdminAsync(TabletActionContext context, Func<AdminChangeFailure> apply,
        CancellationToken cancellationToken) =>
        Task.FromResult(new TabletFlowActionResult(false, "UNAVAILABLE", "当前不支持调整平板管理员。", 409));
}
