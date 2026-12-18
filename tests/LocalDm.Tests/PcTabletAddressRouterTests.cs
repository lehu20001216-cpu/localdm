using System.IO;
using System.Text.Json;
using LocalDm.App;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;

namespace LocalDm.Tests;

public sealed class PcTabletAddressRouterTests : IDisposable
{
    private static readonly JsonSerializerOptions PcJsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-tablet-addr-router-" + Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        try { if (Directory.Exists(_root)) Directory.Delete(_root, recursive: true); } catch { }
    }

    [Fact]
    public async Task Snapshot_exposes_addressItems_and_EditTablet_allows_address_switch_across_all_pages()
    {
        var ct = TestContext.Current.CancellationToken;
        Directory.CreateDirectory(_root);
        var context = await SessionContext.OpenAsync(_root, ct);
        var store = (SessionStore)context.Store;
        await context.Settings.SaveAsync(ToolSettings.Default with { ModelId = "test-model", AutoRead = false }, ct);

        var gateway = new StubGateway();
        var tts = new StubTts();
        using var host = new HostViewModel(
            new HostDirector(gateway, tts),
            () => context.Settings.Load(),
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts);
        var setup = new SetupViewModel(context.Settings, gateway, tts, new HostDirector(gateway, tts));
        var library = new LibraryViewModel(Path.Combine(_root, "packages"));
        await using var tablet = new TabletJoinViewModel(
            new StubFeedSource(),
            contentRoot: _root,
            firewallService: new StubLanFirewallService(),
            uiDispatcher: static action => action());
        library.Tablet = tablet;
        setup.Tablet = tablet;

        var shell = new ShellViewModel(library, setup, host);
        var router = new PcShellCommandRouter(shell);

        await tablet.StartAsync();
        Assert.True(tablet.IsRunning);

        // Add a second candidate address so switching index 0 -> 1 is observable even on single-NIC test hosts.
        tablet.Addresses.Add("http://10.0.12.8:5189/");
        var targetIndex = tablet.Addresses.Count - 1;
        var targetUrl = tablet.Addresses[targetIndex];

        // Snapshot exposes both legacy addresses and structured addressItems.
        var snapshot = router.Snapshot();
        Assert.NotNull(snapshot.Tablet);
        Assert.NotNull(snapshot.Tablet!.AddressItems);
        Assert.NotEmpty(snapshot.Tablet.AddressItems!);
        var json = JsonSerializer.Serialize(snapshot, PcJsonOptions);
        Assert.Contains("\"addressItems\":[", json, StringComparison.Ordinal);
        Assert.Contains("\"adapterName\":", json, StringComparison.Ordinal);
        Assert.Contains("\"hasGateway\":", json, StringComparison.Ordinal);

        // Verify op == "address" succeeds on Library, Host, and Settings pages (not only Setup).
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);

        void AssertAddressSwitch(string expectedPage, int row, string expectedSelected)
        {
            var current = router.Snapshot();
            Assert.Equal(expectedPage, current.Page);
            var accepted = guard.TryAccept(
                PcIpcGuard.DocumentUri,
                PcIpcGuard.DocumentUri,
                current.Session.Revision,
                JsonSerializer.Serialize(new
                {
                    version = 1,
                    requestId = Guid.NewGuid(),
                    epoch,
                    revision = current.Session.Revision,
                    command = "tablet.edit",
                    payload = new { operation = "address", row, column = 0, desired = true },
                }),
                out var request,
                out _);
            Assert.True(accepted);
            var receipt = router.Dispatch(request!);
            Assert.NotNull(receipt);
            Assert.Equal(expectedSelected, tablet.SelectedAddress);
        }

        // Library page
        shell.ShowLibraryCommand.Execute(null);
        AssertAddressSwitch("library", targetIndex, targetUrl);

        // Host page
        shell.ShowHostCommand.Execute(null);
        AssertAddressSwitch("host", 0, tablet.Addresses[0]);

        // Settings page
        shell.ShowSetupCommand.Execute(null);
        AssertAddressSwitch("settings", targetIndex, targetUrl);

        // Out-of-bounds row is rejected.
        var oobOk = guard.TryAccept(
            PcIpcGuard.DocumentUri,
            PcIpcGuard.DocumentUri,
            router.Snapshot().Session.Revision,
            JsonSerializer.Serialize(new
            {
                version = 1,
                requestId = Guid.NewGuid(),
                epoch,
                revision = router.Snapshot().Session.Revision,
                command = "tablet.edit",
                payload = new { operation = "address", row = 99, column = 0, desired = true },
            }),
            out var oobRequest,
            out _);
        Assert.True(oobOk);
        Assert.Null(router.Dispatch(oobRequest!));
    }

    [Fact]
    public async Task Snapshot_exposes_takeoverPin_and_firewall_and_EditTablet_routes_takeover_and_firewall_ops_across_pages()
    {
        var ct = TestContext.Current.CancellationToken;
        Directory.CreateDirectory(_root);
        var context = await SessionContext.OpenAsync(_root, ct);
        var store = (SessionStore)context.Store;
        await context.Settings.SaveAsync(ToolSettings.Default with { ModelId = "test-model", AutoRead = false }, ct);

        var gateway = new StubGateway();
        var tts = new StubTts();
        using var host = new HostViewModel(
            new HostDirector(gateway, tts),
            () => context.Settings.Load(),
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts);
        var setup = new SetupViewModel(context.Settings, gateway, tts, new HostDirector(gateway, tts));
        var library = new LibraryViewModel(Path.Combine(_root, "packages"));
        var firewall = new StubLanFirewallService();
        await using var tablet = new TabletJoinViewModel(
            new StubFeedSource(),
            contentRoot: _root,
            firewallService: firewall,
            uiDispatcher: static action => action());
        library.Tablet = tablet;
        setup.Tablet = tablet;

        var shell = new ShellViewModel(library, setup, host);
        var router = new PcShellCommandRouter(shell);

        await tablet.StartAsync();
        Assert.True(tablet.IsRunning);

        var initial = router.Snapshot();
        Assert.NotNull(initial.Tablet?.TakeoverPin);
        Assert.False(initial.Tablet!.TakeoverPin!.IsActive);
        Assert.NotNull(initial.Tablet.Firewall);
        Assert.False(initial.Tablet.Firewall!.IsBusy);
        Assert.Equal(nameof(FirewallCheckState.Ready), initial.Tablet.Firewall.State);
        Assert.False(string.IsNullOrWhiteSpace(initial.Tablet.Firewall.StatusText));
        Assert.False(string.IsNullOrWhiteSpace(initial.Tablet.Firewall.CommandText));
        Assert.Equal(1, firewall.CheckCalls);

        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);

        object? DispatchOp(string operation)
        {
            var current = router.Snapshot();
            var accepted = guard.TryAccept(
                PcIpcGuard.DocumentUri,
                PcIpcGuard.DocumentUri,
                current.Session.Revision,
                JsonSerializer.Serialize(new
                {
                    version = 1,
                    requestId = Guid.NewGuid(),
                    epoch,
                    revision = current.Session.Revision,
                    command = "tablet.edit",
                    payload = new { operation, row = 0, column = 0, desired = true },
                }),
                out var request,
                out var rejectReason);
            Assert.True(accepted, $"Expected {operation} to be accepted by PcIpcGuard, rejected: {rejectReason}");
            return router.Dispatch(request!);
        }

        // Generate PIN from Library page (dialog accessible on any page).
        shell.ShowLibraryCommand.Execute(null);
        Assert.NotNull(DispatchOp("generate-takeover-pin"));
        var afterGen = router.Snapshot();
        Assert.True(afterGen.Tablet?.TakeoverPin?.IsActive);
        Assert.Equal(6, afterGen.Tablet?.TakeoverPin?.ActivePin.Length);

        // Revoke PIN from Host page.
        shell.ShowHostCommand.Execute(null);
        Assert.NotNull(DispatchOp("revoke-takeover-pin"));
        var afterRevoke = router.Snapshot();
        Assert.False(afterRevoke.Tablet?.TakeoverPin?.IsActive);
        Assert.Equal("", afterRevoke.Tablet?.TakeoverPin?.ActivePin);

        // Check firewall from Settings page.
        shell.ShowSetupCommand.Execute(null);
        Assert.NotNull(DispatchOp("check-firewall"));
        var afterCheck = router.Snapshot();
        Assert.NotNull(afterCheck.Tablet?.Firewall);
        Assert.False(afterCheck.Tablet!.Firewall!.IsBusy);
        Assert.Equal(nameof(FirewallCheckState.Ready), afterCheck.Tablet.Firewall.State);
        Assert.False(string.IsNullOrWhiteSpace(afterCheck.Tablet.Firewall.StatusText));
        Assert.False(string.IsNullOrWhiteSpace(afterCheck.Tablet.Firewall.CommandText));
        Assert.Equal(2, firewall.CheckCalls);
    }

    private sealed class StubLanFirewallService : ILanFirewallService
    {
        public int CheckCalls { get; private set; }

        public string BuildNetshAddRuleCommand(int port) =>
            $"netsh advfirewall firewall add rule name=\"LocalDm Tablet (TCP {port})\" dir=in action=allow protocol=TCP localport={port} profile=private,domain";

        public Task<FirewallCheckResult> CheckInboundRuleAsync(int port, CancellationToken cancellationToken = default)
        {
            CheckCalls++;
            return Task.FromResult(new FirewallCheckResult(
                FirewallCheckState.Ready,
                port,
                $"防火墙已放行端口 {port}",
                "stub",
                BuildNetshAddRuleCommand(port),
                CanConfigure: false));
        }

        public Task<FirewallCheckResult> TryAddInboundRuleAsync(int port, CancellationToken cancellationToken = default) =>
            CheckInboundRuleAsync(port, cancellationToken);

        public bool TryOpenFirewallSettings() => true;
    }

    private sealed class StubFeedSource : IPublicFeedSource
    {
        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken) =>
            Task.FromResult(new PublicFeedSnapshot { SessionId = "", Messages = [], NextSequence = 0 });
    }

    private sealed class StubGateway : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["test-model"]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult("ok");

        public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
            MagpieCompletionRequest request,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken)
        {
            yield return new MagpieStreamChunk("ok");
            await Task.CompletedTask;
        }
    }

    private sealed class StubTts : ITtsService
    {
        public bool IsSpeaking => false;
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public void Stop() { }
    }
}
