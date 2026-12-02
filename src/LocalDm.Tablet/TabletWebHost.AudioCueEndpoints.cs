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
    /// 防串号：设备必须已认领角色；音频带 <see cref="TabletAudioCue.TargetRoleId"/> 时，
    /// 只有认领同一角色的设备能读到，其他设备与未认领设备一律 403，绝不回退成公放音频。
    /// 文件读取在锁外完成（这里不持有任何状态锁），并开 Range 让移动端能拖动进度。
    /// </summary>
    private static void MapAudioCueEndpoints(WebApplication app)
    {
        app.MapMethods("/tablet/audio/{cueId}", ["GET", "HEAD"], (
            string cueId,
            ITabletAudioLibrary library,
            TabletSpikeState state,
            HttpContext context) =>
        {
            var deviceKey = TabletSessions.KeyFor(context);
            if (deviceKey is null) return Results.Unauthorized();
            if (!library.TryFind(cueId, out var cue)) return Results.NotFound();

            var identity = state.CaptureCurrentTaskIdentity(deviceKey);
            if (identity.RoleId is null)
            {
                return Results.Json(
                    new { ok = false, code = "NO_ROLE", message = "请先认领角色。" },
                    statusCode: StatusCodes.Status403Forbidden,
                    options: UiJson);
            }

            if (cue.IsPrivate && !string.Equals(cue.TargetRoleId, identity.RoleId, StringComparison.Ordinal))
            {
                return Results.Json(
                    new { ok = false, code = "NOT_YOUR_AUDIO", message = "这段音频不属于你认领的角色。" },
                    statusCode: StatusCodes.Status403Forbidden,
                    options: UiJson);
            }

            if (!File.Exists(cue.FilePath)) return Results.NotFound();

            // 音频是私有内容：禁止中间层缓存，但允许本机私有缓存方便拖动。
            context.Response.Headers.CacheControl = "private, max-age=0, must-revalidate";
            var lastModified = File.GetLastWriteTimeUtc(cue.FilePath);
            return Results.File(
                cue.FilePath,
                cue.ContentType,
                fileDownloadName: null,
                lastModified: new DateTimeOffset(lastModified, TimeSpan.Zero),
                entityTag: null,
                enableRangeProcessing: true);
        });

        app.MapPost("/tablet/audio/{cueId}/played", (
            string cueId,
            ITabletAudioLibrary library,
            TabletSpikeState state,
            TabletAudioReceipts receipts,
            HttpContext context) =>
        {
            var deviceKey = TabletSessions.KeyFor(context);
            if (deviceKey is null) return Results.Unauthorized();
            if (!library.TryFind(cueId, out var cue)) return Results.NotFound();

            var identity = state.CaptureCurrentTaskIdentity(deviceKey);
            var roleId = identity.RoleId;
            if (roleId is null)
            {
                return Results.Json(
                    new { ok = false, code = "NO_ROLE", message = "请先认领角色。" },
                    statusCode: StatusCodes.Status403Forbidden,
                    options: UiJson);
            }

            if (cue.IsPrivate && !string.Equals(cue.TargetRoleId, roleId, StringComparison.Ordinal))
            {
                return Results.Json(
                    new { ok = false, code = "NOT_YOUR_AUDIO", message = "这段音频不属于你认领的角色。" },
                    statusCode: StatusCodes.Status403Forbidden,
                    options: UiJson);
            }

            receipts.MarkPlayed(state.ContentGeneration, cueId, roleId);
            var played = receipts.PlayedRoles(state.ContentGeneration, cueId);
            var needed = cue.IsPrivate ? new[] { cue.TargetRoleId! } : state.ClaimedRoles.ToArray();
            return Results.Json(new
            {
                ok = true,
                cueId,
                played,
                needed,
                done = played.Count,
                total = needed.Length,
            }, options: UiJson);
        });
    }
}
