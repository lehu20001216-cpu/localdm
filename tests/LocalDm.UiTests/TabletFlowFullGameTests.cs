using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json;
using System.Windows.Threading;
using LocalDm.App;
using LocalDm.App.Demo;
using LocalDm.App.ViewModels;
using LocalDm.Infrastructure.Storage;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.UiTests;

public sealed class TabletFlowFullGameTests
{
    private sealed class FivePlayerContent : ITabletContent
    {
        private readonly TabletSpeechE2ETests.FakeContent _inner = new();
        public string StoryTitle => _inner.StoryTitle;
        public IReadOnlyList<TabletRole> Roles => _inner.Roles.Take(5).ToArray();
        public IReadOnlyList<TabletCatalogItem> Cards => _inner.Cards;
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks => Roles.ToDictionary(r => r.RoleId,
            r => new RoleBookText { RoleId = r.RoleId, Chapters = [] });
        public bool TryGetCardImage(string id, TabletCardSide side, out byte[] bytes, out string type, out TabletQueryFailure failure) =>
            _inner.TryGetCardImage(id, side, out bytes, out type, out failure);
        public bool TryGetRoleSourcePage(string role, int page, out byte[] bytes, out string type) =>
            _inner.TryGetRoleSourcePage(role, page, out bytes, out type);
    }

