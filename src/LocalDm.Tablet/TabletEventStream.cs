using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Serialization;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;

namespace LocalDm.Tablet;

public sealed class TabletEventStream(
    ITabletUiSource ui,
    IPublicFeedSource source,
    TabletSpeechService speech,
    TabletSpikeState state,
    IHostApplicationLifetime? lifetime = null,
    TimeSpan? fallbackPollInterval = null,
    ISecretSubmissionStore? secretSubmissions = null) : BackgroundService
{
    private const int MaxEphemeralFramesPerSubscriber = 128;
    private readonly IPublicFeedSource _source = source;
    private readonly ISecretSubmissionStore? _secretSubmissions = secretSubmissions ?? source as ISecretSubmissionStore;
    private readonly TimeSpan _fallbackPollInterval = fallbackPollInterval ?? TimeSpan.FromMilliseconds(500);
    private readonly object _gate = new();
    private readonly Queue<(long Id, string Type, string? Data, string? TargetDeviceKey, TabletTaskIdentity? TargetIdentity)> _history = new();
    private readonly List<EphemeralStreamSubscriber> _ephemeralSubscribers = [];
    private readonly CancellationTokenSource _shutdownCts = new();
    private CancellationTokenRegistration _stoppingRegistration;
    private int _disposed;
    private long _version;
    private int _activeSubscribers;
    private TaskCompletionSource _changed = NewSignal();
    private TaskCompletionSource _subscribersActive = NewSignal();
    private TaskCompletionSource _pollReset = NewSignal();
    private static TaskCompletionSource NewSignal() => new(TaskCreationOptions.RunContinuationsAsynchronously);
    private void OnSessionChanged() => Publish("state");
    private void OnSecretSubmissionsChanged(SecretSubmissionsChanged _) => Publish("state");

    public override Task StartAsync(CancellationToken cancellationToken)
    {
        state.Changed += OnSessionChanged;
        if (_secretSubmissions is not null)
        {
            _secretSubmissions.SecretSubmissionsChanged += OnSecretSubmissionsChanged;
        }
        if (lifetime is not null)
        {
            _stoppingRegistration = lifetime.ApplicationStopping.Register(SignalShutdown);
        }
        return base.StartAsync(cancellationToken);
    }

    public override async Task StopAsync(CancellationToken cancellationToken)
    {
        state.Changed -= OnSessionChanged;
        if (_secretSubmissions is not null)
        {
            _secretSubmissions.SecretSubmissionsChanged -= OnSecretSubmissionsChanged;
        }
        _stoppingRegistration.Dispose();
        SignalShutdown();
        await base.StopAsync(cancellationToken);
    }

    private void SignalShutdown()
    {
        try
        {
            _shutdownCts.Cancel();
        }
        catch (ObjectDisposedException)
        {
        }

        lock (_gate)
        {
            _changed.TrySetResult();
            _subscribersActive.TrySetResult();
            _pollReset.TrySetResult();
        }
    }

    public override void Dispose()
    {
        if (Interlocked.Exchange(ref _disposed, 1) != 0)
        {
            return;
        }

        state.Changed -= OnSessionChanged;
        if (_secretSubmissions is not null)
        {
            _secretSubmissions.SecretSubmissionsChanged -= OnSecretSubmissionsChanged;
        }
        _stoppingRegistration.Dispose();
        SignalShutdown();
        _shutdownCts.Dispose();
        base.Dispose();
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
            if (type is "state" or "public_message")
            {
                var oldReset = _pollReset;
                _pollReset = NewSignal();
                oldReset.TrySetResult();
            }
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
        var frame = $"event: public_stream\ndata: {data}\n\n";
        lock (_gate)
        {
            foreach (var subscriber in _ephemeralSubscribers)
            {
                subscriber.Enqueue(frame);
            }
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

    public void PublishSharedBoardEvent(SharedBoardEventRecord evt)
    {
        ArgumentNullException.ThrowIfNull(evt);
        object? payload = null;
        try
        {
            payload = JsonSerializer.Deserialize<JsonElement>(evt.PayloadJson);
        }
        catch
        {
            // fallback to raw string if payload is not valid JSON
            payload = evt.PayloadJson;
        }
        var data = JsonSerializer.Serialize(new
        {
            type = "shared_board_event",
            sessionId = evt.SessionId,
            generation = evt.Generation,
            @event = new
            {
                seq = evt.Seq,
                eventId = evt.EventId,
                clientOpId = evt.ClientOpId,
                kind = evt.Kind,
                authorRoleId = evt.AuthorRoleId,
                payload,
                createdAt = evt.CreatedAt.ToString("O", System.Globalization.CultureInfo.InvariantCulture),
            },
        }, ChatMessageBlockJson.Options);
        Publish("shared_board_event", data);
    }

    public void PublishSharedBoardPresence(
        string sessionId,
        int generation,
        IReadOnlyList<SharedBoardPresenceEntry> viewers)
    {
        if (string.IsNullOrWhiteSpace(sessionId))
        {
            return;
        }
        var data = JsonSerializer.Serialize(new
        {
            type = "shared_board_presence",
            sessionId,
            generation,
            viewers = viewers.Select(v => new { roleId = v.RoleId, writing = v.Writing }).ToArray(),
        }, ChatMessageBlockJson.Options);
        Publish("shared_board_presence", data);
    }

    public void PublishWhisperStream(string deviceKey, TabletTaskIdentity identity, string requestId, string text, bool done)
    {
        if (string.IsNullOrEmpty(deviceKey) || string.IsNullOrEmpty(requestId))
        {
            return;
        }

        if (!(done && string.IsNullOrEmpty(text)) && !state.IsTaskIdentityCurrent(identity, deviceKey))
        {
            return;
        }

        var data = JsonSerializer.Serialize(new
        {
            sessionId = identity.SessionId,
            generation = identity.Generation,
            roleId = identity.RoleId,
            requestId,
            text,
            done,
        }, ChatMessageBlockJson.Options);
        var frame = $"event: whisper_stream\ndata: {data}\n\n";
        lock (_gate)
        {
            foreach (var subscriber in _ephemeralSubscribers)
            {
                if (string.Equals(subscriber.DeviceKey, deviceKey, StringComparison.Ordinal))
                {
                    subscriber.Enqueue(frame);
                }
            }
        }
    }

    private sealed class EphemeralStreamSubscriber(string deviceKey)
    {
        public string DeviceKey { get; } = deviceKey;
        public ConcurrentQueue<string> Frames { get; } = new();
        private TaskCompletionSource _signal = NewSignal();

        public Task WaitSignal
        {
            get
            {
                lock (Frames)
                {
                    return _signal.Task;
                }
            }
        }

        public void Enqueue(string frame)
        {
            lock (Frames)
            {
                Frames.Enqueue(frame);
                while (Frames.Count > MaxEphemeralFramesPerSubscriber)
                {
                    Frames.TryDequeue(out _);
                }
                var old = _signal;
                _signal = NewSignal();
                old.TrySetResult();
            }
        }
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
        _ = _source;
        using var loopCts = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken, _shutdownCts.Token);
        var loopToken = loopCts.Token;
        string? last = null;
        string? session = null;
        long sequence = 0;
        var generation = state.ContentGeneration;
        while (!loopToken.IsCancellationRequested)
        {
            Task waitActive;
            Task resetSignal;
            lock (_gate)
            {
                waitActive = _activeSubscribers > 0 ? Task.CompletedTask : _subscribersActive.Task;
                resetSignal = _pollReset.Task;
            }

            if (!waitActive.IsCompleted)
            {
                try
                {
                    await waitActive.WaitAsync(loopToken);
                }
                catch (OperationCanceledException) when (loopToken.IsCancellationRequested)
                {
                    break;
                }

                // A subscriber just connected; loop back to pick up a fresh resetSignal and wait one fallback interval
                // (or capture immediately on the next cycle if no push event arrives).
                continue;
            }

            try
            {
                using var delayCts = CancellationTokenSource.CreateLinkedTokenSource(loopToken);
                var delayTask = Task.Delay(_fallbackPollInterval, delayCts.Token);
                var completed = await Task.WhenAny(delayTask, resetSignal);
                if (completed == resetSignal)
                {
                    delayCts.Cancel();
                    continue;
                }

                await delayTask;
            }
            catch (OperationCanceledException) when (loopToken.IsCancellationRequested)
            {
                break;
            }

            lock (_gate)
            {
                if (_activeSubscribers <= 0)
                {
                    continue;
                }
            }

            try
            {
                if (generation != state.ContentGeneration) { generation = state.ContentGeneration; sequence = 0; }
                var projection = await ui.ReadAsync(sequence, speech.HostBusy, speech.HostSpeaking, loopToken);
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
                var asking = string.Join(',', speech.Asking);
                var speedKey = speech.SpeechSpeed.ToString("R", System.Globalization.CultureInfo.InvariantCulture);
                if (projection is null)
                {
                    current = $"{state.ContentGeneration}:{state.StateVersion}:{speech.HostBusy}:{speech.HostSpeaking}:{speech.HostPaused}:{speech.MentionOnly}:{asking}:{speedKey}";
                }
                else
                {
                    var cursor = projection.CuePlaybackCursor;
                    var countdownKey = projection.Countdown?.TransitionKey() ?? string.Empty;
                    var submissionDigest = await ReadSecretSubmissionDigestAsync(projection.SessionId, projection.PhaseId, loopToken);
                    var hostActions = projection.HostActions;
                    current = string.Join('|',
                        state.ContentGeneration,
                        state.StateVersion,
                        sequence,
                        speech.HostBusy,
                        speech.HostSpeaking,
                        speech.HostPaused,
                        speech.MentionOnly,
                        asking,
                        speedKey,
                        projection.SessionId,
                        projection.Revision,
                        projection.State,
                        projection.PhaseId,
                        cursor?.PhaseId ?? string.Empty,
                        cursor?.CurrentIndex ?? -1,
                        cursor?.PlayheadStatus ?? CuePlayheadStatus.Standby,
                        countdownKey,
                        hostActions?.Opening ?? false,
                        hostActions?.AskStatus ?? false,
                        hostActions?.AskRules ?? false,
                        hostActions?.Replay ?? false,
                        hostActions?.ConfirmCorrection ?? false,
                        hostActions?.DismissCorrection ?? false,
                        hostActions?.CorrectionId ?? string.Empty,
                        submissionDigest);
                }
                if (current != last) { last = current; Publish("state"); }
            }
            catch (OperationCanceledException) when (loopToken.IsCancellationRequested) { break; }
            catch (Exception) { /* 下一次采样重试。 */ }
        }
    }

    private async Task<string> ReadSecretSubmissionDigestAsync(string? sessionId, string? phaseId, CancellationToken cancellationToken)
    {
        if (_secretSubmissions is null || string.IsNullOrWhiteSpace(sessionId) || string.IsNullOrWhiteSpace(phaseId))
        {
            return string.Empty;
        }

        var records = await _secretSubmissions.ReadSecretSubmissionsAsync(sessionId, phaseId, cancellationToken);
        if (records.Count == 0)
        {
            return string.Empty;
        }

        return string.Join(',', records
            .GroupBy(record => record.SubmissionId, StringComparer.Ordinal)
            .OrderBy(group => group.Key, StringComparer.Ordinal)
            .Select(group => $"{group.Key}:{group.Count()}:{group.Count(r => r.Revealed)}"));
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
        var needsResync = false;
        var ephemeralSub = new EphemeralStreamSubscriber(deviceKey);
        lock (_gate)
        {
            if (!hasLast)
            {
                cursor = _version;
            }
            else if (cursor > _version || (_history.Count > 0 && cursor < _history.Peek().Id - 1))
            {
                // 服务重启或历史已被淘汰时不再重放整段历史，直接推进游标并下发单条 state 重同步事件。
                cursor = _version;
                needsResync = true;
            }
            _ephemeralSubscribers.Add(ephemeralSub);
            if (++_activeSubscribers == 1)
            {
                _subscribersActive.TrySetResult();
            }
        }
        using var streamCts = CancellationTokenSource.CreateLinkedTokenSource(context.RequestAborted, _shutdownCts.Token);
        var streamToken = streamCts.Token;
        Task? heartbeat = null;
        CancellationTokenSource? heartbeatCts = null;
        var cancelledTask = Task.Delay(Timeout.Infinite, streamToken);
        try
        {
            // RN aborts a pending connection after 6s. Flush an SSE comment immediately,
            // even at an idle table where the first heartbeat is 15s away.
            await context.Response.WriteAsync(": connected\n\n", streamToken);
            if (needsResync)
            {
                var resyncData = JsonSerializer.Serialize(new { type = "state", version = cursor, resyncRequired = true });
                await context.Response.WriteAsync($"id: {cursor}\nevent: state\ndata: {resyncData}\n\n", streamToken);
            }
            await context.Response.Body.FlushAsync(streamToken);
            while (!streamToken.IsCancellationRequested)
            {
                (long Id, string Type, string? Data, string? TargetDeviceKey, TabletTaskIdentity? TargetIdentity)[] events;
                Task signal;
                var ephemeralSignal = ephemeralSub.WaitSignal;
                lock (_gate)
                {
                    events = cursor >= _version ? [] : _history.Where(e => e.Id > cursor).ToArray();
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
                var wroteEphemeral = false;
                while (ephemeralSub.Frames.TryDequeue(out var frame))
                {
                    await context.Response.WriteAsync(frame, streamToken);
                    wroteEphemeral = true;
                }
                if (events.Length > 0 || wroteEphemeral) await context.Response.Body.FlushAsync(streamToken);
                if (wroteEphemeral) continue;
                if (heartbeat is null)
                {
                    heartbeatCts = CancellationTokenSource.CreateLinkedTokenSource(streamToken);
                    heartbeat = Task.Delay(TimeSpan.FromSeconds(15), heartbeatCts.Token);
                }
                var completed = await Task.WhenAny(signal, ephemeralSignal, heartbeat, cancelledTask);
                if (completed == cancelledTask || streamToken.IsCancellationRequested)
                {
                    break;
                }
                if (completed == heartbeat)
                {
                    // An outbound write can succeed on a dead socket. Only inbound requests
                    // (including the tablet's periodic catalog poll) establish presence.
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
            lock (_gate)
            {
                _ephemeralSubscribers.Remove(ephemeralSub);
                if (--_activeSubscribers == 0)
                {
                    _subscribersActive = NewSignal();
                    var oldReset = _pollReset;
                    _pollReset = NewSignal();
                    oldReset.TrySetResult();
                }
            }
            heartbeatCts?.Cancel();
            heartbeatCts?.Dispose();
        }
    }
}
