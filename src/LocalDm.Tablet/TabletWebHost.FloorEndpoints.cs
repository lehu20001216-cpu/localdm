using Microsoft.AspNetCore.Http;

namespace LocalDm.Tablet;

public static partial class TabletWebHost
{
    private static void MapFloorEndpoints(WebApplication app)
    {
        app.MapGet("/tablet/floor", (TabletSpikeState state, TabletFloorQueue floor) =>
        {
            var generation = state.ContentGeneration;
            var snapshot = floor.Read(generation);
            return Results.Json(new { generation, version = snapshot.Version, queue = snapshot.Roles });
        });

        app.MapPost("/tablet/floor/{action}", (string action, TabletSpikeState state, TabletFloorQueue floor, HttpContext context) =>
        {
            var role = SessionRole(state, context);
            if (role is null) return Results.Unauthorized();
            if (action is not ("raise" or "lower" or "done" or "skip" or "clear")) return Results.NotFound();
            if (action is "skip" or "clear" && !state.IsAdmin(TabletSessions.KeyFor(context))) return Results.StatusCode(403);
            floor.Change(state.ContentGeneration, action, role);
            return Results.Ok();
        });
    }
}
