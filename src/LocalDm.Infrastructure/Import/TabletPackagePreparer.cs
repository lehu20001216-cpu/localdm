using System.Security.Cryptography;
using System.Text;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.Infrastructure.Import;

/// <summary>
/// 给已经冻结的剧本包准备平板清单与资产。
///
/// 只处理经人确认「一张卡一个文件」的材料：按文件名里的编号配正面与卡背。
/// 未确认版式、配不唯一、缺正面或文件对不上的组一律保持未准备好 ——
/// 不用整页图代替单张，也不把没配好的卡混在可用的组里发出去。
///
/// 资产按内容指纹单独存放：换一版包不会覆盖上一版的图，旧页面也取不到新局的同号卡。
/// </summary>
public static class TabletPackagePreparer
{
    /// <summary>PDF 页卡的渲染配方，进资产指纹：换配方就换资产目录。</summary>
    private const string PdfPageRecipe = "pdf-page-card-v1|Windows.Data.Pdf-192dpi-PNG";

    private const string PdfSheetRecipe = "pdf-sheet-card-v1|Windows.Data.Pdf-192dpi-PNG";

    /// <summary>
    /// 准备清单并把资产落盘。
    ///
    /// <paramref name="assetsBaseDirectory"/> 是资产总目录；本次的资产落在它下面的
    /// 「内容指纹」子目录里。返回的清单带着同一个指纹。
    /// 只有 <paramref name="confirmedSingleCardMaterialIds"/> 明确列出的材料组才按单卡文件处理；
    /// 省略时所有未知版式都暂停。
    /// <paramref name="pdfCardSheets"/> 按 PDF 内容 hash 给出量好的整版页，命中的页逐格切成单卡。
    /// </summary>
    public static TabletManifest Prepare(
        ScriptPackage package,
        string assetsBaseDirectory,
        IReadOnlySet<string>? confirmedSingleCardMaterialIds = null,
        IReadOnlyDictionary<string, IReadOnlyList<PdfCardSheet>>? pdfCardSheets = null,
        bool allowPublicHandbook = false)
    {
        ArgumentNullException.ThrowIfNull(package);
        ArgumentException.ThrowIfNullOrWhiteSpace(assetsBaseDirectory);

        var confirmedGroups = confirmedSingleCardMaterialIds is null
            ? new HashSet<string>(StringComparer.Ordinal)
            : new HashSet<string>(confirmedSingleCardMaterialIds, StringComparer.Ordinal);
        var packageGroups = package.Materials.Select(material => material.MaterialId).ToHashSet(StringComparer.Ordinal);
        if (confirmedGroups.Any(group => !packageGroups.Contains(group)))
        {
            throw new ArgumentException("单卡确认中包含剧本包没有的材料组。", nameof(confirmedSingleCardMaterialIds));
        }

        var files = package.SourceFiles.ToDictionary(f => f.FileId, StringComparer.Ordinal);
        var spans = package.Spans.ToDictionary(s => s.SpanId, StringComparer.Ordinal);

        var cards = new Dictionary<string, TabletCard>(StringComparer.Ordinal);
        var assets = new Dictionary<string, TabletAsset>(StringComparer.Ordinal);
        var groups = new Dictionary<string, TabletGroupPreparationState>(StringComparer.Ordinal);

        // 先把每组的配对结果与资产计划算出来：资产指纹要按全部资产的 hash 算。
        var plans = new List<CardPlan>();

        foreach (var material in package.Materials)
        {
            var groupFiles = material.SourceSpanIds
                .Select(id => spans.TryGetValue(id, out var span) ? files.GetValueOrDefault(span.FileId) : null)
                .Where(f => f is not null)
                .Select(f => f!)
                .ToArray();

            // shortcut: 只有整组都是 PDF 才按页出卡；PDF 与图片混放的组仍走下面的配对，会判配不上，遇到再拆。
            var distinctFiles = groupFiles.DistinctBy(f => f.FileId).ToArray();
            if (distinctFiles.Length > 0 && distinctFiles.All(f => ScriptFileTypes.IsPdf(f.PrivatePath)))
            {
                PlanPdfPages(material.MaterialId, distinctFiles, plans, cards, groups, pdfCardSheets);
                continue;
            }

            var candidates = TabletAssetBuilder.PairSingleCards(groupFiles.Select(f => f.PrivatePath).ToArray());
            var notReady = 0;
            TabletNotReadyReason? firstReason = null;

            if (!confirmedGroups.Contains(material.MaterialId))
            {
                foreach (var candidate in candidates)
                {
                    var cardId = CardId(material.MaterialId, candidate.SourceOrder);
                    cards[cardId] = UnavailableCard(
                        cardId,
                        material.MaterialId,
                        candidate,
                        TabletNotReadyReason.CropUnconfirmed);
                }

                groups[material.MaterialId] = new TabletGroupPreparationState
                {
                    GroupName = material.MaterialId,
                    Readiness = TabletGroupReadiness.NotReady,
                    Reason = TabletNotReadyReason.CropUnconfirmed,
                    NotReadyCardCount = candidates.Count,
                };
                continue;
            }

            foreach (var candidate in candidates)
            {
                var cardId = CardId(material.MaterialId, candidate.SourceOrder);
                if (!candidate.IsConsistent || candidate.FrontPath is null)
                {
                    notReady++;
                    var reason = candidate.Conflicts.Count > 0
                        ? candidate.Conflicts[0]
                        : TabletNotReadyReason.MissingFront;
                    firstReason ??= reason;

                    // 配不出来的卡也要进清单：目录里要让人看得到「这一组有问题」，
                    // 只是标成不可用、点不开。少了它，这一组在平板上就像根本不存在。
                    cards[cardId] = new TabletCard
                    {
                        CardId = cardId,
                        DisplayName = DisplayName(candidate.FrontPath ?? candidate.BackPath ?? cardId),
                        GroupName = material.MaterialId,
                        SourceOrder = candidate.SourceOrder,
                        FrontAssetId = cardId + "-front",
                        BackAssetId = candidate.BackPath is null ? null : cardId + "-back",
                        PreparationState = TabletCardPreparationState.NotReady,
                        NotReadyReason = reason,
                        SourceFileName = Path.GetFileNameWithoutExtension(
                            candidate.FrontPath ?? candidate.BackPath ?? cardId),
                    };
                    continue;
                }

                var frontFile = files.Values.FirstOrDefault(f =>
                    string.Equals(f.PrivatePath, candidate.FrontPath, StringComparison.Ordinal));
                if (frontFile is null || !File.Exists(frontFile.PrivatePath))
                {
                    notReady++;
                    firstReason ??= TabletNotReadyReason.AssetMissing;
                    cards[cardId] = UnavailableCard(cardId, material.MaterialId, candidate, TabletNotReadyReason.AssetMissing);
                    continue;
                }

                // 源文件被换过就不能分发：包里记的是旧 hash，对不上说明这份材料已经变了。
                var frontHash = TabletAssetBuilder.ComputeFileHash(frontFile.PrivatePath);
                if (!string.Equals(frontHash, frontFile.ContentHash, StringComparison.OrdinalIgnoreCase))
                {
                    notReady++;
                    firstReason ??= TabletNotReadyReason.AssetMissing;
                    cards[cardId] = UnavailableCard(cardId, material.MaterialId, candidate, TabletNotReadyReason.AssetMissing);
                    continue;
                }

                var frontAssetId = cardId + "-front";
                var frontExtension = Path.GetExtension(frontFile.PrivatePath).TrimStart('.').ToLowerInvariant();
                var frontRelative = TabletAssetBuilder.SingleAssetRelativePath(frontAssetId, frontExtension);

                var plan = new CardPlan
                {
                    CardId = cardId,
                    // 分组名用 MaterialId：Label 是给人看的装饰（带「线索卡牌：」与页数），
                    // 拿它当分组名会在平板目录里套出一层括号。
                    GroupName = material.MaterialId,
                    SourceOrder = candidate.SourceOrder,
                    DisplayName = DisplayName(candidate.FrontPath),
                    SourceFileId = frontFile.FileId,
                    SourceFileName = Path.GetFileNameWithoutExtension(candidate.FrontPath),
                    FrontAssetId = frontAssetId,
                    FrontPath = candidate.FrontPath,
                    FrontHash = frontHash,
                    FrontRelativePath = frontRelative,
                    FrontExtension = frontExtension,
                };

                if (candidate.BackPath is not null)
                {
                    var backFile = files.Values.FirstOrDefault(f =>
                        string.Equals(f.PrivatePath, candidate.BackPath, StringComparison.Ordinal));
                    if (backFile is null || !File.Exists(backFile.PrivatePath))
                    {
                        notReady++;
                        firstReason ??= TabletNotReadyReason.AssetMissing;
                        cards[cardId] = UnavailableCard(
                            cardId,
                            material.MaterialId,
                            candidate,
                            TabletNotReadyReason.AssetMissing);
                        continue;
                    }

                    var backHash = TabletAssetBuilder.ComputeFileHash(backFile.PrivatePath);
                    if (!string.Equals(backHash, backFile.ContentHash, StringComparison.OrdinalIgnoreCase))
                    {
                        notReady++;
                        firstReason ??= TabletNotReadyReason.AssetMissing;
                        cards[cardId] = UnavailableCard(
                            cardId,
                            material.MaterialId,
                            candidate,
                            TabletNotReadyReason.AssetMissing);
                        continue;
                    }

                    var backAssetId = cardId + "-back";
                    var backExtension = Path.GetExtension(backFile.PrivatePath).TrimStart('.').ToLowerInvariant();
                    plan.BackAssetId = backAssetId;
                    plan.BackSourceFileId = backFile.FileId;
                    plan.BackPath = backFile.PrivatePath;
                    plan.BackHash = backHash;
                    plan.BackExtension = backExtension;
                    plan.BackRelativePath = TabletAssetBuilder.SingleAssetRelativePath(backAssetId, backExtension);
                }

                plans.Add(plan);
            }

            // 分组状态与卡用同一个分组名（MaterialId）：两边对不上，
            // 查组就会查不到，整组会被当成没准备好。
            groups[material.MaterialId] = new TabletGroupPreparationState
            {
                GroupName = material.MaterialId,
                Readiness = notReady == 0 && candidates.Count > 0
                    ? TabletGroupReadiness.Ready
                    : TabletGroupReadiness.NotReady,
                Reason = notReady == 0 && candidates.Count > 0
                    ? null
                    : firstReason ?? TabletNotReadyReason.AssetMissing,
                NotReadyCardCount = notReady,
            };
        }

        var roleSourceFingerprint = RoleSourceAssetBuilder.SourceFingerprint(package);
        var fingerprint = Fingerprint(plans, roleSourceFingerprint);
        var assetRoot = Path.Combine(assetsBaseDirectory, fingerprint);
        Directory.CreateDirectory(assetRoot);
        var roleAssets = RoleSourceAssetBuilder.Materialize(package, assetRoot);
        var handbookAssets = allowPublicHandbook
            ? RoleSourceAssetBuilder.MaterializeHandbook(package, assetRoot)
            : [];
        var truthAssets = RoleSourceAssetBuilder.MaterializeTruth(package, assetRoot);

        var plannedPaths = new List<string>();
        var plannedAssetIds = new List<string>();
        foreach (var plan in plans)
        {
            plannedPaths.Add(plan.FrontRelativePath);
            plannedAssetIds.Add(plan.FrontAssetId);
            if (plan.BackRelativePath is not null && plan.BackAssetId is not null)
            {
                plannedPaths.Add(plan.BackRelativePath);
                plannedAssetIds.Add(plan.BackAssetId);
            }
        }

        foreach (var roleAsset in roleAssets.Concat(handbookAssets).Concat(truthAssets))
        {
            plannedPaths.Add(roleAsset.RelativePath);
            plannedAssetIds.Add(roleAsset.AssetId);
        }

        EnsureUniqueRelativePaths(plannedPaths);
        if (plannedAssetIds.Distinct(StringComparer.Ordinal).Count() != plannedAssetIds.Count)
        {
            throw new InvalidOperationException("多个平板资产使用了同一个资产 ID。");
        }

        foreach (var roleAsset in roleAssets.Concat(handbookAssets).Concat(truthAssets))
        {
            assets.Add(roleAsset.AssetId, roleAsset);
        }

        // PDF 每个文件只打开一次，把用到的页一起渲染。
        var renderedPages = plans
            .Where(plan => plan.PdfSource is not null)
            .GroupBy(plan => plan.PdfSource!.FileId, StringComparer.Ordinal)
            .ToDictionary(
                group => group.Key,
                group => RoleSourceAssetBuilder
                    .RenderPdfPages(
                        group.First().PdfSource!,
                        [.. group.SelectMany(plan => plan.BackPdfGrid is null ? [plan.PdfPage] : new[] { plan.PdfPage, plan.BackPdfPage }).Distinct()])
                    .ToDictionary(page => page.PageNumber, page => page.Png),
                StringComparer.Ordinal);
        // 整版页要切好几格：每页只解码一次。
        var decodedPages = new Dictionary<(string FileId, int Page), RasterImage>();
        RasterImage Decoded(SourceFile pdf, int page)
        {
            if (!decodedPages.TryGetValue((pdf.FileId, page), out var image))
            {
                using var stream = new MemoryStream(renderedPages[pdf.FileId][page]);
                image = RasterImage.Load(stream);
                decodedPages[(pdf.FileId, page)] = image;
            }

            return image;
        }

        foreach (var plan in plans)
        {
            var front = plan.PdfSource is { } pdf
                ? plan.PdfGrid is { } grid
                    ? WritePdfSheetAsset(assetRoot, plan.FrontAssetId, plan.FrontRelativePath, pdf, plan.PdfPage, Decoded(pdf, plan.PdfPage), grid, TabletAssetKind.CardFront)
                    : WritePdfPageAsset(assetRoot, plan, pdf, renderedPages[pdf.FileId][plan.PdfPage])
                : TabletAssetBuilder.MaterializeSingle(
                    assetRoot,
                    plan.FrontAssetId,
                    plan.SourceFileId,
                    plan.FrontPath,
                    TabletAssetKind.CardFront);
            assets.Add(plan.FrontAssetId, front);

            if (plan.BackPdfGrid is { } backGrid && plan.PdfSource is { } sheetPdf)
            {
                assets.Add(plan.BackAssetId!, WritePdfSheetAsset(
                    assetRoot, plan.BackAssetId!, plan.BackRelativePath!, sheetPdf, plan.BackPdfPage,
                    Decoded(sheetPdf, plan.BackPdfPage), backGrid, TabletAssetKind.CardBack));
            }
            else if (plan.BackAssetId is not null
                && plan.BackSourceFileId is not null
                && plan.BackPath is not null)
            {
                var back = TabletAssetBuilder.MaterializeSingle(
                    assetRoot,
                    plan.BackAssetId,
                    plan.BackSourceFileId,
                    plan.BackPath,
                    TabletAssetKind.CardBack);
                assets.Add(plan.BackAssetId, back);
            }

            cards[plan.CardId] = new TabletCard
            {
                CardId = plan.CardId,
                DisplayName = plan.DisplayName,
                GroupName = plan.GroupName,
                SourceOrder = plan.SourceOrder,
                FrontAssetId = plan.FrontAssetId,
                BackAssetId = plan.BackAssetId,
                PreparationState = TabletCardPreparationState.Ready,
                SourceFileId = plan.SourceFileId,
                SourceFileName = plan.SourceFileName,
            };
        }

        return new TabletManifest
        {
            ManifestVersion = TabletManifest.CurrentManifestVersion,
            AssetRootFingerprint = fingerprint,
            Cards = cards,
            Groups = groups,
            Assets = assets,
            HandbookPageAssetIds = [],
            PublicHandbookPageAssetIds = [.. handbookAssets.Select(asset => asset.AssetId)],
            TruthPageAssetIds = [.. truthAssets.Select(asset => asset.AssetId)],
            PreparedAt = DateTimeOffset.UtcNow,
        };
    }

