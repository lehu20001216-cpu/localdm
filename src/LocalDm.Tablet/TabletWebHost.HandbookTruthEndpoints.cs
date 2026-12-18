using System.Security.Cryptography;
using LocalDm.Core.Tablet;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Net.Http.Headers;

namespace LocalDm.Tablet;

public static partial class TabletWebHost
{
    private static void MapHandbookAndTruthEndpoints(WebApplication app,
        Func<IPublicFeedSource, Func<string, (TabletTaskIdentity Identity, ITabletContent? Content)>,
            CancellationToken, Task<(TabletTaskIdentity Identity, ITabletContent? Content)>> invoke,
        ITabletImageScaler? imageScaler = null)
    {
        // V1：已通过设备认证并加入当前局即可读取独立手册与独立真相页，不要求认领角色或揭秘。
        async Task<IResult> ReadPage(int page, bool truth, TabletSpikeState state, IPublicFeedSource source, TabletImagePipeline pipeline, HttpContext context)
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null) return Results.NotFound();
            var staticProbe = source is not IAuthoritativeSessionSource;
            var snapshot = await invoke(source, liveId => state.CaptureJoinedContent(key, liveId, staticProbe),
                context.RequestAborted);
            if (snapshot.Content is null) return Results.NotFound();
            var isFull = string.Equals(context.Request.Query["full"], "1", StringComparison.Ordinal);
            var verifiedHash = string.Empty;
            var hasVerifiedHash = truth
                ? snapshot.Content.TryGetVerifiedTruthPageHash(page, out verifiedHash)
                : snapshot.Content.TryGetVerifiedHandbookPageHash(page, out verifiedHash);
            if (!TryValidateImmutableImageQuery(context, snapshot.Identity.Generation, hasVerifiedHash && verifiedHash.Length > 0 ? verifiedHash : null, out var isImmutableVersioned))
            {
                return Results.Conflict(new { reason = "StaleMaterial" });
            }

            var cacheControl = ResolveImageCacheControl(allowPrivateCache: false, isImmutableVersioned);
            if (hasVerifiedHash && verifiedHash.Length > 0)
            {
                var currentFast = await invoke(source, liveId => state.CaptureJoinedContent(key, liveId, staticProbe),
                    context.RequestAborted);
                if (currentFast.Identity != snapshot.Identity || !ReferenceEquals(currentFast.Content, snapshot.Content))
                    return Results.NotFound();
                if (imageScaler is not null
                    && TryServeCachedScaledImage(verifiedHash, snapshot.Content, imageScaler, context, allowPrivateCache: false, cacheControl) is { } fastResult)
                    return fastResult;
                if (TryReturnPrecomputedNotModified(context, verifiedHash, isFull, imageScaler is not null, allowPrivateCache: false, pagePrefix: truth ? "truth" : "hand", cacheControl))
                    return Results.StatusCode(StatusCodes.Status304NotModified);
            }

            var loaded = await pipeline.GetOrLoadHandbookOrTruthPageAsync(snapshot.Content, truth, page, isFull, context.RequestAborted);
            if (!loaded.Found) return Results.NotFound();
            var current = await invoke(source, liveId => state.CaptureJoinedContent(key, liveId, staticProbe),
                context.RequestAborted);
            if (current.Identity != snapshot.Identity || !ReferenceEquals(current.Content, snapshot.Content))
                return Results.NotFound();
            if (!TryValidateImmutableImageQuery(context, current.Identity.Generation, loaded.OriginalHash, out var immutableAfterLoad))
            {
                return Results.Conflict(new { reason = "StaleMaterial" });
            }

            return CacheImageWithETag(
                loaded.Bytes,
                loaded.ContentType,
                loaded.ETag,
                ResolveImageCacheControl(allowPrivateCache: false, immutableAfterLoad),
                context);
        }

        app.MapMethods("/tablet/handbook/source/{page:int}", ["GET", "HEAD"], (int page, TabletSpikeState state, IPublicFeedSource source, TabletImagePipeline pipeline, HttpContext context) =>
            ReadPage(page, false, state, source, pipeline, context));
        app.MapMethods("/tablet/truth/source/{page:int}", ["GET", "HEAD"], (int page, TabletSpikeState state, IPublicFeedSource source, TabletImagePipeline pipeline, HttpContext context) =>
            ReadPage(page, true, state, source, pipeline, context));
    }
}