    [Fact]
    public async Task Administration_bridge_runs_on_desktop_and_rejects_stale_context()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TabletSpeechE2ETests.TempRoot();
            var (host, gateway, tts) = await TabletSpeechE2ETests.CreateHostAsync(root.Path);
            gateway.Gate.TrySetResult();
            var packagesDir = Path.Combine(root.Path, "packages");
            Directory.CreateDirectory(packagesDir);
            await File.WriteAllTextAsync(Path.Combine(packagesDir, "demo.json"), JsonSerializer.Serialize(DemoPackage.Create()));
            var library = new LibraryViewModel(packagesDir);
            await library.LoadAsync(CancellationToken.None);
            var opened = 0;
            var restarted = 0;
            var dispatcher = Dispatcher.CurrentDispatcher;
            var bridge = new TabletAdministrationBridge(library, host.Session, dispatcher,
                _ => { opened++; return Task.CompletedTask; }, _ => { restarted++; return Task.CompletedTask; });
            var feed = new CurrentSessionPublicFeedSource(new SessionStore(Path.Combine(root.Path, "sessions.db")), () => host.Session, dispatcher);
            var port = TabletSpeechE2ETests.FreePort();
            var app = TabletWebHost.Create(new FivePlayerContent(), feed, ["--urls", $"http://127.0.0.1:{port}"], root.Path,
                ui: new CurrentSessionTabletUiSource(feed, () => host.Session, dispatcher), administration: bridge);
            await app.StartAsync();
            try
            {
                using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                client.DefaultRequestHeaders.Add("X-LocalDm-Device", "bridgeadmindevice12345");
                client.DefaultRequestHeaders.Add("X-LocalDm-Secret", "bridgeadminsecret0123456789abcdef0123456789abcdef");
                (await client.PostAsync("tablet/claim?roleId=role-1", null)).EnsureSuccessStatusCode();
                Assert.True(app.Services.GetRequiredService<TabletSpikeState>().SetRoleAdmin("role-1", true));
                using var ui = await client.GetFromJsonAsync<JsonDocument>("tablet/ui");
                var p = ui!.RootElement;
                object Body(string action, int revision) => new {
                    action, packageId = DemoPackage.Create().PackageId, sessionId = p.GetProperty("sessionId").GetString(),
                    contentGeneration = p.GetProperty("contentGeneration").GetInt32(), phaseId = p.GetProperty("phaseId").GetString(),
                    expectedRevision = revision, operationId = Guid.NewGuid().ToString("N"),
                };
                var revision = p.GetProperty("revision").GetInt32();
                Assert.Equal(System.Net.HttpStatusCode.Conflict, (await client.PostAsJsonAsync("tablet/administration", Body("open", revision + 1))).StatusCode);
                (await client.PostAsJsonAsync("tablet/administration", Body("open", revision))).EnsureSuccessStatusCode();
                (await client.PostAsJsonAsync("tablet/administration", Body("restart", revision))).EnsureSuccessStatusCode();
                Assert.Equal(1, opened);
                Assert.Equal(1, restarted);
            }
            finally
            {
                tts.SpeakGate.TrySetResult();
                await app.StopAsync();
                await app.DisposeAsync();
            }
        });
    }
    [Fact]
    public async Task Synthetic_game_runs_through_http()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TabletSpeechE2ETests.TempRoot();
            var (host, gateway, tts) = await TabletSpeechE2ETests.CreateHostAsync(root.Path);
            gateway.Gate.TrySetResult();
            var dispatcher = Dispatcher.CurrentDispatcher;
            var content = new SwitchableTabletContent();
            content.Set(new FivePlayerContent());
            var library = new LibraryViewModel(Path.Combine(root.Path, "packages"));
            var adminBridge = new TabletAdministrationBridge(library, host.Session, dispatcher,
                _ => Task.CompletedTask,
                async package =>
                {
                    await host.RestartPackageAsync(package);
                    content.Set(new FivePlayerContent());
                });
            var feed = new CurrentSessionPublicFeedSource(new SessionStore(Path.Combine(root.Path, "sessions.db")), () => host.Session, dispatcher);
            var port = TabletSpeechE2ETests.FreePort();
            var app = TabletWebHost.Create(content, feed,
                ["--urls", $"http://127.0.0.1:{port}"], root.Path,
                ui: new CurrentSessionTabletUiSource(feed, () => host.Session, dispatcher),
                flow: new TabletFlowBridge(host.Session, dispatcher),
                grantStorePath: Path.Combine(root.Path, "tablet-card-grants.json"),
                administration: adminBridge);
            await app.StartAsync();
            using var admin = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            var adminSecret = "fullgameadminsecret0123456789abcdef0123456789abcdef";
            admin.DefaultRequestHeaders.Add("X-LocalDm-Device", "fullgameadmindevice12345");
            admin.DefaultRequestHeaders.Add("X-LocalDm-Secret", adminSecret);
            try
            {
                (await admin.PostAsync("tablet/claim?roleId=role-1", null)).EnsureSuccessStatusCode();
                Assert.True(app.Services.GetRequiredService<TabletSpikeState>().SetRoleAdmin("role-1", true));
                var dir = new DirectoryInfo(AppContext.BaseDirectory);
                while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "scripts", "tablet-admin-full-game.ps1"))) dir = dir.Parent;
                Assert.NotNull(dir);
                var start = new ProcessStartInfo("pwsh") { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false };
                start.ArgumentList.Add("-File");
                start.ArgumentList.Add(Path.Combine(dir.FullName, "scripts", "tablet-admin-full-game.ps1"));
                start.ArgumentList.Add("-BaseUrl");
                start.ArgumentList.Add($"http://127.0.0.1:{port}");
                start.ArgumentList.Add("-AdminDevice");
                start.ArgumentList.Add("fullgameadmindevice12345");
                start.ArgumentList.Add("-AdminSecret");
                start.ArgumentList.Add(adminSecret);
                using var process = Process.Start(start)!;
                var outputTask = process.StandardOutput.ReadToEndAsync();
                var errorTask = process.StandardError.ReadToEndAsync();
                await process.WaitForExitAsync();
                var output = await outputTask;
                var error = await errorTask;
                await File.WriteAllTextAsync(Path.Combine(Path.GetTempPath(), "localdm-tablet-full-game.txt"), output + error);
                Assert.True(process.ExitCode == 0, output + error);
                Assert.Contains("pcOps=0", output, StringComparison.Ordinal);
                Assert.Equal("Completed", host.Session.Projection!.State);
            }
            finally
            {
                tts.SpeakGate.TrySetResult();
                await app.StopAsync();
                await app.DisposeAsync();
            }
        });
    }
}
