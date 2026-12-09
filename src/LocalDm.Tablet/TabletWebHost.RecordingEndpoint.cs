using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Net.Http.Headers;

namespace LocalDm.Tablet;

public static partial class TabletWebHost
{
    /// <summary>
    /// 玩家原声回放：<c>GET /tablet/audio/recording/{recordingId}</c>。
    ///
    /// 这段声音是玩家当众说的话，桌上所有人都能听，所以不按角色限制；
    /// 但仍然要过两道门：平板必须带着有效设备会话并认领了角色，
    /// 而且片段必须属于当前这一局（换局后旧代的片段一律 404，绝不串上一局的声音）。
    /// recordingId 只接受安全字符集，永远不参与拼文件路径。
    /// </summary>
    private static void MapRecordingEndpoint(
        WebApplication app,
        Func<IPublicFeedSource, Func<string, TabletTaskIdentity>, CancellationToken, Task<TabletTaskIdentity>> captureIdentity)
    {
        app.MapMethods("/tablet/audio/recording/{recordingId}", ["GET", "HEAD"], async (
            string recordingId,
            TabletRecordingCache recordings,
            TabletSpikeState state,
            IPublicFeedSource source,
            HttpContext context) =>
        {
            var deviceKey = TabletSessions.KeyFor(context);
            if (deviceKey is null) return Results.Unauthorized();
            var identity = await captureIdentity(source,
                liveId => state.CaptureTaskIdentity(liveId, deviceKey), context.RequestAborted);
            if (identity.RoleId is null)
            {
                return Results.Json(
                    new { ok = false, code = "NO_ROLE", message = "请先认领角色。" },
                    statusCode: StatusCodes.Status403Forbidden,
                    options: UiJson);
            }

            if (!recordings.TryFind(identity.Generation, identity.SessionId, recordingId, out var recording))
                return Results.NotFound();

            context.Response.Headers.CacheControl = "private, max-age=0, must-revalidate";
            var etag = recording.ContentTag is { Length: > 0 } contentTag
                ? new EntityTagHeaderValue(contentTag)
                : new EntityTagHeaderValue($"\"rec:{identity.Generation}:{recording.Wav.Length}\"");
            return Results.File(recording.Wav, Pcm16Wav.ContentType, entityTag: etag, enableRangeProcessing: true);
        });
    }
}
