using System.Net;
using System.Net.Http;
using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using LocalDm.Core.Updates;
using NSec.Cryptography;

namespace LocalDm.Tests.Updates;

public sealed class WindowsUpdateCheckEntryTests
{
    [Fact]
    public async Task Configured_entry_reports_only_signed_compatible_updates()
    {
        using var key = Key.Create(SignatureAlgorithm.Ed25519);
        var manifest = Sign(Manifest(), key);
        using var client = new HttpClient(new ManifestHandler(JsonSerializer.Serialize(manifest)));
        var entry = new WindowsUpdateCheckEntry(client, "https://updates.example.invalid/windows/stable.json",
            key.PublicKey.Export(KeyBlobFormat.RawPublicKey));

        var result = await entry.CheckAsync("0.1.0", 1, TestContext.Current.CancellationToken);

        Assert.Equal(UpdateAvailability.UpdateAvailable, result);
    }

    [Fact]
    public async Task Entry_rejects_bad_signature_and_disabled_configuration_does_not_send_requests()
    {
        using var key = Key.Create(SignatureAlgorithm.Ed25519);
        using var wrongKey = Key.Create(SignatureAlgorithm.Ed25519);
        var manifest = Sign(Manifest(), key);
        using var client = new HttpClient(new ManifestHandler(JsonSerializer.Serialize(manifest)));
        var entry = new WindowsUpdateCheckEntry(client, "https://updates.example.invalid/windows/stable.json",
            wrongKey.PublicKey.Export(KeyBlobFormat.RawPublicKey));

        Assert.Equal(UpdateAvailability.Rejected,
            await entry.CheckAsync("0.1.0", 1, TestContext.Current.CancellationToken));

        var handler = new CountingHandler();
        using var disabledClient = new HttpClient(handler);
        var disabled = new WindowsUpdateCheckEntry(disabledClient, null, null);
        Assert.Equal(UpdateAvailability.Disabled,
            await disabled.CheckAsync("0.1.0", 1, TestContext.Current.CancellationToken));
        Assert.Equal(0, handler.RequestCount);
    }

    [Fact]
    public async Task Cancelled_check_stops_request_and_existing_application_remains_available()
    {
        using var key = Key.Create(SignatureAlgorithm.Ed25519);
        using var client = new HttpClient(new PendingHandler());
        var entry = new WindowsUpdateCheckEntry(client, "https://updates.example.invalid/windows/stable.json",
            key.PublicKey.Export(KeyBlobFormat.RawPublicKey));
        using var cancellation = CancellationTokenSource.CreateLinkedTokenSource(TestContext.Current.CancellationToken);
        cancellation.CancelAfter(TimeSpan.FromMilliseconds(20));

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => entry.CheckAsync("0.1.0", 1, cancellation.Token));
        Assert.True(File.Exists(Environment.ProcessPath));
    }

    private static UpdateManifest Sign(UpdateManifest manifest, Key key) => manifest with
    {
        Signature = Convert.ToBase64String(SignatureAlgorithm.Ed25519.Sign(key, UpdateManifestSecurity.CanonicalPayload(manifest)))
    };

    private static UpdateManifest Manifest() => new("windows-installer", "stable", "0.2.0", 2, "0.1.0",
        "https://updates.example.invalid/localdm/setup.exe", new string('a', 64), "", "localdm-windows-installer",
        "2026-12-10T00:00:00Z", "https://updates.example.invalid/localdm/notes/0.2.0");

    private sealed class ManifestHandler(string json) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            { RequestMessage = request, Content = new StringContent(json) });
    }

    private sealed class CountingHandler : HttpMessageHandler
    {
        public int RequestCount { get; private set; }
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            RequestCount++;
            throw new InvalidOperationException("Disabled checker must not send requests.");
        }
    }

    private sealed class PendingHandler : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            await Task.Delay(Timeout.Infinite, cancellationToken);
            throw new InvalidOperationException("unreachable");
        }
    }
}
