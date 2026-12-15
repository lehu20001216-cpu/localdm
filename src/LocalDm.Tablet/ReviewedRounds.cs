using System.Text.Json;
using System.Text.Json.Serialization;

namespace LocalDm.Tablet;

// Only this projection leaves the PC. Never send a source locator or another role's rows.
internal sealed record ReviewedRound(string RoundId, int EndPage);

public sealed partial class PackageTabletContent
{
    private sealed record RoundRow(
        string PackageId, string Version, string ContentHash, string RoleId, string RoundId,
        string EndFileId, int EndSourcePageNumber, bool Reviewed);

    private static readonly JsonSerializerOptions RoundJson = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        AllowDuplicateProperties = false,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectNullableAnnotations = true,
        RespectRequiredConstructorParameters = true,
    };

    private readonly Dictionary<string, IReadOnlyList<ReviewedRound>> _reviewedRounds = new(StringComparer.Ordinal);

    internal IReadOnlyList<ReviewedRound> ReviewedRoundsFor(string roleId) =>
        _reviewedRounds.GetValueOrDefault(roleId) ?? [];

    // Load once with the frozen content. The suffix keeps sidecars out of *.json package discovery.
    private void LoadReviewedRounds(string? packagePath)
    {
        if (string.IsNullOrWhiteSpace(packagePath) || string.IsNullOrWhiteSpace(_script.ContentHash)
            || string.IsNullOrWhiteSpace(_script.PackageId) || string.IsNullOrWhiteSpace(_script.Version)) return;
        RoundRow[]? rows;
        try
        {
            var path = packagePath + ".rounds";
            if (!File.Exists(path)) return;
            using var stream = File.OpenRead(path);
            if (stream.Length > 256 * 1024) return;
            rows = JsonSerializer.Deserialize<RoundRow[]>(stream, RoundJson);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
        {
            // An optional broken map cannot prevent opening the original book.
            return;
        }

        if (rows is null || rows.Any(row => row is null || row.PackageId != _script.PackageId ||
            row.Version != _script.Version || row.ContentHash != _script.ContentHash ||
            string.IsNullOrWhiteSpace(row.RoleId) || !_roleSourcePages.ContainsKey(row.RoleId))) return;

        foreach (var group in rows.GroupBy(r => r.RoleId, StringComparer.Ordinal))
        {
            // The very same grouped, truth-filtered order used by BuildRoleBooks and source URLs.
            var pages = _roleSourcePages[group.Key];
            if (pages.Count == 0 || RoleBooks[group.Key].SourcePageAssetIds.Count != pages.Count) continue;
            var ordered = group.OrderBy(row => row.RoundId, StringComparer.Ordinal).ToArray();
            if (ordered.Length > 2) continue;
            var resolved = new List<ReviewedRound>();
            var last = 0;
            foreach (var row in ordered)
            {
                if (!row.Reviewed || row.RoundId != (last == 0 ? "round-1" : "round-2") ||
                    string.IsNullOrWhiteSpace(row.EndFileId) || row.EndSourcePageNumber < 1) break;
                var match = 0;
                for (var index = 0; index < pages.Count; index++)
                {
                    if (pages[index].Asset is not { } asset || asset.SourceFileId != row.EndFileId ||
                        asset.SourcePageNumber != row.EndSourcePageNumber) continue;
                    if (match != 0) { match = 0; break; }
                    match = index + 1;
                }
                if (match <= last) break;
                resolved.Add(new ReviewedRound(row.RoundId, match));
                last = match;
            }
            if (resolved.Count == ordered.Length) _reviewedRounds.Add(group.Key, resolved.AsReadOnly());
        }
    }
}
