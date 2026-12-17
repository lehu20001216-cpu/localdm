using LocalDm.Core.Tablet;

namespace LocalDm.Core.Domain;

/// <summary>
/// 玩家端公开可见性策略的唯一判定处。
///
/// 未经人工确认的剧本简介、未获准选角或仍处于 PendingReview 的角色介绍与立绘，
/// 一律不得跨过 PC 公开预览、平板大厅或平板选角投影。
/// </summary>
public static class PublicVisibilityPolicy
{
    public static bool IsSynopsisPublic(PublicSynopsis? synopsis) =>
        synopsis?.IsConfirmed == true;

    public static bool IsRoleIntroPublic(TabletPublicRoleIntroduction? intro) =>
        intro is not null
        && intro.ApprovedForSelection
        && intro.Status != PublicIntroStatus.PendingReview;

    public static string? PublicSynopsisText(PublicSynopsis? synopsis) =>
        IsSynopsisPublic(synopsis) ? synopsis!.Text!.Trim() : null;

    public static string? PublicRoleDescription(TabletPublicRoleIntroduction? intro) =>
        IsRoleIntroPublic(intro) && !string.IsNullOrWhiteSpace(intro!.Description)
            ? intro.Description
            : null;
}
