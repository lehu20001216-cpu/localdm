using System.Security.Cryptography;
using System.Text.Json;
using LocalDm.Core.Diagnostics;
using LocalDm.Core.Tablet;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;

namespace LocalDm.Tablet;

public static partial class TabletWebHost
{
    private sealed record AdministrationRequest(string? Action, string? PackageId, string? SessionId,
        int? ContentGeneration, string? PhaseId, int? ExpectedRevision, string? OperationId,
        string? RoleId, long? ClaimEpoch, long? TransitionEpoch, string? InstanceId,
        string? TargetDeviceId, string? CorrectionId, string? AutonomyMode = null);

    private sealed record AdminTakeoverRequest(string? Pin);

    private const int PublicCoverMaxBytes = 4 * 1024 * 1024;

    private const string ImmutableCoverCacheControl = "public, max-age=31536000, immutable";

    private static bool IsHex64(string? value) =>
        value is { Length: 64 } && value.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f');

    private static string WaitingPublicCoverHash(TabletCoverPackageKey waitingPackage, ITabletAdministration? administration)
    {
        var binding = administration?.WaitingPublicCoverBinding(waitingPackage);
        if (IsHex64(binding))
            return binding!;
        return Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(
            System.Text.Encoding.UTF8.GetBytes($"{waitingPackage.PackageId}:{waitingPackage.Version}:{waitingPackage.Identity}")));
    }

    private static string? WaitingPublicCoverUrl(int generation, TabletCoverPackageKey waitingPackage, ITabletAdministration? administration)
    {
        if (administration?.HasWaitingPublicCover(waitingPackage) != true)
            return null;
        var hash = WaitingPublicCoverHash(waitingPackage, administration);
        return $"/tablet/public-cover/{generation}?h={hash}";
    }

    private static bool IsCoverLobby(ITabletContent content) =>
        content.StoryState == TabletStoryState.None &&
        content is not SwitchableTabletContent { IsTransitioning: true };

    private static TabletCoverPackageKey? WaitingCoverKey(ITabletContent content,
        SwitchableTabletContent.ContentSnapshot? snapshot) =>
        snapshot is { State: TabletStoryState.Preparing } preparing ? preparing.WaitingCoverKey
            : (snapshot?.Inner ?? content) is PackageTabletContent current ? current.CoverKey : null;

    private static void MapAdminTakeoverEndpoints(WebApplication app)
    {
        app.MapPost("/tablet/admin/takeover", async (TabletSpikeState state, TabletEventStream events, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null)
            {
                return Results.Json(new { ok = false, code = "NO_SESSION_KEY", message = "请先加入本局。" }, UiJson, statusCode: 401);
            }

            if (key.StartsWith("app-", StringComparison.Ordinal)
                && string.IsNullOrWhiteSpace(context.Request.Headers[TabletSessions.SecretHeader].ToString()))
            {
                return Results.Json(new { ok = false, code = "INVALID_DEVICE", message = "设备凭据无效。" }, UiJson, statusCode: 403);
            }

            AdminTakeoverRequest? request;
            try
            {
                request = await context.Request.ReadFromJsonAsync<AdminTakeoverRequest>(UiJson, context.RequestAborted);
            }
            catch
            {
                request = null;
            }

            if (request is null || string.IsNullOrWhiteSpace(request.Pin))
            {
                return Results.Json(new { ok = false, code = "INVALID_PIN", message = "请输入 6 位管理员接管码。" }, UiJson, statusCode: 400);
            }

            var result = state.TryTakeoverAdminWithPin(key, request.Pin);
            if (result.Status == TabletSpikeState.AdminTakeoverStatus.Succeeded)
            {
                events.PublishEvent("state");
                return Results.Json(new { ok = true, isAdmin = true, code = "OK", message = "已接管管理员权限。" }, UiJson);
            }

            return result.Status switch
            {
                TabletSpikeState.AdminTakeoverStatus.InvalidPin => Results.Json(
                    new { ok = false, code = "INVALID_PIN", remainingAttempts = result.RemainingAttempts, message = "接管码错误。" },
                    UiJson,
                    statusCode: 403),
                TabletSpikeState.AdminTakeoverStatus.LockedOut => Results.Json(
                    new { ok = false, code = "LOCKED_OUT", remainingAttempts = 0, message = "错误次数过多，接管码已锁定，请在电脑端重新生成。" },
                    UiJson,
                    statusCode: 429),
                TabletSpikeState.AdminTakeoverStatus.Expired => Results.Json(
                    new { ok = false, code = "PIN_EXPIRED", message = "接管码已过期，请在电脑端重新生成。" },
                    UiJson,
                    statusCode: 410),
                TabletSpikeState.AdminTakeoverStatus.NotActive => Results.Json(
                    new { ok = false, code = "NO_ACTIVE_PIN", message = "电脑端未开启管理员接管码。" },
                    UiJson,
                    statusCode: 404),
                TabletSpikeState.AdminTakeoverStatus.NotPersisted => Results.Json(
                    new { ok = false, code = "STORAGE_FAILED", message = "管理员权限保存失败，请重试。" },
                    UiJson,
                    statusCode: 503),
                _ => Results.Json(
                    new { ok = false, code = "INVALID_DEVICE", message = "设备凭据无效。" },
                    UiJson,
                    statusCode: 403),
            };
        });
    }

    private static void MapAdministrationEndpoints(WebApplication app)
    {
        // Joining only registers the device. Administrator grants are made explicitly from the PC.
        app.MapPost("/tablet/join", (TabletSpikeState state, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null) return Results.Unauthorized();
            if (key.StartsWith("app-", StringComparison.Ordinal) &&
                string.IsNullOrWhiteSpace(context.Request.Headers[TabletSessions.SecretHeader].ToString()))
                return Results.Unauthorized();
            state.TouchDevice(key);
            state.RecordDeviceJoin(key);
            // 首次认证同时刷新了 LastSeen，TouchDevice 不会再次触发上线通知。
            // 仅刷新电脑的设备名单；管理员仍由电脑明确授予。
            TabletSessions.RaiseChanged();
            return Results.Json(new { ok = true, isAdmin = state.IsAdmin(key) }, UiJson);
        });

        app.MapGet("/tablet/packages", async (ITabletAdministration admin, TabletSpikeState state, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null)
                return Results.Json(new { ok = false, code = "NO_SESSION_KEY", message = "请先加入本局。" }, statusCode: 401);
            if (key.StartsWith("app-", StringComparison.Ordinal) &&
                string.IsNullOrWhiteSpace(context.Request.Headers[TabletSessions.SecretHeader].ToString()))
                return Results.Json(new { ok = false, code = "INVALID_DEVICE" }, statusCode: 403);
            var identity = state.CaptureCurrentTaskIdentity(key);
            var packages = await admin.PackagesAsync(context.RequestAborted);
            if (identity != state.CaptureCurrentTaskIdentity(key))
                return Results.Json(new { resyncRequired = true, transitioning = state.Content is SwitchableTabletContent { IsTransitioning: true } }, UiJson);
            if (state.IsConnectedCoverDevice(key) && IsCoverLobby(state.Content))
                packages = packages.Select(item => item.PublicCoverBinding is { } binding
                    ? item with
                    {
                        PublicCoverUrl = $"/tablet/public-cover/{identity.Generation}?packageId={Uri.EscapeDataString(item.Id)}&binding={binding}",
                    }
                    : item).ToArray();
            var payloadBytes = JsonSerializer.SerializeToUtf8Bytes(new { ok = true, packages }, UiJson);
            var etag = $"\"pkg:{Convert.ToHexString(SHA256.HashData(payloadBytes), 0, 16)}\"";
            if (TryReturnNotModified(context, etag))
                return Results.StatusCode(StatusCodes.Status304NotModified);
            return Results.Bytes(payloadBytes, "application/json; charset=utf-8");
        });

        app.MapGet("/tablet/public-cover/{generation:int}", async (int generation, ITabletAdministration admin,
            TabletSpikeState state, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null) return Results.Unauthorized();
            if (!state.IsConnectedCoverDevice(key) || (key.StartsWith("app-", StringComparison.Ordinal) &&
                string.IsNullOrWhiteSpace(context.Request.Headers[TabletSessions.SecretHeader].ToString())))
                return Results.StatusCode(StatusCodes.Status403Forbidden);

            var content = state.Content;
            var switching = content as SwitchableTabletContent;
            var snapshot = switching?.Snapshot;
            var identity = state.CaptureCurrentTaskIdentity(key);
            if (identity.Generation != generation) return Results.NotFound();

            var query = context.Request.Query;
            TabletCoverPackageKey? waitingKey = null;
            string? lobbyId = null, binding = null, waitingHash = null;
            var isImmutable = false;
            if (query.Count == 0)
            {
                waitingKey = WaitingCoverKey(content, snapshot);
                if (waitingKey is null) return Results.NotFound();
            }
            else if (query.Count == 1 && query.TryGetValue("h", out var hashes) && hashes.Count == 1 && IsHex64(hashes[0]))
            {
                waitingKey = WaitingCoverKey(content, snapshot);
                if (waitingKey is null) return Results.NotFound();
                waitingHash = hashes[0];
                isImmutable = true;
            }
            else
            {
                if (query.Count != 2 || !IsCoverLobby(content) ||
                    !query.TryGetValue("packageId", out var ids) || ids.Count != 1 || ids[0] is not { Length: > 0 and <= 256 } id ||
                    !query.TryGetValue("binding", out var bindings) || bindings.Count != 1 || !IsHex64(bindings[0]))
                    return Results.NotFound();
                lobbyId = id;
                binding = bindings[0];
                isImmutable = true;
            }

            var cover = await admin.ReadPublicCoverAsync(waitingKey, lobbyId, binding, context.RequestAborted);
            if (cover is not { Jpeg.Length: > 0 and <= PublicCoverMaxBytes } ||
                (waitingKey is null && cover.Binding != binding) ||
                (waitingKey is not null && waitingHash is not null &&
                    waitingHash != WaitingPublicCoverHash(waitingKey, admin)) ||
                !cover.StillApproved() ||
                identity != state.CaptureCurrentTaskIdentity(key) || !ReferenceEquals(snapshot, switching?.Snapshot) ||
                (waitingKey is null && !IsCoverLobby(content)))
                return Results.NotFound();

            var cacheControl = isImmutable ? ImmutableCoverCacheControl : "no-store";
            if (TryReturnNotModified(context, $"\"cover:{cover.Binding}\"", cacheControl))
                return Results.StatusCode(StatusCodes.Status304NotModified);
            context.Response.Headers.CacheControl = cacheControl;
            return Results.Bytes(cover.Jpeg, "image/jpeg");
        });

        app.MapPost("/tablet/administration", async (ITabletAdministration admin, TabletSpikeState state, TabletEventStream events, TabletImagePipeline imagePipeline, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null)
                return Results.Json(new { ok = false, code = "NO_SESSION_KEY", message = "请先加入本局。" }, statusCode: 401);
            if (!state.IsAdmin(key))
                return Results.Json(new { ok = false, code = "NOT_ADMIN", message = "只有管理员可以操作本局。" }, statusCode: 403);
            AdministrationRequest? request;
            try { request = await context.Request.ReadFromJsonAsync<AdministrationRequest>(UiJson, context.RequestAborted); }
            catch { request = null; }
            if (request?.Action is "grant-admin" or "revoke-admin")
                return Results.Json(new { ok = false, code = "PC_ONLY", message = "请在电脑上设置管理员。" }, statusCode: 403);
            if (request is null || request.Action is not ("open" or "restart" or "end" or "opening" or "ask-status" or "ask-rules" or "replay" or "resume-script" or "skip-one-script" or "pause-script" or "set-autonomy" or "confirm-correction" or "dismiss-correction") ||
                request.SessionId is null || request.ContentGeneration is null ||
                request.PhaseId is null || request.ExpectedRevision is null ||
                string.IsNullOrWhiteSpace(request.OperationId) || (request.Action == "open" && string.IsNullOrWhiteSpace(request.PackageId)) ||
                (request.Action == "set-autonomy" && string.IsNullOrWhiteSpace(request.AutonomyMode)) ||
                ((request.Action is "confirm-correction" or "dismiss-correction") && string.IsNullOrWhiteSpace(request.CorrectionId)))
                return Results.Json(new { ok = false, code = "INVALID_REQUEST", message = "操作参数不完整。" }, statusCode: 400);
            var lobby = request.PhaseId.Length == 0 && request.ExpectedRevision == 0;
            if ((!lobby && (string.IsNullOrWhiteSpace(request.SessionId) || string.IsNullOrWhiteSpace(request.PhaseId))) ||
                (lobby && request.Action != "open"))
                return Results.Json(new { ok = false, code = "INVALID_REQUEST", message = "操作上下文不完整。" }, statusCode: 400);
            var identity = state.CaptureCurrentTaskIdentity(key);
            var hasFullIdentity = request.InstanceId is not null || request.ClaimEpoch is not null || request.TransitionEpoch is not null;
            if (request.ContentGeneration != identity.Generation ||
                (request.Action is not ("open" or "restart") && !hasFullIdentity) ||
                 (lobby && (!hasFullIdentity || state.StoryState != TabletStoryState.None)) ||
                (hasFullIdentity && (request.SessionId != identity.SessionId || request.RoleId != identity.RoleId ||
                    request.InstanceId != identity.InstanceId || request.ClaimEpoch != identity.ClaimEpoch ||
                    request.TransitionEpoch != identity.TransitionEpoch)) ||
                !state.IsAdministrativeIdentityCurrent(identity, key))
            {
                RunLog.Write("Tablet",
                    $"拒绝管理操作 action={request.Action} lobby={lobby} storyState={state.StoryState} hasFull={hasFullIdentity} " +
                    $"gen={request.ContentGeneration}/{identity.Generation} sess='{request.SessionId}'/'{identity.SessionId}' " +
                    $"role='{request.RoleId}'/'{identity.RoleId}' inst='{request.InstanceId}'/'{identity.InstanceId}' " +
                    $"claim={request.ClaimEpoch}/{identity.ClaimEpoch} trans={request.TransitionEpoch}/{identity.TransitionEpoch} " +
                    $"adminCurrent={state.IsAdministrativeIdentityCurrent(identity, key)}");
                return Results.Json(new { ok = false, code = "STALE_SESSION", message = "对局身份已变化，请重新同步。" }, statusCode: 409);
            }
            var actionContext = new TabletActionContext(request.SessionId, request.ContentGeneration.Value,
                request.PhaseId, request.ExpectedRevision.Value, request.OperationId);
            var result = await admin.ExecuteAsync(request.Action,
                    request.Action is "confirm-correction" or "dismiss-correction"
                        ? request.CorrectionId
                        : request.Action == "set-autonomy"
                            ? request.AutonomyMode
                            : request.PackageId,
                    actionContext,
                    () => state.IsAdministrativeIdentityCurrent(identity, key), context.RequestAborted);
            if (result.Ok)
            {
                events.PublishEvent("state");
                if (request.Action is "open" or "restart" or "opening")
                {
                    imagePipeline.EnqueuePrewarm(
                        state.Content,
                        state.ContentGeneration,
                        includeAllAvailableWhenFilterEmpty: true);
                }
            }
            return Results.Json(new { ok = result.Ok, code = result.Code, message = result.Message }, statusCode: result.HttpStatus);
        });
    }
}
