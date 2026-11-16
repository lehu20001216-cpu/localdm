using LocalDm.Core.Tablet;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;

namespace LocalDm.Tablet;

public static partial class TabletWebHost
{
    private static void MapActionAndVoteEndpoints(WebApplication app)
    {
        // 平板发言：支持管理员切换「全体」身份（非管理员伪造 speakerMode=all 一律 403）。
        app.MapPost("/tablet/say", async (TabletSpeechService service, HttpContext context) =>
        {
            SayRequest? request = null;
            try
            {
                request = await context.Request.ReadFromJsonAsync<SayRequest>(UiJson, context.RequestAborted);
            }
            catch
            {
                // body 缺失或不是 JSON → 当作 null
            }

            var result = await service.SayAsync(TabletSessions.KeyFor(context), request?.Text, request?.SpeakerMode);
            return Results.Json(
                new
                {
                    ok = result.Code is TabletSayCode.Accepted or TabletSayCode.Proposed,
                    code = result.CodeText,
                    message = result.Message,
                },
                statusCode: result.HttpStatus);
        });

        // 平板流程控制：推进、退回上一环、发材料、揭秘、完成、暂停/继续（要求已认领角色）。
        app.MapPost("/tablet/flow", async (
            TabletSpikeState state,
            ITabletFlow flow,
            HttpContext context,
            CancellationToken cancellationToken) =>
        {
            if (TabletSessions.KeyFor(context) is null)
            {
                return Results.Json(new { ok = false, code = "NO_SESSION_KEY", message = "请先加入本局。" }, statusCode: 401);
            }

            var role = SessionRole(state, context);
            if (role is null)
            {
                return Results.Json(new { ok = false, code = "NO_ROLE", message = "请先认领角色。" }, statusCode: 403);
            }

            FlowActionRequest? request;
            try
            {
                request = await context.Request.ReadFromJsonAsync<FlowActionRequest>(UiJson, cancellationToken);
            }
            catch
            {
                request = null;
            }

            if (request is null)
            {
                return Results.Json(new { ok = false, code = "INVALID_REQUEST", message = "缺少操作类型。" }, statusCode: 400);
            }

            var result = await flow.ExecuteAsync(request.Kind, request.OperationId, role.DisplayName, cancellationToken);
            return Results.Json(new { ok = result.Ok, code = result.Code, message = result.Message }, statusCode: result.HttpStatus);
        });

        // 平板独立匿名投票：每人一票，投齐前只返回进度，投齐后自动汇总提交给引擎。
        app.MapPost("/tablet/vote", async (
            TabletSpikeState state,
            ITabletUiSource ui,
            ITabletFlow flow,
            TabletVoteCoordinator coordinator,
            TabletSpeechService speechService,
            HttpContext context,
            CancellationToken cancellationToken) =>
        {
            if (TabletSessions.KeyFor(context) is null)
            {
                return Results.Json(new { ok = false, code = "NO_SESSION_KEY", message = "请先加入本局。" }, statusCode: 401);
            }

            var role = SessionRoleWithContent(state, context, out var activeContent);
            if (role is null)
            {
                return Results.Json(new { ok = false, code = "NO_ROLE", message = "请先认领角色。" }, statusCode: 403);
            }

            VoteBallotRequest? request;
            try
            {
                request = await context.Request.ReadFromJsonAsync<VoteBallotRequest>(UiJson, cancellationToken);
            }
            catch
            {
                request = null;
            }

            if (request is null || string.IsNullOrWhiteSpace(request.TargetRoleId))
            {
                return Results.Json(new { ok = false, code = "INVALID_VOTE", message = "请选择投票对象。" }, statusCode: 400);
            }

            var projection = await ui.ReadAsync(0, speechService.HostBusy, speechService.HostSpeaking, cancellationToken);
            if (projection is null)
            {
                return Results.Json(new { ok = false, code = "NOT_READY", message = "等待主持人开始这一局。" }, statusCode: 409);
            }

            var submitControl = projection.Controls.FirstOrDefault(c => c.Kind == TabletUiControlKind.SubmitVote);
            if (submitControl is null || !submitControl.Visible || projection.VoteSummary is not null)
            {
                return Results.Json(new { ok = false, code = "NOT_VOTE_PHASE", message = "当前不是投票环节或已完成计票。" }, statusCode: 409);
            }

            var allRoles = activeContent.Roles.Select(r => r.RoleId).ToArray();
            if (!allRoles.Contains(request.TargetRoleId, StringComparer.Ordinal))
            {
                return Results.Json(new { ok = false, code = "UNKNOWN_TARGET", message = "投票对象不存在。" }, statusCode: 400);
            }

            var ballot = coordinator.SubmitBallot(
                projection.SessionId,
                projection.PhaseId,
                role.RoleId,
                request.TargetRoleId,
                request.OperationId,
                allRoles);

            if (ballot.AlreadyVoted)
            {
                return Results.Json(
                    new
                    {
                        ok = false,
                        code = "ALREADY_VOTED",
                        message = "你已经投过票了，每人每轮只能投一票。",
                        submittedCount = ballot.SubmittedCount,
                        requiredCount = ballot.RequiredCount,
                    },
                    statusCode: 409);
            }

            if (ballot.IsComplete && ballot.AggregatedCounts is not null)
            {
                var submitResult = await flow.SubmitVoteAsync(
                    ballot.AggregatedCounts,
                    $"vote-{projection.SessionId}-{projection.PhaseId}-{projection.Revision}",
                    role.DisplayName,
                    cancellationToken);
                if (!submitResult.Ok && submitResult.HttpStatus >= 400)
                {
                    return Results.Json(
                        new { ok = false, code = submitResult.Code, message = submitResult.Message },
                        statusCode: submitResult.HttpStatus);
                }
            }

            return Results.Json(new
            {
                ok = true,
                submittedCount = ballot.SubmittedCount,
                requiredCount = ballot.RequiredCount,
                completed = ballot.IsComplete,
            });
        });
    }

    private sealed record FlowActionRequest(TabletUiControlKind Kind, string? OperationId);

    private sealed record VoteBallotRequest(string? TargetRoleId, string? OperationId);
}
