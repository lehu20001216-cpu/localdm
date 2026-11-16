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

        // 真相/复盘页：必须已认领角色且服务端确认本局已揭秘；未揭秘一律 403。
        app.MapGet("/tablet/truth/source/{page:int}", async (
            int page,
            ITabletContent content,
            TabletSpikeState state,
            IPublicFeedSource source,
            HttpContext context,
            CancellationToken cancellationToken) =>
        {
            if (SessionRole(state, context) is null)
            {
                return Results.NotFound();
            }

            var unlocked = source is IAuthoritativeSessionSource auth
                && await auth.InvokeWithLiveSessionAsync((_, isUnlocked) => isUnlocked, cancellationToken);
            if (!unlocked)
            {
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            }

            return content.TryGetTruthPage(page, out var bytes, out var contentType)
                ? Results.File(bytes, contentType)
                : Results.NotFound();
        });
    }
}
