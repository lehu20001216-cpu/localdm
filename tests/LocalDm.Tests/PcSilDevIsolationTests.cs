using System.IO;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;

namespace LocalDm.Tests;

public sealed class PcSilDevIsolationTests
{
    private static string BuildLibraryListEnvelope(Guid epoch) =>
        JsonSerializer.Serialize(new
        {
            version = 1,
            requestId = Guid.NewGuid().ToString("D"),
            epoch = epoch.ToString("D"),
            revision = 0,
            command = "library.list",
            payload = new { },
        });

    [Fact]
    public void PcLibraryEndpoint_default_rejects_loopback_http_origin()
    {
        var epoch = Guid.NewGuid();
        var endpoint = new PcLibraryEndpoint(epoch, () => Array.Empty<LibraryPackageRow>());
        var json = BuildLibraryListEnvelope(epoch);

        Assert.Null(endpoint.Handle("http://127.0.0.1:4173/index.html", "http://127.0.0.1:4173/index.html", 0, json));
        Assert.NotNull(endpoint.Handle(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 0, json));
    }

#if DEBUG
    [Fact]
    public void PcLibraryEndpoint_debug_devOrigin_allows_only_configured_loopback_origin()
    {
        var epoch = Guid.NewGuid();
        var endpoint = new PcLibraryEndpoint(epoch, () => Array.Empty<LibraryPackageRow>(), devOrigin: "http://127.0.0.1:4173");
        var json1 = BuildLibraryListEnvelope(epoch);
        var json2 = BuildLibraryListEnvelope(epoch);

        Assert.NotNull(endpoint.Handle("http://127.0.0.1:4173/", "http://127.0.0.1:4173/", 0, json1));
        Assert.Null(endpoint.Handle("http://192.168.1.20:4173/", "http://192.168.1.20:4173/", 0, json2));
        Assert.Null(endpoint.Handle("http://127.0.0.1:4174/", "http://127.0.0.1:4174/", 0, json2));
        Assert.Throws<ArgumentException>(() =>
            new PcLibraryEndpoint(Guid.NewGuid(), () => Array.Empty<LibraryPackageRow>(), devOrigin: "http://192.168.1.20:4173"));
    }

    [Fact]
    public void PcWebViewWindow_debug_devUrl_rejects_non_loopback_and_https()
    {
        Assert.Throws<InvalidOperationException>(() =>
            PcWebViewWindow.ResolveValidatedDevUrl("http://192.168.1.20:4173/"));
        Assert.Throws<InvalidOperationException>(() =>
            PcWebViewWindow.ResolveValidatedDevUrl("https://127.0.0.1:4173/"));
        Assert.Throws<InvalidOperationException>(() =>
            PcWebViewWindow.ResolveValidatedDevUrl("http://user:pass@127.0.0.1:4173/"));
        Assert.Equal("http://127.0.0.1:4173/", PcWebViewWindow.ResolveValidatedDevUrl("http://127.0.0.1:4173/")?.AbsoluteUri);
        Assert.Equal("http://localhost:4173/", PcWebViewWindow.ResolveValidatedDevUrl("http://localhost:4173/")?.AbsoluteUri);
    }
#endif

    [Fact]
    public async Task TabletWebHost_dev_cors_allows_loopback_only_when_enabled()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "LocalDm-Cors-Test-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);

        var prevDevCors = Environment.GetEnvironmentVariable("LOCALDM_DEV_CORS");
        var prevEnv = Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT");
        try
        {
            Environment.SetEnvironmentVariable("ASPNETCORE_ENVIRONMENT", "Production");
            Environment.SetEnvironmentVariable("LOCALDM_DEV_CORS", null);

            var prodApp = TabletWebHost.Create(new SwitchableTabletContent(), new EmptyPublicFeedSource(), ["--urls", TabletTestEndpoint.ListenUrl], root);
            var prodPort = await TabletTestEndpoint.StartAsync(prodApp, ct);
            try
            {
                using var prodClient = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{prodPort}") };
                using var req = new HttpRequestMessage(HttpMethod.Get, "/tablet/identify");
                req.Headers.Add("Origin", "http://127.0.0.1:8082");
                using var res = await prodClient.SendAsync(req, ct);
                Assert.Equal(HttpStatusCode.OK, res.StatusCode);
                Assert.False(res.Headers.Contains("Access-Control-Allow-Origin"));
            }
            finally
            {
                await prodApp.StopAsync(ct);
                await prodApp.DisposeAsync();
            }

            Environment.SetEnvironmentVariable("LOCALDM_DEV_CORS", "1");
            var devApp = TabletWebHost.Create(new SwitchableTabletContent(), new EmptyPublicFeedSource(), ["--urls", TabletTestEndpoint.ListenUrl], root);
            var devPort = await TabletTestEndpoint.StartAsync(devApp, ct);
            try
            {
                using var devClient = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{devPort}") };

                using var loopbackReq = new HttpRequestMessage(HttpMethod.Options, "/tablet/catalog");
                loopbackReq.Headers.Add("Origin", "http://127.0.0.1:8082");
                using var loopbackRes = await devClient.SendAsync(loopbackReq, ct);
                Assert.Equal(HttpStatusCode.NoContent, loopbackRes.StatusCode);
                Assert.Equal("http://127.0.0.1:8082", loopbackRes.Headers.GetValues("Access-Control-Allow-Origin").Single());

                using var lanReq = new HttpRequestMessage(HttpMethod.Get, "/tablet/identify");
                lanReq.Headers.Add("Origin", "http://192.168.1.50:8082");
                using var lanRes = await devClient.SendAsync(lanReq, ct);
                Assert.Equal(HttpStatusCode.OK, lanRes.StatusCode);
                Assert.False(lanRes.Headers.Contains("Access-Control-Allow-Origin"));
            }
            finally
            {
                await devApp.StopAsync(ct);
                await devApp.DisposeAsync();
            }
        }
        finally
        {
            Environment.SetEnvironmentVariable("LOCALDM_DEV_CORS", prevDevCors);
            Environment.SetEnvironmentVariable("ASPNETCORE_ENVIRONMENT", prevEnv);
            try { Directory.Delete(root, true); } catch { }
        }
    }
}
