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
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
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
    public async Task Tablet_host_commands_end_and_reopen_use_the_real_desktop_view_models()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TabletSpeechE2ETests.TempRoot();
            var store = new SessionStore(Path.Combine(root.Path, "sessions.db"));
            await store.InitializeAsync(CancellationToken.None);
            var gateway = new TabletSpeechE2ETests.GatedGateway();
            gateway.Gate.TrySetResult();
            var tts = new SilentTts();
            var settings = ToolSettings.Default with { ModelId = "ui-test-model", AutoRead = false };
            using var host = new HostViewModel(new HostDirector(gateway, tts), () => settings,
                new HostIntentRouter(), new CommandDispatcher(store), store, tts);
            var package = DemoPackage.Create();
            await host.LoadPackageAsync(package);
            var dispatcher = Dispatcher.CurrentDispatcher;
            var content = new SwitchableTabletContent();
            content.Set(new FivePlayerContent());
            var packagesDir = Path.Combine(root.Path, "packages");
            Directory.CreateDirectory(packagesDir);
            await File.WriteAllTextAsync(Path.Combine(packagesDir, "demo.json"), JsonSerializer.Serialize(package));
            var library = new LibraryViewModel(packagesDir);
            await library.LoadAsync(CancellationToken.None);
            TabletSpikeState? spikeState = null;
            var bridge = new TabletAdministrationBridge(library, host.Session, dispatcher,
                async selected => { await host.LoadPackageAsync(selected); await content.SetAsync(spikeState, new FivePlayerContent()); },
                async selected => { await host.RestartPackageAsync(selected); await content.SetAsync(spikeState, new FivePlayerContent()); })
            {
                Host = host,
                EndSession = async () =>
                {
                    content.BeginSessionTransition();
                    try { await host.EndSessionAsync(); await content.SetNoneAsync(spikeState); }
                    finally { content.EndSessionTransition(); }
                }
            };
            var feed = new CurrentSessionPublicFeedSource(store, () => host.Session, dispatcher);
            var port = TabletSpeechE2ETests.FreePort();
            var app = TabletWebHost.Create(content, feed, ["--urls", $"http://127.0.0.1:{port}"], root.Path,
                ui: new CurrentSessionTabletUiSource(feed, () => host.Session, dispatcher) { Host = host },
                flow: new TabletFlowBridge(host.Session, dispatcher), administration: bridge);
            spikeState = app.Services.GetRequiredService<TabletSpikeState>();
            await app.StartAsync();
            try
            {
                using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                client.DefaultRequestHeaders.Add("X-LocalDm-Device", "lobbyfullgameadmin12345");
                client.DefaultRequestHeaders.Add("X-LocalDm-Secret", "lobbyfullgameadminsecret0123456789abcdef0123456789");
                (await client.PostAsync("tablet/join", null)).EnsureSuccessStatusCode();
                var tabletState = app.Services.GetRequiredService<TabletSpikeState>();
                var device = Assert.Single(tabletState.ConnectedDevices());
                Assert.False(device.IsAdmin);
                Assert.True(tabletState.SetDeviceAdmin(device.Id, true));
                (await client.PostAsync("tablet/claim?roleId=role-1", null)).EnsureSuccessStatusCode();
                async Task<object> Body(string action, bool lobby = false, string? target = null)
                {
                    using var catalog = await client.GetFromJsonAsync<JsonDocument>("tablet/catalog");
                    var identity = catalog!.RootElement.GetProperty("taskIdentity");
                    using var ui = lobby ? null : await client.GetFromJsonAsync<JsonDocument>("tablet/ui");
                    var p = ui?.RootElement;
                    return new
                    {
                        action, packageId = target, sessionId = identity.GetProperty("sessionId").GetString(),
                        contentGeneration = identity.GetProperty("generation").GetInt32(),
                        phaseId = p?.GetProperty("phaseId").GetString() ?? "",
                        expectedRevision = p?.GetProperty("revision").GetInt32() ?? 0,
                        operationId = Guid.NewGuid().ToString("N"),
                        roleId = identity.GetProperty("roleId").GetString(),
                        claimEpoch = identity.GetProperty("claimEpoch").GetInt64(),
                        transitionEpoch = identity.GetProperty("transitionEpoch").GetInt64(),
                        instanceId = identity.GetProperty("instanceId").GetString(),
                        correctionId = host.PendingCorrectionId
                    };
                }
                async Task Run(string action)
                {
                    var body = await Body(action);
                    (await client.PostAsJsonAsync("tablet/administration", body)).EnsureSuccessStatusCode();
                    await TabletSpeechE2ETests.WaitUntilAsync(() => !host.IsBusy && !host.Session.Busy);
                }

                host.Session.StartCommand.Execute(null);
                await TabletSpeechE2ETests.WaitUntilAsync(() => host.Session.SessionStateText == "Playing" && !host.Session.Busy && !host.IsBusy);
                foreach (var action in new[] { "opening", "ask-status", "ask-rules" })
                {
                    var before = gateway.CompletionCount;
                    await Run(action);
                    await TabletSpeechE2ETests.WaitUntilAsync(() => gateway.CompletionCount > before && !host.IsBusy);
                }
                var replays = tts.ReplayCount;
                await Run("replay");
                await TabletSpeechE2ETests.WaitUntilAsync(() => tts.ReplayCount > replays);

                host.Session.AdvanceCommand.Execute(null);
                await TabletSpeechE2ETests.WaitUntilAsync(() => host.Session.PhaseTitle == "搜证" && !host.Session.Busy && !host.IsBusy);
                gateway.Reply = "合成纠错提议。\n" + CorrectionProposal.RevertTag;
                await Run("ask-status");
                await TabletSpeechE2ETests.WaitUntilAsync(() => host.HasPendingCorrection && !host.IsBusy);
                await Run("dismiss-correction");
                Assert.False(host.HasPendingCorrection);
                await Run("ask-status");
                await TabletSpeechE2ETests.WaitUntilAsync(() => host.HasPendingCorrection && !host.IsBusy);
                gateway.Reply = "合成主持回复。";
                await Run("confirm-correction");
                await TabletSpeechE2ETests.WaitUntilAsync(() => host.Session.PhaseTitle == "阅本" && !host.Session.Busy);
                Assert.False(host.HasPendingCorrection);

                var old = await Body("end");
                (await client.PostAsJsonAsync("tablet/administration", old)).EnsureSuccessStatusCode();
                Assert.Null(host.Session.Session);
                using (var cat = await client.GetFromJsonAsync<JsonDocument>("tablet/catalog"))
                {
                    Assert.Equal("None", cat!.RootElement.GetProperty("storyState").GetString());
                    Assert.True(cat.RootElement.GetProperty("isAdmin").GetBoolean());
                    Assert.Equal("", cat.RootElement.GetProperty("mine").GetString());
                }
                Assert.Equal(System.Net.HttpStatusCode.Conflict,
                    (await client.PostAsJsonAsync("tablet/administration", old)).StatusCode);
                (await client.PostAsJsonAsync("tablet/administration", await Body("open", lobby: true, target: package.PackageId))).EnsureSuccessStatusCode();
                Assert.Equal("Prepared", host.Session.SessionStateText);
                using var reopened = await client.GetFromJsonAsync<JsonDocument>("tablet/catalog");
                Assert.Equal("Ready", reopened!.RootElement.GetProperty("storyState").GetString());
                Assert.Equal("", reopened.RootElement.GetProperty("mine").GetString());
            }
            finally
            {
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
            TabletSpikeState? spikeState = null;
            var adminBridge = new TabletAdministrationBridge(library, host.Session, dispatcher,
                _ => Task.CompletedTask,
                async package =>
                {
                    await host.RestartPackageAsync(package);
                    await content.SetAsync(spikeState, new FivePlayerContent());
                });
            var feed = new CurrentSessionPublicFeedSource(new SessionStore(Path.Combine(root.Path, "sessions.db")), () => host.Session, dispatcher);
            var port = TabletSpeechE2ETests.FreePort();
            var app = TabletWebHost.Create(content, feed,
                ["--urls", $"http://127.0.0.1:{port}"], root.Path,
                ui: new CurrentSessionTabletUiSource(feed, () => host.Session, dispatcher),
                flow: new TabletFlowBridge(host.Session, dispatcher),
                grantStorePath: Path.Combine(root.Path, "tablet-card-grants.json"),
                administration: adminBridge);
            spikeState = app.Services.GetRequiredService<TabletSpikeState>();
            await app.StartAsync();
            using var admin = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            var adminSecret = "fullgameadminsecret0123456789abcdef0123456789abcdef";
            admin.DefaultRequestHeaders.Add("X-LocalDm-Device", "fullgameadmindevice12345");
            admin.DefaultRequestHeaders.Add("X-LocalDm-Secret", adminSecret);
            try
            {
                (await admin.PostAsync("tablet/claim?roleId=role-1", null)).EnsureSuccessStatusCode();
                Assert.True(app.Services.GetRequiredService<TabletSpikeState>().SetRoleAdmin("role-1", true));
                var scriptPath = RepoRootPath.Combine("scripts", "tablet-admin-full-game.ps1");
                Assert.True(File.Exists(scriptPath), $"找不到脚本：{scriptPath}");
                var start = new ProcessStartInfo("pwsh") { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false };
                start.ArgumentList.Add("-File");
                start.ArgumentList.Add(scriptPath);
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
