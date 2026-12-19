using System.IO;
using System.Text;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;
using Microsoft.AspNetCore.Http;

namespace LocalDm.Tests;

[Collection("TimingSensitive")]
public sealed class TabletEventStreamTests
{
    [Fact]
    public async Task Zero_subscribers_causes_zero_background_polling_and_disconnect_returns_to_idle()
    {
        var ct = TestContext.Current.CancellationToken;
        var ui = new CountingUiSource();
        var feed = new EmptyPublicFeedSource();
        var state = new TabletSpikeState(NewContent());
        var speech = new TabletSpeechService(state, new NoopTabletSpeech(), TimeProvider.System, feed);
        using var stream = new TabletEventStream(
            ui,
            feed,
            speech,
            state,
            fallbackPollInterval: TimeSpan.FromMilliseconds(40));

        await stream.StartAsync(ct);
        try
        {
            await Task.Delay(150, ct);
            Assert.Equal(0, ui.ReadCount);

            using var subCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            using var body = new MemoryStream();
            var httpContext = new DefaultHttpContext { RequestAborted = subCts.Token };
            httpContext.Items[TabletSessions.CookieName] = "dev-1";
            httpContext.Response.Body = body;
            var streamTask = stream.StreamAsync(httpContext);

            await Task.Delay(120, ct);
            Assert.True(ui.ReadCount >= 1);

            subCts.Cancel();
            try { await streamTask; } catch (OperationCanceledException) { }

            var countAfterDisconnect = ui.ReadCount;
            await Task.Delay(150, ct);
            Assert.Equal(countAfterDisconnect, ui.ReadCount);
        }
        finally
        {
            await stream.StopAsync(CancellationToken.None);
        }
    }

    [Fact]
    public async Task Fallback_poll_detects_state_change_while_subscriber_is_connected()
    {
        var ct = TestContext.Current.CancellationToken;
        var ui = new CountingUiSource();
        var feed = new EmptyPublicFeedSource();
        var state = new TabletSpikeState(NewContent());
        var speech = new TabletSpeechService(state, new NoopTabletSpeech(), TimeProvider.System, feed);
        using var stream = new TabletEventStream(
            ui,
            feed,
            speech,
            state,
            fallbackPollInterval: TimeSpan.FromMilliseconds(40));

        await stream.StartAsync(ct);
        try
        {
            using var subCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            using var body = new MemoryStream();
            var httpContext = new DefaultHttpContext { RequestAborted = subCts.Token };
            httpContext.Items[TabletSessions.CookieName] = "dev-1";
            httpContext.Response.Body = body;
            var streamTask = stream.StreamAsync(httpContext);

            await Task.Delay(80, ct);
            ui.Snapshot = ui.Snapshot with { PhaseTitle = "第二幕", Revision = 2 };
            await Task.Delay(120, ct);

            subCts.Cancel();
            try { await streamTask; } catch (OperationCanceledException) { }

            var sseOutput = Encoding.UTF8.GetString(body.ToArray());
            Assert.Contains("event: state", sseOutput, StringComparison.Ordinal);
        }
        finally
        {
            await stream.StopAsync(CancellationToken.None);
        }
    }

