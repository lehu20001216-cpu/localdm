using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;

namespace LocalDm.Tablet;

public static partial class TabletWebHost
{
    private static void MapActionEndpoints(
        WebApplication app,
        Func<IPublicFeedSource, Func<string, TabletTaskIdentity>, CancellationToken, Task<TabletTaskIdentity>> invokeWithAuthoritativeSessionAsync)
    {
        // 平板发言：支持管理员切换「全体」身份（非管理员伪造 speakerMode=all 一律 403）。
        app.MapPost("/tablet/say", async (TabletSpeechService service, TabletSpikeState state, TabletRecordingGate recordingGate, TabletRecordingCache recordings, TabletEventStream events, IPublicFeedSource source, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            // 认领后可能还没有轮询目录或公开消息，不能把尚未同步的空会话 ID 当作请求身份。
            // 与公开消息入口一样，真实宿主在权威会话边界内捕获；静态探针保持原有方式。
            var identity = key is not null && source is IAuthoritativeSessionSource
                ? await invokeWithAuthoritativeSessionAsync(source,
                    liveId => state.CaptureTaskIdentity(liveId, key), context.RequestAborted)
                : state.CaptureCurrentTaskIdentity(key);
            SayRequest? request = null;
            try
            {
                request = await context.Request.ReadFromJsonAsync<SayRequest>(UiJson, context.RequestAborted);
            }
            catch
            {
                // body 缺失或不是 JSON → 当作 null
            }

            // 新平板绑定发送时的身份；旧平板未传字段时仍以请求入口快照为准。
            if (key is not null && request is not null &&
                (request.SessionId is not null || request.Generation is not null || request.RoleId is not null) &&
                (request.SessionId != identity.SessionId || request.Generation != identity.Generation || request.RoleId != identity.RoleId))
            {
                return Results.Json(new { ok = false, code = "STALE_SESSION", message = "对局或角色已变化，请重新同步后再发言。" }, statusCode: 409);
            }

            if (key is not null && state.IsTaskIdentityCurrent(identity, key))
            {
                recordingGate.EndTabletRecording(key, identity.Generation, request?.RecordingId, request?.RecordingSeq);
            }

            var attachedCardIds = NormalizeAttachedCards(request?.AttachedCardIds, request?.AttachedCardId);
            var audio = key is null ? null : ResolvePlayerAudio(key, state, identity, recordings, request?.RecordingId);
            var result = await service.SayAsync(key, request?.Text, request?.SpeakerMode, identity, attachedCardIds, audio);
            if ((result.Code is TabletSayCode.Accepted or TabletSayCode.Proposed or TabletSayCode.Posted) &&
                state.IsTaskIdentityCurrent(identity, key))
            {
                events.PublishEvent("state");
            }
            return Results.Json(
                new
                {
                    ok = result.Code is TabletSayCode.Accepted or TabletSayCode.Proposed or TabletSayCode.Posted,
                    code = result.CodeText,
                    message = result.Message,
                },
                statusCode: result.HttpStatus);
        });

        // 平板玩家主动要一条当前环节提示：沿用 /tablet/say 的权威会话捕获、角色校验与防连点/忙碌门禁。
        app.MapPost("/tablet/hint", async (TabletSpeechService service, TabletSpikeState state, TabletEventStream events, IPublicFeedSource source, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            var identity = key is not null && source is IAuthoritativeSessionSource
                ? await invokeWithAuthoritativeSessionAsync(source,
                    liveId => state.CaptureTaskIdentity(liveId, key), context.RequestAborted)
                : state.CaptureCurrentTaskIdentity(key);
            HintRequest? request = null;
            var hasBody = context.Request.ContentLength is > 0;
            try
            {
                request = await context.Request.ReadFromJsonAsync<HintRequest>(UiJson, context.RequestAborted);
            }
            catch (System.Text.Json.JsonException) when (hasBody)
            {
                return Results.BadRequest(new { ok = false, code = "INVALID_TOPIC", message = "提示请求格式无效。" });
            }
            catch
            {
                // body 缺失或为空 → 当作 null
            }

            if (request?.Topic is { } rawTopic &&
                (string.IsNullOrWhiteSpace(rawTopic)
                 || rawTopic.Length > 60
                 || rawTopic.Any(c => char.IsControl(c) && c is not ('\r' or '\n' or '\t'))))
            {
                return Results.BadRequest(new { ok = false, code = "INVALID_TOPIC", message = "提示议题格式无效。" });
            }

            if (key is not null && request is not null &&
                (request.SessionId is not null || request.Generation is not null || request.RoleId is not null) &&
                (request.SessionId != identity.SessionId || request.Generation != identity.Generation || request.RoleId != identity.RoleId))
            {
                return Results.Json(new { ok = false, code = "STALE_SESSION", message = "对局或角色已变化，请重新同步后再试。" }, statusCode: 409);
            }

            var result = await service.RequestHintAsync(key, identity, request?.Topic);
            if (result.Code is TabletSayCode.Accepted or TabletSayCode.Proposed)
            {
                events.PublishEvent("state");
            }
            return Results.Json(
                new
                {
                    ok = result.Code is TabletSayCode.Accepted or TabletSayCode.Proposed or TabletSayCode.Posted,
                    code = result.CodeText,
                    message = result.Message,
                },
                statusCode: result.HttpStatus);
        });

        app.MapPost("/tablet/say/started", async (
            ITabletSpeech speech,
            TabletRecordingGate recordingGate,
            TabletSpikeState state,
            IPublicFeedSource source,
            HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null) return Results.Unauthorized();
            var identity = source is IAuthoritativeSessionSource
                ? await invokeWithAuthoritativeSessionAsync(source,
                    liveId => state.CaptureTaskIdentity(liveId, key), context.RequestAborted)
                : state.CaptureCurrentTaskIdentity(key);
            if (identity.RoleId is null)
            {
                return Results.Json(new { ok = false, code = "NO_ROLE", message = "请先认领角色。" }, statusCode: 403);
            }

            SpeechStartedRequest? request;
            try
            {
                request = await context.Request.ReadFromJsonAsync<SpeechStartedRequest>(UiJson, context.RequestAborted);
            }
            catch
            {
                request = null;
            }

            if (request?.SessionId is null || request.Generation is null || string.IsNullOrWhiteSpace(request.RoleId))
            {
                return Results.BadRequest(new { ok = false, code = "INVALID_REQUEST" });
            }
            if (request.SessionId != identity.SessionId || request.Generation != identity.Generation || request.RoleId != identity.RoleId
                || !state.IsTaskIdentityCurrent(identity, key))
            {
                return Results.Json(new { ok = false, code = "STALE_SESSION", message = "对局或角色已变化，请重新同步。" }, statusCode: 409);
            }

            if (recordingGate.StartTabletRecording(key, identity.Generation, request.RecordingId, request.RecordingSeq))
            {
                speech.PlayerStartedSpeaking();
            }
            return Results.Accepted();
        });

