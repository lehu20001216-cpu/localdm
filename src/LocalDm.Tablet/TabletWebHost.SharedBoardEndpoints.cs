using System.Text.Json;
using LocalDm.Core.Tablet;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;

namespace LocalDm.Tablet;

public static partial class TabletWebHost
{
    private static void MapSharedBoardEndpoints(
        WebApplication app,
        Func<IPublicFeedSource, Func<string, TabletTaskIdentity>, CancellationToken, Task<TabletTaskIdentity>> invokeWithAuthoritativeSessionAsync)
    {
        app.MapGet("/tablet/board/events", async (
            TabletSharedBoardService service,
            TabletSpikeState state,
            IPublicFeedSource source,
            HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            var identity = await CaptureAuthoritativeTaskIdentityAsync(
                source, state, key, invokeWithAuthoritativeSessionAsync, context.RequestAborted);
            long afterSeq = 0;
            if (long.TryParse(context.Request.Query["afterSeq"], out var parsedAfter) && parsedAfter > 0)
            {
                afterSeq = parsedAfter;
            }

            var result = await service.ReadEventsAsync(key, identity, afterSeq, context.RequestAborted);
            return Results.Json(new
            {
                ok = result.Ok,
                code = result.Code,
                message = result.Message,
                sessionId = result.SessionId,
                generation = result.Generation,
                roleId = result.RoleId,
                latestSeq = result.LatestSeq,
                events = result.Events.Select(ToWireSharedBoardEvent),
                viewers = result.Viewers.Select(v => new { roleId = v.RoleId, writing = v.Writing }),
            }, statusCode: result.HttpStatus, options: UiJson);
        });

        app.MapPost("/tablet/board/events", async (
            TabletSharedBoardService service,
            TabletSpikeState state,
            IPublicFeedSource source,
            HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            var identity = await CaptureAuthoritativeTaskIdentityAsync(
                source, state, key, invokeWithAuthoritativeSessionAsync, context.RequestAborted);
            SharedBoardWriteRequest? request = null;
            try
            {
                request = await context.Request.ReadFromJsonAsync<SharedBoardWriteRequest>(UiJson, context.RequestAborted);
            }
            catch
            {
                // Invalid JSON falls through to validation.
            }

            if (request is not null
                && TryCreateStaleSessionResult(
                    request.SessionId,
                    request.Generation,
                    request.RoleId,
                    identity,
                    "对局或角色已变化，请重新同步后再写入共享黑板。",
                    UiJson) is { } staleBoard)
            {
                return staleBoard;
            }

            var payload = request?.Payload ?? default;
            var result = await service.AppendEventAsync(
                key,
                identity,
                request?.ClientOpId,
                request?.Kind,
                payload,
                context.RequestAborted);

            return Results.Json(new
            {
                ok = result.Ok,
                code = result.Code,
                message = result.Message,
                sessionId = identity.SessionId,
                generation = identity.Generation,
                roleId = identity.RoleId,
                deduplicated = result.Deduplicated,
                latestSeq = result.LatestSeq,
                @event = result.Event is null ? null : ToWireSharedBoardEvent(result.Event),
            }, statusCode: result.HttpStatus, options: UiJson);
        });

        app.MapPost("/tablet/board/presence", async (
            TabletSharedBoardService service,
            TabletSpikeState state,
            IPublicFeedSource source,
            HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            var identity = await CaptureAuthoritativeTaskIdentityAsync(
                source, state, key, invokeWithAuthoritativeSessionAsync, context.RequestAborted);
            SharedBoardPresenceRequest? request = null;
            try
            {
                request = await context.Request.ReadFromJsonAsync<SharedBoardPresenceRequest>(UiJson, context.RequestAborted);
            }
            catch
            {
                // Default to inactive if invalid JSON.
            }

            if (request is not null
                && TryCreateStaleSessionResult(
                    request.SessionId,
                    request.Generation,
                    request.RoleId,
                    identity,
                    "对局或角色已变化，请重新同步。",
                    UiJson) is { } stalePresence)
            {
                return stalePresence;
            }

            var result = service.UpdatePresence(
                key,
                identity,
                request?.Active ?? false,
                request?.Writing ?? false);

            return Results.Json(new
            {
                ok = result.Ok,
                code = result.Code,
                message = result.Message,
                sessionId = identity.SessionId,
                generation = identity.Generation,
                roleId = identity.RoleId,
                viewers = result.Viewers.Select(v => new { roleId = v.RoleId, writing = v.Writing }),
            }, statusCode: result.HttpStatus, options: UiJson);
        });
    }

    private static object ToWireSharedBoardEvent(SharedBoardEventRecord evt)
    {
        object? payload;
        try
        {
            payload = JsonSerializer.Deserialize<JsonElement>(evt.PayloadJson);
        }
        catch
        {
            payload = evt.PayloadJson;
        }
        return new
        {
            seq = evt.Seq,
            eventId = evt.EventId,
            clientOpId = evt.ClientOpId,
            kind = evt.Kind,
            authorRoleId = evt.AuthorRoleId,
            payload,
            createdAt = evt.CreatedAt.ToString("O", System.Globalization.CultureInfo.InvariantCulture),
        };
    }

    private sealed record SharedBoardWriteRequest(
        string? ClientOpId,
        string? Kind,
        JsonElement Payload,
        string? SessionId = null,
        int? Generation = null,
        string? RoleId = null);

    private sealed record SharedBoardPresenceRequest(
        bool Active,
        bool Writing = false,
        string? SessionId = null,
        int? Generation = null,
        string? RoleId = null);
}
