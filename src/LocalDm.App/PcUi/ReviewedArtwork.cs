using System.IO;
using System.Security.Cryptography;
using System.Text;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.App.PcUi;

/// <summary>包内可用图片候选（手册页、角色本页、角色立绘、线索卡等），按封面优先级排序。</summary>
internal static class ReviewedArtwork
{
    private const int MaxImageBytes = 32 * 1024 * 1024; // 官方海报原图常超 8 MB；读入后统一缩到 1280

    internal static bool IsHash(string? value) => value is { Length: 64 } && value.All(char.IsAsciiHexDigit);

    internal static bool IsSafeRelativeImagePath(string? relativePath)
    {
        if (string.IsNullOrWhiteSpace(relativePath) || Path.IsPathRooted(relativePath)) return false;
        var normalized = relativePath.Replace('\\', '/');
        if (normalized.Contains("..", StringComparison.Ordinal)) return false;
        var ext = Path.GetExtension(normalized);
        return ext.Equals(".png", StringComparison.OrdinalIgnoreCase)
            || ext.Equals(".jpg", StringComparison.OrdinalIgnoreCase)
            || ext.Equals(".jpeg", StringComparison.OrdinalIgnoreCase);
    }

    internal static IReadOnlyList<TabletAsset> Eligible(ScriptPackage package)
    {
        if (package.Tablet is not { Assets.Count: > 0 } tablet
            || string.IsNullOrWhiteSpace(tablet.AssetRootFingerprint)
            || tablet.AssetRootFingerprint.Contains("..", StringComparison.Ordinal))
            return [];

        var seen = new HashSet<string>(StringComparer.Ordinal);
        var result = new List<TabletAsset>();

        void TryAdd(TabletAsset asset)
        {
            if (string.IsNullOrWhiteSpace(asset.AssetId) || !seen.Add(asset.AssetId)) return;
            if (!IsSafeRelativeImagePath(asset.RelativePath)) return;
            result.Add(asset);
        }

        // 1. 优先手册首页（通常为剧本封面/扉页）
        foreach (var id in tablet.PublicHandbookPageAssetIds)
        {
            if (tablet.Assets.TryGetValue(id, out var asset) && asset.Kind != TabletAssetKind.CoverCandidate) TryAdd(asset);
        }

        // 2. 来自「开本资料」海报的封面候选：必须与入库清单中的 CoverCandidate 哈希和固定路径完全吻合；
        //    其中主海报由 PublicCoverStore.Load 自动当封面，其余候选只经 LibraryCoverPicker 预览票据确认后公开。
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
                if (!coverEntriesById.TryGetValue(id, out var entry)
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
                    TryAdd(asset);
                }
            }
        }

        // 3. 其余包内图片按适合作为封面的类型与页序排列（未通过上方校验的 CoverCandidate 不加入）
        static int KindPriority(TabletAssetKind kind) => kind switch
        {
            TabletAssetKind.HandbookPage => 0,
            TabletAssetKind.PublicRoleIntroduction => 1,
            TabletAssetKind.RolePage => 2,
            TabletAssetKind.CardFront => 3,
            TabletAssetKind.CardBack => 4,
            TabletAssetKind.TruthPage => 5,
            _ => 6,
        };

        foreach (var asset in tablet.Assets.Values
            .Where(a => a.Kind != TabletAssetKind.CoverCandidate)
            .OrderBy(a => KindPriority(a.Kind))
            .ThenBy(a => a.SourcePageNumber)
            .ThenBy(a => a.SourceFileId, StringComparer.Ordinal)
            .ThenBy(a => a.AssetId, StringComparer.Ordinal))
        {
            TryAdd(asset);
        }

        return result;
    }

    /// <summary>导入时判定为主海报、且通过 <see cref="Eligible"/> 哈希与路径校验的封面候选。</summary>
    internal static TabletAsset? MainPoster(ScriptPackage package)
    {
        var ids = package.ImportInventory?.Entries
            .Where(e => e.IsMainPoster && e.Disposition == ImportFileDisposition.CoverCandidate)
            .Select(e => "cover-candidate-" + Digest(Encoding.UTF8.GetBytes(e.RelativePath)))
            .ToHashSet(StringComparer.Ordinal);
        return ids is { Count: > 0 }
            ? Eligible(package).FirstOrDefault(a => a.Kind == TabletAssetKind.CoverCandidate && ids.Contains(a.AssetId))
            : null;
    }

    internal static string Digest(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));

    internal static string Resolve(string root, ScriptPackage package, TabletAsset candidate) =>
        Path.Combine(root, "assets", package.Tablet!.AssetRootFingerprint, candidate.RelativePath.Replace('/', Path.DirectorySeparatorChar));

    internal static byte[] Read(string path, string? expectedHash)
    {
        if (string.IsNullOrWhiteSpace(path) || !File.Exists(path)) throw new InvalidDataException();
        var info = new FileInfo(path);
        if (info.Length is <= 0 or > MaxImageBytes) throw new InvalidDataException();
        var bytes = File.ReadAllBytes(path);
        if (expectedHash is not null && Digest(bytes) != expectedHash) throw new InvalidDataException();
        return PublicCoverImage.Normalize(bytes, Path.GetExtension(path).ToLowerInvariant());
    }
}