        app.MapPost("/tablet/say/ended", async (TabletRecordingGate recordingGate, TabletSpikeState state, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null) return Results.Unauthorized();
            RecordingEndedRequest? request = null;
            try
            {
                request = await context.Request.ReadFromJsonAsync<RecordingEndedRequest>(UiJson, context.RequestAborted);
            }
            catch
            {
                // 兼容旧平板的空请求体。
            }
            recordingGate.EndTabletRecording(key, state.ContentGeneration, request?.RecordingId, request?.RecordingSeq);
            return Results.Accepted();
        });

        // 平板流程控制：必须携带确认时的权威上下文（SessionId, ContentGeneration, PhaseId, ExpectedRevision, OperationId）。
        app.MapPost("/tablet/flow", async (
            TabletSpikeState state,
            ITabletUiSource ui,
            ITabletFlow flow,
            TabletSpeechService speechService,
            TabletEventStream events,
            TabletImagePipeline imagePipeline,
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

            if (request is null
                || string.IsNullOrWhiteSpace(request.SessionId)
                || request.ContentGeneration is null
                || string.IsNullOrWhiteSpace(request.PhaseId)
                || request.ExpectedRevision is null
                || string.IsNullOrWhiteSpace(request.OperationId))
            {
                return Results.Json(new { ok = false, code = "INVALID_REQUEST", message = "缺少权威对局上下文或操作编号。" }, statusCode: 400);
            }

            if (request.Kind is TabletUiControlKind.ReleaseMaterials or TabletUiControlKind.BackfillMaterials)
                return Results.Json(new { ok = false, code = "INVALID_REQUEST", message = "材料随环节自动公开。" }, statusCode: 400);
            if (request.Kind == TabletUiControlKind.SubmitVote)
            {
                return Results.Json(new { ok = false, code = "INVALID_REQUEST", message = "投票在线下进行。" }, statusCode: 400);
            }
            if (!state.IsAdmin(TabletSessions.KeyFor(context)))
            {
                return Results.Json(new { ok = false, code = "NOT_ADMIN", message = "只有管理员可以操作本局流程。" }, statusCode: 403);
            }

            var projection = await ui.ReadAsync(0, speechService.HostBusy, speechService.HostSpeaking, cancellationToken);
            if (projection is null)
            {
                return Results.Json(new { ok = false, code = "NOT_READY", message = "等待主持人开始这一局。" }, statusCode: 409);
            }

            if (!string.Equals(projection.SessionId, request.SessionId, StringComparison.Ordinal)
                || state.ContentGeneration != request.ContentGeneration.Value
                || !string.Equals(projection.PhaseId, request.PhaseId, StringComparison.Ordinal)
                || projection.Revision != request.ExpectedRevision.Value)
            {
                return Results.Json(new { ok = false, code = "STALE_CONTEXT", message = "对局状态已变化，请刷新后再确认。" }, statusCode: 409);
            }

            // The async projection can race with the PC revoking this administrator.
            if (!state.IsAdmin(TabletSessions.KeyFor(context)))
                return Results.Json(new { ok = false, code = "NOT_ADMIN", message = "仅管理员可操作。" }, statusCode: 403);
            var control = projection.Controls.FirstOrDefault(c => c.Kind == request.Kind);
            var available = request.OverrideCheckpointGate
                ? request.Kind == TabletUiControlKind.Advance && projection.CanOverrideCheckpointGate
                    && projection.RemainingCheckpoints > 0
                : control?.Enabled == true;
            if (control is null || !control.Visible || !available)
            {
                return Results.Json(new { ok = false, code = "ACTION_UNAVAILABLE", message = "当前环节不允许该操作。" }, statusCode: 409);
            }

            var actionContext = new TabletActionContext(
                request.SessionId,
                request.ContentGeneration.Value,
                request.PhaseId,
                request.ExpectedRevision.Value,
                request.OperationId,
                ExpectedIntent: request.Kind,
                MaterialIds: request.MaterialIds,
                OverrideCheckpointGate: request.OverrideCheckpointGate);
            var result = await flow.ExecuteAsync(request.Kind, actionContext, role.DisplayName, cancellationToken);
            if (result.Ok)
            {
                events.PublishEvent("state");
                if (request.Kind == TabletUiControlKind.Start)
                {
                    imagePipeline.EnqueuePrewarm(
                        state.Content,
                        state.ContentGeneration,
                        null,
                        includeAllAvailableWhenFilterEmpty: true);
                }
            }
            return Results.Json(new { ok = result.Ok, code = result.Code, message = result.Message }, statusCode: result.HttpStatus);
        });

    }

    private sealed record FlowActionRequest(
        TabletUiControlKind Kind,
        string? OperationId,
        string? SessionId,
        int? ContentGeneration,
        string? PhaseId,
        int? ExpectedRevision,
        IReadOnlyList<string>? MaterialIds = null,
        bool OverrideCheckpointGate = false);

    /// <summary>
    /// 把上传时留下的 <c>recordingId</c> 换成消息顶部的音频块引用。
    ///
    /// 只认「这台设备、这个角色、这一局」存下的那一段：拿别人的编号来冒充，或者拿上一局的编号，
    /// 一律当作没带原声，消息照常发出去。
    /// </summary>
    private static PlayerAudioClip? ResolvePlayerAudio(
        string deviceKey,
        TabletSpikeState state,
        TabletTaskIdentity identity,
        TabletRecordingCache recordings,
        string? recordingId)
    {
        if (string.IsNullOrEmpty(recordingId) || identity.RoleId is null) return null;
        if (!recordings.TryFind(identity.Generation, identity.SessionId, recordingId, out var recording)) return null;
        if (!string.Equals(recording.RoleId, identity.RoleId, StringComparison.Ordinal) ||
            !string.Equals(recording.DeviceKey, deviceKey, StringComparison.Ordinal)) return null;
        var roleName = state.Roles.FirstOrDefault(r => string.Equals(r.RoleId, recording.RoleId, StringComparison.Ordinal))?.DisplayName
            ?? "玩家";
        return new PlayerAudioClip(
            recording.RecordingId,
            $"/tablet/audio/recording/{Uri.EscapeDataString(recording.RecordingId)}",
            recording.DurationSeconds,
            $"{roleName} 的原声") { AsrEnd = recording.TakeAsr() };
    }

    private sealed record HintRequest(string? SessionId, int? Generation, string? RoleId, string? Topic = null);    private sealed record SpeechStartedRequest(string? SessionId, int? Generation, string? RoleId, string? RecordingId = null, long? RecordingSeq = null);
    private sealed record RecordingEndedRequest(string? RecordingId, long? RecordingSeq = null);
}
