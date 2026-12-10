using System.Net;
using System.Text.Json;

namespace LocalDm.Core.Updates;

/// <summary>Checks a configured Windows release manifest. An unconfigured entry is inert.</summary>
public sealed class WindowsUpdateCheckEntry(HttpClient client, string? manifestUrl, byte[]? publicKey,
    string? currentVersion = null, long currentBuildNumber = 0)
{
    private const int MaximumManifestBytes = 64 * 1024;
    private static readonly JsonSerializerOptions ManifestJsonOptions = new() { PropertyNameCaseInsensitive = true };

    public async Task<UpdateAvailability> CheckAsync(CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(manifestUrl) || publicKey is not { Length: 32 } ||
            string.IsNullOrWhiteSpace(currentVersion) || currentBuildNumber <= 0) return UpdateAvailability.Disabled;
        if (!Uri.TryCreate(manifestUrl, UriKind.Absolute, out var source) || source.Scheme != Uri.UriSchemeHttps)
            return UpdateAvailability.Rejected;

        using var response = await client.GetAsync(source, HttpCompletionOption.ResponseHeadersRead, cancellationToken).ConfigureAwait(false);
        response.EnsureSuccessStatusCode();
        var finalUri = response.RequestMessage?.RequestUri;
        if (finalUri is null || finalUri.Scheme != Uri.UriSchemeHttps ||
            !string.Equals(finalUri.IdnHost, source.IdnHost, StringComparison.OrdinalIgnoreCase))
            return UpdateAvailability.Rejected;
        if (response.Content.Headers.ContentLength is > MaximumManifestBytes) return UpdateAvailability.Rejected;

        await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);
        using var buffer = new MemoryStream();
        var chunk = new byte[4096];
        while (true)
        {
            var read = await stream.ReadAsync(chunk, cancellationToken).ConfigureAwait(false);
            if (read == 0) break;
            if (buffer.Length + read > MaximumManifestBytes) return UpdateAvailability.Rejected;
            buffer.Write(chunk, 0, read);
        }

        var manifest = JsonSerializer.Deserialize<UpdateManifest>(buffer.ToArray(), ManifestJsonOptions);
        return manifest is null
            ? UpdateAvailability.Rejected
            : UpdateManifestSecurity.Evaluate("windows-installer", "stable", "localdm-windows-installer",
                currentVersion, currentBuildNumber, manifest, publicKey);
    }
}