    [Fact]
    public async Task Five_hundred_public_stream_chunks_do_not_evict_earlier_whisper_or_public_message_from_history()
    {
        var ct = TestContext.Current.CancellationToken;
        var ui = new CountingUiSource();
        var feed = new EmptyPublicFeedSource();
        var content = new SpikeTabletContent(new TabletSpikeData
        {
            Roles = [new TabletRole("role-a", "角色甲")],
            Cards = [],
            AssetRoot = Path.GetTempPath(),
            StoryTitle = "测试",
            RoleBooks = new Dictionary<string, RoleBookText>
            {
                ["role-a"] = new() { RoleId = "role-a", Chapters = [] },
            },
        });
        var state = new TabletSpikeState(content);
        Assert.True(state.TryClaim("dev-1", "role-a"));
        var identity = state.CaptureTaskIdentity("s-test", "dev-1");
        var speech = new TabletSpeechService(state, new NoopTabletSpeech(), TimeProvider.System, feed);
        using var stream = new TabletEventStream(
            ui,
            feed,
            speech,
            state,
            fallbackPollInterval: TimeSpan.FromMinutes(5));

        // Publish durable public_message and whisper events before a 500-chunk public_stream burst.
        stream.PublishPublicMessage(new PublicMessage
        {
            SessionId = "s-test",
            Sequence = 1,
            MessageId = "msg-durable-1",
            Author = PublicMessageAuthor.Host,
            Kind = PublicMessageKind.HostReply,
            Text = "持久公屏消息",
            CreatedAt = DateTimeOffset.UtcNow,
        });
        stream.PublishWhisper(
            "dev-1",
            identity,
            new LocalDm.Core.Domain.PrivateMessage
            {
                Sequence = 2,
                Role = LocalDm.Core.Domain.PrivateMessageRole.Assistant,
                Content = "持久私聊回复",
                CreatedAt = DateTimeOffset.UtcNow,
            });

        for (var i = 0; i < 500; i++)
        {
            stream.PublishPublicStream("s-test", "msg-stream-1", $"chunk-{i}", done: i == 499);
        }

        // Reconnect with Last-Event-ID: 0 — durable events 1 and 2 must still be in _history and replayed.
        using var subCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        using var body = new MemoryStream();
        var httpContext = new DefaultHttpContext { RequestAborted = subCts.Token };
        httpContext.Items[TabletSessions.CookieName] = "dev-1";
        httpContext.Request.Headers["Last-Event-ID"] = "0";
        httpContext.Response.Body = body;

        var streamTask = stream.StreamAsync(httpContext);
        await Task.Delay(80, ct);
        subCts.Cancel();
        try { await streamTask; } catch (OperationCanceledException) { }

        var sseOutput = Encoding.UTF8.GetString(body.ToArray());
        Assert.Contains("event: public_message", sseOutput, StringComparison.Ordinal);
        Assert.Contains("持久公屏消息", sseOutput, StringComparison.Ordinal);
        Assert.Contains("event: whisper", sseOutput, StringComparison.Ordinal);
        Assert.Contains("持久私聊回复", sseOutput, StringComparison.Ordinal);
        Assert.DoesNotContain("event: public_stream", sseOutput, StringComparison.Ordinal);
        Assert.DoesNotContain("\"resyncRequired\":true", sseOutput, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Evicted_last_event_id_emits_single_state_resync_event_instead_of_replaying_256_frames()
    {
        var ct = TestContext.Current.CancellationToken;
        var ui = new CountingUiSource();
        var feed = new EmptyPublicFeedSource();
        var state = new TabletSpikeState(NewContent());
        var speech = new TabletSpeechService(state, new NoopTabletSpeech(), TimeProvider.System, feed);
        using var stream = new TabletEventStream(
            ui,
            feed,
            speech,
            state,
            fallbackPollInterval: TimeSpan.FromMinutes(5));

        // Publish 300 durable events so _history (cap 256) evicts IDs 1..44.
        for (var i = 1; i <= 300; i++)
        {
            stream.PublishEvent("state");
        }

        using var subCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        using var body = new MemoryStream();
        var httpContext = new DefaultHttpContext { RequestAborted = subCts.Token };
        httpContext.Items[TabletSessions.CookieName] = "dev-1";
        httpContext.Request.Headers["Last-Event-ID"] = "1";
        httpContext.Response.Body = body;

        var streamTask = stream.StreamAsync(httpContext);
        await Task.Delay(80, ct);
        subCts.Cancel();
        try { await streamTask; } catch (OperationCanceledException) { }

        var sseOutput = Encoding.UTF8.GetString(body.ToArray());
        var stateEventCount = sseOutput.Split("event: state", StringSplitOptions.None).Length - 1;
        Assert.Equal(1, stateEventCount);
        Assert.Contains("id: 300\nevent: state\n", sseOutput, StringComparison.Ordinal);
        Assert.Contains("\"resyncRequired\":true", sseOutput, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("Opening")]
    [InlineData("AskStatus")]
    [InlineData("AskRules")]
    [InlineData("Replay")]
    [InlineData("DismissCorrection")]
    [InlineData("SpeechSpeed")]
    public async Task Fallback_poll_detects_host_action_flags_and_speech_speed_changes(string changedField)
    {
        var ct = TestContext.Current.CancellationToken;
        var ui = new CountingUiSource
        {
            Snapshot = new TabletUiProjection
            {
                SessionId = "s-test",
                Title = "测试剧本",
                State = "Playing",
                Revision = 1,
                PhaseId = "p1",
                PhaseTitle = "第一幕",
                PhaseIndex = 0,
                PhaseCount = 2,
                Phases = [],
                Controls = [],
                ControlsNote = "",
                ReleasedMaterialCount = 0,
                Messages = [],
                NextSequence = 0,
                HostBusy = false,
                HostSpeaking = false,
                HostActions = new TabletHostActions(false, false, false, false, false, false, null, null),
            },
        };
        var feed = new EmptyPublicFeedSource();
        var state = new TabletSpikeState(NewContent());
        var speechPort = new MutableTabletSpeech { SpeechSpeed = 1.0f };
        var speech = new TabletSpeechService(state, speechPort, TimeProvider.System, feed);
        using var stream = new TabletEventStream(
            ui,
            feed,
            speech,
            state,
            fallbackPollInterval: TimeSpan.FromMilliseconds(20));

        await stream.StartAsync(ct);
        try
        {
            using var subCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            using var body = new ObservableResponseStream();
            var httpContext = new DefaultHttpContext { RequestAborted = subCts.Token };
            httpContext.Items[TabletSessions.CookieName] = "dev-1";
            httpContext.Response.Body = body;

            var streamTask = stream.StreamAsync(httpContext);
            await body.WaitForStateEventCountAsync(1, ct).WaitAsync(TimeSpan.FromSeconds(5), ct);
            var eventsBeforeMutation = body.StateEventCount;

            var currentActions = ui.Snapshot.HostActions!;
            switch (changedField)
            {
                case "Opening":
                    ui.Snapshot = ui.Snapshot with { HostActions = currentActions with { Opening = true } };
                    break;
                case "AskStatus":
                    ui.Snapshot = ui.Snapshot with { HostActions = currentActions with { AskStatus = true } };
                    break;
                case "AskRules":
                    ui.Snapshot = ui.Snapshot with { HostActions = currentActions with { AskRules = true } };
                    break;
                case "Replay":
                    ui.Snapshot = ui.Snapshot with { HostActions = currentActions with { Replay = true } };
                    break;
                case "DismissCorrection":
                    ui.Snapshot = ui.Snapshot with { HostActions = currentActions with { DismissCorrection = true } };
                    break;
                case "SpeechSpeed":
                    speechPort.SpeechSpeed = 1.25f;
                    break;
                default:
                    throw new ArgumentOutOfRangeException(nameof(changedField), changedField, null);
            }

            try
            {
                await body.WaitForStateEventCountAsync(eventsBeforeMutation + 1, ct).WaitAsync(TimeSpan.FromSeconds(5), ct);
            }
            catch (TimeoutException)
            {
                // Fall through so the assertion reports the actual state event count.
            }

            subCts.Cancel();
            try { await streamTask; } catch (OperationCanceledException) { }

            var sseOutput = body.GetUtf8String();
            var stateEvents = sseOutput.Split("event: state", StringSplitOptions.None).Length - 1;
            Assert.True(stateEvents >= 2, $"Expected fallback poll to emit state event after changing {changedField}, got {stateEvents}.");
        }
        finally
        {
            await stream.StopAsync(CancellationToken.None);
        }
    }

    [Fact]
    public async Task SecretSubmissionsChanged_emits_state_sse_on_submit_and_reveal_without_leaking_values()
    {
        var ct = TestContext.Current.CancellationToken;
        var ui = new CountingUiSource();
        var feed = new EmptyPublicFeedSource();
        var secretStore = new FakeSecretSubmissionStore();
        var state = new TabletSpikeState(NewContent());
        var speech = new TabletSpeechService(state, new NoopTabletSpeech(), TimeProvider.System, feed);
        using var stream = new TabletEventStream(
            ui,
            feed,
            speech,
            state,
            fallbackPollInterval: TimeSpan.FromSeconds(10),
            secretSubmissions: secretStore);

        await stream.StartAsync(ct);
        try
        {
            using var subCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            using var body = new MemoryStream();
            var httpContext = new DefaultHttpContext { RequestAborted = subCts.Token };
            httpContext.Items[TabletSessions.CookieName] = "dev-1";
            httpContext.Response.Body = body;
            var streamTask = stream.StreamAsync(httpContext);

            await Task.Delay(60, ct);
            secretStore.AddAndNotify(new LocalDm.Core.Domain.SecretSubmissionRecord
            {
                SessionId = "s-test",
                PhaseId = "p1",
                SubmissionId = "vote-1",
                RoleId = "role-a",
                Values = ["top-secret-vote-value"],
                SubmittedAt = DateTimeOffset.UtcNow,
            });
            await Task.Delay(60, ct);
            secretStore.RevealAndNotify("vote-1");
            await Task.Delay(60, ct);

            subCts.Cancel();
            try { await streamTask; } catch (OperationCanceledException) { }

            var sseOutput = Encoding.UTF8.GetString(body.ToArray());
            var stateEventCount = sseOutput.Split("event: state", StringSplitOptions.None).Length - 1;
            Assert.True(stateEventCount >= 2, $"Expected at least 2 state SSE events, got {stateEventCount}");
            Assert.DoesNotContain("top-secret-vote-value", sseOutput, StringComparison.Ordinal);
        }
        finally
        {
            await stream.StopAsync(CancellationToken.None);
        }
    }

    [Fact]
    public async Task Fallback_poll_detects_secret_submission_count_and_reveal_changes_when_event_is_missed()
    {
        var ct = TestContext.Current.CancellationToken;
        var ui = new CountingUiSource();
        var feed = new EmptyPublicFeedSource();
        var secretStore = new FakeSecretSubmissionStore();
        var state = new TabletSpikeState(NewContent());
        var speech = new TabletSpeechService(state, new NoopTabletSpeech(), TimeProvider.System, feed);
        using var stream = new TabletEventStream(
            ui,
            feed,
            speech,
            state,
            fallbackPollInterval: TimeSpan.FromMilliseconds(35),
            secretSubmissions: secretStore);

        await stream.StartAsync(ct);
        try
        {
            using var subCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            using var body = new MemoryStream();
            var httpContext = new DefaultHttpContext { RequestAborted = subCts.Token };
            httpContext.Items[TabletSessions.CookieName] = "dev-1";
            httpContext.Response.Body = body;
            var streamTask = stream.StreamAsync(httpContext);

            await Task.Delay(80, ct);
            var countBeforeSubmit = Encoding.UTF8.GetString(body.ToArray()).Split("event: state", StringSplitOptions.None).Length - 1;

            // Mutate store silently (simulating missed event)
            secretStore.AddSilently(new LocalDm.Core.Domain.SecretSubmissionRecord
            {
                SessionId = "s-test",
                PhaseId = "p1",
                SubmissionId = "vote-1",
                RoleId = "role-a",
                Values = ["secret-choice-alpha"],
                SubmittedAt = DateTimeOffset.UtcNow,
            });
            await Task.Delay(110, ct);
            var countAfterSubmit = Encoding.UTF8.GetString(body.ToArray()).Split("event: state", StringSplitOptions.None).Length - 1;
            Assert.True(countAfterSubmit > countBeforeSubmit);

            secretStore.RevealSilently("vote-1");
            await Task.Delay(110, ct);
            var sseOutput = Encoding.UTF8.GetString(body.ToArray());
            var countAfterReveal = sseOutput.Split("event: state", StringSplitOptions.None).Length - 1;
            Assert.True(countAfterReveal > countAfterSubmit);
            Assert.DoesNotContain("secret-choice-alpha", sseOutput, StringComparison.Ordinal);

            subCts.Cancel();
            try { await streamTask; } catch (OperationCanceledException) { }
        }
        finally
        {
            await stream.StopAsync(CancellationToken.None);
        }
    }

    private sealed class FakeSecretSubmissionStore : LocalDm.Core.Ports.ISecretSubmissionStore
    {
        private readonly object _gate = new();
        private readonly List<LocalDm.Core.Domain.SecretSubmissionRecord> _records = [];

        public event Action<LocalDm.Core.Domain.SecretSubmissionsChanged>? SecretSubmissionsChanged;

        public void AddSilently(LocalDm.Core.Domain.SecretSubmissionRecord record)
        {
            lock (_gate) _records.Add(record);
        }

        public void AddAndNotify(LocalDm.Core.Domain.SecretSubmissionRecord record)
        {
            AddSilently(record);
            SecretSubmissionsChanged?.Invoke(new LocalDm.Core.Domain.SecretSubmissionsChanged(record.SessionId, record.PhaseId));
        }

        public void RevealSilently(string submissionId)
        {
            lock (_gate)
            {
                for (var i = 0; i < _records.Count; i++)
                {
                    if (_records[i].SubmissionId == submissionId)
                    {
                        _records[i] = _records[i] with { Revealed = true };
                    }
                }
            }
        }

        public void RevealAndNotify(string submissionId)
        {
            RevealSilently(submissionId);
            SecretSubmissionsChanged?.Invoke(new LocalDm.Core.Domain.SecretSubmissionsChanged("s-test", "p1"));
        }

        public Task<IReadOnlyList<LocalDm.Core.Domain.SecretSubmissionRecord>> ReadSecretSubmissionsAsync(
            string sessionId, string phaseId, CancellationToken cancellationToken)
        {
            lock (_gate)
            {
                IReadOnlyList<LocalDm.Core.Domain.SecretSubmissionRecord> snapshot = _records
                    .Where(r => r.SessionId == sessionId && r.PhaseId == phaseId)
                    .ToArray();
                return Task.FromResult(snapshot);
            }
        }

        public Task<bool> TryUpsertSecretSubmissionAsync(
            LocalDm.Core.Domain.SecretSubmissionRecord submission,
            int expectedRevision,
            Func<bool> isCurrent,
            LocalDm.Core.Ports.ConditionalSecretSubmissionCommit commitIfCurrent,
            CancellationToken cancellationToken) => Task.FromResult(false);

        public Task<bool> TryRevealSecretSubmissionsAsync(
            string sessionId,
            string phaseId,
            string submissionId,
            int expectedRevision,
            Func<bool> isCurrent,
            LocalDm.Core.Ports.ConditionalSecretSubmissionCommit commitIfCurrent,
            CancellationToken cancellationToken) => Task.FromResult(false);
    }


    private static SpikeTabletContent NewContent() => new(new TabletSpikeData
    {
        Roles = [],
        Cards = [],
        AssetRoot = Path.GetTempPath(),
        StoryTitle = "测试",
        RoleBooks = new Dictionary<string, RoleBookText>(),
    });

    private sealed class NoopTabletSpeech : ITabletSpeech
    {
        public bool IsBusy => false;
        public bool IsSpeaking => false;
        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text) =>
            Task.FromResult(TabletSpeechAck.Rejected(TabletSpeechOutcome.NoSession));
        public bool StopSpeaking() => false;
    }

    private sealed class MutableTabletSpeech : ITabletSpeech
    {
        public bool IsBusy => false;
        public bool IsSpeaking => false;
        public float SpeechSpeed { get; set; } = 1.0f;
        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text) =>
            Task.FromResult(TabletSpeechAck.Rejected(TabletSpeechOutcome.NoSession));
        public bool StopSpeaking() => false;
    }

    private sealed class CountingUiSource : ITabletUiSource
    {
        private readonly object _waitGate = new();
        private readonly List<(int Target, TaskCompletionSource Signal)> _waiters = [];
        private int _reads;
        public int ReadCount => Volatile.Read(ref _reads);
        public TabletUiProjection Snapshot { get; set; } = new()
        {
            SessionId = "s-test",
            Title = "测试剧本",
            State = "Playing",
            Revision = 1,
            PhaseId = "p1",
            PhaseTitle = "第一幕",
            PhaseIndex = 0,
            PhaseCount = 2,
            Phases = [],
            Controls = [],
            ControlsNote = "",
            ReleasedMaterialCount = 0,
            Messages = [],
            NextSequence = 0,
            HostBusy = false,
            HostSpeaking = false,
        };

        public Task WaitForReadCountAsync(int target, CancellationToken cancellationToken)
        {
            lock (_waitGate)
            {
                if (_reads >= target) return Task.CompletedTask;
                var tcs = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                _waiters.Add((target, tcs));
                return tcs.Task.WaitAsync(cancellationToken);
            }
        }

        public Task<TabletUiProjection?> ReadAsync(long after, bool hostBusy, bool hostSpeaking, CancellationToken cancellationToken)
        {
            var count = Interlocked.Increment(ref _reads);
            lock (_waitGate)
            {
                for (var i = _waiters.Count - 1; i >= 0; i--)
                {
                    if (count >= _waiters[i].Target)
                    {
                        _waiters[i].Signal.TrySetResult();
                        _waiters.RemoveAt(i);
                    }
                }
            }
            return Task.FromResult<TabletUiProjection?>(Snapshot);
        }
    }

    private sealed class EmptyPublicFeedSource : IPublicFeedSource
    {
        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken) =>
            Task.FromResult(new PublicFeedSnapshot { SessionId = "s-test", Messages = [], NextSequence = 0 });
    }

