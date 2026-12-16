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

    private sealed class CountingUiSource : ITabletUiSource
    {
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

        public Task<TabletUiProjection?> ReadAsync(long after, bool hostBusy, bool hostSpeaking, CancellationToken cancellationToken)
        {
            Interlocked.Increment(ref _reads);
            return Task.FromResult<TabletUiProjection?>(Snapshot);
        }
    }

    private sealed class EmptyPublicFeedSource : IPublicFeedSource
    {
        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken) =>
            Task.FromResult(new PublicFeedSnapshot { SessionId = "s-test", Messages = [], NextSequence = 0 });
    }
}
