using System.Security.Cryptography;
using System.Text;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Net.Http.Headers;

namespace LocalDm.Tablet;

public static partial class TabletWebHost
{
    /// <summary>
    /// 专属音频流与收听回执。
    ///
    /// 防串号：设备必须已认领角色；专属音频还必须存在同一局、同一角色的实际私聊投递。
    /// deliveryId 是私聊消息序号；省略时兼容旧客户端并选最近一次匹配投递。
    /// 文件读取在锁外完成（这里不持有任何状态锁），并开 Range 让移动端能拖动进度。
    /// </summary>
    private static void MapAudioCueEndpoints(
        WebApplication app,
        Func<IPublicFeedSource, Func<string, TabletTaskIdentity>, CancellationToken, Task<TabletTaskIdentity>> captureIdentity,
        Func<IPublicFeedSource, Func<string, bool>, CancellationToken, Task<bool>> invokeWithCurrentSession)
    {
        app.MapMethods("/tablet/audio/{cueId}", ["GET", "HEAD"], async (
            string cueId,
            ITabletAudioLibrary library,
            TabletSpikeState state,
            TabletWhisperService whisper,
            IPublicFeedSource source,
            HttpContext context) =>
        {
            var (authorized, failure) = await AuthorizeAudioCueAsync(
                cueId, library, state, whisper, source, context, captureIdentity);
            if (failure is not null) return failure;
            var (deviceKey, cue, identity, _, _) = authorized!.Value;

            var current = await captureIdentity(source,
                liveId => state.CaptureTaskIdentity(liveId, deviceKey), context.RequestAborted);
            if (identity != current) return StaleAudioIdentity();

            if (!File.Exists(cue.FilePath)) return Results.NotFound();

            // 音频是私有内容：禁止中间层缓存，但允许本机私有缓存方便拖动。
            context.Response.Headers.CacheControl = "private, max-age=0, must-revalidate";
            var fileInfo = new FileInfo(cue.FilePath);
            var lastModified = fileInfo.LastWriteTimeUtc;
            var cueTagHex = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"{cue.CueId}|{fileInfo.Length}|{lastModified.Ticks}")), 0, 12);
            var cueEtag = new EntityTagHeaderValue($"\"cue:{cueTagHex}\"");
            return Results.File(
                cue.FilePath,
                cue.ContentType,
                fileDownloadName: null,
                lastModified: new DateTimeOffset(lastModified, TimeSpan.Zero),
                entityTag: cueEtag,
                enableRangeProcessing: true);
        });

        app.MapPost("/tablet/audio/{cueId}/played", async (
            string cueId,
            ITabletAudioLibrary library,
            TabletSpikeState state,
            TabletAudioReceipts receipts,
            TabletWhisperService whisper,
            TabletEventStream events,
            IPublicFeedSource source,
            HttpContext context) =>
        {
            var (authorized, failure) = await AuthorizeAudioCueAsync(
                cueId, library, state, whisper, source, context, captureIdentity);
            if (failure is not null) return failure;
            var (deviceKey, cue, identity, roleId, deliveryId) = authorized!.Value;

            var identityValid = await invokeWithCurrentSession(source, liveId => state.TryCommitAudioIdentity(
                identity,
                deviceKey,
                liveId,
                requireLiveSession: cue.IsPrivate,
                commit: () => true),
                context.RequestAborted);
            if (!identityValid) return StaleAudioIdentity();

            if (cue.IsPrivate)
            {
                var persistence = context.RequestServices.GetService<IPrivateAudioReceiptPersistence>();
                if (persistence is not null)
                {
                    try
                    {
                        await persistence.RecordPrivateAudioPlayedAsync(
                            identity.SessionId,
                            cue.PhaseId ?? string.Empty,
                            cueId,
                            roleId,
                            context.RequestAborted);
                    }
                    catch (Exception ex) when (ex is not OperationCanceledException)
                    {
                        LocalDm.Core.Diagnostics.RunLog.Write(
                            "Tablet",
                            $"保存专属音频回执失败 ({cueId}/{roleId})：{ex.GetType().Name}");
                        return Results.Json(
                            new { ok = false, code = "STORAGE_FAILED", message = "保存音频收听回执失败，请稍后重试。" },
                            statusCode: StatusCodes.Status500InternalServerError,
                            options: UiJson);
                    }
                }
            }

            var committed = await invokeWithCurrentSession(source, liveId => state.TryCommitAudioIdentity(
                identity,
                deviceKey,
                liveId,
                requireLiveSession: cue.IsPrivate,
                commit: () =>
                {
                    receipts.MarkPlayed(identity.Generation, identity.SessionId, cueId, roleId, deliveryId);
                    return true;
                }),
                context.RequestAborted);
            if (!committed) return StaleAudioIdentity();
            events.PublishEvent("audio");

            var played = receipts.PlayedRoles(identity.Generation, identity.SessionId, cueId);
            var needed = cue.IsPrivate ? new[] { cue.TargetRoleId! } : state.ClaimedRoles.ToArray();
            return Results.Json(new
            {
                ok = true,
                cueId,
                deliveryId,
                played,
                needed,
                done = played.Count,
                total = needed.Length,
            }, options: UiJson);
        });
    }

    private readonly record struct AuthorizedAudioCue(
        string DeviceKey,
        TabletAudioCue Cue,
        TabletTaskIdentity Identity,
        string RoleId,
        long DeliveryId);

    private static async Task<(AuthorizedAudioCue? Context, IResult? Failure)> AuthorizeAudioCueAsync(
        string cueId,
        ITabletAudioLibrary library,
        TabletSpikeState state,
        TabletWhisperService whisper,
        IPublicFeedSource source,
        HttpContext context,
        Func<IPublicFeedSource, Func<string, TabletTaskIdentity>, CancellationToken, Task<TabletTaskIdentity>> captureIdentity)
    {
        var deviceKey = TabletSessions.KeyFor(context);
        if (deviceKey is null) return (null, Results.Unauthorized());
        if (!library.TryFind(cueId, out var cue)) return (null, Results.NotFound());

        if (!TryReadDeliveryId(context, out var requestedDeliveryId, out var invalidDelivery))
            return (null, invalidDelivery!);

        var identity = await captureIdentity(source,
            liveId => state.CaptureTaskIdentity(liveId, deviceKey), context.RequestAborted);
        var roleId = identity.RoleId;
        if (roleId is null)
        {
            return (null, Results.Json(
                new { ok = false, code = "NO_ROLE", message = "请先认领角色。" },
                statusCode: StatusCodes.Status403Forbidden,
                options: UiJson));
        }

        if (cue.IsPrivate && !string.Equals(cue.TargetRoleId, roleId, StringComparison.Ordinal))
        {
            return (null, Results.Json(
                new { ok = false, code = "NOT_YOUR_AUDIO", message = "这段音频不属于你认领的角色。" },
                statusCode: StatusCodes.Status403Forbidden,
                options: UiJson));
        }

        long deliveryId = 0;
        if (cue.IsPrivate)
        {
            var history = await whisper.ReadAsync(deviceKey, identity, context.RequestAborted);
            if (!history.Ok)
            {
                return (null, Results.Json(new { ok = false, code = history.Code, message = history.Message },
                    statusCode: history.HttpStatus, options: UiJson));
            }

            var foundDelivery = FindPrivateDelivery(history.Messages, cueId, roleId, requestedDeliveryId);
            if (foundDelivery is null)
                return (null, Results.NotFound(new { ok = false, code = "AUDIO_DELIVERY_NOT_FOUND" }));
            deliveryId = foundDelivery.Value;
        }

        return (new AuthorizedAudioCue(deviceKey, cue, identity, roleId, deliveryId), null);
    }

    private static bool TryReadDeliveryId(HttpContext context, out long? deliveryId, out IResult? failure)
    {
        deliveryId = null;
        failure = null;
        if (!context.Request.Query.TryGetValue("deliveryId", out var value)) return true;
        if (long.TryParse(value, out var parsed) && parsed > 0)
        {
            deliveryId = parsed;
            return true;
        }

        failure = Results.BadRequest(new { ok = false, code = "INVALID_DELIVERY_ID" });
        return false;
    }

    private static long? FindPrivateDelivery(
        IReadOnlyList<PrivateMessage> messages,
        string cueId,
        string roleId,
        long? deliveryId) =>
        messages
            .Where(message => message.Role == PrivateMessageRole.Assistant &&
                (deliveryId is null || message.Sequence == deliveryId.Value) &&
                message.Blocks?.OfType<AudioClipChatBlock>().Any(block =>
                    string.Equals(block.CueId, cueId, StringComparison.Ordinal) &&
                    string.Equals(block.TargetRoleId, roleId, StringComparison.Ordinal)) == true)
            .Select(message => message.Sequence)
            .OrderByDescending(sequence => sequence)
            .Select(sequence => (long?)sequence)
            .FirstOrDefault();

    private static IResult StaleAudioIdentity() => Results.Json(
        new { ok = false, code = "STALE_SESSION", message = "对局或角色已变化，请重新同步后重试。" },
        statusCode: StatusCodes.Status409Conflict,
        options: UiJson);
}
