using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.Infrastructure.Import;

/// <summary>整版的一面：哪个文件的第几页（图片为 1）。</summary>
public sealed record SheetSide(SourceFile File, int Page)
{
    public RasterImage Load() => ScriptFileTypes.IsPdf(File.PrivatePath)
        ? RasterImage.Load(new MemoryStream(RoleSourceAssetBuilder.RenderPdfPages(File, [Page])[0].Png))
        : RasterImage.Load(File.PrivatePath);
}

/// <summary>
/// 导入向导里要确认的一版：列表面、卡面、自动检测结果，以及以前确认过的版式（按 hash 读回）。
/// 列表面是先给玩家看的那面（标签、卡背），卡面是翻过来才看到的内容。
/// </summary>
public sealed record SheetProposal
{
    public required string GroupName { get; init; }

    /// <summary>给人看的名字：图片是去掉正反标记的文件名，PDF 是「文件名 第 a–b 页」。</summary>
    public required string Name { get; init; }

    public required SheetSide Listed { get; init; }

    public SheetSide? Face { get; init; }

    public required DetectedSheet Detected { get; init; }

    public CardSheet? Saved { get; init; }

    /// <summary>
    /// 按人确认的值生成要保存的版式。<paramref name="flipped"/> 为真时列表面和卡面对调（区域、页也跟着换）。
    /// </summary>
    public (string Key, CardSheet Sheet) ToSheet(
        bool flipped,
        int rows,
        int columns,
        IReadOnlyList<GridSlot> slots,
        bool mirrored,
        bool requiresGrant,
        IReadOnlyDictionary<string, string> recipients)
    {
        var (listed, face) = flipped && Face is not null ? (Face, Listed) : (Listed, Face);
        var (backRegion, faceRegion) = flipped && Face is not null
            ? (Detected.FaceRegion, Detected.BackRegion)
            : (Detected.BackRegion, Detected.FaceRegion);
        return (listed.File.ContentHash, new CardSheet
        {
            BackPage = listed.Page,
            FacePage = face?.Page ?? listed.Page,
            Rows = rows,
            Columns = columns,
            BackRegion = backRegion,
            FaceRegion = faceRegion,
            Slots = slots,
            FaceFileHash = face is null || face.File.FileId == listed.File.FileId ? null : face.File.ContentHash,
            FaceMirrored = mirrored,
            RequiresGrant = requiresGrant,
            Recipients = recipients,
        });
    }

    /// <summary>这一版在版式文件里可能用到的键：翻转前后两面的 hash，保存前都先删掉。</summary>
    public IEnumerable<string> Keys => Face is null ? [Listed.File.ContentHash] : [Listed.File.ContentHash, Face.File.ContentHash];
}

