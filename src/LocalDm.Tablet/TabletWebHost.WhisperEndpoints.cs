using LocalDm.Core.Domain;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;

namespace LocalDm.Tablet;

public static partial class TabletWebHost
{
    private static void MapWhisperEndpoints(WebApplication app)
    {
        app.MapGet("/tablet/whisper", async (
            TabletWhisperService service,
            TabletSpikeState state,
            HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            var identity = state.CaptureCurrentTaskIdentity(key);
            var result = await service.ReadAsync(key, identity, context.RequestAborted);
            return Results.Json(new
            {
                ok = result.Ok,
                code = result.Code,
                message = result.Message,
                sessionId = identity.SessionId,
                generation = identity.Generation,
                roleId = identity.RoleId,
                messages = result.Messages.Select(ToWireMessage),
            }, statusCode: result.HttpStatus, options: UiJson);
        });

        app.MapPost("/tablet/whisper", async (
            TabletWhisperService service,
            TabletSpikeState state,
            HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            var identity = state.CaptureCurrentTaskIdentity(key);
            WhisperRequest? request = null;
            try
            {
                request = await context.Request.ReadFromJsonAsync<WhisperRequest>(UiJson, context.RequestAborted);
            }
            catch
            {
                // 缺失或无效 JSON 按空文本处理。
            }

            if (request is not null
                && (request.SessionId is not null || request.Generation is not null || request.RoleId is not null)
                && (request.SessionId != identity.SessionId
                    || request.Generation != identity.Generation
                    || request.RoleId != identity.RoleId))
            {
                return Results.Json(
                    new { ok = false, code = "STALE_SESSION", message = "对局或角色已变化，请重新同步后再私聊。" },
                    statusCode: 409,
                    options: UiJson);
            }

            var result = await service.ReplyAsync(key, identity, request?.Text, context.RequestAborted);
            return Results.Json(new
            {
                ok = result.Ok,
                code = result.Code,
                message = result.Message,
                sessionId = identity.SessionId,
                generation = identity.Generation,
                roleId = identity.RoleId,
                reply = result.Reply is null ? null : ToWireMessage(result.Reply),
            }, statusCode: result.HttpStatus, options: UiJson);
        });
    }

    private static object ToWireMessage(PrivateMessage message) => new
    {
        sequence = message.Sequence,
        role = message.Role == PrivateMessageRole.User ? "user" : "assistant",
        text = message.Content,
        createdAt = message.CreatedAt.ToString("O", System.Globalization.CultureInfo.InvariantCulture),
    };

    private sealed record WhisperRequest(string? Text, string? SessionId, int? Generation, string? RoleId);
}
