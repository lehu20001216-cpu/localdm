using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;

namespace LocalDm.App.PcUi;

/// <summary>本机书架与氛围取色使用的衍生封面图。</summary>
internal sealed class PublicCover(string packageId, string version, string identity, byte[] jpeg,
    string url, TabletPalettePair? palette, Func<bool> stillCurrent)
{
    internal string Hash { get; } = Convert.ToHexStringLower(SHA256.HashData(jpeg));
    internal byte[] Jpeg { get; } = jpeg;
    internal string Url { get; } = url;
    internal TabletPalettePair? Palette { get; } = palette;

    internal bool AppliesTo(ScriptPackage? package) => package is not null
        && package.PackageId == packageId && package.Version == version && package.Identity == identity
        && stillCurrent();
}

/// <summary>
/// 解析剧本封面，按以下优先级自动回退：
/// 1. 显式外部封面（public-covers/&lt;identity&gt;/cover.{png,jpg,jpeg}）或手动选图（cover-choices/&lt;identity&gt;.json）；
/// 2. 剧本包自身已提取的图片素材（assets/&lt;fingerprint&gt;/...）或来源图片/PDF 首页；
/// 3. 仅当包内确实无任何可用图片时返回 null（退回纯文字竖卡）。
/// </summary>
internal static class PublicCoverStore
{
    private const int MaxImageBytes = 32 * 1024 * 1024; // 官方海报原图常超 8 MB；读入后统一缩到 1280

    internal static PublicCover? Load(string packagesDir, ScriptPackage package)
    {
        if (string.IsNullOrWhiteSpace(package.PackageId)
            || string.IsNullOrWhiteSpace(package.Version)
            || !ReviewedArtwork.IsHash(package.Identity))
            return null;

        try
        {
            var root = CoverSelectionStore.Root(packagesDir, package);

            // 1a. 显式外部封面优先（无需 cover.json 审批文件）
            if (CoverSelectionStore.FindExternalImage(root, package) is { } externalPath)
            {
                if (TryLoadFromImageFile(package, externalPath, root, isExternal: true) is { } externalCover)
                    return externalCover;
            }

            // 1b. 用户手动选择的封面（看详情 -> 换封面）
            if (CoverSelectionStore.Load(packagesDir, package) is { } manualCover)
                return manualCover;

            // 2a. 导入时判定的主海报（官方宣传图）自动当封面（用户 12-19 决定）
            if (ReviewedArtwork.MainPoster(package) is { } poster
                && TryLoadFromImageFile(package, ReviewedArtwork.Resolve(root, package, poster), root, isExternal: false) is { } posterCover)
                return posterCover;

            // 2b. 其余可用图片；未判为主海报的开本资料海报须经 LibraryCoverPicker 预览票据确认后才可公开
            foreach (var asset in ReviewedArtwork.Eligible(package))
            {
                if (asset.Kind == TabletAssetKind.CoverCandidate) continue;
                var assetPath = ReviewedArtwork.Resolve(root, package, asset);
                if (TryLoadFromImageFile(package, assetPath, root, isExternal: false) is { } assetCover)
                    return assetCover;
            }

            // 2c. 直接扫描 assets/<fingerprint>/（兼容旧包或未登记进清单的已提取图片）
            if (TryLoadFromAssetsDirectory(package, root) is { } scannedCover)
                return scannedCover;

            // 2d. 直接从来源图片或 PDF 首页提取封面
            if (TryLoadFromSourceFiles(package, root) is { } sourceCover)
                return sourceCover;

            return null;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException or FormatException
            or ArgumentException or NullReferenceException or NotSupportedException or InvalidOperationException or ExternalException
            or System.Security.SecurityException or OverflowException or InvalidDataException)
        {
            // 可选封面加载失败不应影响剧本库列出或开局。
            return null;
        }
    }

