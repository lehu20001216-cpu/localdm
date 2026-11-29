using LocalDm.Core.Tablet;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;

namespace LocalDm.Tablet;

public static partial class TabletWebHost
{
    private sealed record AdministrationRequest(string? Action, string? PackageId, string? SessionId,
        int? ContentGeneration, string? PhaseId, int? ExpectedRevision, string? OperationId);

    private static void MapAdministrationEndpoints(WebApplication app)
    {
        // Only explicit connection attempts can take the vacant administrator seat.
        // Regular catalog polling must not undo a PC-side administrator reset.
        app.MapPost("/tablet/join", (TabletSpikeState state, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null) return Results.Unauthorized();
            if (key.StartsWith("app-", StringComparison.Ordinal) &&
                string.IsNullOrWhiteSpace(context.Request.Headers[TabletSessions.SecretHeader].ToString()))
                return Results.Unauthorized();
            state.TryGrantFirstAdmin(key);
            return Results.Json(new { ok = true, isAdmin = state.IsAdmin(key) }, UiJson);
        });

        app.MapGet("/tablet/packages", async (ITabletAdministration admin, TabletSpikeState state, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null)
                return Results.Json(new { ok = false, code = "NO_SESSION_KEY", message = "请先加入本局。" }, statusCode: 401);
            if (!state.IsAdmin(key))
                return Results.Json(new { ok = false, code = "NOT_ADMIN", message = "只有管理员可以选择剧本。" }, statusCode: 403);
            return Results.Json(new { ok = true, packages = await admin.PackagesAsync(context.RequestAborted) }, UiJson);
        });

        app.MapPost("/tablet/administration", async (ITabletAdministration admin, TabletSpikeState state, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null)
                return Results.Json(new { ok = false, code = "NO_SESSION_KEY", message = "请先加入本局。" }, statusCode: 401);
            if (!state.IsAdmin(key))
                return Results.Json(new { ok = false, code = "NOT_ADMIN", message = "只有管理员可以操作本局。" }, statusCode: 403);
            AdministrationRequest? request;
            try { request = await context.Request.ReadFromJsonAsync<AdministrationRequest>(UiJson, context.RequestAborted); }
            catch { request = null; }
            if (request is null || request.Action is not ("open" or "restart") ||
                string.IsNullOrWhiteSpace(request.SessionId) || request.ContentGeneration is null ||
                string.IsNullOrWhiteSpace(request.PhaseId) || request.ExpectedRevision is null ||
                string.IsNullOrWhiteSpace(request.OperationId) || (request.Action == "open" && string.IsNullOrWhiteSpace(request.PackageId)))
                return Results.Json(new { ok = false, code = "INVALID_REQUEST", message = "操作参数不完整。" }, statusCode: 400);
            var actionContext = new TabletActionContext(request.SessionId, request.ContentGeneration.Value,
                request.PhaseId, request.ExpectedRevision.Value, request.OperationId);
            var result = await admin.ExecuteAsync(request.Action, request.PackageId, actionContext,
                () => state.IsAdmin(key) && state.ContentGeneration == actionContext.ContentGeneration, context.RequestAborted);
            return Results.Json(new { ok = result.Ok, code = result.Code, message = result.Message }, statusCode: result.HttpStatus);
        });
    }
}
