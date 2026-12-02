using System.Text.Json;
using LocalDm.Core.Tablet;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;

namespace LocalDm.Tablet;

public static partial class TabletWebHost
{
    private static void MapSubmissionEndpoints(
        WebApplication app,
        Func<IPublicFeedSource, Func<string, TabletTaskIdentity>, CancellationToken, Task<TabletTaskIdentity>> invokeWithAuthoritativeSessionAsync)
    {
        app.MapGet("/tablet/submissions", async (
            TabletSubmissionService service,
            TabletSpikeState state,
            IPublicFeedSource source,
            HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            var identity = key is not null && source is IAuthoritativeSessionSource
                ? await invokeWithAuthoritativeSessionAsync(source,
                    liveId => state.CaptureTaskIdentity(liveId, key), context.RequestAborted)
                : state.CaptureCurrentTaskIdentity(key);
            var result = await service.ReadAsync(key, identity, context.RequestAborted);
            return Results.Json(result.Body, statusCode: result.StatusCode, options: UiJson);
        });

        app.MapPost("/tablet/submissions/{submissionId}", async (
            string submissionId,
            TabletSubmissionService service,
            TabletSpikeState state,
            IPublicFeedSource source,
            HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            var identity = key is not null && source is IAuthoritativeSessionSource
                ? await invokeWithAuthoritativeSessionAsync(source,
                    liveId => state.CaptureTaskIdentity(liveId, key), context.RequestAborted)
                : state.CaptureCurrentTaskIdentity(key);
            TabletSubmissionRequest? request;
            try
            {
                request = await context.Request.ReadFromJsonAsync<TabletSubmissionRequest>(UiJson, context.RequestAborted);
            }
            catch (Exception ex) when (ex is JsonException or BadHttpRequestException
                or NotSupportedException or InvalidOperationException)
            {
                request = null;
            }

            var result = await service.SubmitAsync(key, identity, submissionId, request, context.RequestAborted);
            return Results.Json(result.Body, statusCode: result.StatusCode, options: UiJson);
        });
    }
}
