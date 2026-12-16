using System.IO;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using LocalDm.Core.Updates;
using NSec.Cryptography;

namespace LocalDm.Tests.Updates;

public sealed class UpdateSecurityTests
{
    [Fact]
    public void Signed_manifest_rejects_tampered_fields_and_wrong_key()
    {
        using var signingKey = Key.Create(SignatureAlgorithm.Ed25519);
        using var otherKey = Key.Create(SignatureAlgorithm.Ed25519);
        var manifest = Sign(Manifest(), signingKey);

        Assert.True(UpdateManifestSecurity.VerifySignature(manifest, signingKey.PublicKey.Export(KeyBlobFormat.RawPublicKey)));
        Assert.False(UpdateManifestSecurity.VerifySignature(manifest with { Version = "0.3.0" }, signingKey.PublicKey.Export(KeyBlobFormat.RawPublicKey)));
        Assert.False(UpdateManifestSecurity.VerifySignature(manifest, otherKey.PublicKey.Export(KeyBlobFormat.RawPublicKey)));
    }

    [Fact]
    public void Version_gate_rejects_wrong_platform_channel_downgrade_and_below_minimum()
    {
        using var key = Key.Create(SignatureAlgorithm.Ed25519);
        var latest = Sign(Manifest(), key);
        var publicKey = key.PublicKey.Export(KeyBlobFormat.RawPublicKey);

        Assert.Equal(UpdateAvailability.UpdateAvailable, UpdateManifestSecurity.Evaluate("windows-installer", "stable", "localdm-windows-installer", "0.1.0", 1, latest, publicKey));
        Assert.Equal(UpdateAvailability.UpToDate, UpdateManifestSecurity.Evaluate("windows-installer", "stable", "localdm-windows-installer", "0.2.0", 2, latest, publicKey));
        Assert.Equal(UpdateAvailability.Rejected, UpdateManifestSecurity.Evaluate("android-apk", "stable", "localdm-windows-installer", "0.1.0", 1, latest, publicKey));
        Assert.Equal(UpdateAvailability.Rejected, UpdateManifestSecurity.Evaluate("windows-installer", "beta", "localdm-windows-installer", "0.1.0", 1, latest, publicKey));
        Assert.Equal(UpdateAvailability.Rejected, UpdateManifestSecurity.Evaluate("windows-installer", "stable", "localdm-windows-installer", "0.3.0", 3, latest, publicKey));
        Assert.Equal(UpdateAvailability.ManualUpgradeRequired,
            UpdateManifestSecurity.Evaluate("windows-installer", "stable", "localdm-windows-installer", "0.0.5", 1,
                Sign(Manifest() with { MinimumSupportedVersion = "0.1.0" }, key), publicKey));
        var rebuild = Sign(Manifest() with { BuildNumber = 3 }, key);
        Assert.Equal(UpdateAvailability.UpdateAvailable,
            UpdateManifestSecurity.Evaluate("windows-installer", "stable", "localdm-windows-installer", "0.2.0", 2, rebuild, publicKey));
        Assert.Equal(UpdateAvailability.Rejected,
            UpdateManifestSecurity.Evaluate("windows-installer", "stable", "localdm-windows-installer", "0.2.0", 4, rebuild, publicKey));
        var prerelease = Sign(Manifest() with { Channel = "beta", Version = "0.3.0-beta.2", MinimumSupportedVersion = "0.2.0" }, key);
        Assert.Equal(UpdateAvailability.UpdateAvailable,
            UpdateManifestSecurity.Evaluate("windows-installer", "beta", "localdm-windows-installer", "0.3.0-beta.1", 1, prerelease, publicKey));
    }

    [Fact]
    public async Task Download_hash_failure_and_cancel_leave_previous_file_intact()
    {
        var ct = TestContext.Current.CancellationToken;
        using var key = Key.Create(SignatureAlgorithm.Ed25519);
        var publicKey = key.PublicKey.Export(KeyBlobFormat.RawPublicKey);
        var original = System.Text.Encoding.UTF8.GetBytes("verified old package");
        var replacement = System.Text.Encoding.UTF8.GetBytes("new package bytes");
        var destination = Path.Combine(Path.GetTempPath(), "localdm-update-" + Guid.NewGuid().ToString("N"));
        await File.WriteAllBytesAsync(destination, original, ct);

        try
        {
            var goodManifest = Sign(Manifest(sha256: Convert.ToHexString(SHA256.HashData(replacement)).ToLowerInvariant()), key);
            using (var client = new HttpClient(new BytesHandler(replacement)))
            {
                var result = await UpdateManifestSecurity.DownloadAndVerifyAsync(client, goodManifest, publicKey, destination, 1024, ct);
                Assert.Equal(destination, result);
                Assert.Equal(replacement, await File.ReadAllBytesAsync(destination, ct));
            }

            await File.WriteAllBytesAsync(destination, original, ct);
            var mismatched = Sign(Manifest(sha256: Convert.ToHexString(SHA256.HashData(original)).ToLowerInvariant()), key);
            using (var client = new HttpClient(new BytesHandler(replacement)))
            {
                await Assert.ThrowsAsync<CryptographicException>(() =>
                    UpdateManifestSecurity.DownloadAndVerifyAsync(client, mismatched, publicKey, destination, 1024, ct));
            }
            Assert.Equal(original, await File.ReadAllBytesAsync(destination, ct));

            using (var client = new HttpClient(new BytesHandler(replacement)))
            {
                await Assert.ThrowsAsync<InvalidDataException>(() =>
                    UpdateManifestSecurity.DownloadAndVerifyAsync(client, goodManifest, publicKey, destination, 1, ct));
            }
            Assert.Equal(original, await File.ReadAllBytesAsync(destination, ct));

            using (var client = new HttpClient(new PendingHandler()))
            using (var cancellation = CancellationTokenSource.CreateLinkedTokenSource(ct))
            {
                cancellation.CancelAfter(TimeSpan.FromMilliseconds(20));
                await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
                    UpdateManifestSecurity.DownloadAndVerifyAsync(client, goodManifest, publicKey, destination, 1024, cancellation.Token));
            }
            Assert.Equal(original, await File.ReadAllBytesAsync(destination, ct));
        }
        finally
        {
            File.Delete(destination);
        }
    }

    private static UpdateManifest Sign(UpdateManifest manifest, Key key)
    {
        var bytes = UpdateManifestSecurity.CanonicalPayload(manifest);
        return manifest with { Signature = Convert.ToBase64String(SignatureAlgorithm.Ed25519.Sign(key, bytes)) };
    }

    private static UpdateManifest Manifest(string? sha256 = null) => new(
        "windows-installer", "stable", "0.2.0", 2, "0.1.0",
        "https://updates.example.invalid/localdm/setup.exe",
        sha256 ?? new string('a', 64), "", "localdm-windows-installer", "2026-12-10T00:00:00Z",
        "https://updates.example.invalid/localdm/notes/0.2.0");

    private sealed class BytesHandler(byte[] content) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { RequestMessage = request, Content = new ByteArrayContent(content) });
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
