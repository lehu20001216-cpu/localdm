using System.IO;
using System.Runtime.CompilerServices;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;
using LocalDm.Tablet;

namespace LocalDm.App.PcUi;

/// <summary>已装包的本机「看原件」清单。键不是文件路径，不能用在公屏、私发或平板取图。</summary>
internal sealed class LibraryClueSources
{
    public const int ClueThumbnailMaxLongEdge = 1200;
    private const string Prefix = "pc-clue:";
    private static readonly ConditionalWeakTable<LibraryPackageRow, LibraryClueSources> Cache = new();
    private static readonly WicTabletImageScaler Scaler = new();
    private readonly Dictionary<string, ClueEntry> _cards = new(StringComparer.Ordinal);
    private PackageTabletContent? _content;

    private sealed record ClueEntry(TabletCatalogItem Item, string? FrontHash, string? BackHash);

    internal static LibraryClueSources For(LibraryPackageRow row) =>
        Cache.GetValue(row, static installed => new(installed));

    internal static bool IsClue(string fileId) => fileId.StartsWith(Prefix, StringComparison.Ordinal);

    internal IReadOnlyList<PcIntroSource> Sources { get; }

    private LibraryClueSources(LibraryPackageRow row)
    {
        if (!row.CanStart || row.Package.Validation != PackageValidationState.Ready ||
            row.Package.Tablet is not { ManifestVersion: TabletManifest.CurrentManifestVersion } manifest ||
            string.IsNullOrWhiteSpace(row.FilePath))
        {
            Sources = [];
            return;
        }

        // 按冻结的卡 ID 枚举，而不是按来源文件或页去重。一页里也可能有多张已裁好的卡。
        var sources = new List<PcIntroSource>();
        foreach (var item in TabletQueries.BuildCatalog(manifest))
        {
            var front = TabletQueries.TryResolve(manifest, item.CardId);
            if (!item.IsAvailable || !front.IsAvailable) continue;
            var back = item.HasBack ? TabletQueries.TryResolve(manifest, item.CardId, TabletCardSide.Back) : null;
            bool hasBack = back is { IsAvailable: true };
            var id = Prefix + (hasBack ? "two:" : "one:") + PcShellCommandRouter.CardToken(item.CardId);
            _cards.Add(id, new ClueEntry(item, front.ContentHash, hasBack ? back!.ContentHash : null));
            var thumbUrl = string.IsNullOrWhiteSpace(front.ContentHash)
                ? null
                : SourceThumbnailCache.TryGetExistingUrl(front.ContentHash, 1, ClueThumbnailMaxLongEdge);
            sources.Add(new PcIntroSource(id, $"{sources.Count + 1} · {item.GroupDisplayName ?? item.GroupName} · {item.Label}", 1, thumbUrl,
                string.IsNullOrWhiteSpace(item.GroupDisplayName) ? null : item.GroupDisplayName));
        }
        Sources = sources;
    }

    internal IReadOnlyList<PcIntroSource> BuildSourcesWithCurrentCache()
    {
        if (Sources.Count == 0) return Sources;
        var updated = new PcIntroSource[Sources.Count];
        for (var i = 0; i < Sources.Count; i++)
        {
            var source = Sources[i];
            if (_cards.TryGetValue(source.FileId, out var entry) && !string.IsNullOrWhiteSpace(entry.FrontHash))
            {
                var url = SourceThumbnailCache.TryGetExistingUrl(entry.FrontHash, 1, ClueThumbnailMaxLongEdge);
                updated[i] = source with { ThumbnailUrl = url };
            }
            else
            {
                updated[i] = source;
            }
        }
        return updated;
    }

    internal string? TryGetOrCreateUrl(LibraryPackageRow row, string id, int side, string? cacheDirectory = null)
    {
        if (!_cards.TryGetValue(id, out var entry) || side is < 1 or > 2 ||
            (side == 2 && !id.StartsWith(Prefix + "two:", StringComparison.Ordinal))) return null;

        var contentHash = side == 1 ? entry.FrontHash : entry.BackHash;
        if (string.IsNullOrWhiteSpace(contentHash)) return null;

        var cardSide = side == 1 ? TabletCardSide.Front : TabletCardSide.Back;
        return SourceThumbnailCache.GetOrCreateUrl(
            contentHash,
            side,
            ClueThumbnailMaxLongEdge,
            () => RenderClueJpegBytes(row, entry.Item.CardId, cardSide),
            cacheDirectory);
    }

    internal int PrewarmAll(LibraryPackageRow row, string? cacheDirectory = null)
    {
        var generated = 0;
        foreach (var (id, entry) in _cards)
        {
            var maxSide = !string.IsNullOrWhiteSpace(entry.BackHash) ? 2 : 1;
            for (var side = 1; side <= maxSide; side++)
            {
                var hash = side == 1 ? entry.FrontHash : entry.BackHash;
                if (string.IsNullOrWhiteSpace(hash)) continue;
                if (SourceThumbnailCache.TryGetExistingUrl(hash, side, ClueThumbnailMaxLongEdge, cacheDirectory) is not null)
                    continue;
                if (TryGetOrCreateUrl(row, id, side, cacheDirectory) is not null)
                    generated++;
            }
        }
        return generated;
    }

    private byte[]? RenderClueJpegBytes(LibraryPackageRow row, string cardId, TabletCardSide cardSide)
    {
        try
        {
            _content ??= new PackageTabletContent(row.Package, TabletAssetRoot.Resolve(row.FilePath, row.Package.Tablet!));
            if (!_content.TryGetCardImage(cardId, cardSide, out var source, out var type, out _)) return null;
            // 放大仍可核对细节，但不把整张大扫描原文件送入桌面 WebView。
            var preview = Scaler.ScaleToTabletJpeg(source, type, maxLongEdge: ClueThumbnailMaxLongEdge, quality: 85);
            return preview.Bytes;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or
            InvalidOperationException or NotSupportedException or OverflowException or
            System.Runtime.InteropServices.ExternalException or System.Security.SecurityException)
        {
            return null;
        }
    }
}
