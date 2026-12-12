using System.Text.Json;
using System.Text.Json.Serialization;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.Tablet;

public sealed class TabletEventStream(
    ITabletUiSource ui,
    IPublicFeedSource source,
    TabletSpeechService speech,
    TabletSpikeState state,
    TabletFloorQueue floor,
    IHostApplicationLifetime? lifetime = null) : BackgroundService
{
    private readonly object _gate = new();
    private readonly Queue<(long Id, string Type, string? Data, string? TargetDeviceKey, TabletTaskIdentity? TargetIdentity)> _history = new();
    private readonly CancellationTokenSource _shutdownCts = new();
    private CancellationTokenRegistration _stoppingRegistration;
    private long _version;
    private TaskCompletionSource _changed = NewSignal();
    private static TaskCompletionSource NewSignal() => new(TaskCreationOptions.RunContinuationsAsynchronously);
    private void OnSessionChanged() => Publish("state");
    private void OnFloorChanged() => Publish("floor");

    public override Task StartAsync(CancellationToken cancellationToken)
    {
        state.Changed += OnSessionChanged;
        floor.Changed += OnFloorChanged;
        if (lifetime is not null)
        {
            _stoppingRegistration = lifetime.ApplicationStopping.Register(SignalShutdown);
        }
        return base.StartAsync(cancellationToken);
    }

    public override async Task StopAsync(CancellationToken cancellationToken)
    {
        state.Changed -= OnSessionChanged;
        floor.Changed -= OnFloorChanged;
        _stoppingRegistration.Dispose();
        SignalShutdown();
        await base.StopAsync(cancellationToken);
    }

    private void SignalShutdown()
    {
        _shutdownCts.Cancel();
        lock (_gate)
        {
            _changed.TrySetResult();
        }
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

    public void PublishPublicMessage(PublicMessage message, int? generation = null)
    {
        ArgumentNullException.ThrowIfNull(message);
        var wire = new WirePublicSseMessage(
            message.Sequence,
            message.MessageId,
            message.Author.ToString(),
            message.Kind.ToString(),
            message.Text,
            message.CreatedAt.ToString("O", System.Globalization.CultureInfo.InvariantCulture),
            message.Blocks);
        var data = JsonSerializer.Serialize(new
        {
            type = "public_message",
            sessionId = message.SessionId,
            generation = generation ?? state.ContentGeneration,
            message = wire,
        }, ChatMessageBlockJson.Options);
        Publish("public_message", data);
    }

    public void PublishPublicStream(string sessionId, string messageId, string text, bool done = false, int? generation = null)
    {
        if (string.IsNullOrEmpty(sessionId) || string.IsNullOrEmpty(messageId))
        {
            return;
        }
        var data = JsonSerializer.Serialize(new
        {
            type = "public_stream",
            sessionId,
            generation = generation ?? state.ContentGeneration,
            messageId,
            text,
            done,
        }, ChatMessageBlockJson.Options);
        Publish("public_stream", data);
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

    private sealed record WirePublicSseMessage(
        long Sequence,
        string MessageId,
        string Author,
        string Kind,
        string Text,
        string CreatedAt,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        IReadOnlyList<ChatMessageBlock>? Blocks = null);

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
        using var streamCts = CancellationTokenSource.CreateLinkedTokenSource(context.RequestAborted, _shutdownCts.Token);
        var streamToken = streamCts.Token;
        // RN aborts a pending connection after 6s. Flush an SSE comment immediately,
        // even at an idle table where the first heartbeat is 15s away.
        await context.Response.WriteAsync(": connected\n\n", streamToken);
        await context.Response.Body.FlushAsync(streamToken);
        Task? heartbeat = null;
        CancellationTokenSource? heartbeatCts = null;
        var cancelledTask = Task.Delay(Timeout.Infinite, streamToken);
        try
        {
            while (!streamToken.IsCancellationRequested)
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
                    await context.Response.WriteAsync($"id: {item.Id}\nevent: {item.Type}\ndata: {data}\n\n", streamToken);
                }
                if (events.Length > 0) await context.Response.Body.FlushAsync(streamToken);
                if (heartbeat is null)
                {
                    heartbeatCts = CancellationTokenSource.CreateLinkedTokenSource(streamToken);
                    heartbeat = Task.Delay(TimeSpan.FromSeconds(15), heartbeatCts.Token);
                }
                var completed = await Task.WhenAny(signal, heartbeat, cancelledTask);
                if (completed == cancelledTask || streamToken.IsCancellationRequested)
                {
                    break;
                }
                if (completed == heartbeat)
                {
                    state.TouchDevice(deviceKey);
                    await context.Response.WriteAsync(": heartbeat\n\n", streamToken);
                    await context.Response.Body.FlushAsync(streamToken);
                    heartbeatCts?.Dispose();
                    heartbeat = null;
                    heartbeatCts = null;
                }
            }
        }
        catch (OperationCanceledException) when (streamToken.IsCancellationRequested)
        {
        }
        finally
        {
            heartbeatCts?.Cancel();
            heartbeatCts?.Dispose();
        }
    }
}
