using System.Security.Cryptography;
using System.Text;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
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

    private const string ImageSheetRecipe = "image-sheet-card-v1|WIC-PNG";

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
        IReadOnlyDictionary<string, IReadOnlyList<CardSheet>>? pdfCardSheets = null,
        bool allowPublicHandbook = true)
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
        var textByPath = TextLengthByPath(package);
        var roleIds = package.Roles.Select(r => r.RoleId).ToHashSet(StringComparer.Ordinal);
        var sheetsByHash = pdfCardSheets ?? new Dictionary<string, IReadOnlyList<CardSheet>>();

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
                PlanPdfPages(material.MaterialId, distinctFiles, plans, cards, groups, sheetsByHash, roleIds, package.PlayerCount);
                continue;
            }

            var candidates = TabletAssetBuilder.PairSingleCards(
                groupFiles.Select(f => f.PrivatePath).Distinct(StringComparer.Ordinal).ToArray(),
                path => textByPath.GetValueOrDefault(path));
            var notReady = 0;
            // 组里有整版时，卡号按出卡顺序连续编（一版出好几张）；全是单卡时沿用文件名编号。
            var sheetOrder = 0;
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

            var resolved = candidates.Select(candidate => ResolvePair(candidate, files, sheetsByHash)).ToArray();
            var hasSheets = resolved.Any(pair => pair.Sheets is not null);
            var groupPlansBefore = plans.Count;
            var excludedSheets = 0;
            foreach (var (candidate, pair) in candidates.Zip(resolved))
            {
                if (pair.Sheets is { } pairSheets)
                {
                    foreach (var sheet in pairSheets)
                    {
                        if (IsPhysicalTokenSheet(sheet, package.PlayerCount))
                        {
                            excludedSheets++;
                            continue;
                        }

                        PlanSheetCards(material.MaterialId, sheet, pair.Listed!, pair.Face, candidate.Stem, ref sheetOrder, plans, roleIds);
                    }

                    continue;
                }

                var order = hasSheets ? ++sheetOrder : candidate.SourceOrder;
                var cardId = CardId(material.MaterialId, order);
                if (pair.Reason is { } reason)
                {
                    // 配不出来的卡也要进清单：目录里要让人看得到「这一组有问题」，
                    // 只是标成不可用、点不开。少了它，这一组在平板上就像根本不存在。
                    notReady++;
                    firstReason ??= reason;
                    cards[cardId] = UnavailableCard(cardId, material.MaterialId, candidate with { SourceOrder = order }, reason);
                    continue;
                }

                var front = pair.Listed!;
                var frontAssetId = cardId + "-front";
                var frontExtension = Path.GetExtension(front.PrivatePath).TrimStart('.').ToLowerInvariant();
                var plan = new CardPlan
                {
                    CardId = cardId,
                    // 分组名用 MaterialId：Label 是给人看的装饰（带「线索卡牌：」与页数），
                    // 拿它当分组名会在平板目录里套出一层括号。
                    GroupName = material.MaterialId,
                    SourceOrder = order,
                    DisplayName = DisplayName(candidate.Stem),
                    SourceFileId = front.FileId,
                    SourceFileName = Path.GetFileNameWithoutExtension(front.PrivatePath),
                    FrontAssetId = frontAssetId,
                    FrontPath = front.PrivatePath,
                    FrontHash = front.ContentHash,
                    FrontRelativePath = TabletAssetBuilder.SingleAssetRelativePath(frontAssetId, frontExtension),
                    FrontExtension = frontExtension,
                };

                if (pair.Face is { } back)
                {
                    var backAssetId = cardId + "-back";
                    var backExtension = Path.GetExtension(back.PrivatePath).TrimStart('.').ToLowerInvariant();
                    plan.BackAssetId = backAssetId;
                    plan.BackSourceFileId = back.FileId;
                    plan.BackPath = back.PrivatePath;
                    plan.BackHash = back.ContentHash;
                    plan.BackExtension = backExtension;
                    plan.BackRelativePath = TabletAssetBuilder.SingleAssetRelativePath(backAssetId, backExtension);
                }

                plans.Add(plan);
            }

            // 整组只有被过滤掉的物理计数标记卡时，不放进平板也不报未准备好。
            var producedCount = plans.Count - groupPlansBefore;
            if (notReady == 0 && producedCount == 0 && excludedSheets > 0)
            {
                continue;
            }

            // 分组状态与卡用同一个分组名（MaterialId）：两边对不上，
            // 查组就会查不到，整组会被当成没准备好。
            groups[material.MaterialId] = new TabletGroupPreparationState
            {
                GroupName = material.MaterialId,
                Readiness = notReady == 0 && producedCount > 0
                    ? TabletGroupReadiness.Ready
                    : TabletGroupReadiness.NotReady,
                Reason = notReady == 0 && producedCount > 0
                    ? null
                    : firstReason ?? TabletNotReadyReason.AssetMissing,
                NotReadyCardCount = notReady,
            };
        }

        var roleSourceFingerprint = RoleSourceAssetBuilder.SourceFingerprint(package);
        var dataRoot = Path.GetDirectoryName(Path.GetFullPath(assetsBaseDirectory));
        var posterFingerprintLines = ImportInventoryBuilder.CollectPosterFingerprintLines(package, dataRoot);
        var fingerprint = Fingerprint(plans, roleSourceFingerprint, posterFingerprintLines);
        var assetRoot = Path.Combine(assetsBaseDirectory, fingerprint);
        Directory.CreateDirectory(assetRoot);
        var roleAssets = RoleSourceAssetBuilder.Materialize(package, assetRoot);
        _ = allowPublicHandbook;
        var handbookAssets = RoleSourceAssetBuilder.MaterializeHandbook(package, assetRoot);
        var truthAssets = RoleSourceAssetBuilder.MaterializeTruth(package, assetRoot);
        var coverCandidateAssets = !string.IsNullOrWhiteSpace(dataRoot)
            ? ImportInventoryBuilder.MaterializeCoverCandidates(package, dataRoot, assetRoot)
            : [];
        var rolePosters = !string.IsNullOrWhiteSpace(dataRoot)
            ? ImportInventoryBuilder.MaterializeRolePosters(package, dataRoot, assetRoot)
            : [];
        var rolePosterAssets = rolePosters.Select(p => p.Asset).ToArray();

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

        foreach (var roleAsset in roleAssets.Concat(handbookAssets).Concat(truthAssets).Concat(coverCandidateAssets).Concat(rolePosterAssets))
        {
            plannedPaths.Add(roleAsset.RelativePath);
            plannedAssetIds.Add(roleAsset.AssetId);
        }

        EnsureUniqueRelativePaths(plannedPaths);
        if (plannedAssetIds.Distinct(StringComparer.Ordinal).Count() != plannedAssetIds.Count)
        {
            throw new InvalidOperationException("多个平板资产使用了同一个资产 ID。");
        }

        foreach (var roleAsset in roleAssets.Concat(handbookAssets).Concat(truthAssets).Concat(coverCandidateAssets).Concat(rolePosterAssets))
        {
            assets.Add(roleAsset.AssetId, roleAsset);
        }

        // PDF 每个文件只打开一次，把用到的页一起渲染。
        var pdfPages = plans
            .SelectMany(plan => new (SourceFile? File, int Page)[]
            {
                (plan.PdfSource, plan.PdfPage),
                (plan.Sheet, plan.SheetPage),
                (plan.FaceSheet, plan.FaceSheetPage),
            })
            .Where(side => side.File is not null && ScriptFileTypes.IsPdf(side.File.PrivatePath))
            .GroupBy(side => side.File!.FileId, StringComparer.Ordinal)
            .ToDictionary(
                group => group.Key,
                group => RoleSourceAssetBuilder
                    .RenderPdfPages(group.First().File!, [.. group.Select(side => side.Page).Distinct()])
                    .ToDictionary(page => page.PageNumber, page => page.Png),
                StringComparer.Ordinal);
        // 整版要切好几格：每页（每张图）只解码一次。
        var decodedPages = new Dictionary<(string FileId, int Page), RasterImage>();
        RasterImage Decoded(SourceFile file, int page)
        {
            if (!decodedPages.TryGetValue((file.FileId, page), out var image))
            {
                if (pdfPages.TryGetValue(file.FileId, out var rendered))
                {
                    using var stream = new MemoryStream(rendered[page]);
                    image = RasterImage.Load(stream);
                }
                else
                {
                    image = RasterImage.Load(file.PrivatePath);
                }

                decodedPages[(file.FileId, page)] = image;
            }

            return image;
        }

        foreach (var plan in plans)
        {
            var front = plan.Sheet is { } sheet
                ? WriteSheetAsset(assetRoot, plan.FrontAssetId, plan.FrontRelativePath, sheet, plan.SheetPage, Decoded(sheet, plan.SheetPage), plan.SheetGrid!, TabletAssetKind.CardFront)
                : plan.PdfSource is { } pdf
                    ? WritePdfPageAsset(assetRoot, plan, pdf, pdfPages[pdf.FileId][plan.PdfPage])
                    : TabletAssetBuilder.MaterializeSingle(
                        assetRoot,
                        plan.FrontAssetId,
                        plan.SourceFileId,
                        plan.FrontPath,
                        TabletAssetKind.CardFront);
            assets.Add(plan.FrontAssetId, front);

            if (plan.FaceSheet is { } faceSheet)
            {
                assets.Add(plan.BackAssetId!, WriteSheetAsset(
                    assetRoot, plan.BackAssetId!, plan.BackRelativePath!, faceSheet, plan.FaceSheetPage,
                    Decoded(faceSheet, plan.FaceSheetPage), plan.FaceSheetGrid!, TabletAssetKind.CardBack));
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
                SourcePageNumber = plan.Sheet is null ? null : plan.SheetPage,
                Slot = plan.SheetGrid?.ValidSlots[0],
                RequiresGrant = plan.RequiresGrant,
                RecipientRoleId = plan.RecipientRoleId,
            };
        }

        if (groups.Count > 0)
        {
            var groupInputs = groups.Keys
                .Select(groupName =>
                {
                    var groupCards = cards.Values.Where(c => c.GroupName == groupName).ToArray();
                    var firstOrder = groupCards.Length > 0 ? groupCards.Min(c => c.SourceOrder) : int.MaxValue;
                    var samples = groupCards.OrderBy(c => c.SourceOrder).Take(4).Select(c => c.DisplayName).ToArray();
                    return new ClueGroupInput(groupName, firstOrder, samples);
                })
                .ToArray();

            var clueGroupsCachePath = Path.Combine(assetRoot, "clue-groups.json");
            var groupsFingerprint = ClueGroupOrganizer.ComputeGroupsFingerprint(groupInputs);
            var organized = ClueGroupOrganizer.TryLoadFromCache(clueGroupsCachePath, groupsFingerprint)
                ?? ClueGroupOrganizer.OrganizeFallback(groupInputs);

            foreach (var item in organized.Groups)
            {
                if (groups.TryGetValue(item.RawKey, out var state))
                {
                    groups[item.RawKey] = state with
                    {
                        DisplayName = item.DisplayName,
                        SortOrder = item.SortOrder,
                        OrganizationSource = organized.Source,
                    };
                }
            }
        }

        Dictionary<string, TabletPublicRoleIntroduction>? mergedPublicIntros = null;
        if (package.Tablet?.PublicRoleIntroductions is { Count: > 0 } existingIntros)
        {
            mergedPublicIntros = new Dictionary<string, TabletPublicRoleIntroduction>(existingIntros, StringComparer.Ordinal);
        }

        if (rolePosters.Count > 0)
        {
            mergedPublicIntros ??= new Dictionary<string, TabletPublicRoleIntroduction>(StringComparer.Ordinal);
            foreach (var (roleId, posterAsset, defaultFrame) in rolePosters)
            {
                if (mergedPublicIntros.TryGetValue(roleId, out var existing))
                {
                    mergedPublicIntros[roleId] = existing with
                    {
                        ApprovedForSelection = true,
                        ImageAssetId = posterAsset.AssetId,
                        SeatFrame = defaultFrame ?? existing.SeatFrame,
                        SeatArtFrame = null,
                    };
                }
                else
                {
                    mergedPublicIntros[roleId] = new TabletPublicRoleIntroduction
                    {
                        ApprovedForSelection = true,
                        Status = PublicIntroStatus.Confirmed,
                        Description = string.Empty,
                        ImageAssetId = posterAsset.AssetId,
                        SeatFrame = defaultFrame,
                    };
                }
            }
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
            CoverCandidateAssetIds = coverCandidateAssets.Count > 0
                ? [.. coverCandidateAssets.Select(asset => asset.AssetId)]
                : null,
            PublicRoleIntroductions = mergedPublicIntros,
            PreparedAt = DateTimeOffset.UtcNow,
        };
    }

    /// <summary>
    /// 异步准备平板清单并接入可选 <see cref="IMagpieGateway"/>：
    /// 当存在可用模型且未命中本地缓存时，真实调用 AI 线索分组清洗与 AI 停读点识别并落盘缓存。
    /// </summary>
    public static async Task<TabletManifest> PrepareAsync(
        ScriptPackage package,
        string assetsBaseDirectory,
        IReadOnlySet<string>? confirmedSingleCardMaterialIds = null,
        IReadOnlyDictionary<string, IReadOnlyList<CardSheet>>? pdfCardSheets = null,
        bool allowPublicHandbook = true,
        IMagpieGateway? gateway = null,
        string? modelId = null,
        string? modelProvider = null,
        string? cacheBasePath = null,
        CancellationToken cancellationToken = default)
    {
        var manifest = await Task.Run(
            () => Prepare(package, assetsBaseDirectory, confirmedSingleCardMaterialIds, pdfCardSheets, allowPublicHandbook),
            cancellationToken).ConfigureAwait(false);

        if (gateway is null || string.IsNullOrWhiteSpace(modelId))
        {
            return manifest;
        }

        var assetRoot = Path.Combine(assetsBaseDirectory, manifest.AssetRootFingerprint);
        if (manifest.Groups.Count > 0)
        {
            var groupInputs = manifest.Groups.Keys
                .Select(groupName =>
                {
                    var groupCards = manifest.Cards.Values.Where(c => c.GroupName == groupName).ToArray();
                    var firstOrder = groupCards.Length > 0 ? groupCards.Min(c => c.SourceOrder) : int.MaxValue;
                    var samples = groupCards.OrderBy(c => c.SourceOrder).Take(4).Select(c => c.DisplayName).ToArray();
                    return new ClueGroupInput(groupName, firstOrder, samples);
                })
                .ToArray();

            var clueGroupsCachePath = !string.IsNullOrWhiteSpace(cacheBasePath)
                ? cacheBasePath + ".clue-groups.json"
                : Path.Combine(assetRoot, "clue-groups.json");
            var organizer = new ClueGroupOrganizer(gateway);
            var organized = await organizer.OrganizeAsync(
                groupInputs,
                modelId: modelId,
                modelProvider: modelProvider,
                cachePath: clueGroupsCachePath,
                cancellationToken: cancellationToken).ConfigureAwait(false);

            var updatedGroups = new Dictionary<string, TabletGroupPreparationState>(manifest.Groups, StringComparer.Ordinal);
            foreach (var item in organized.Groups)
            {
                if (updatedGroups.TryGetValue(item.RawKey, out var state))
                {
                    updatedGroups[item.RawKey] = state with
                    {
                        DisplayName = item.DisplayName,
                        SortOrder = item.SortOrder,
                        OrganizationSource = organized.Source,
                    };
                }
            }

            manifest = manifest with { Groups = updatedGroups };
        }

        var stopPointsCachePath = !string.IsNullOrWhiteSpace(cacheBasePath)
            ? cacheBasePath + ".stop-points.json"
            : Path.Combine(assetRoot, "stop-points.json");
        var spanById = package.Spans.ToDictionary(s => s.SpanId, StringComparer.Ordinal);
        var rolePages = RoleBookSourceIndex.For(package with { Tablet = manifest }).Pages;
        var stopPointAnalyzer = new RoleStopPointAnalyzer(gateway);
        foreach (var (roleId, pages) in rolePages)
        {
            if (pages.Count == 0)
            {
                continue;
            }

            var pageInputs = new List<RoleStopPointPageInput>(pages.Count);
            for (var i = 0; i < pages.Count; i++)
            {
                var pageText = string.Join(
                    "\n",
                    pages[i].SpanIds
                        .Select(id => spanById.TryGetValue(id, out var span) ? span.OriginalText : string.Empty)
                        .Where(t => !string.IsNullOrWhiteSpace(t)));
                pageInputs.Add(new RoleStopPointPageInput(i + 1, pageText));
            }

            _ = await stopPointAnalyzer.AnalyzeAsync(
                roleId,
                pageInputs,
                package.Identity,
                modelId: modelId,
                modelProvider: modelProvider,
                cachePath: stopPointsCachePath,
                cancellationToken: cancellationToken).ConfigureAwait(false);
        }

        return manifest;
    }

    /// <summary>
    /// 资产目录的内容指纹：按「相对路径 + 内容 hash」排序后取 SHA-256。
    /// 同样的资产内容永远得到同一个指纹，资产目录因此可以复用而不会串。
    /// </summary>
    private static string Fingerprint(
        IReadOnlyList<CardPlan> plans,
        string roleSourceFingerprint,
        IReadOnlyList<string> posterFingerprintLines)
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

        if (posterFingerprintLines.Count > 0)
        {
            lines.AddRange(posterFingerprintLines);
        }

        lines.Sort(StringComparer.Ordinal);
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(string.Join('\n', lines))));
    }

    /// <summary>
    /// 整组都是 PDF 的材料组：每一页就是一张单页卡，没有卡背，也没有切片要确认。
    /// 卡名只用页序，不取识别出来的文字，避免泄露内容。
    /// 有确认过的整版（<see cref="CardSheet"/>）时，那两页逐格切成单卡：
    /// 列表面当「正面」进列表、卡面当「背面」，玩家先看到房号等标签，翻面才看到线索。
    /// </summary>
    private static void PlanPdfPages(
        string materialId,
        IReadOnlyList<SourceFile> pdfs,
        List<CardPlan> plans,
        Dictionary<string, TabletCard> cards,
        Dictionary<string, TabletGroupPreparationState> groups,
        IReadOnlyDictionary<string, IReadOnlyList<CardSheet>> sheetsByHash,
        IReadOnlySet<string> roleIds,
        int playerCount)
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
            var sheets = sheetsByHash.GetValueOrDefault(pdf.ContentHash)?.Where(s => s.FaceFileHash is null).ToArray() ?? [];
            RequireValidSheets(sheets, pdf);

            for (var page = 1; page <= pdf.PageCount; page++)
            {
                var sheet = sheets.FirstOrDefault(s => s.BackPage == page || s.FacePage == page);
                if (sheet is not null && page != Math.Min(sheet.BackPage, sheet.FacePage))
                {
                    continue;
                }

                if (!intact)
                {
                    foreach (var _ in sheet?.EffectiveSlots() ?? [default])
                    {
                        order++;
                        notReady++;
                        var cardId = CardId(materialId, order);
                        cards[cardId] = new TabletCard
                        {
                            CardId = cardId,
                            DisplayName = sheet is null ? $"第 {order} 页" : $"第 {order} 张",
                            GroupName = materialId,
                            SourceOrder = order,
                            FrontAssetId = cardId + "-front",
                            BackAssetId = null,
                            PreparationState = TabletCardPreparationState.NotReady,
                            NotReadyReason = TabletNotReadyReason.AssetMissing,
                            SourceFileName = Path.GetFileNameWithoutExtension(pdf.PrivatePath),
                        };
                    }

                    continue;
                }

                if (sheet is not null)
                {
                    if (!IsPhysicalTokenSheet(sheet, playerCount))
                    {
                        PlanSheetCards(materialId, sheet, pdf, pdf, namePrefix: null, ref order, plans, roleIds);
                    }
                    continue;
                }

                order++;
                var pageCardId = CardId(materialId, order);
                var frontAssetId = pageCardId + "-front";
                plans.Add(new CardPlan
                {
                    CardId = pageCardId,
                    GroupName = materialId,
                    SourceOrder = order,
                    DisplayName = $"第 {order} 页",
                    SourceFileId = pdf.FileId,
                    SourceFileName = Path.GetFileNameWithoutExtension(pdf.PrivatePath),
                    FrontAssetId = frontAssetId,
                    FrontPath = pdf.PrivatePath,
                    FrontHash = $"{pdf.ContentHash}#p{page}|{PdfPageRecipe}",
                    FrontRelativePath = TabletAssetBuilder.SingleAssetRelativePath(frontAssetId, "png"),
                    FrontExtension = "png",
                    PdfSource = pdf,
                    PdfPage = page,
                });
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

    /// <summary>
    /// 通用规则判断一张整版是不是物理计数/行动点小标记（不进平板）：
    /// 1. 人工明确标了 <see cref="CardSheet.ExcludeFromTablet"/>；或
    /// 2. 网格切出数量大于玩家数（且至少 12 张），并且单格像素很小（最大边 ≤ 750 且面积 ≤ 35 万像素）。
    /// </summary>
    internal static bool IsPhysicalTokenSheet(CardSheet sheet, int playerCount)
    {
        if (sheet.ExcludeFromTablet)
        {
            return true;
        }

        var slotCount = sheet.EffectiveSlots().Count;
        if (slotCount < 12 || slotCount <= Math.Max(playerCount, 1))
        {
            return false;
        }

        var cellWidth = sheet.Columns > 0 ? sheet.BackRegion.Width / sheet.Columns : 0;
        var cellHeight = sheet.Rows > 0 ? sheet.BackRegion.Height / sheet.Rows : 0;
        if (cellWidth <= 0 || cellHeight <= 0)
        {
            return false;
        }

        return Math.Max(cellWidth, cellHeight) <= 750 && (long)cellWidth * cellHeight <= 350_000L;
    }

    /// <summary>
    /// 一版整版切成单卡：列表面那格当「正面」，卡面那格（镜像时左右对调）当「背面」。
    /// <paramref name="face"/> 为 null 是只有一面的整版；<paramref name="namePrefix"/> 为 null 时卡名用「第 N 张」。
    /// </summary>
    private static void PlanSheetCards(
        string materialId,
        CardSheet sheet,
        SourceFile listed,
        SourceFile? face,
        string? namePrefix,
        ref int order,
        List<CardPlan> plans,
        IReadOnlySet<string> roleIds)
    {
        var slots = sheet.EffectiveSlots();
        for (var i = 0; i < slots.Count; i++)
        {
            var cell = slots[i];
            order++;
            var cardId = CardId(materialId, order);
            var frontAssetId = cardId + "-front";
            var recipient = sheet.Recipients.GetValueOrDefault(CardSheet.SlotKey(cell));
            var plan = new CardPlan
            {
                CardId = cardId,
                GroupName = materialId,
                SourceOrder = order,
                DisplayName = namePrefix is null ? $"第 {order} 张" : slots.Count == 1 ? namePrefix : $"{namePrefix}·{i + 1}",
                SourceFileId = listed.FileId,
                SourceFileName = Path.GetFileNameWithoutExtension(listed.PrivatePath),
                FrontAssetId = frontAssetId,
                FrontPath = listed.PrivatePath,
                FrontHash = SheetHash(listed, sheet.BackPage, sheet.BackRegion, cell),
                FrontRelativePath = TabletAssetBuilder.SingleAssetRelativePath(frontAssetId, "png"),
                FrontExtension = "png",
                Sheet = listed,
                SheetPage = sheet.BackPage,
                SheetGrid = sheet.Layout(sheet.BackRegion, cell),
                RequiresGrant = sheet.RequiresGrant,
                // 领取者只认这本的角色本分组名：对不上就留空，开局时由主持人选。
                RecipientRoleId = recipient is not null && roleIds.Contains(recipient) ? recipient : null,
            };

            if (face is not null)
            {
                var backAssetId = cardId + "-back";
                var faceCell = sheet.FaceSlot(cell);
                plan.BackAssetId = backAssetId;
                plan.BackSourceFileId = face.FileId;
                plan.BackPath = face.PrivatePath;
                plan.BackHash = SheetHash(face, sheet.FacePage, sheet.FaceRegion, faceCell);
                plan.BackRelativePath = TabletAssetBuilder.SingleAssetRelativePath(backAssetId, "png");
                plan.BackExtension = "png";
                plan.FaceSheet = face;
                plan.FaceSheetPage = sheet.FacePage;
                plan.FaceSheetGrid = sheet.Layout(sheet.FaceRegion, faceCell);
            }

            plans.Add(plan);
        }
    }

    /// <summary>
    /// 一对单卡文件怎么出卡：配不上、文件缺或被换过给原因；有确认过的版式就整版切；
    /// 没确认过、但一张图里检测出不止一张卡的，不许整张当一张卡发（裁切未确认）。
    /// </summary>
    private static PairPlan ResolvePair(
        SingleCardCandidate candidate,
        IReadOnlyDictionary<string, SourceFile> files,
        IReadOnlyDictionary<string, IReadOnlyList<CardSheet>> sheetsByHash)
    {
        if (!candidate.IsConsistent || candidate.FrontPath is null)
        {
            return new PairPlan(candidate.Conflicts.Count > 0 ? candidate.Conflicts[0] : TabletNotReadyReason.MissingFront);
        }

        var front = Intact(files, candidate.FrontPath);
        var back = candidate.BackPath is null ? null : Intact(files, candidate.BackPath);
        if (front is null || (candidate.BackPath is not null && back is null))
        {
            return new PairPlan(TabletNotReadyReason.AssetMissing);
        }

        // 版式按列表面文件的 hash 存，两个方向都查；FaceFileHash 要正好是这一对的另一张。
        if (back is not null && Matches(back, front))
        {
            return new PairPlan(null, back, front, sheetsByHash[back.ContentHash]);
        }

        if (Matches(front, back))
        {
            return new PairPlan(null, front, back, sheetsByHash[front.ContentHash]);
        }

        var detected = CardSheetDetector.Detect(
            RasterImage.Load(front.PrivatePath),
            back is null ? null : RasterImage.Load(back.PrivatePath));
        return detected.CardCount > 1
            ? new PairPlan(TabletNotReadyReason.CropUnconfirmed)
            : new PairPlan(null, front, back);

        bool Matches(SourceFile listed, SourceFile? face) =>
            sheetsByHash.TryGetValue(listed.ContentHash, out var sheets)
            && sheets.Count > 0
            && sheets.All(s => string.Equals(s.FaceFileHash, face?.ContentHash, StringComparison.OrdinalIgnoreCase));
    }

    private static SourceFile? Intact(IReadOnlyDictionary<string, SourceFile> files, string path)
    {
        var file = files.Values.FirstOrDefault(f => string.Equals(f.PrivatePath, path, StringComparison.Ordinal));
        // 源文件被换过就不能分发：包里记的是旧 hash，对不上说明这份材料已经变了。
        return file is not null
            && File.Exists(file.PrivatePath)
            && string.Equals(TabletAssetBuilder.ComputeFileHash(file.PrivatePath), file.ContentHash, StringComparison.OrdinalIgnoreCase)
            ? file
            : null;
    }

    /// <summary>每个文件识别出的字数：猜「正 / 反」哪面是卡面用，只数长度不看内容。</summary>
    internal static Dictionary<string, int> TextLengthByPath(ScriptPackage package)
    {
        var paths = package.SourceFiles.ToDictionary(f => f.FileId, f => f.PrivatePath, StringComparer.Ordinal);
        return package.Spans
            .Where(span => paths.ContainsKey(span.FileId))
            .GroupBy(span => paths[span.FileId], StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.Sum(span => span.OriginalText.Length), StringComparer.Ordinal);
    }

    /// <summary>一对单卡文件的出卡方式。<see cref="Listed"/> 是先给玩家看的那面所在文件。</summary>
    private sealed record PairPlan(
        TabletNotReadyReason? Reason,
        SourceFile? Listed = null,
        SourceFile? Face = null,
        IReadOnlyList<CardSheet>? Sheets = null);

    private static string SheetHash(SourceFile file, int page, PixelRegion region, GridSlot slot) =>
        $"{file.ContentHash}#p{page}|{region.X},{region.Y},{region.Width},{region.Height}|r{slot.Row}c{slot.Column}|{(ScriptFileTypes.IsPdf(file.PrivatePath) ? PdfSheetRecipe : ImageSheetRecipe)}";

    /// <summary>手写的版式错了就直接报出来：页号越界、正背同页或一页用了两次都不猜。</summary>
    private static void RequireValidSheets(IReadOnlyList<CardSheet> sheets, SourceFile pdf)
    {
        var pages = sheets.SelectMany(s => new[] { s.BackPage, s.FacePage }).ToArray();
        if (pages.Any(page => page < 1 || page > pdf.PageCount)
            || pages.Distinct().Count() != pages.Length
            || sheets.Any(s => s.Rows < 1 || s.Columns < 1))
        {
            throw new InvalidDataException($"版式文件里 {pdf.FileId} 的整版页设置不对：页号越界、重复或行列数无效。");
        }
    }

    private static TabletAsset WriteSheetAsset(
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
            PixelWidth = cut.Region.Width,
            PixelHeight = cut.Region.Height,
        };

        static CroppedCard Assert1(IReadOnlyList<CroppedCard> cuts) =>
            cuts.Count == 1 ? cuts[0] : throw new InvalidOperationException("一格只该切出一张卡。");
    }

    private static TabletAsset WritePdfPageAsset(string assetRoot, CardPlan plan, SourceFile pdf, byte[] png)
    {
        var file = Path.Combine(assetRoot, plan.FrontRelativePath.Replace('/', Path.DirectorySeparatorChar));
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        File.WriteAllBytes(file, png);
        var (pixelWidth, pixelHeight) = TabletAssetBuilder.ReadImageDimensions(png);

        return new TabletAsset
        {
            AssetId = plan.FrontAssetId,
            RelativePath = plan.FrontRelativePath,
            ContentHash = PngCodec.Sha256(png),
            Kind = TabletAssetKind.CardFront,
            SourceFileId = pdf.FileId,
            SourceContentHash = pdf.ContentHash,
            SourcePageNumber = plan.PdfPage,
            PixelWidth = pixelWidth,
            PixelHeight = pixelHeight,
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
    /// 公开名称：去掉正反标记后的原文件名。分组名另外给，目录里同名卡靠它区分。
    /// </summary>
    private static string DisplayName(string frontPath)
    {
        // 只用名字主干：「调查1」和「随身物品1」不能都显示成「1」。
        var (stem, _) = TabletAssetBuilder.ParseCardFile(frontPath);
        return stem;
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
        public SourceFile? Sheet { get; init; }
        public int SheetPage { get; init; }
        public GridLayout? SheetGrid { get; init; }
        public SourceFile? FaceSheet { get; set; }
        public int FaceSheetPage { get; set; }
        public GridLayout? FaceSheetGrid { get; set; }
        public bool RequiresGrant { get; init; }
        public string? RecipientRoleId { get; init; }
    }
}
