using System.IO;
using System.Net.Http;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

public sealed class LobbyJoinNoticeTests
{
    private sealed class NoActions : ITabletAdministration
    {
        public Task<IReadOnlyList<TabletPackageOption>> PackagesAsync(CancellationToken cancellationToken) =>
            throw new NotSupportedException();

        public Task<TabletFlowActionResult> ExecuteAsync(string action, string? packageId,
            TabletActionContext context, Func<bool> authorized, CancellationToken cancellationToken) =>
            throw new NotSupportedException();
    }

    [Fact]
    public async Task Joining_refreshes_the_host_list_without_auto_granting_admin()
    {
        var ct = TestContext.Current.CancellationToken;
        var path = Path.Combine(Path.GetTempPath(), "localdm-join-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(path);
        await using var host = TabletWebHost.Create(new SwitchableTabletContent(), new EmptyPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl], path, administration: new NoActions());
        var port = await TabletTestEndpoint.StartAsync(host, ct);
        var table = host.Services.GetRequiredService<TabletSpikeState>();
        var joinSeen = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        void Refresh()
        {
            if (table.ConnectedDevices().Any(d => d.Online && !d.IsAdmin)) joinSeen.TrySetResult(true);
        }
        TabletSessions.Changed += Refresh;
        try
        {
            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, Guid.NewGuid().ToString("N"));
            client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, Guid.NewGuid().ToString("N"));
            using var response = await client.PostAsync("/tablet/join", null, ct);
            response.EnsureSuccessStatusCode();
            Assert.True(joinSeen.Task.IsCompletedSuccessfully);
            var device = Assert.Single(table.ConnectedDevices());
            Assert.False(device.IsAdmin);
            Assert.True(table.SetDeviceAdmin(device.Id, true));
            Assert.True(Assert.Single(table.ConnectedDevices()).IsAdmin);
        }
        finally
        {
            TabletSessions.Changed -= Refresh;
            await host.StopAsync(ct);
        }
    }
}
