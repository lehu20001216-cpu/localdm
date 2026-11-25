using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;

namespace LocalDm.App.PcUi;

public enum PcCommand { LibraryList, LibraryPreview }
public sealed record PcPackageKey(string PackageId, string PackageVersion, string Identity);
public sealed record PcRequest(Guid RequestId, Guid Epoch, long Revision, PcCommand Command, PcPackageKey? Package);

/// <summary>Per-document read-only protocol boundary. Host must supply trusted context.
/// This parser does not grant navigation or frame access.</summary>
public sealed class PcIpcGuard
{
    public const string DocumentUri = "https://paletale.local/index.html";
    private readonly Guid _epoch;
    private readonly HashSet<Guid> _accepted = [];
    private readonly object _gate = new();
    public PcIpcGuard(Guid epoch)
    {
        if (epoch == Guid.Empty) throw new ArgumentException("Empty document epoch.", nameof(epoch));
        _epoch = epoch;
    }
    public bool TryAccept(string? sender, string? topDocument, long revision, string? json,
        out PcRequest? request, out string error)
    {
        request = null;
        error = "origin-denied";
        if (!string.Equals(sender, DocumentUri, StringComparison.Ordinal) ||
            !string.Equals(topDocument, DocumentUri, StringComparison.Ordinal)) return false;
        error = "invalid-envelope";
        if (json is null || json.Length > 65536 || revision < 0) return false;
        try
        {
            using var parsed = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = 8 });
            var root = parsed.RootElement;
            if (!ExactKeys(root, "version", "requestId", "epoch", "revision", "command", "payload") ||
                !root.GetProperty("version").TryGetInt32(out var version) || version != 1 ||
                !ReadGuid(root.GetProperty("requestId"), out var id) ||
                !ReadGuid(root.GetProperty("epoch"), out var epoch) ||
                !root.GetProperty("revision").TryGetInt64(out var requestRevision) ||
                root.GetProperty("command").ValueKind != JsonValueKind.String) return false;
            error = "stale-context";
            if (epoch != _epoch || requestRevision != revision) return false;
            var payload = root.GetProperty("payload");
            PcCommand command;
            PcPackageKey? key = null;
            error = "invalid-command";
            switch (root.GetProperty("command").GetString())
            {
                case "library.list":
                    command = PcCommand.LibraryList;
                    if (!ExactKeys(payload)) return false;
                    break;
                case "library.preview":
                    command = PcCommand.LibraryPreview;
                    if (!ExactKeys(payload, "packageId", "packageVersion", "identity") ||
                        !ReadKey(payload.GetProperty("packageId"), out var packageId) ||
                        !ReadKey(payload.GetProperty("packageVersion"), out var packageVersion) ||
                        !ReadKey(payload.GetProperty("identity"), out var identity)) return false;
                    key = new PcPackageKey(packageId, packageVersion, identity);
                    break;
                default: return false;
            }
            lock (_gate)
            {
                error = "replay-or-capacity";
                if (_accepted.Count >= 4096 || !_accepted.Add(id)) return false;
            }
            request = new PcRequest(id, epoch, revision, command, key);
            error = "";
            return true;
        }
        catch (JsonException) { error = "invalid-envelope"; return false; }
        catch (InvalidOperationException) { error = "invalid-envelope"; return false; }
    }

    private static bool ExactKeys(JsonElement value, params string[] expected)
    {
        if (value.ValueKind != JsonValueKind.Object) return false;
        var names = value.EnumerateObject().Select(p => p.Name).ToArray();
        return names.Length == expected.Length &&
            names.Distinct(StringComparer.Ordinal).Count() == expected.Length &&
            names.All(n => expected.Contains(n, StringComparer.Ordinal));
    }
    private static bool ReadGuid(JsonElement value, out Guid id)
    {
        id = Guid.Empty;
        return value.ValueKind == JsonValueKind.String &&
            Guid.TryParseExact(value.GetString(), "D", out id) && id != Guid.Empty;
    }
    private static bool ReadKey(JsonElement value, out string key)
    {
        key = value.ValueKind == JsonValueKind.String ? value.GetString() ?? "" : "";
        return key.Length is > 0 and <= 256 && !string.IsNullOrWhiteSpace(key) &&
            !key.Any(c => char.IsControl(c) || c is '/' or '\\' or ':');
    }
}
