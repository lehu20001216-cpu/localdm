using System.Text.Json.Serialization;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;

namespace LocalDm.Tablet;

public static partial class TabletWebHost
{
    private static void MapWhisperEndpoints(
        WebApplication app,
        Func<IPublicFeedSource, Func<string, TabletTaskIdentity>, CancellationToken, Task<TabletTaskIdentity>> invokeWithAuthoritativeSessionAsync)
    {
        app.MapGet("/tablet/whisper", async (
            TabletWhisperService service,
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
            if (result.Ok)
            {
                var lastSeq = result.Messages.Count > 0 ? result.Messages[^1].Sequence : -1L;
                var etag = ComputeShortTag("wh", $"{identity.SessionId}|{identity.Generation}|{identity.RoleId}|{result.Messages.Count}|{lastSeq}");
                if (TryReturnNotModified(context, etag))
                {
                    return Results.StatusCode(StatusCodes.Status304NotModified);
                }
            }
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
            IPublicFeedSource source,
            HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            var identity = key is not null && source is IAuthoritativeSessionSource
                ? await invokeWithAuthoritativeSessionAsync(source,
                    liveId => state.CaptureTaskIdentity(liveId, key), context.RequestAborted)
                : state.CaptureCurrentTaskIdentity(key);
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

            var attachedCardIds = NormalizeAttachedCards(request?.AttachedCardIds, request?.AttachedCardId);
            var result = await service.ReplyAsync(key, identity, request?.Text, attachedCardIds, request?.RequestId, context.RequestAborted);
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

    private static WireWhisperMessage ToWireMessage(PrivateMessage message) => new(
        message.Sequence,
        message.Role == PrivateMessageRole.User ? "user" : "assistant",
        message.Content,
        message.CreatedAt.ToString("O", System.Globalization.CultureInfo.InvariantCulture),
        message.Blocks);

    private sealed record WireWhisperMessage(
        long Sequence,
        string Role,
        string Text,
        string CreatedAt,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        IReadOnlyList<ChatMessageBlock>? Blocks = null);

    private sealed record WhisperRequest(
        string? Text,
        string? SessionId,
        int? Generation,
        string? RoleId,
        IReadOnlyList<string>? AttachedCardIds = null,
        string? AttachedCardId = null,
        string? RequestId = null);
}
