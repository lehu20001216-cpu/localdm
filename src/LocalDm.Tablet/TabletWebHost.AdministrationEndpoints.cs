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
            return identity == state.CaptureCurrentTaskIdentity(key)
                ? Results.Json(new { ok = true, packages }, UiJson)
                : Results.Json(new { resyncRequired = true }, UiJson);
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
            if (request is null || request.Action is not ("open" or "restart" or "end" or "opening" or "ask-status" or "ask-rules" or "replay" or "resume-script" or "skip-one-script" or "pause-script" or "set-autonomy" or "confirm-correction" or "dismiss-correction" or "grant-admin" or "revoke-admin") ||
                request.SessionId is null || request.ContentGeneration is null ||
                request.PhaseId is null || request.ExpectedRevision is null ||
                string.IsNullOrWhiteSpace(request.OperationId) || (request.Action == "open" && string.IsNullOrWhiteSpace(request.PackageId)) ||
                (request.Action == "set-autonomy" && string.IsNullOrWhiteSpace(request.AutonomyMode)) ||
                ((request.Action is "grant-admin" or "revoke-admin") && string.IsNullOrWhiteSpace(request.TargetDeviceId)) ||
                ((request.Action is "confirm-correction" or "dismiss-correction") && string.IsNullOrWhiteSpace(request.CorrectionId)))
                return Results.Json(new { ok = false, code = "INVALID_REQUEST", message = "操作参数不完整。" }, statusCode: 400);
            var lobby = request.PhaseId.Length == 0 && request.ExpectedRevision == 0;
            if ((!lobby && (string.IsNullOrWhiteSpace(request.SessionId) || string.IsNullOrWhiteSpace(request.PhaseId))) ||
                (lobby && request.Action is not ("open" or "grant-admin" or "revoke-admin")))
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
                return Results.Json(new { ok = false, code = "STALE_SESSION", message = "对局身份已变化，请重新同步。" }, statusCode: 409);
            var actionContext = new TabletActionContext(request.SessionId, request.ContentGeneration.Value,
                request.PhaseId, request.ExpectedRevision.Value, request.OperationId);
            var result = request.Action is "grant-admin" or "revoke-admin"
                ? await admin.SetDeviceAdminAsync(actionContext,
                    () =>
                    {
                        if (request.TargetDeviceId is null) return AdminChangeFailure.Rejected;
                        state.SetDeviceAdmin(request.TargetDeviceId, request.Action == "grant-admin", key, identity, out var failure);
                        return failure;
                    }, context.RequestAborted)
                : await admin.ExecuteAsync(request.Action,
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