    /// <summary>
    /// 资产目录的内容指纹：按「相对路径 + 内容 hash」排序后取 SHA-256。
    /// 同样的资产内容永远得到同一个指纹，资产目录因此可以复用而不会串。
    /// </summary>
    private static string Fingerprint(IReadOnlyList<CardPlan> plans, string roleSourceFingerprint)
    {
        var lines = new List<string> { $"role-source={roleSourceFingerprint}" };
        foreach (var plan in plans)
        {
            lines.Add($"{plan.FrontRelativePath}={plan.FrontHash}");
            if (plan.BackRelativePath is not null && plan.BackHash is not null)
            {
                lines.Add($"{plan.BackRelativePath}={plan.BackHash}");
            }
        }

        lines.Sort(StringComparer.Ordinal);
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(string.Join('\n', lines))));
    }

    /// <summary>
    /// 整组都是 PDF 的材料组：每一页就是一张单页卡，没有卡背，也没有切片要确认。
    /// 卡名只用页序，不取识别出来的文字，避免泄露内容。
    /// 有量好的整版页（<see cref="PdfCardSheet"/>）时，那两页逐格切成单卡：
    /// 卡背当「正面」进列表、卡面当「背面」，玩家先看到房号等标签，翻面才看到线索。
    /// </summary>
    private static void PlanPdfPages(
        string materialId,
        IReadOnlyList<SourceFile> pdfs,
        List<CardPlan> plans,
        Dictionary<string, TabletCard> cards,
        Dictionary<string, TabletGroupPreparationState> groups,
        IReadOnlyDictionary<string, IReadOnlyList<PdfCardSheet>>? pdfCardSheets)
    {
        var order = 0;
        var notReady = 0;
        foreach (var pdf in pdfs)
        {
            // 源文件被换过就不能分发：包里记的是旧 hash。
            var intact = File.Exists(pdf.PrivatePath)
                && string.Equals(
                    TabletAssetBuilder.ComputeFileHash(pdf.PrivatePath),
                    pdf.ContentHash,
                    StringComparison.OrdinalIgnoreCase);
            var sheets = pdfCardSheets?.GetValueOrDefault(pdf.ContentHash) ?? [];
            RequireValidSheets(sheets, pdf);

            for (var page = 1; page <= pdf.PageCount; page++)
            {
                var sheet = sheets.FirstOrDefault(s => s.BackPage == page || s.FacePage == page);
                if (sheet is not null && page != Math.Min(sheet.BackPage, sheet.FacePage))
                {
                    continue;
                }

                IReadOnlyList<GridSlot?> slots = sheet is null ? [null] : [.. sheet.EffectiveSlots().Select(s => (GridSlot?)s)];
                foreach (var slot in slots)
                {
                    order++;
                    var cardId = CardId(materialId, order);
                    var frontAssetId = cardId + "-front";
                    var displayName = sheet is null ? $"第 {order} 页" : $"第 {order} 张";
                    var sourceName = Path.GetFileNameWithoutExtension(pdf.PrivatePath);
                    if (!intact)
                    {
                        notReady++;
                        cards[cardId] = new TabletCard
                        {
                            CardId = cardId,
                            DisplayName = displayName,
                            GroupName = materialId,
                            SourceOrder = order,
                            FrontAssetId = frontAssetId,
                            BackAssetId = null,
                            PreparationState = TabletCardPreparationState.NotReady,
                            NotReadyReason = TabletNotReadyReason.AssetMissing,
                            SourceFileName = sourceName,
                        };
                        continue;
                    }

                    if (sheet is null || slot is not { } cell)
                    {
                        plans.Add(new CardPlan
                        {
                            CardId = cardId,
                            GroupName = materialId,
                            SourceOrder = order,
                            DisplayName = displayName,
                            SourceFileId = pdf.FileId,
                            SourceFileName = sourceName,
                            FrontAssetId = frontAssetId,
                            FrontPath = pdf.PrivatePath,
                            FrontHash = $"{pdf.ContentHash}#p{page}|{PdfPageRecipe}",
                            FrontRelativePath = TabletAssetBuilder.SingleAssetRelativePath(frontAssetId, "png"),
                            FrontExtension = "png",
                            PdfSource = pdf,
                            PdfPage = page,
                        });
                        continue;
                    }

                    var backAssetId = cardId + "-back";
                    plans.Add(new CardPlan
                    {
                        CardId = cardId,
                        GroupName = materialId,
                        SourceOrder = order,
                        DisplayName = displayName,
                        SourceFileId = pdf.FileId,
                        SourceFileName = sourceName,
                        FrontAssetId = frontAssetId,
                        FrontPath = pdf.PrivatePath,
                        FrontHash = SheetHash(pdf, sheet.BackPage, sheet.BackRegion, cell),
                        FrontRelativePath = TabletAssetBuilder.SingleAssetRelativePath(frontAssetId, "png"),
                        FrontExtension = "png",
                        PdfSource = pdf,
                        PdfPage = sheet.BackPage,
                        PdfGrid = sheet.Layout(sheet.BackRegion, cell),
                        BackAssetId = backAssetId,
                        BackSourceFileId = pdf.FileId,
                        BackPath = pdf.PrivatePath,
                        BackHash = SheetHash(pdf, sheet.FacePage, sheet.FaceRegion, cell),
                        BackRelativePath = TabletAssetBuilder.SingleAssetRelativePath(backAssetId, "png"),
                        BackExtension = "png",
                        BackPdfPage = sheet.FacePage,
                        BackPdfGrid = sheet.Layout(sheet.FaceRegion, cell),
                    });
                }
            }
        }

        groups[materialId] = new TabletGroupPreparationState
        {
            GroupName = materialId,
            Readiness = notReady == 0 && order > 0 ? TabletGroupReadiness.Ready : TabletGroupReadiness.NotReady,
            Reason = notReady == 0 && order > 0 ? null : TabletNotReadyReason.AssetMissing,
            NotReadyCardCount = notReady,
        };
    }

    private static string SheetHash(SourceFile pdf, int page, PixelRegion region, GridSlot slot) =>
        $"{pdf.ContentHash}#p{page}|{region.X},{region.Y},{region.Width},{region.Height}|r{slot.Row}c{slot.Column}|{PdfSheetRecipe}";

    /// <summary>手写的版式错了就直接报出来：页号越界、正背同页或一页用了两次都不猜。</summary>
    private static void RequireValidSheets(IReadOnlyList<PdfCardSheet> sheets, SourceFile pdf)
    {
        var pages = sheets.SelectMany(s => new[] { s.BackPage, s.FacePage }).ToArray();
        if (pages.Any(page => page < 1 || page > pdf.PageCount)
            || pages.Distinct().Count() != pages.Length
            || sheets.Any(s => s.Rows < 1 || s.Columns < 1))
        {
            throw new InvalidDataException($"card-sheets.json 里 {pdf.FileId} 的整版页设置不对：页号越界、重复或行列数无效。");
        }
    }

    private static TabletAsset WritePdfSheetAsset(
        string assetRoot,
        string assetId,
        string relativePath,
        SourceFile pdf,
        int page,
        RasterImage sheet,
        GridLayout layout,
        TabletAssetKind kind)
    {
        var cut = Assert1(GridCardCropper.Crop(sheet, layout));
        var file = Path.Combine(assetRoot, relativePath.Replace('/', Path.DirectorySeparatorChar));
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        File.WriteAllBytes(file, cut.Png);

        return new TabletAsset
        {
            AssetId = assetId,
            RelativePath = relativePath,
            ContentHash = PngCodec.Sha256(cut.Png),
            Kind = kind,
            SourceFileId = pdf.FileId,
            SourceContentHash = pdf.ContentHash,
            SourcePageNumber = page,
            GridRows = layout.Rows,
            GridColumns = layout.Columns,
            GridMirrorHorizontally = false,
            GridRegion = layout.Region,
            CropRegion = cut.Region,
            Slot = cut.Slot,
        };

        static CroppedCard Assert1(IReadOnlyList<CroppedCard> cuts) =>
            cuts.Count == 1 ? cuts[0] : throw new InvalidOperationException("一格只该切出一张卡。");
    }

    private static TabletAsset WritePdfPageAsset(string assetRoot, CardPlan plan, SourceFile pdf, byte[] png)
    {
        var file = Path.Combine(assetRoot, plan.FrontRelativePath.Replace('/', Path.DirectorySeparatorChar));
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        File.WriteAllBytes(file, png);

        return new TabletAsset
        {
            AssetId = plan.FrontAssetId,
            RelativePath = plan.FrontRelativePath,
            ContentHash = PngCodec.Sha256(png),
            Kind = TabletAssetKind.CardFront,
            SourceFileId = pdf.FileId,
            SourceContentHash = pdf.ContentHash,
            SourcePageNumber = plan.PdfPage,
        };
    }

    private static void EnsureUniqueRelativePaths(IReadOnlyList<string> paths)
    {
        var unique = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var path in paths)
        {
            if (!unique.Add(path.Replace('\\', '/')))
            {
                throw new InvalidOperationException("多个平板资产对应同一个相对路径。");
            }
        }
    }

    /// <summary>
    /// 卡片 ID：组 + 来源编号。同一张卡重新准备也保持不变，
    /// 玩家点选与取图都靠它，换名不会换错卡。
    /// </summary>
    private static string CardId(string materialId, int sourceOrder) => $"{materialId}-{sourceOrder}";

    /// <summary>
    /// 不可用的卡：进目录、点不开，但玩家看得到「这一组有问题」。
    /// </summary>
    private static TabletCard UnavailableCard(
        string cardId,
        string groupName,
        SingleCardCandidate candidate,
        TabletNotReadyReason reason) => new()
        {
            CardId = cardId,
            DisplayName = DisplayName(candidate.FrontPath ?? candidate.BackPath ?? cardId),
            GroupName = groupName,
            SourceOrder = candidate.SourceOrder,
            FrontAssetId = cardId + "-front",
            BackAssetId = candidate.BackPath is null ? null : cardId + "-back",
            PreparationState = TabletCardPreparationState.NotReady,
            NotReadyReason = reason,
            SourceFileName = Path.GetFileNameWithoutExtension(
                candidate.FrontPath ?? candidate.BackPath ?? cardId),
        };

    /// <summary>
    /// 公开名称：卡面自己印的编号优先（文件名里的数字部分），
    /// 没有编号就用原文件名。分组名另外给，目录里同名卡靠它区分。
    /// </summary>
    private static string DisplayName(string frontPath)
    {
        var name = Path.GetFileNameWithoutExtension(frontPath);
        var digits = new string([.. name.Where(char.IsAsciiDigit)]);
        return digits.Length > 0 ? digits : name;
    }

    private sealed class CardPlan
    {
        public required string CardId { get; init; }
        public required string GroupName { get; init; }
        public required int SourceOrder { get; init; }
        public required string DisplayName { get; init; }
        public required string SourceFileId { get; init; }
        public required string SourceFileName { get; init; }
        public required string FrontAssetId { get; init; }
        public required string FrontPath { get; init; }
        public required string FrontHash { get; init; }
        public required string FrontRelativePath { get; init; }
        public required string FrontExtension { get; init; }
        public string? BackAssetId { get; set; }
        public string? BackSourceFileId { get; set; }
        public string? BackPath { get; set; }
        public string? BackHash { get; set; }
        public string? BackRelativePath { get; set; }
        public string? BackExtension { get; set; }
        public SourceFile? PdfSource { get; init; }
        public int PdfPage { get; init; }
        public GridLayout? PdfGrid { get; init; }
        public int BackPdfPage { get; init; }
        public GridLayout? BackPdfGrid { get; init; }
    }
}
