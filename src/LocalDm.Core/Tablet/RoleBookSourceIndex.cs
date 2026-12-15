using System.Runtime.CompilerServices;
using LocalDm.Core.Domain;

namespace LocalDm.Core.Tablet;

/// <summary>原稿页仍按旧版物理顺序取图。封面偏移只用于正文计数，不更改存档、笔迹、PDF 或缓存键。</summary>
public sealed record RoleSourcePage(TabletAsset? Asset, IReadOnlyList<string> SpanIds);

/// <summary>平板和主持的已拆页数共用冻结包的顺序与封面判定；换包后不能沿用旧的偏移。</summary>
public sealed class RoleBookSourceIndex
{
    private static readonly ConditionalWeakTable<ScriptPackage, RoleBookSourceIndex> Cache = new();
    public static RoleBookSourceIndex For(ScriptPackage package) =>
        Cache.GetValue(package, static p => new RoleBookSourceIndex(p));

    public IReadOnlyDictionary<string, IReadOnlyList<RoleSourcePage>> Pages { get; }
    private readonly Dictionary<string, TabletAsset> _covers = new(StringComparer.Ordinal);

    private RoleBookSourceIndex(ScriptPackage package)
    {
        if (package.Tablet is not { } manifest)
        {
            Pages = new Dictionary<string, IReadOnlyList<RoleSourcePage>>();
            return;
        }

        Pages = BuildRoleSourcePages(package, manifest.Assets);
        foreach (var (roleId, pages) in Pages)
        {
            if (pages.Count < 2 || pages.Any(p => p.Asset is null) || pages[0].Asset is not { } first ||
                manifest.PublicRoleIntroductions is not { } intros || !intros.TryGetValue(roleId, out var intro) ||
                !intro.ApprovedForSelection || intro.Status == PublicIntroStatus.PendingReview ||
                intro.ImageAssetId is not { Length: > 0 } id || !manifest.Assets.TryGetValue(id, out var image) ||
                image.AssetId != id || image.Kind != TabletAssetKind.PublicRoleIntroduction ||
                string.IsNullOrWhiteSpace(first.SourceFileId) || first.SourceFileId != image.SourceFileId ||
                first.SourcePageNumber < 1 || first.SourcePageNumber != image.SourcePageNumber ||
                first.SourceContentHash is not { Length: 64 } sourceHash ||
                !sourceHash.Equals(image.SourceContentHash, StringComparison.OrdinalIgnoreCase) ||
                !package.SourceFiles.Any(file => file.FileId == first.SourceFileId &&
                    sourceHash.Equals(file.ContentHash, StringComparison.OrdinalIgnoreCase)) ||
                first.ContentHash is not { Length: 64 } hash ||
                !hash.Equals(image.ContentHash, StringComparison.OrdinalIgnoreCase)) continue;

            _covers.Add(roleId, image);
        }
    }

    public TabletAsset? DuplicateCover(string roleId) => _covers.GetValueOrDefault(roleId);

    public int OpenedBodyCount(string roleId, int physical) =>
        physical > 0 && _covers.ContainsKey(roleId) ? physical - 1 : physical;

    private static IReadOnlyDictionary<string, IReadOnlyList<RoleSourcePage>> BuildRoleSourcePages(
        ScriptPackage package,
        IReadOnlyDictionary<string, TabletAsset> assets)
    {
        var spans = package.Spans.ToDictionary(span => span.SpanId, StringComparer.Ordinal);
        var truthSpanIds = package.Segments
            .Where(s => s.Visibility == SegmentVisibility.Truth)
            .SelectMany(s => s.SourceSpanIds)
            .ToHashSet(StringComparer.Ordinal);
        var truthPages = truthSpanIds
            .Where(spans.ContainsKey)
            .Select(id => (spans[id].FileId, spans[id].PageNumber))
            .ToHashSet();
        var rolePageAssets = assets.Values
            .Where(asset => asset.Kind == TabletAssetKind.RolePage)
            .ToDictionary(asset => (asset.SourceFileId, asset.SourcePageNumber));
        var rolePages = new Dictionary<string, IReadOnlyList<RoleSourcePage>>(StringComparer.Ordinal);

        foreach (var role in package.Roles)
        {
            var bySourcePage = new Dictionary<(string FileId, int PageNumber), List<string>>();
            var pages = new List<RoleSourcePage>();
            foreach (var spanId in role.SourceSpanIds)
            {
                if (!spans.TryGetValue(spanId, out var span))
                {
                    continue;
                }

                var key = (span.FileId, span.PageNumber);
                if (truthSpanIds.Contains(spanId) || truthPages.Contains(key))
                {
                    continue;
                }
                if (!bySourcePage.TryGetValue(key, out var ids))
                {
                    rolePageAssets.TryGetValue(key, out var asset);
                    ids = [];
                    bySourcePage.Add(key, ids);
                    pages.Add(new RoleSourcePage(asset, ids.AsReadOnly()));
                }

                ids.Add(spanId);
            }

            rolePages.Add(role.RoleId, pages.AsReadOnly());
        }

        return rolePages.AsReadOnly();
    }
}
