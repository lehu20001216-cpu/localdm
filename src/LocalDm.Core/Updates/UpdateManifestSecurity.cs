using System.Globalization;
using System.Net;
using System.Numerics;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using NSec.Cryptography;

namespace LocalDm.Core.Updates;

public sealed record UpdateManifest(
    string Platform,
    string Channel,
    string Version,
    long BuildNumber,
    string MinimumSupportedVersion,
    string DownloadUrl,
    string Sha256,
    string Signature,
    string PackageId,
    string PublishedAt,
    string ReleaseNotesUrl);

public enum UpdateAvailability
{
    Disabled,
    Rejected,
    UpToDate,
    UpdateAvailable,
    ManualUpgradeRequired,
}

public static partial class UpdateManifestSecurity
{
    private const string SignatureFormat = "localdm-update-manifest-v1";
    private static readonly JsonSerializerOptions CanonicalOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = JsonIgnoreCondition.Never,
    };

    [GeneratedRegex("^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*))?(?:\\+[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?$")]
    private static partial Regex SemVerPattern();

    public static byte[] CanonicalPayload(UpdateManifest manifest)
    {
        ArgumentNullException.ThrowIfNull(manifest);
        return JsonSerializer.SerializeToUtf8Bytes(new ManifestPayload(
            SignatureFormat,
            manifest.Platform,
            manifest.Channel,
            manifest.Version,
            manifest.BuildNumber,
            manifest.MinimumSupportedVersion,
            manifest.DownloadUrl,
            manifest.Sha256,
            manifest.PackageId,
            manifest.PublishedAt,
            manifest.ReleaseNotesUrl), CanonicalOptions);
    }

    public static bool VerifySignature(UpdateManifest manifest, ReadOnlySpan<byte> ed25519PublicKey)
    {
        if (ed25519PublicKey.Length != 32 || !IsStructurallyValid(manifest) ||
            !PublicKey.TryImport(SignatureAlgorithm.Ed25519, ed25519PublicKey, KeyBlobFormat.RawPublicKey, out var key))
        {
            return false;
        }

        try
        {
            var signature = Convert.FromBase64String(manifest.Signature);
            return signature.Length == 64 && SignatureAlgorithm.Ed25519.Verify(key!, CanonicalPayload(manifest), signature);
        }
        catch (FormatException)
        {
            return false;
        }
    }

    public static UpdateAvailability Evaluate(
        string platform,
        string channel,
        string packageId,
        string currentVersion,
        long currentBuildNumber,
        UpdateManifest manifest,
        ReadOnlySpan<byte> ed25519PublicKey)
    {
        if (!VerifySignature(manifest, ed25519PublicKey) ||
            !string.Equals(platform, manifest.Platform, StringComparison.Ordinal) ||
            !string.Equals(channel, manifest.Channel, StringComparison.Ordinal) ||
            !string.Equals(packageId, manifest.PackageId, StringComparison.Ordinal) ||
            currentBuildNumber < 0 || !SemVersion.TryParse(currentVersion, out var current) ||
            !SemVersion.TryParse(manifest.Version, out var target) ||
            !SemVersion.TryParse(manifest.MinimumSupportedVersion, out var minimum))
        {
            return UpdateAvailability.Rejected;
        }

        if (current.CompareTo(minimum) < 0) return UpdateAvailability.ManualUpgradeRequired;
        var comparison = target.CompareTo(current);
        if (comparison < 0 || (comparison == 0 && manifest.BuildNumber < currentBuildNumber)) return UpdateAvailability.Rejected;
        return comparison == 0 && manifest.BuildNumber == currentBuildNumber
            ? UpdateAvailability.UpToDate
            : UpdateAvailability.UpdateAvailable;
    }

    public static async Task<string> DownloadAndVerifyAsync(
        HttpClient client,
        UpdateManifest manifest,
        ReadOnlyMemory<byte> ed25519PublicKey,
        string destinationPath,
        long maximumBytes,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(client);
        if (!VerifySignature(manifest, ed25519PublicKey.Span)) throw new CryptographicException("Update manifest signature is invalid.");
        if (maximumBytes <= 0) throw new ArgumentOutOfRangeException(nameof(maximumBytes));
        if (!Uri.TryCreate(manifest.DownloadUrl, UriKind.Absolute, out var source) || source.Scheme != Uri.UriSchemeHttps)
            throw new InvalidDataException("Update download URL must use HTTPS.");

        var expectedHash = Convert.FromHexString(manifest.Sha256);
        var destination = Path.GetFullPath(destinationPath);
        var directory = Path.GetDirectoryName(destination) ?? throw new InvalidDataException("Destination has no parent directory.");
        Directory.CreateDirectory(directory);
        var temporary = Path.Combine(directory, $".{Path.GetFileName(destination)}.{Guid.NewGuid():N}.partial");

        try
        {
            using var response = await client.GetAsync(source, HttpCompletionOption.ResponseHeadersRead, cancellationToken).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            var finalUri = response.RequestMessage?.RequestUri;
            if (finalUri is null || finalUri.Scheme != Uri.UriSchemeHttps ||
                !string.Equals(finalUri.IdnHost, source.IdnHost, StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("Update download redirected to an untrusted host.");
            var contentLength = response.Content.Headers.ContentLength;
            if (contentLength.HasValue && contentLength.Value > maximumBytes)
                throw new InvalidDataException("Update package exceeds the configured size limit.");

            using var input = await response.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);
            using var output = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None, 64 * 1024, FileOptions.Asynchronous | FileOptions.WriteThrough);
            using var hash = System.Security.Cryptography.IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            var buffer = new byte[64 * 1024];
            long total = 0;
            while (true)
            {
                var count = await input.ReadAsync(buffer, cancellationToken).ConfigureAwait(false);
                if (count == 0) break;
                total += count;
                if (total > maximumBytes) throw new InvalidDataException("Update package exceeds the configured size limit.");
                hash.AppendData(buffer, 0, count);
                await output.WriteAsync(buffer.AsMemory(0, count), cancellationToken).ConfigureAwait(false);
            }
            await output.FlushAsync(cancellationToken).ConfigureAwait(false);
            await output.DisposeAsync().ConfigureAwait(false);

            var actualHash = hash.GetHashAndReset();
            if (!CryptographicOperations.FixedTimeEquals(expectedHash, actualHash))
                throw new CryptographicException("Update package SHA-256 does not match the signed manifest.");

            cancellationToken.ThrowIfCancellationRequested();
            File.Move(temporary, destination, overwrite: true);
            return destination;
        }
        finally
        {
            if (File.Exists(temporary)) File.Delete(temporary);
        }
    }

    private static bool IsStructurallyValid(UpdateManifest manifest)
    {
        if (string.IsNullOrWhiteSpace(manifest.Platform) || string.IsNullOrWhiteSpace(manifest.Channel) ||
            !SemVersion.TryParse(manifest.Version, out _) || !SemVersion.TryParse(manifest.MinimumSupportedVersion, out _) ||
            manifest.BuildNumber <= 0 || manifest.Sha256 is not { Length: 64 } || !manifest.Sha256.All(Uri.IsHexDigit) ||
            string.IsNullOrWhiteSpace(manifest.PackageId) ||
            !DateTimeOffset.TryParse(manifest.PublishedAt, CultureInfo.InvariantCulture, DateTimeStyles.None, out _)) return false;
        if (!Uri.TryCreate(manifest.DownloadUrl, UriKind.Absolute, out var download) || download.Scheme != Uri.UriSchemeHttps) return false;
        return Uri.TryCreate(manifest.ReleaseNotesUrl, UriKind.Absolute, out var notes) && notes.Scheme == Uri.UriSchemeHttps;
    }

    private sealed record ManifestPayload(
        string Format,
        string Platform,
        string Channel,
        string Version,
        long BuildNumber,
        string MinimumSupportedVersion,
        string DownloadUrl,
        string Sha256,
        string PackageId,
        string PublishedAt,
        string ReleaseNotesUrl);

    private readonly record struct SemVersion(ulong Major, ulong Minor, ulong Patch, string? PreRelease) : IComparable<SemVersion>
    {
        public static bool TryParse(string? value, out SemVersion version)
        {
            version = default;
            var match = SemVerPattern().Match(value ?? string.Empty);
            if (!match.Success ||
                !ulong.TryParse(match.Groups[1].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var major) ||
                !ulong.TryParse(match.Groups[2].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var minor) ||
                !ulong.TryParse(match.Groups[3].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var patch)) return false;
            version = new SemVersion(major, minor, patch, match.Groups[4].Success ? match.Groups[4].Value : null);
            return true;
        }

        public int CompareTo(SemVersion other)
        {
            var core = Major.CompareTo(other.Major);
            if (core == 0) core = Minor.CompareTo(other.Minor);
            if (core == 0) core = Patch.CompareTo(other.Patch);
            if (core != 0) return core;
            if (PreRelease is null) return other.PreRelease is null ? 0 : 1;
            if (other.PreRelease is null) return -1;
            var left = PreRelease.Split('.');
            var right = other.PreRelease.Split('.');
            for (var i = 0; i < Math.Min(left.Length, right.Length); i++)
            {
                var leftNumeric = BigInteger.TryParse(left[i], NumberStyles.None, CultureInfo.InvariantCulture, out var leftNumber);
                var rightNumeric = BigInteger.TryParse(right[i], NumberStyles.None, CultureInfo.InvariantCulture, out var rightNumber);
                var part = leftNumeric && rightNumeric
                    ? leftNumber.CompareTo(rightNumber)
                    : leftNumeric != rightNumeric
                        ? (leftNumeric ? -1 : 1)
                        : string.Compare(left[i], right[i], StringComparison.Ordinal);
                if (part != 0) return part;
            }
            return left.Length.CompareTo(right.Length);
        }
    }
}
