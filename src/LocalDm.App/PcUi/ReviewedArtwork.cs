using System.IO;
using System.Security.Cryptography;
using System.Text;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.App.PcUi;

/// <summary>已审核公开的包内原画候选。手册清单也含私密与真相页，单凭文件名、清单或局内可见性均不能发布。</summary>
internal static class ReviewedArtwork
{
    internal static bool IsHash(string? value) => value is { Length: 64 } && value.All(char.IsAsciiHexDigit);

    internal static IReadOnlyList<TabletAsset> Eligible(ScriptPackage package)
    {
        if (package is not { Validation: PackageValidationState.Ready, Tablet: { ManifestVersion: TabletManifest.CurrentManifestVersion } tablet }
            || !IsHash(package.Identity) || !IsHash(tablet.AssetRootFingerprint)
            || !ScriptLayering.VerifyPackageReviewFingerprint(package)) return [];

        var denied = package.Roles.SelectMany(x => x.SourceSpanIds)
            .Concat(package.Materials.SelectMany(x => x.SourceSpanIds)).ToHashSet(StringComparer.Ordinal);
        var visible = new HashSet<string>(StringComparer.Ordinal);
        var reveal = package.Truth.RevealedSegmentIds.ToHashSet(StringComparer.Ordinal);
        foreach (var segment in package.Segments)
        {
            var allowed = segment.Visibility == SegmentVisibility.Public
                && string.IsNullOrEmpty(segment.ReleasePhaseId) && !reveal.Contains(segment.SegmentId);
            (allowed ? visible : denied).UnionWith(segment.SourceSpanIds);
        }

        var pages = package.Spans.ToLookup(x => (x.FileId, x.PageNumber));
        var sources = package.SourceFiles.ToDictionary(x => x.FileId, StringComparer.Ordinal);
        var excludedIds = tablet.Cards.Values.SelectMany(c => new[] { c.FrontAssetId, c.BackAssetId })
            .Concat(tablet.TruthPageAssetIds).ToHashSet(StringComparer.Ordinal);
        var result = new List<TabletAsset>();
        foreach (var id in tablet.PublicHandbookPageAssetIds.Distinct(StringComparer.Ordinal))
        {
            if (excludedIds.Contains(id) || !tablet.Assets.TryGetValue(id, out var asset)
                || asset.AssetId != id || asset.Kind != TabletAssetKind.HandbookPage
                || !IsHash(asset.ContentHash) || !IsHash(asset.SourceContentHash)
                || !sources.TryGetValue(asset.SourceFileId, out var file) || file.ContentHash != asset.SourceContentHash
                || asset.SourcePageNumber < 1 || asset.SourcePageNumber > file.PageCount) continue;
            var spans = pages[(file.FileId, asset.SourcePageNumber)];
            if (spans.Any(s => denied.Contains(s.SpanId) || !visible.Contains(s.SpanId))) continue;
            var key = Digest(Encoding.UTF8.GetBytes(file.FileId)) + "-p" + asset.SourcePageNumber;
            var ext = Path.GetExtension(asset.RelativePath);
            // 只接受准备器按来源标识生成的固定位置，不跟随清单中的自由路径。
            if (id == "handbook-page-" + key && ext is ".png" or ".jpg" or ".jpeg"
                && asset.RelativePath == "handbook-pages/" + key + ext
                && (ext == ".png" || asset.ContentHash == asset.SourceContentHash))
                result.Add(asset);
        }

        // 来自「开本资料」海报的封面候选：必须与入库清单中的 CoverCandidate 哈希和固定路径完全吻合；
        // 仅用于 LibraryCoverPicker 预览票据确认，PublicCoverStore.LoadAutomatic 不自动公开此类资产。
        if (package.ImportInventory is { Entries.Count: > 0 } inventory && tablet.CoverCandidateAssetIds is { Count: > 0 } coverIds)
        {
            var coverEntriesById = new Dictionary<string, ImportInventoryEntry>(StringComparer.Ordinal);
            foreach (var entry in inventory.Entries)
            {
                if (entry.Disposition != ImportFileDisposition.CoverCandidate || !IsHash(entry.Sha256)) continue;
                var key = Digest(Encoding.UTF8.GetBytes(entry.RelativePath));
                coverEntriesById.TryAdd("cover-candidate-" + key, entry);
            }

            foreach (var id in coverIds.Distinct(StringComparer.Ordinal))
            {
                if (excludedIds.Contains(id)
                    || !coverEntriesById.TryGetValue(id, out var entry)
                    || !tablet.Assets.TryGetValue(id, out var asset)
                    || asset.AssetId != id || asset.Kind != TabletAssetKind.CoverCandidate
                    || !IsHash(asset.ContentHash) || !IsHash(asset.SourceContentHash)
                    || asset.ContentHash != entry.Sha256 || asset.SourceContentHash != entry.Sha256)
                    continue;

                var key = Digest(Encoding.UTF8.GetBytes(entry.RelativePath));
                var ext = Path.GetExtension(asset.RelativePath).ToLowerInvariant();
                if (ext is ".png" or ".jpg" or ".jpeg"
                    && asset.RelativePath == "cover-candidates/" + key + ext)
                {
                    result.Add(asset);
                }
            }
        }

        return result;
    }

    internal static string Digest(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));

    internal static string Resolve(string root, ScriptPackage package, TabletAsset candidate) =>
        Path.Combine(root, "assets", package.Tablet!.AssetRootFingerprint, candidate.RelativePath.Replace('/', Path.DirectorySeparatorChar));

    internal static byte[] Read(string path, string? expectedHash)
    {
        if (!Path.IsPathFullyQualified(path) || path.StartsWith(@"\\", StringComparison.Ordinal)
            || Path.GetFullPath(path) != path || path.AsSpan(2).Contains(':')
            || new DriveInfo(Path.GetPathRoot(path)!).DriveType != DriveType.Fixed) throw new InvalidDataException();
        using var file = PublicCoverStore.Open(path, 8 * 1024 * 1024, out _);
        var bytes = PublicCoverStore.ReadBytes(file);
        if (expectedHash is not null && Digest(bytes) != expectedHash) throw new InvalidDataException();
        return PublicCoverImage.Normalize(bytes, Path.GetExtension(path).ToLowerInvariant());
    }
}