    private static PublicCover? TryLoadFromImageFile(ScriptPackage package, string path, string root, bool isExternal)
    {
        try
        {
            if (!File.Exists(path)) return null;
            var info = new FileInfo(path);
            if (info.Length is <= 0 or > MaxImageBytes) return null;
            var stamp = (info.Length, info.LastWriteTimeUtc.Ticks);
            var bytes = File.ReadAllBytes(path);
            var derived = PublicCoverImage.Create(bytes);
            var choiceFile = CoverSelectionStore.FileFor(root, package);

            bool IsCurrent()
            {
                try
                {
                    if (!isExternal && (CoverSelectionStore.External(root, package) || File.Exists(choiceFile)))
                        return false;
                    if (!File.Exists(path)) return false;
                    var now = new FileInfo(path);
                    return now.Length == stamp.Length && now.LastWriteTimeUtc.Ticks == stamp.Ticks;
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.Security.SecurityException)
                {
                    return false;
                }
            }

            return new PublicCover(package.PackageId, package.Version, package.Identity,
                derived.Jpeg, derived.Url, derived.Palette, IsCurrent);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or FormatException
            or ArgumentException or NotSupportedException or InvalidOperationException or ExternalException
            or System.Security.SecurityException or OverflowException or InvalidDataException)
        {
            return null;
        }
    }

    private static PublicCover? TryLoadFromAssetsDirectory(ScriptPackage package, string root)
    {
        var fingerprints = new List<string>(2);
        if (!string.IsNullOrWhiteSpace(package.Tablet?.AssetRootFingerprint)
            && !package.Tablet.AssetRootFingerprint.Contains("..", StringComparison.Ordinal))
        {
            fingerprints.Add(package.Tablet.AssetRootFingerprint);
        }
        if (!fingerprints.Contains(package.Identity, StringComparer.OrdinalIgnoreCase))
        {
            fingerprints.Add(package.Identity);
        }

        foreach (var fingerprint in fingerprints)
        {
            var assetsRoot = Path.Combine(root, "assets", fingerprint);
            if (!Directory.Exists(assetsRoot)) continue;

            var preferredSubdirs = new[] { "handbook-pages", "role-pages", "role-intros" };
            foreach (var sub in preferredSubdirs)
            {
                var subDir = Path.Combine(assetsRoot, sub);
                if (!Directory.Exists(subDir)) continue;
                foreach (var file in EnumerateImages(subDir))
                {
                    if (TryLoadFromImageFile(package, file, root, isExternal: false) is { } cover)
                        return cover;
                }
            }

            var coverCandidatesPrefix = Path.Combine(assetsRoot, "cover-candidates") + Path.DirectorySeparatorChar;
            foreach (var file in EnumerateImages(assetsRoot))
            {
                if (file.StartsWith(coverCandidatesPrefix, StringComparison.OrdinalIgnoreCase)) continue;
                if (TryLoadFromImageFile(package, file, root, isExternal: false) is { } cover)
                    return cover;
            }
        }

        return null;
    }

    private static IEnumerable<string> EnumerateImages(string directory)
    {
        try
        {
            return Directory.EnumerateFiles(directory, "*.*", SearchOption.AllDirectories)
                .Where(f => Path.GetExtension(f).ToLowerInvariant() is ".png" or ".jpg" or ".jpeg")
                .OrderBy(f => f, StringComparer.OrdinalIgnoreCase);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.Security.SecurityException)
        {
            return [];
        }
    }

    private static PublicCover? TryLoadFromSourceFiles(ScriptPackage package, string root)
    {
        if (package.SourceFiles.Count == 0) return null;
        var choiceFile = CoverSelectionStore.FileFor(root, package);

        foreach (var source in package.SourceFiles)
        {
            var bytes = PublicIntroService.TryRenderSourcePageBytes(source, pageNumber: 1);
            if (bytes is not { Length: > 0 and <= MaxImageBytes }) continue;
            try
            {
                var derived = PublicCoverImage.Create(bytes);
                var sourcePath = source.PrivatePath;
                bool IsCurrent()
                {
                    try
                    {
                        return !CoverSelectionStore.External(root, package)
                            && !File.Exists(choiceFile)
                            && (string.IsNullOrWhiteSpace(sourcePath) || File.Exists(sourcePath));
                    }
                    catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.Security.SecurityException)
                    {
                        return false;
                    }
                }
                return new PublicCover(package.PackageId, package.Version, package.Identity,
                    derived.Jpeg, derived.Url, derived.Palette, IsCurrent);
            }
            catch (Exception ex) when (ex is FormatException or ArgumentException or NotSupportedException
                or InvalidOperationException or ExternalException or OverflowException or InvalidDataException)
            {
                continue;
            }
        }

        return null;
    }
}
