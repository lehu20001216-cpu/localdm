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
            var identity = await CaptureAuthoritativeTaskIdentityAsync(
                source, state, key, invokeWithAuthoritativeSessionAsync, context.RequestAborted);
            long? afterSeq = long.TryParse(
                    context.Request.Query["afterSeq"],
                    System.Globalization.NumberStyles.Integer,
                    System.Globalization.CultureInfo.InvariantCulture,
                    out var parsedAfterSeq) && parsedAfterSeq > 0
                ? parsedAfterSeq
                : null;

            var tail = await service.TryGetTailAsync(key, identity, context.RequestAborted);
            if (tail is not null)
            {
                var tailEtag = ComputeShortTag(
                    "wh",
                    $"{identity.SessionId}|{identity.Generation}|{identity.RoleId}|{tail.Count}|{tail.LastSequence}|{afterSeq ?? 0}");
                if (TryReturnNotModified(context, tailEtag))
                {
                    return Results.StatusCode(StatusCodes.Status304NotModified);
                }
            }

            var result = await service.ReadAsync(key, identity, afterSeq, context.RequestAborted);
            if (result.Ok)
            {
                var lastSeq = result.Messages.Count > 0 ? result.Messages[^1].Sequence : (afterSeq ?? -1L);
                var etag = tail is not null
                    ? ComputeShortTag("wh", $"{identity.SessionId}|{identity.Generation}|{identity.RoleId}|{tail.Count}|{tail.LastSequence}|{afterSeq ?? 0}")
                    : ComputeShortTag("wh", $"{identity.SessionId}|{identity.Generation}|{identity.RoleId}|{result.Messages.Count}|{lastSeq}|{afterSeq ?? 0}");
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
                afterSeq = afterSeq ?? 0L,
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
            var identity = await CaptureAuthoritativeTaskIdentityAsync(
                source, state, key, invokeWithAuthoritativeSessionAsync, context.RequestAborted);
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
                && TryCreateStaleSessionResult(
                    request.SessionId,
                    request.Generation,
                    request.RoleId,
                    identity,
                    "对局或角色已变化，请重新同步后再私聊。",
                    UiJson) is { } staleWhisper)
            {
                return staleWhisper;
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

        app.MapPost("/tablet/whisper/share-card", async (
            TabletWhisperService service,
            TabletSpikeState state,
            IPublicFeedSource source,
            HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            var identity = await CaptureAuthoritativeTaskIdentityAsync(
                source, state, key, invokeWithAuthoritativeSessionAsync, context.RequestAborted);
            ShareCardWhisperRequest? request = null;
            try
            {
                request = await context.Request.ReadFromJsonAsync<ShareCardWhisperRequest>(UiJson, context.RequestAborted);
            }
            catch
            {
                // 缺失或无效 JSON 按空字段处理。
            }

            if (request is not null
                && TryCreateStaleSessionResult(
                    request.SessionId,
                    request.Generation,
                    request.RoleId,
                    identity,
                    "对局或角色已变化，请重新同步后再私聊。",
                    UiJson) is { } staleShare)
            {
                return staleShare;
            }

            var result = await service.ShareCardAsync(
                key,
                identity,
                request?.TargetRoleId,
                request?.CardId,
                context.RequestAborted);
            return Results.Json(new
            {
                ok = result.Ok,
                code = result.Code,
                message = result.Message,
                sessionId = identity.SessionId,
                generation = identity.Generation,
                roleId = identity.RoleId,
                targetRoleId = request?.TargetRoleId?.Trim(),
                sentMessage = result.SenderMessage is null ? null : ToWireMessage(result.SenderMessage),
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

    private sealed record ShareCardWhisperRequest(
        string? TargetRoleId,
        string? CardId,
        string? SessionId,
        int? Generation,
        string? RoleId);
}