    private sealed class ObservableResponseStream : Stream
    {
        private readonly object _gate = new();
        private readonly MemoryStream _inner = new();
        private readonly List<(int TargetCount, TaskCompletionSource Signal)> _waiters = [];

        public int StateEventCount
        {
            get
            {
                lock (_gate) return CountStateEventsLocked();
            }
        }

        public override bool CanRead => false;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length
        {
            get
            {
                lock (_gate) return _inner.Length;
            }
        }

        public override long Position
        {
            get
            {
                lock (_gate) return _inner.Position;
            }
            set => throw new NotSupportedException();
        }

        public override void Flush()
        {
            lock (_gate) _inner.Flush();
        }

        public override Task FlushAsync(CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            lock (_gate) _inner.Flush();
            return Task.CompletedTask;
        }

        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();

        public override void Write(byte[] buffer, int offset, int count)
        {
            lock (_gate)
            {
                _inner.Write(buffer, offset, count);
                NotifyWaitersLocked();
            }
        }

        public override void Write(ReadOnlySpan<byte> buffer)
        {
            lock (_gate)
            {
                _inner.Write(buffer);
                NotifyWaitersLocked();
            }
        }

        public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            Write(buffer, offset, count);
            return Task.CompletedTask;
        }

        public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
        {
            cancellationToken.ThrowIfCancellationRequested();
            Write(buffer.Span);
            return ValueTask.CompletedTask;
        }

        public Task WaitForStateEventCountAsync(int targetCount, CancellationToken cancellationToken)
        {
            lock (_gate)
            {
                if (CountStateEventsLocked() >= targetCount)
                {
                    return Task.CompletedTask;
                }

                var tcs = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                _waiters.Add((targetCount, tcs));
                return tcs.Task.WaitAsync(cancellationToken);
            }
        }

        public string GetUtf8String()
        {
            lock (_gate)
            {
                return Encoding.UTF8.GetString(_inner.ToArray());
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                lock (_gate)
                {
                    _inner.Dispose();
                }
            }
            base.Dispose(disposing);
        }

        private int CountStateEventsLocked()
        {
            var text = Encoding.UTF8.GetString(_inner.GetBuffer(), 0, (int)_inner.Length);
            return text.Split("event: state", StringSplitOptions.None).Length - 1;
        }

        private void NotifyWaitersLocked()
        {
            if (_waiters.Count == 0)
            {
                return;
            }

            var count = CountStateEventsLocked();
            for (var i = _waiters.Count - 1; i >= 0; i--)
            {
                if (count >= _waiters[i].TargetCount)
                {
                    _waiters[i].Signal.TrySetResult();
                    _waiters.RemoveAt(i);
                }
            }
        }
    }
}
