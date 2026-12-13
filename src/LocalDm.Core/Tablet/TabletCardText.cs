using System.Runtime.CompilerServices;
using LocalDm.Core.Domain;

namespace LocalDm.Core.Tablet;

/// <summary>Only a uniquely attributed content page may supply a card's text. Never send a shared sheet.</summary>
public static class TabletCardText
{
    private static readonly ConditionalWeakTable<ScriptPackage, Dictionary<string, string>> Cache = new();

    public static string? For(ScriptPackage package, string id) =>
        Cache.GetValue(package, Build).GetValueOrDefault(id);

    private static Dictionary<string, string> Build(ScriptPackage package)
    {
        var result = new Dictionary<string, string>(StringComparer.Ordinal);
        if (package.Tablet is not { } tablet) return result;

        var spans = package.Spans.ToLookup(span => (span.FileId, span.PageNumber));
        var sources = tablet.Cards.Values.Select(card => (Card: card,
            Asset: tablet.Assets.GetValueOrDefault(card.BackAssetId ?? card.FrontAssetId)))
            .Where(item => item.Asset is not null)
            .GroupBy(item => (item.Asset!.SourceFileId, item.Asset.SourcePageNumber));
        foreach (var page in sources)
        {
            if (page.Count() != 1) continue;
            var (card, asset) = page.First();
            if (asset!.GridRows > 1 || asset.GridColumns > 1) continue;
            var text = string.Join("\n", spans[page.Key].OrderBy(s => s.BlockNumber).Select(s => s.OriginalText));
            if (!string.IsNullOrWhiteSpace(text)) result[card.CardId] = text;
        }
        return result;
    }
}
