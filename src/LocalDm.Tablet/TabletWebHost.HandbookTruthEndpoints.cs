using LocalDm.Core.Tablet;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;

namespace LocalDm.Tablet;

public static partial class TabletWebHost
{
    private static void MapHandbookAndTruthEndpoints(WebApplication app)
    {
        // 经审核可公开的组织者流程页：要求已认领角色，没认领就 404。
        app.MapGet("/tablet/handbook/source/{page:int}", (int page, ITabletContent content, TabletSpikeState state, HttpContext context) =>
            SessionRole(state, context) is not null && content.TryGetHandbookPage(page, out var bytes, out var contentType)
                ? Results.File(bytes, contentType)
                : Results.NotFound());

        // 真相/复盘页：已认领角色即可随时读取，不再检查揭秘状态。
        app.MapGet("/tablet/truth/source/{page:int}", (
            int page,
            ITabletContent content,
            TabletSpikeState state,
            HttpContext context) =>
            SessionRole(state, context) is not null && content.TryGetTruthPage(page, out var bytes, out var contentType)
                ? Results.File(bytes, contentType)
                : Results.NotFound());
    }
}