/// <summary>
/// 给导入向导列出每个线索组要确认的整版。只读源文件、算 hash 和检测网格，不写任何东西。
/// </summary>
public static class CardSheetProposals
{
    public static IReadOnlyList<SheetProposal> Propose(
        ScriptPackage package,
        IReadOnlyDictionary<string, IReadOnlyList<CardSheet>> saved)
    {
        ArgumentNullException.ThrowIfNull(package);
        var files = package.SourceFiles.ToDictionary(f => f.FileId, StringComparer.Ordinal);
        var byPath = package.SourceFiles.GroupBy(f => f.PrivatePath, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.First(), StringComparer.Ordinal);
        var spans = package.Spans.ToDictionary(s => s.SpanId, StringComparer.Ordinal);
        var textByPath = TabletPackagePreparer.TextLengthByPath(package);
        var textByPage = package.Spans
            .GroupBy(s => (s.FileId, s.PageNumber))
            .ToDictionary(g => g.Key, g => g.Sum(s => s.OriginalText.Length));
        var proposals = new List<SheetProposal>();

        foreach (var material in package.Materials)
        {
            var groupFiles = material.SourceSpanIds
                .Select(id => spans.TryGetValue(id, out var span) ? files.GetValueOrDefault(span.FileId) : null)
                .OfType<SourceFile>()
                .DistinctBy(f => f.FileId)
                .Where(f => File.Exists(f.PrivatePath))
                .ToArray();
            if (groupFiles.Length == 0)
            {
                continue;
            }

            if (groupFiles.All(f => ScriptFileTypes.IsPdf(f.PrivatePath)))
            {
                foreach (var pdf in groupFiles)
                {
                    proposals.AddRange(PdfProposals(material.MaterialId, pdf, saved, textByPage));
                }

                continue;
            }

            var candidates = TabletAssetBuilder.PairSingleCards(
                [.. groupFiles.Select(f => f.PrivatePath)],
                path => textByPath.GetValueOrDefault(path));
            foreach (var candidate in candidates.Where(c => c.IsConsistent && c.FrontPath is not null))
            {
                var front = byPath[candidate.FrontPath!];
                var back = candidate.BackPath is null ? null : byPath[candidate.BackPath];
                // 默认列表面是卡背（字少的那面），卡面翻过来看；以前确认过的方向优先。
                var (listed, face) = back is null ? (front, (SourceFile?)null) : (back, front);
                CardSheet? previous = null;
                foreach (var (l, f) in new[] { (listed, face), (face, listed) })
                {
                    if (l is not null && saved.TryGetValue(l.ContentHash, out var sheets) && sheets.Count == 1
                        && string.Equals(sheets[0].FaceFileHash, f?.ContentHash, StringComparison.OrdinalIgnoreCase))
                    {
                        (listed, face, previous) = (l, f, sheets[0]);
                        break;
                    }
                }

                var listedSide = new SheetSide(listed, 1);
                var faceSide = face is null ? null : new SheetSide(face, 1);
                proposals.Add(new SheetProposal
                {
                    GroupName = material.MaterialId,
                    Name = candidate.Stem,
                    Listed = listedSide,
                    Face = faceSide,
                    Detected = CardSheetDetector.Detect(listedSide.Load(), faceSide?.Load()),
                    Saved = previous,
                });
            }
        }

        return proposals;
    }

    /// <summary>
    /// PDF：确认过的整版照旧列出；没确认过的按（1,2）（3,4）… 两页一对检测，检测出不止一张卡才提出来，
    /// 否则还是「一页一张卡」。哪页是列表面按识别字数猜：字少的是列表面。
    /// </summary>
    private static IEnumerable<SheetProposal> PdfProposals(
        string groupName,
        SourceFile pdf,
        IReadOnlyDictionary<string, IReadOnlyList<CardSheet>> saved,
        IReadOnlyDictionary<(string FileId, int Page), int> textByPage)
    {
        var name = Path.GetFileNameWithoutExtension(pdf.PrivatePath);
        if (saved.TryGetValue(pdf.ContentHash, out var sheets))
        {
            foreach (var sheet in sheets.Where(s => s.FaceFileHash is null))
            {
                var listed = new SheetSide(pdf, sheet.BackPage);
                var face = new SheetSide(pdf, sheet.FacePage);
                yield return new SheetProposal
                {
                    GroupName = groupName,
                    Name = $"{name} 第 {sheet.BackPage}/{sheet.FacePage} 页",
                    Listed = listed,
                    Face = face,
                    Detected = new DetectedSheet(sheet.Rows, sheet.Columns, sheet.BackRegion, sheet.FaceRegion, sheet.EffectiveSlots(), sheet.FaceMirrored),
                    Saved = sheet,
                };
            }

            yield break;
        }

        for (var page = 1; page + 1 <= pdf.PageCount; page += 2)
        {
            var (a, b) = (page, page + 1);
            if (textByPage.GetValueOrDefault((pdf.FileId, a)) > textByPage.GetValueOrDefault((pdf.FileId, b)))
            {
                (a, b) = (b, a);
            }

            var listed = new SheetSide(pdf, a);
            var face = new SheetSide(pdf, b);
            var detected = CardSheetDetector.Detect(listed.Load(), face.Load());
            if (detected.CardCount > 1)
            {
                yield return new SheetProposal
                {
                    GroupName = groupName,
                    Name = $"{name} 第 {a}/{b} 页",
                    Listed = listed,
                    Face = face,
                    Detected = detected,
                };
            }
        }
    }
}
