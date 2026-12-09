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
            if (result.StatusCode == StatusCodes.Status200OK && result.Body is TabletSubmissionsView view)
            {
                var itemsKey = view.Items is null
                    ? string.Empty
                    : string.Join(';', view.Items.Select(i =>
                        $"{i.SubmissionId}:{i.MySubmission?.SubmittedAt ?? ""}:{i.MySubmission?.Values.Count ?? 0}:{i.SubmittedCount}:{i.RequiredCount}:{(i.AllCollected ? 1 : 0)}:{(i.Revealed ? 1 : 0)}"));
                var etag = ComputeShortTag("sub", $"{view.SessionId}|{view.Generation}|{view.PhaseId}|{view.Revision}|{identity.RoleId}|{itemsKey}");
                if (TryReturnNotModified(context, etag))
                {
                    return Results.StatusCode(StatusCodes.Status304NotModified);
                }
            }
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
