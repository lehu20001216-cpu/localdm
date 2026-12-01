using LocalDm.Core.Tablet;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;

namespace LocalDm.Tablet;

public static partial class TabletWebHost
{
    private static void MapHandbookAndTruthEndpoints(WebApplication app,
        Func<IPublicFeedSource, Func<string, (TabletTaskIdentity Identity, ITabletContent? Content)>,
            CancellationToken, Task<(TabletTaskIdentity Identity, ITabletContent? Content)>> invoke,
        ITabletImageScaler? imageScaler = null)
    {
        // 已通过设备认证并加入当前局即可读取，不要求认领角色。
        async Task<IResult> ReadPage(int page, bool truth, TabletSpikeState state, IPublicFeedSource source, HttpContext context)
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null) return Results.NotFound();
            var staticProbe = source is not IAuthoritativeSessionSource;
            var snapshot = await invoke(source, liveId => state.CaptureJoinedContent(key, liveId, staticProbe),
                context.RequestAborted);
            if (snapshot.Content is null) return Results.NotFound();
            var verifiedHash = string.Empty;
            var hasVerifiedHash = imageScaler is not null && (truth
                ? snapshot.Content.TryGetVerifiedTruthPageHash(page, out verifiedHash)
                : snapshot.Content.TryGetVerifiedHandbookPageHash(page, out verifiedHash));
            if (hasVerifiedHash && verifiedHash.Length > 0)
            {
                var currentFast = await invoke(source, liveId => state.CaptureJoinedContent(key, liveId, staticProbe),
                    context.RequestAborted);
                if (currentFast.Identity != snapshot.Identity || !ReferenceEquals(currentFast.Content, snapshot.Content))
                    return Results.NotFound();
                if (TryServeCachedScaledImage(verifiedHash, snapshot.Content, imageScaler, context, allowPrivateCache: false) is { } fastResult)
                    return fastResult;
            }
            byte[] bytes;
            string contentType;
            var found = truth
                ? snapshot.Content.TryGetTruthPage(page, out bytes, out contentType)
                : snapshot.Content.TryGetHandbookPage(page, out bytes, out contentType);
            if (!found) return Results.NotFound();
            var current = await invoke(source, liveId => state.CaptureJoinedContent(key, liveId, staticProbe),
                context.RequestAborted);
            if (current.Identity != snapshot.Identity || !ReferenceEquals(current.Content, snapshot.Content))
                return Results.NotFound();
            var knownHash = truth
                ? (snapshot.Content.TryGetVerifiedTruthPageHash(page, out var th) ? th : null)
                : (snapshot.Content.TryGetVerifiedHandbookPageHash(page, out var hh) ? hh : null);
            (bytes, contentType) = MaybeScaleImage(bytes, contentType, snapshot.Content, imageScaler, context, knownHash);
            context.Response.ContentLength = bytes.Length;
            return Results.File(bytes, contentType);
        }

        app.MapMethods("/tablet/handbook/source/{page:int}", ["GET", "HEAD"], (int page, TabletSpikeState state, IPublicFeedSource source, HttpContext context) =>
            ReadPage(page, false, state, source, context));
        app.MapMethods("/tablet/truth/source/{page:int}", ["GET", "HEAD"], (int page, TabletSpikeState state, IPublicFeedSource source, HttpContext context) =>
            ReadPage(page, true, state, source, context));
    }
}
