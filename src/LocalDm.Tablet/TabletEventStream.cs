using System.Text.Json;
using System.Text.Json.Serialization;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.Tablet;

public sealed class TabletEventStream(ITabletUiSource ui, IPublicFeedSource source, TabletSpeechService speech, TabletSpikeState state, TabletFloorQueue floor) : BackgroundService
{
    private readonly object _gate = new();
    private readonly Queue<(long Id, string Type, string? Data, string? TargetDeviceKey, TabletTaskIdentity? TargetIdentity)> _history = new();
    private long _version;
    private TaskCompletionSource _changed = NewSignal();
    private static TaskCompletionSource NewSignal() => new(TaskCreationOptions.RunContinuationsAsynchronously);
    private void OnSessionChanged() => Publish("state");
    private void OnFloorChanged() => Publish("floor");

    public override Task StartAsync(CancellationToken cancellationToken)
    {
        state.Changed += OnSessionChanged;
        floor.Changed += OnFloorChanged;
        return base.StartAsync(cancellationToken);
    }

    public override async Task StopAsync(CancellationToken cancellationToken)
    {
        state.Changed -= OnSessionChanged;
        floor.Changed -= OnFloorChanged;
        await base.StopAsync(cancellationToken);
    }

    public void PublishEvent(string type, string? data = null) => Publish(type, data);

    private void Publish(string type, string? data = null, string? targetDeviceKey = null, TabletTaskIdentity? targetIdentity = null)
    {
        lock (_gate)
        {
            _history.Enqueue((++_version, type, data, targetDeviceKey, targetIdentity));
            while (_history.Count > 256) _history.Dequeue();
            var old = _changed;
            _changed = NewSignal();
            old.TrySetResult();
        }
    }

    public void PublishWhisper(string deviceKey, TabletTaskIdentity identity, PrivateMessage message)
    {
        var data = JsonSerializer.Serialize(new
        {
            type = "whisper",
            message = new WireWhisperSseMessage(
                message.Sequence,
                message.Role == PrivateMessageRole.User ? "user" : "assistant",
                message.Content,
                message.CreatedAt.ToString("O", System.Globalization.CultureInfo.InvariantCulture),
                message.Blocks),
        }, ChatMessageBlockJson.Options);
        Publish("whisper", data, deviceKey, identity);
    }

    private sealed record WireWhisperSseMessage(
        long Sequence,
        string Role,
        string Text,
        string CreatedAt,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        IReadOnlyList<ChatMessageBlock>? Blocks = null);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        string? last = null;
        string? session = null;
        long sequence = 0;
        var generation = state.ContentGeneration;
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                if (generation != state.ContentGeneration) { generation = state.ContentGeneration; sequence = 0; }
                var projection = await ui.ReadAsync(sequence, speech.HostBusy, speech.HostSpeaking, stoppingToken);
                if (projection?.SessionId != session)
                {
                    session = projection?.SessionId;
                    sequence = 0;
                }
                else if (projection is not null && projection.NextSequence > sequence)
                {
                    sequence = projection.NextSequence;
                }
                string current;
                if (projection is null)
                {
                    var feed = await source.ReadAsync(long.MaxValue, stoppingToken);
                    current = $"{state.ContentGeneration}:{state.StateVersion}:{speech.HostBusy}:{speech.HostSpeaking}:{feed.SessionId}:{feed.PhaseId}:{feed.NextSequence}";
                }
                else
                {
                    var cursor = projection.CuePlaybackCursor;
                    current = string.Join('|',
                        state.ContentGeneration,
                        state.StateVersion,
                        sequence,
                        speech.HostBusy,
                        speech.HostSpeaking,
                        projection.SessionId,
                        projection.Revision,
                        projection.State,
                        projection.PhaseId,
                        projection.BackfillableMaterialIds.Count,
                        projection.HostAutonomyMode,
                        cursor?.PhaseId ?? string.Empty,
                        cursor?.CurrentIndex ?? -1,
                        cursor?.PlayheadStatus ?? CuePlayheadStatus.Standby,
                        projection.VoteSummary?.TotalVotes ?? -1,
                        projection.HostActions?.ConfirmCorrection ?? false,
                        projection.HostActions?.CorrectionId ?? string.Empty);
                }
                if (current != last) { last = current; Publish("state"); }
                floor.RemoveUnclaimed(state.ContentGeneration, state.ClaimedRoles);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
            catch (Exception) { /* 下一次采样重试。 */ }
            try
            {
                await Task.Delay(250, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
        }
    }

    public async Task StreamAsync(HttpContext context)
    {
        var deviceKey = TabletSessions.KeyFor(context);
        if (deviceKey is null)
        {
            context.Response.StatusCode = StatusCodes.Status401Unauthorized;
            return;
        }
        state.TouchDevice(deviceKey);
        context.Response.ContentType = "text/event-stream";
        context.Response.Headers.CacheControl = "no-cache";
        context.Response.Headers["X-Accel-Buffering"] = "no";
        var hasLast = long.TryParse(context.Request.Headers["Last-Event-ID"], out var cursor);
        lock (_gate)
        {
            if (!hasLast)
            {
                cursor = _version;
            }
            else if (cursor > _version || (_history.Count > 0 && cursor < _history.Peek().Id - 1))
            {
                // 服务重启或历史已被淘汰时重新发送当前可用事件，客户端据此刷新全量状态。
                cursor = 0;
            }
        }
        await context.Response.StartAsync(context.RequestAborted);
        Task? heartbeat = null;
        CancellationTokenSource? heartbeatCts = null;
        try
        {
            while (!context.RequestAborted.IsCancellationRequested)
            {
                (long Id, string Type, string? Data, string? TargetDeviceKey, TabletTaskIdentity? TargetIdentity)[] events;
                Task signal;
                lock (_gate)
                {
                    events = _history.Where(e => e.Id > cursor).ToArray();
                    signal = _changed.Task;
                }
                foreach (var item in events)
                {
                    cursor = item.Id;
                    if (item.TargetDeviceKey is not null
                        && (!string.Equals(item.TargetDeviceKey, deviceKey, StringComparison.Ordinal)
                            || item.TargetIdentity is not { } targetIdentity
                            || !state.IsTaskIdentityCurrent(targetIdentity, deviceKey)))
                    {
                        continue;
                    }

                    var data = item.Data ?? JsonSerializer.Serialize(new { type = item.Type, version = item.Id });
                    await context.Response.WriteAsync($"id: {item.Id}\nevent: {item.Type}\ndata: {data}\n\n", context.RequestAborted);
                }
                if (events.Length > 0) await context.Response.Body.FlushAsync(context.RequestAborted);
                if (heartbeat is null)
                {
                    heartbeatCts = CancellationTokenSource.CreateLinkedTokenSource(context.RequestAborted);
                    heartbeat = Task.Delay(TimeSpan.FromSeconds(15), heartbeatCts.Token);
                }
                if (await Task.WhenAny(signal, heartbeat) == heartbeat)
                {
                    state.TouchDevice(deviceKey);
                    await context.Response.WriteAsync(": heartbeat\n\n", context.RequestAborted);
                    await context.Response.Body.FlushAsync(context.RequestAborted);
                    heartbeatCts?.Dispose();
                    heartbeat = null;
                    heartbeatCts = null;
                }
            }
        }
        finally
        {
            heartbeatCts?.Cancel();
            heartbeatCts?.Dispose();
        }
    }
}
