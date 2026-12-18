using System.IO;
using LocalDm.App.ViewModels;
using LocalDm.Core.Tablet;

namespace LocalDm.App.PcUi;

public sealed record PcCoverInput(PcPackageKey Package, string Action, int Index, string Ticket);
internal sealed record PcCoverResult(PcPackageKey Key, bool External, string? CoverUrl, string? AccentColor,
    string? Preview, string? Ticket, int Index, int Count);

/// <summary>仅限本机剧本详情。原图只在宿主内读取，预览票据只可用一次，且必须与预览的包及原画相同。</summary>
internal sealed class LibraryCoverPicker
{
    private sealed record Pending(LibraryPackageRow Row, TabletAsset? Asset, byte[] Png, string Ticket);
    private Pending? _pending;

    internal PcCoverResult? Run(LibraryViewModel library, PcCoverInput input, Func<string?> pick)
    {
        var row = LibraryPreviewProjection.MatchSingle(library.Packages, input.Package);
        if (row is null || string.IsNullOrEmpty(row.FilePath)) return null;
        var packages = Path.GetDirectoryName(Path.GetFullPath(row.FilePath))!;
        var root = CoverSelectionStore.Root(packages, row.Package);
        var original = row.ApprovedCover;
        var external = CoverSelectionStore.External(root, row.Package);
        var pending = _pending;
        _pending = null;
        PcCoverResult Result(PublicCover? cover, string? preview = null, int index = 0, int count = 0) =>
            new(input.Package, external, cover?.Url, cover?.Palette?.Dark.High, preview, _pending?.Ticket, index, count);

        if (external) return input.Action == "browse" ? Result(original) : null;
        if (input.Action is "apply" or "reset")
        {
            if (input.Action == "apply" && (pending is null || pending.Ticket != input.Ticket
                || !ReferenceEquals(row, pending.Row))) return null;
            if (input.Action == "reset" && original is null && !File.Exists(CoverSelectionStore.FileFor(root, row.Package))) return null;
            var selected = input.Action == "apply" ? pending : null;
            var cover = input.Action == "apply"
                ? CoverSelectionStore.Save(packages, row.Package, selected?.Png, selected?.Asset)
                : ResetToDefault(packages, row.Package);
            library.ReplaceCover(row with { Artwork = cover });
            return Result(cover);
        }

        TabletAsset? asset = null;
        string? path;
        var count = 0;
        if (input.Action == "browse")
        {
            var options = ReviewedArtwork.Eligible(row.Package);
            count = options.Count;
            if (count == 0) return Result(original);
            if (input.Index < 0 || input.Index >= count) return null;
            asset = options[input.Index];
            path = ReviewedArtwork.Resolve(root, row.Package, asset);
        }
        else if (input.Action == "pick")
        {
            path = pick();
            if (path is null) return Result(original);
            if (!ReferenceEquals(row, LibraryPreviewProjection.MatchSingle(library.Packages, input.Package))) return null;
        }
        else return null;

        var png = ReviewedArtwork.Read(path, asset?.ContentHash);
        var preview = PublicCoverImage.Create(png).Url;
        _pending = new Pending(row, asset, png, Guid.NewGuid().ToString("N"));
        return Result(original, preview, input.Index, count);
    }

    private static PublicCover? ResetToDefault(string packages, LocalDm.Core.Domain.ScriptPackage package)
    {
        CoverSelectionStore.Save(packages, package, null, null);
        return PublicCoverStore.Load(packages, package);
    }
}
