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
    private const string Prefix = "pc-clue:";
    private static readonly ConditionalWeakTable<LibraryPackageRow, LibraryClueSources> Cache = new();
    private static readonly WicTabletImageScaler Scaler = new();
    private readonly Dictionary<string, TabletCatalogItem> _cards = new(StringComparer.Ordinal);
    private PackageTabletContent? _content;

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
            if (!item.IsAvailable || !TabletQueries.TryResolve(manifest, item.CardId).IsAvailable) continue;
            bool hasBack = item.HasBack && TabletQueries.TryResolve(manifest, item.CardId, TabletCardSide.Back).IsAvailable;
            var id = Prefix + (hasBack ? "two:" : "one:") + PcShellCommandRouter.CardToken(item.CardId);
            _cards.Add(id, item);
            sources.Add(new PcIntroSource(id, $"{sources.Count + 1} · {item.GroupName} · {item.Label}", 1));
        }
        Sources = sources;
    }

    internal string? TryRender(LibraryPackageRow row, string id, int side)
    {
        if (!_cards.TryGetValue(id, out var item) || side is < 1 or > 2 ||
            (side == 2 && !id.StartsWith(Prefix + "two:", StringComparison.Ordinal))) return null;

        var cardSide = side == 1 ? TabletCardSide.Front : TabletCardSide.Back;
        try
        {
            _content ??= new PackageTabletContent(row.Package, TabletAssetRoot.Resolve(row.FilePath, row.Package.Tablet!));
            if (!_content.TryGetCardImage(item.CardId, cardSide, out var source, out var type, out _)) return null;
            // 放大仍可核对细节，但不把整张大扫描原文件送入桌面 WebView。
            var preview = Scaler.ScaleToTabletJpeg(source, type, maxLongEdge: 1200, quality: 85);
            return "data:image/jpeg;base64," + Convert.ToBase64String(preview.Bytes);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or
            InvalidOperationException or NotSupportedException or OverflowException or
            System.Runtime.InteropServices.ExternalException or System.Security.SecurityException)
        {
            return null;
        }
    }
}
