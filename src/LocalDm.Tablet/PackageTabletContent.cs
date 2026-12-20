using System.Security.Cryptography;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;

namespace LocalDm.Tablet;

/// <summary>
/// 真实剧本包的内容来源：给平板发这一局真正的东西。
///
/// 卡目录与资产都来自冻结包里的平板清单：
/// 清单里没有的卡、没准备好的组一律取不到（返回 false），不用整页图顶替。
/// 角色本只给本人：按认领的角色取它自己的页与文字。
/// </summary>
public sealed partial class PackageTabletContent : ITabletContent
{
    private readonly TabletManifest _manifest;
    private readonly ScriptPackage _script;
    internal string? InspectedCardText(string id) => TabletCardText.For(_script, id);
    internal TabletCoverPackageKey CoverKey => TabletCoverPackageKey.From(_script);
    private readonly string _assetRoot;
    private readonly string _storyTitle;
    private readonly IReadOnlyDictionary<string, IReadOnlyList<RoleSourcePage>> _roleSourcePages;
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, bool> _verifiedGroups = new(StringComparer.Ordinal);
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, object> _groupVerifyLocks = new(StringComparer.Ordinal);
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, VerifiedAssetStamp> _verifiedAssets = new(StringComparer.OrdinalIgnoreCase);
    private readonly SingleflightGroup<string, (bool Ok, byte[] Bytes, string Path)> _assetReadFlight = new(
        OperatingSystem.IsWindows() ? StringComparer.OrdinalIgnoreCase : StringComparer.Ordinal);

    private static readonly long RacyMtimeGuardTicks = TimeSpan.FromSeconds(2).Ticks;

    private readonly record struct VerifiedAssetStamp(long Length, long LastWriteTicksUtc, string ContentHash);

    public PackageTabletContent(ScriptPackage package, string assetRoot, string? gameId = null,
        Func<byte[], ISeatCrop, byte[]?>? thumbnail = null, string? packagePath = null)
        : this(package, assetRoot, gameId, thumbnail, packagePath, precomputedClueGroups: null, precomputedReadingStages: null)
    {
    }

    private PackageTabletContent(
        ScriptPackage package,
        string assetRoot,
        string? gameId,
        Func<byte[], ISeatCrop, byte[]?>? thumbnail,
        string? packagePath,
        ClueGroupOrganizationPlan? precomputedClueGroups,
        IReadOnlyDictionary<string, IReadOnlyList<RoleReadingStage>>? precomputedReadingStages)
    {
        ArgumentNullException.ThrowIfNull(package);
        ArgumentException.ThrowIfNullOrWhiteSpace(assetRoot);

        _script = package;
        _storyTitle = package.Title;
        StoryId = ReaderStoryId(package);
        GameId = gameId;
        PublicSynopsis = !string.IsNullOrWhiteSpace(package.PublicSynopsis?.Text)
            ? package.PublicSynopsis!.Text.Trim()
            : null;
        _assetRoot = Path.GetFullPath(assetRoot);
        _manifest = package.Tablet
            ?? throw new InvalidOperationException("这个剧本包没有平板清单，要重新准备后才能上平板。");
        if (_manifest.ManifestVersion != TabletManifest.CurrentManifestVersion)
        {
            throw new InvalidOperationException("这个剧本包的平板清单版本已过期，要重新准备后才能上平板。");
        }

        (_manifest, ClueGroups) = ResolveOrganizedClueGroups(_manifest, packagePath, _assetRoot, precomputedClueGroups);
        Cards = TabletQueries.BuildCatalog(_manifest);

        Roles = package.Roles.Select(role => PublicRole(role.RoleId)).ToArray();
        if (thumbnail is not null)
        {
            var startupRoleImages = new Dictionary<string, byte[]>(StringComparer.Ordinal);
            if (TryPrepareSeats(thumbnail, startupRoleImages, out var framed)) Roles = framed;
            Roles = PrepareSeatArt(thumbnail, startupRoleImages);
        }
        else if (TryPrepareRolePosterSeats(out var posterFramed))
        {
            Roles = posterFramed;
        }
        _roleSourcePages = RoleBookSourceIndex.For(package).Pages;
        RoleBooks = BuildRoleBooks(package, _roleSourcePages);
        LoadReviewedRounds(packagePath);
        LoadOrAnalyzeReadingStages(package, packagePath, precomputedReadingStages);
    }

    /// <summary>
    /// 异步构造平板内容：当注入可用 <see cref="IMagpieGateway"/> 且未命中本地指纹缓存时，
    /// 真实调用 <see cref="ClueGroupOrganizer.OrganizeAsync"/> 与 <see cref="RoleStopPointAnalyzer.AnalyzeAsync"/> 并落盘缓存；
    /// 无可用模型或离线时，角色停读点标为「阶段未定」，不再使用程序规则硬猜。
    /// </summary>
    public static async Task<PackageTabletContent> CreateAsync(
        ScriptPackage package,
        string assetRoot,
        string? gameId = null,
        Func<byte[], ISeatCrop, byte[]?>? thumbnail = null,
        string? packagePath = null,
        IMagpieGateway? gateway = null,
        string? modelId = null,
        string? modelProvider = null,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(package);
        ArgumentException.ThrowIfNullOrWhiteSpace(assetRoot);

        var fullAssetRoot = Path.GetFullPath(assetRoot);
        var manifest = package.Tablet
            ?? throw new InvalidOperationException("这个剧本包没有平板清单，要重新准备后才能上平板。");

        ClueGroupOrganizationPlan? precomputedGroups = null;
        Dictionary<string, IReadOnlyList<RoleReadingStage>>? precomputedStages = null;

        if (gateway is not null && !string.IsNullOrWhiteSpace(modelId))
        {
            var groupKeys = manifest.Groups.Keys
                .Concat(manifest.Cards.Values.Select(c => c.GroupName))
                .Distinct(StringComparer.Ordinal)
                .ToArray();
            var allAiOrganized = groupKeys.Length > 0 && groupKeys.All(key =>
                manifest.Groups.TryGetValue(key, out var st) &&
                st.SortOrder.HasValue &&
                ClueGroupOrganizer.IsCleanDisplayName(st.DisplayName) &&
                string.Equals(st.OrganizationSource, "ai", StringComparison.OrdinalIgnoreCase));
            if (groupKeys.Length > 0 && !allAiOrganized)
            {
                var inputs = BuildClueGroupInputs(manifest, groupKeys);
                var groupsCachePath = ResolveCachePath(packagePath, fullAssetRoot, ".clue-groups.json", "clue-groups.json");
                var organizer = new ClueGroupOrganizer(gateway);
                precomputedGroups = await organizer.OrganizeAsync(
                    inputs,
                    modelId: modelId,
                    modelProvider: modelProvider,
                    cachePath: groupsCachePath,
                    cancellationToken: cancellationToken).ConfigureAwait(false);
            }

            var rolePages = RoleBookSourceIndex.For(package).Pages;
            if (rolePages.Count > 0)
            {
                var spanById = package.Spans.ToDictionary(s => s.SpanId, StringComparer.Ordinal);
                var stopPointsCachePath = ResolveCachePath(packagePath, fullAssetRoot, ".stop-points.json", "stop-points.json");
                var analyzer = new RoleStopPointAnalyzer(gateway);
                precomputedStages = new Dictionary<string, IReadOnlyList<RoleReadingStage>>(StringComparer.Ordinal);
                foreach (var (roleId, pages) in rolePages)
                {
                    if (pages.Count == 0)
                    {
                        continue;
                    }

                    var pageInputs = BuildStopPointPageInputs(pages, spanById);
                    var plan = await analyzer.AnalyzeAsync(
                        roleId,
                        pageInputs,
                        package.Identity,
                        modelId: modelId,
                        modelProvider: modelProvider,
                        cachePath: stopPointsCachePath,
                        cancellationToken: cancellationToken).ConfigureAwait(false);
                    if (plan.Stages.Count > 0 && RoleStopPointAnalyzer.IsTrustedSource(plan.Source))
                    {
                        precomputedStages[roleId] = plan.Stages;
                    }
                }
            }
        }

        return new PackageTabletContent(
            package,
            fullAssetRoot,
            gameId,
            thumbnail,
            packagePath,
            precomputedGroups,
            precomputedStages);
    }

    public IReadOnlyList<OrganizedClueGroup> ClueGroups { get; }

    private readonly Dictionary<string, IReadOnlyList<RoleReadingStage>> _readingStages = new(StringComparer.Ordinal);

    public IReadOnlyList<RoleReadingStage> ReadingStagesFor(string roleId) =>
        _readingStages.GetValueOrDefault(roleId) ?? [];

    private static string ResolveCachePath(string? packagePath, string assetRoot, string sidecarSuffix, string assetFileName)
    {
        // 放到 assetRoot 子目录，避免放在 packages/ 根目录被剧本库扫描误判为损坏剧本包并隔离。
        _ = packagePath;
        _ = sidecarSuffix;
        return Path.Combine(assetRoot, assetFileName);
    }

    private static ClueGroupInput[] BuildClueGroupInputs(TabletManifest manifest, IReadOnlyList<string> groupKeys) =>
        groupKeys
            .Select(key =>
            {
                var groupCards = manifest.Cards.Values.Where(c => c.GroupName == key).ToArray();
                var firstOrder = groupCards.Length > 0 ? groupCards.Min(c => c.SourceOrder) : int.MaxValue;
                var samples = groupCards.OrderBy(c => c.SourceOrder).Take(4).Select(c => c.DisplayName).ToArray();
                return new ClueGroupInput(key, firstOrder, samples);
            })
            .ToArray();

    private static List<RoleStopPointPageInput> BuildStopPointPageInputs(
        IReadOnlyList<RoleSourcePage> pages,
        IReadOnlyDictionary<string, SourceSpan> spanById)
    {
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

        return pageInputs;
    }

    private static (TabletManifest Manifest, IReadOnlyList<OrganizedClueGroup> Groups) ResolveOrganizedClueGroups(
        TabletManifest manifest,
        string? packagePath,
        string assetRoot,
        ClueGroupOrganizationPlan? precomputedPlan)
    {
        if (manifest.Groups.Count == 0 && manifest.Cards.Count == 0)
        {
            return (manifest, []);
        }

        var groupKeys = manifest.Groups.Keys
            .Concat(manifest.Cards.Values.Select(c => c.GroupName))
            .Distinct(StringComparer.Ordinal)
            .ToArray();

        var allPreOrganized = groupKeys.Length > 0 && groupKeys.All(key =>
            manifest.Groups.TryGetValue(key, out var st) &&
            st.SortOrder.HasValue &&
            ClueGroupOrganizer.IsCleanDisplayName(st.DisplayName));
        var allAiOrganized = allPreOrganized && groupKeys.All(key =>
            string.Equals(manifest.Groups[key].OrganizationSource, "ai", StringComparison.OrdinalIgnoreCase));

        // 仅在没有外部预计算方案且所有组已由 AI 整理时直接沿用清单；
        // 离线 heuristic 兜底结果允许被新传入的 AI 预计算方案或本地 AI 缓存升级。
        if (precomputedPlan is null && allAiOrganized)
        {
            var pre = groupKeys
                .Select(key =>
                {
                    var st = manifest.Groups[key];
                    return new OrganizedClueGroup
                    {
                        RawKey = key,
                        DisplayName = st.DisplayName!.Trim(),
                        SortOrder = st.SortOrder!.Value,
                    };
                })
                .OrderBy(g => g.SortOrder)
                .ThenBy(g => g.RawKey, StringComparer.Ordinal)
                .ToArray();
            return (manifest, pre);
        }

        var inputs = BuildClueGroupInputs(manifest, groupKeys);
        var fingerprint = ClueGroupOrganizer.ComputeGroupsFingerprint(inputs);
        var cachePath = ResolveCachePath(packagePath, assetRoot, ".clue-groups.json", "clue-groups.json");

        ClueGroupOrganizationPlan? plan = precomputedPlan;
        if (plan is null)
        {
            var cached = ClueGroupOrganizer.TryLoadFromCache(cachePath, fingerprint);
            if (cached is not null && string.Equals(cached.Source, "ai", StringComparison.OrdinalIgnoreCase))
            {
                plan = cached;
            }
            else if (allPreOrganized)
            {
                var pre = groupKeys
                    .Select(key =>
                    {
                        var st = manifest.Groups[key];
                        return new OrganizedClueGroup
                        {
                            RawKey = key,
                            DisplayName = st.DisplayName!.Trim(),
                            SortOrder = st.SortOrder!.Value,
                        };
                    })
                    .OrderBy(g => g.SortOrder)
                    .ThenBy(g => g.RawKey, StringComparer.Ordinal)
                    .ToArray();
                return (manifest, pre);
            }
            else
            {
                plan = cached ?? ClueGroupOrganizer.OrganizeFallback(inputs);
            }
        }

        var updatedGroups = new Dictionary<string, TabletGroupPreparationState>(manifest.Groups, StringComparer.Ordinal);
        foreach (var item in plan.Groups)
        {
            if (updatedGroups.TryGetValue(item.RawKey, out var state))
            {
                updatedGroups[item.RawKey] = state with
                {
                    DisplayName = item.DisplayName,
                    SortOrder = item.SortOrder,
                    OrganizationSource = plan.Source,
                };
            }
        }

        return (manifest with { Groups = updatedGroups }, plan.Groups);
    }

    private void LoadOrAnalyzeReadingStages(
        ScriptPackage package,
        string? packagePath,
        IReadOnlyDictionary<string, IReadOnlyList<RoleReadingStage>>? precomputedStages)
    {
        var spanById = package.Spans.ToDictionary(s => s.SpanId, StringComparer.Ordinal);
        var cachePath = ResolveCachePath(packagePath, _assetRoot, ".stop-points.json", "stop-points.json");

        foreach (var (roleId, pages) in _roleSourcePages)
        {
            if (pages.Count == 0)
            {
                continue;
            }

            if (precomputedStages is not null &&
                precomputedStages.TryGetValue(roleId, out var precomputed) &&
                precomputed.Count > 0)
            {
                _readingStages[roleId] = precomputed;
                continue;
            }

            var pageInputs = BuildStopPointPageInputs(pages, spanById);
            var fingerprint = RoleStopPointAnalyzer.ComputeContentFingerprint(package.Identity, roleId, pageInputs);
            var plan = RoleStopPointAnalyzer.TryLoadFromCache(cachePath, roleId, fingerprint);

            // 只接受 AI 识别（ai）或管理员修改（reviewed）的停读点方案；
            // 未分析或旧版硬猜（heuristic）一律留空（阶段未定），平板只允许逐页翻开。
            if (plan is not null && plan.Stages.Count > 0 && RoleStopPointAnalyzer.IsTrustedSource(plan.Source))
            {
                _readingStages[roleId] = plan.Stages;
            }
        }
    }

    private readonly Dictionary<string, byte[]> _seatImages = new(StringComparer.Ordinal);

    public byte[]? GetSeatImage(string key) => _seatImages.GetValueOrDefault(key);

    // 方形头像仍是整桌一组；矩形图按人取得，失败不影响同桌或该角色头像。
    private IReadOnlyList<TabletRole> PrepareSeatArt(
        Func<byte[], ISeatCrop, byte[]?> crop,
        Dictionary<string, byte[]> roleImageCache)
    {
        if (_manifest.PublicRoleIntroductions is not { } introductions) return Roles;
        var result = Roles.ToArray();
        for (var index = 0; index < result.Length; index++)
        {
            var role = result[index];
            if (!introductions.TryGetValue(role.RoleId, out var intro) || !intro.ApprovedForSelection ||
                intro.SeatArtFrame is not { } frame || intro.ImageAssetId is not { } id ||
                frame.ImageAssetId != id || !_manifest.Assets.TryGetValue(id, out var asset) ||
                !frame.Matches(asset) || !frame.TryPixels(asset.PixelWidth ?? 0, asset.PixelHeight ?? 0, out _))
                continue;
            try
            {
                if (!TryGetCachedStartupRoleImage(role.RoleId, roleImageCache, out var bytes) ||
                    crop(bytes, frame) is not { Length: > 0 } jpeg) continue;
                // 纳入包身份，两个剧本即使恰好裁出逐字节相同的图，也不能互用旧键。
                var scope = System.Text.Encoding.UTF8.GetBytes(
                    $"art:{_script.PackageId}:{_script.Version}:{_script.Identity}:{Convert.ToHexString(SHA256.HashData(jpeg))}");
                var key = Convert.ToHexStringLower(SHA256.HashData(scope));
                _seatImages[key] = jpeg;
                result[index] = role with { SeatArtImageKey = key };
            }
            catch (Exception ex) when (ex is not OutOfMemoryException)
            {
                // 不将损坏、丢失的可选大图升级为整局故障。
            }
        }
        return result;
    }

    private bool TryPrepareSeats(
        Func<byte[], ISeatCrop, byte[]?> thumbnail,
        Dictionary<string, byte[]> roleImageCache,
        out TabletRole[] framed)
    {
        framed = Roles.ToArray();
        if (_manifest.PublicRoleIntroductions is not { } introductions) return false;
        var pending = new Dictionary<string, byte[]>(StringComparer.Ordinal);
        for (var i = 0; i < framed.Length; i++)
        {
            var role = framed[i];
            if (role.PublicImageUrl is null || !introductions.TryGetValue(role.RoleId, out var info)
                || !info.ApprovedForSelection || info.SeatFrame is not { } frame) return false;
            try
            {
                if (!TryGetCachedStartupRoleImage(role.RoleId, roleImageCache, out var bytes) ||
                    thumbnail(bytes, frame) is not { Length: > 0 } jpg) return false;
                var key = Convert.ToHexStringLower(SHA256.HashData(jpg));
                pending[key] = jpg;
                framed[i] = role with { SeatImage = key };
            }
            catch (Exception ex) when (ex is not OutOfMemoryException)
            {
                // A malformed public image must not make the game unplayable.
                return false;
            }
        }
        foreach (var item in pending) _seatImages[item.Key] = item.Value;
        return true;
    }

    private bool TryPrepareRolePosterSeats(out TabletRole[] framed)
    {
        framed = Roles.ToArray();
        if (_manifest.PublicRoleIntroductions is not { } introductions || framed.Length == 0) return false;
        var pending = new Dictionary<string, byte[]>(StringComparer.Ordinal);
        for (var i = 0; i < framed.Length; i++)
        {
            var role = framed[i];
            if (role.PublicImageUrl is null
                || !introductions.TryGetValue(role.RoleId, out var info)
                || !info.ApprovedForSelection
                || info.ImageAssetId?.StartsWith("public-role-poster-", StringComparison.Ordinal) != true)
            {
                return false;
            }

            if (!TryGetPublicRoleImage(role.RoleId, out var bytes, out _) || bytes.Length == 0)
            {
                return false;
            }

            var key = Convert.ToHexStringLower(SHA256.HashData(bytes));
            pending[key] = bytes;
            framed[i] = role with { SeatImage = key };
        }

        foreach (var item in pending) _seatImages[item.Key] = item.Value;
        return true;
    }

    private bool TryGetCachedStartupRoleImage(string roleId, Dictionary<string, byte[]> roleImageCache, out byte[] bytes)
    {
        if (roleImageCache.TryGetValue(roleId, out var cached))
        {
            bytes = cached;
            return true;
        }

        if (!TryGetPublicRoleImage(roleId, out bytes, out _))
        {
            return false;
        }

        roleImageCache[roleId] = bytes;
        return true;
    }

    public string? PublicSynopsis { get; }

    public string? TabletSizedCacheDirectory
    {
        get
        {
            var dirName = Path.GetFileName(_assetRoot);
            var parent = Path.GetDirectoryName(_assetRoot);
            if (parent is not null
                && dirName.Length == 64
                && string.Equals(Path.GetFileName(parent), "assets", StringComparison.OrdinalIgnoreCase))
            {
                return Path.Combine(parent, "tablet-sized");
            }

            return Path.Combine(_assetRoot, "tablet-sized");
        }
    }

    private TabletRole PublicRole(string roleId)
    {
        if (_manifest.PublicRoleIntroductions is null
            || !_manifest.PublicRoleIntroductions.TryGetValue(roleId, out var info))
            return new TabletRole(roleId, roleId);
        var image = info.ApprovedForSelection && info.ImageAssetId is { Length: > 0 } assetId
            && _manifest.Assets.TryGetValue(assetId, out var entry)
            && entry.Kind == TabletAssetKind.PublicRoleIntroduction;
        return new TabletRole(roleId, roleId,
            string.IsNullOrWhiteSpace(info.Description) ? null : info.Description,
            image ? $"/tablet/roles/{Uri.EscapeDataString(roleId)}/introduction/image" : null);
    }

    /// <summary>图片只按已批准角色清单与类型白名单读取，不能请求任意原图。</summary>
    public bool TryGetPublicRoleImage(string roleId, out byte[] bytes, out string contentType)
    {
        bytes = [];
        contentType = "application/octet-stream";
        if (!Roles.Any(r => r.RoleId == roleId && r.PublicImageUrl is not null)
            || _manifest.PublicRoleIntroductions is null
            || !_manifest.PublicRoleIntroductions.TryGetValue(roleId, out var info)
            || info.ImageAssetId is not { Length: > 0 } assetId
            || !_manifest.Assets.TryGetValue(assetId, out var asset)
            || asset.Kind != TabletAssetKind.PublicRoleIntroduction
            || !TryReadAsset(asset.RelativePath, asset.ContentHash, out bytes, out var path))
            return false;
        contentType = ContentTypeFor(path);
        return true;
    }

    // 与导入向导的 CommonSourceRoot 一致，按目录边界求公共来源，而不是按可增删的文件列表。
    // 只对完整、非盘根的绝对目录生成摘要；弱来源不作为平板清空整本的依据。
    public static string? ReaderStoryId(ScriptPackage package)
    {
        string? common = null;
        foreach (var source in package.SourceFiles)
        {
            if (string.IsNullOrWhiteSpace(source.PrivatePath) || !Path.IsPathFullyQualified(source.PrivatePath))
                return null;
            var directory = Path.GetDirectoryName(Path.GetFullPath(source.PrivatePath));
            if (string.IsNullOrEmpty(directory)) return null;
            common ??= directory;
            while (!directory.Equals(common, StringComparison.OrdinalIgnoreCase) &&
                   !directory.StartsWith(common + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            {
                common = Path.GetDirectoryName(common);
                if (string.IsNullOrEmpty(common)) return null;
            }
        }
        if (common is null || string.Equals(common, Path.GetPathRoot(common), StringComparison.OrdinalIgnoreCase))
            return null;
        return Convert.ToHexStringLower(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(common.ToUpperInvariant())));
    }

    public string StoryTitle => _storyTitle;
    public string PackageId => _script.PackageId;
    public string? StoryId { get; }
    public string? GameId { get; }

    public IReadOnlyList<TabletRole> Roles { get; }

    public IReadOnlyList<TabletCatalogItem> Cards { get; }

    // 用户定的规则：全部线索卡（含专属卡）所有平板任何时候都能看，看不看玩家自己决定，不要授权门槛。
    // 清单里的 RequiresGrant / RecipientRoleId 照留，只用来标「这张归谁」。
    // shortcut: TabletSpikeState 的授权逻辑和 PC 平板面板的授权栏因此不再触发，先留着不拆；确定不再要按角色发卡时整块删掉。
    public bool RequiresCardGrant(string cardId) => false;

    internal bool CardRequiresGrantInManifest(string cardId) =>
        _manifest.Cards.TryGetValue(cardId, out var card) && card.RequiresGrant;

    public string? GetCardRecipientRoleId(string cardId) =>
        _manifest.Cards.TryGetValue(cardId, out var card) ? card.RecipientRoleId : null;

    public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; }

    public int HandbookPageCount => PublicHandbookPageCount;

    public int PublicHandbookPageCount => _manifest.PublicHandbookPageAssetIds.Count;

    public IReadOnlyList<ErrataDocument> HandbookErrata => _script.ImportInventory?.ErrataDocuments ?? [];

    public int TruthPageCount => _manifest.TruthPageAssetIds.Count;

    public bool TryGetHandbookPage(int pageNumber, out byte[] bytes, out string contentType)
    {
        bytes = [];
        contentType = "application/octet-stream";

        if (pageNumber < 1
            || pageNumber > PublicHandbookPageCount
            || !_manifest.Assets.TryGetValue(_manifest.PublicHandbookPageAssetIds[pageNumber - 1], out var asset)
            || asset.Kind != TabletAssetKind.HandbookPage
            || !TryReadAsset(asset.RelativePath, asset.ContentHash, out bytes, out var path))
        {
            return false;
        }

        contentType = ContentTypeFor(path);
        return true;
    }

    public bool TryGetTruthPage(int pageNumber, out byte[] bytes, out string contentType)
    {
        bytes = [];
        contentType = "application/octet-stream";

        if (pageNumber < 1
            || pageNumber > TruthPageCount
            || !_manifest.Assets.TryGetValue(_manifest.TruthPageAssetIds[pageNumber - 1], out var asset)
            || asset.Kind != TabletAssetKind.TruthPage
            || !TryReadAsset(asset.RelativePath, asset.ContentHash, out bytes, out var path))
        {
            return false;
        }

        contentType = ContentTypeFor(path);
        return true;
    }

    public bool TryGetCardImage(
        string cardId,
        TabletCardSide side,
        out byte[] bytes,
        out string contentType,
        out TabletQueryFailure failure)
    {
        bytes = [];
        contentType = "application/octet-stream";
        failure = TabletQueryFailure.NotFound;

        var lookup = TabletQueries.TryResolve(_manifest, cardId, side);
        if (!lookup.IsAvailable || lookup.RelativePath is null)
        {
            // 组没准备好与卡不存在要分开报：网页据此给 409 或 404。
            failure = lookup.Failure == TabletQueryFailure.AssetMissing && lookup.Card is not null
                ? TabletQueryFailure.GroupNotReady
                : lookup.Failure;
            return false;
        }

        if (lookup.Card is null
            || lookup.AssetId is null
            || !TryReadGroupAssets(lookup.Card, lookup.AssetId, out bytes, out var path))
        {
            failure = TabletQueryFailure.GroupNotReady;
            return false;
        }

        contentType = ContentTypeFor(path);
        failure = TabletQueryFailure.None;
        return true;
    }

    public bool TryGetVerifiedCardAssetHash(string cardId, TabletCardSide side, out string contentHash)
    {
        contentHash = string.Empty;
        var lookup = TabletQueries.TryResolve(_manifest, cardId, side);
        if (!lookup.IsAvailable || lookup.Card is null || lookup.AssetId is null
            || !_verifiedGroups.ContainsKey(lookup.Card.GroupName)
            || !_manifest.Assets.TryGetValue(lookup.AssetId, out var asset))
        {
            return false;
        }

        return TryGetVerifiedAssetHash(asset.RelativePath, asset.ContentHash, out contentHash);
    }

    public bool TryGetVerifiedRoleSourcePageHash(string roleId, int pageNumber, out string contentHash)
    {
        contentHash = string.Empty;
        if (pageNumber < 1
            || !_roleSourcePages.TryGetValue(roleId, out var pages)
            || pageNumber > pages.Count
            || pages[pageNumber - 1].Asset is not { } asset)
        {
            return false;
        }

        return TryGetVerifiedAssetHash(asset.RelativePath, asset.ContentHash, out contentHash);
    }

    public bool TryGetVerifiedHandbookPageHash(int pageNumber, out string contentHash)
    {
        contentHash = string.Empty;
        if (pageNumber < 1
            || pageNumber > PublicHandbookPageCount
            || !_manifest.Assets.TryGetValue(_manifest.PublicHandbookPageAssetIds[pageNumber - 1], out var asset)
            || asset.Kind != TabletAssetKind.HandbookPage)
        {
            return false;
        }

        return TryGetVerifiedAssetHash(asset.RelativePath, asset.ContentHash, out contentHash);
    }

    public bool TryGetVerifiedTruthPageHash(int pageNumber, out string contentHash)
    {
        contentHash = string.Empty;
        if (pageNumber < 1
            || pageNumber > TruthPageCount
            || !_manifest.Assets.TryGetValue(_manifest.TruthPageAssetIds[pageNumber - 1], out var asset)
            || asset.Kind != TabletAssetKind.TruthPage)
        {
            return false;
        }

        return TryGetVerifiedAssetHash(asset.RelativePath, asset.ContentHash, out contentHash);
    }

    public bool TryGetVerifiedPublicRoleImageHash(string roleId, out string contentHash)
    {
        contentHash = string.Empty;
        if (!Roles.Any(r => r.RoleId == roleId && r.PublicImageUrl is not null)
            || _manifest.PublicRoleIntroductions is null
            || !_manifest.PublicRoleIntroductions.TryGetValue(roleId, out var info)
            || info.ImageAssetId is not { Length: > 0 } assetId
            || !_manifest.Assets.TryGetValue(assetId, out var asset)
            || asset.Kind != TabletAssetKind.PublicRoleIntroduction)
        {
            return false;
        }

        return TryGetVerifiedAssetHash(asset.RelativePath, asset.ContentHash, out contentHash);
    }

    /// <summary>清单用：只查包内声明的哈希，不读盘、不缩放。</summary>
    public bool TryGetCardContentHash(string cardId, TabletCardSide side, out string contentHash)
    {
        contentHash = string.Empty;
        var lookup = TabletQueries.TryResolve(_manifest, cardId, side);
        if (!lookup.IsAvailable || lookup.AssetId is null
            || !_manifest.Assets.TryGetValue(lookup.AssetId, out var asset)
            || string.IsNullOrWhiteSpace(asset.ContentHash))
        {
            return false;
        }

        contentHash = asset.ContentHash;
        return true;
    }

    public IReadOnlyList<TabletReaderManifestItem> GetReaderManifestItems(
        string roleId,
        int? maxRoleSourcePage = null,
        bool includeRoleTruthPages = false)
    {
        var items = new List<TabletReaderManifestItem>();

        if (_roleSourcePages.TryGetValue(roleId, out var pages))
        {
            HashSet<int>? hiddenTruthPages = null;
            if (!includeRoleTruthPages
                && RoleBooks.TryGetValue(roleId, out var book)
                && book.TruthSourcePages.Count > 0)
            {
                hiddenTruthPages = book.TruthSourcePages.ToHashSet();
            }

            var limit = maxRoleSourcePage.HasValue
                ? Math.Min(pages.Count, Math.Max(0, maxRoleSourcePage.Value))
                : pages.Count;
            for (var index = 0; index < limit; index++)
            {
                var pageNumber = index + 1;
                if (hiddenTruthPages is not null && hiddenTruthPages.Contains(pageNumber)) continue;
                if (pages[index].Asset is not { } asset) continue;
                items.Add(Item($"/tablet/role/source/{pageNumber}", asset));
            }
        }

        for (var page = 1; page <= PublicHandbookPageCount; page++)
        {
            if (!_manifest.Assets.TryGetValue(_manifest.PublicHandbookPageAssetIds[page - 1], out var asset)
                || asset.Kind != TabletAssetKind.HandbookPage) continue;
            items.Add(Item($"/tablet/handbook/source/{page}", asset));
        }

        for (var page = 1; page <= TruthPageCount; page++)
        {
            if (!_manifest.Assets.TryGetValue(_manifest.TruthPageAssetIds[page - 1], out var asset)
                || asset.Kind != TabletAssetKind.TruthPage) continue;
            items.Add(Item($"/tablet/truth/source/{page}", asset));
        }

        return items;

        TabletReaderManifestItem Item(string path, TabletAsset asset) => new()
        {
            Path = path,
            ContentHash = asset.ContentHash,
            OriginalSize = TryGetAssetLength(asset.RelativePath),
        };
    }

    private long? TryGetAssetLength(string relativePath)
    {
        if (!TryResolveAssetPath(relativePath, out var resolved)) return null;
        try
        {
            var info = new FileInfo(resolved);
            return info.Exists ? info.Length : null;
        }
        catch (IOException)
        {
            return null;
        }
    }

    private bool TryReadGroupAssets(
        TabletCard requestedCard,
        string requestedAssetId,
        out byte[] requestedBytes,
        out string requestedPath)
    {
        requestedBytes = [];
        requestedPath = string.Empty;
        // 整组已校验通过：只读这一张（仍校验哈希）。每张都重读整组，几台平板一起预加载就把电脑拖到心跳超时。
        if (_verifiedGroups.ContainsKey(requestedCard.GroupName))
        {
            return _manifest.Assets.TryGetValue(requestedAssetId, out var known)
                && TryReadAsset(known.RelativePath, known.ContentHash, out requestedBytes, out requestedPath);
        }

        // 按组 single-flight：6 台平板同时首次请求同一组卡时，整组磁盘校验只执行一次。
        var groupGate = _groupVerifyLocks.GetOrAdd(requestedCard.GroupName, static _ => new object());
        lock (groupGate)
        {
            if (_verifiedGroups.ContainsKey(requestedCard.GroupName))
            {
                return _manifest.Assets.TryGetValue(requestedAssetId, out var known)
                    && TryReadAsset(known.RelativePath, known.ContentHash, out requestedBytes, out requestedPath);
            }

            var readAssets = new Dictionary<string, (byte[] Bytes, string Path)>(StringComparer.Ordinal);

            foreach (var card in _manifest.Cards.Values.Where(card => string.Equals(
                         card.GroupName,
                         requestedCard.GroupName,
                         StringComparison.Ordinal)))
            {
                var backAssetId = card.BackAssetId;
                if (!ReadDeclaredAsset(card.FrontAssetId, TabletAssetKind.CardFront)
                    || (backAssetId is not null && !ReadDeclaredAsset(backAssetId, TabletAssetKind.CardBack)))
                {
                    return false;
                }
            }

            if (!readAssets.TryGetValue(requestedAssetId, out var requested))
            {
                return false;
            }

            _verifiedGroups.TryAdd(requestedCard.GroupName, true);
            requestedBytes = requested.Bytes;
            requestedPath = requested.Path;
            return true;

            bool ReadDeclaredAsset(string assetId, TabletAssetKind expectedKind)
            {
                if (string.IsNullOrWhiteSpace(assetId))
                {
                    return false;
                }

                if (readAssets.ContainsKey(assetId))
                {
                    return _manifest.Assets.TryGetValue(assetId, out var existing) && existing.Kind == expectedKind;
                }

                if (!_manifest.Assets.TryGetValue(assetId, out var asset)
                    || asset.Kind != expectedKind
                    || !TryReadAsset(asset.RelativePath, asset.ContentHash, out var assetBytes, out var assetPath))
                {
                    return false;
                }

                readAssets.Add(assetId, (assetBytes, assetPath));
                return true;
            }
        }
    }

    public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
    {
        bytes = [];
        contentType = "application/octet-stream";

        if (pageNumber < 1
            || !_roleSourcePages.TryGetValue(roleId, out var pages)
            || pageNumber > pages.Count
            || pages[pageNumber - 1].Asset is not { } asset
            || !TryReadAsset(asset.RelativePath, asset.ContentHash, out bytes, out var path))
        {
            return false;
        }

        contentType = ContentTypeFor(path);
        return true;
    }

    public async ValueTask<(bool Found, byte[] Bytes, string ContentType)> TryGetRoleSourcePageAsync(
        string roleId,
        int pageNumber,
        CancellationToken cancellationToken = default)
    {
        if (pageNumber < 1
            || !_roleSourcePages.TryGetValue(roleId, out var pages)
            || pageNumber > pages.Count
            || pages[pageNumber - 1].Asset is not { } asset)
        {
            return (false, [], "application/octet-stream");
        }

        var (ok, bytes, path) = await TryReadAssetAsync(asset.RelativePath, asset.ContentHash, cancellationToken).ConfigureAwait(false);
        return ok
            ? (true, bytes, ContentTypeFor(path))
            : (false, [], "application/octet-stream");
    }

    private async ValueTask<(bool Ok, byte[] Bytes, string Path)> TryReadAssetAsync(
        string relativePath,
        string expectedHash,
        CancellationToken cancellationToken)
    {
        if (!TryResolveAssetPath(relativePath, out var resolved))
        {
            return (false, [], string.Empty);
        }

        return await ReadAndVerifyAssetCoreAsync(resolved, expectedHash, cancellationToken).ConfigureAwait(false);
    }

    private async Task<(bool Ok, byte[] Bytes, string Path)> ReadAndVerifyAssetCoreAsync(
        string resolved,
        string expectedHash,
        CancellationToken cancellationToken)
    {
        var canSkipHash = false;
        VerifiedAssetStamp matchedStamp = default;
        if (_verifiedAssets.TryGetValue(resolved, out var stamp)
            && string.Equals(stamp.ContentHash, expectedHash, StringComparison.OrdinalIgnoreCase))
        {
            try
            {
                var preInfo = new FileInfo(resolved);
                if (!preInfo.Exists)
                {
                    _verifiedAssets.TryRemove(resolved, out _);
                    return (false, [], string.Empty);
                }

                var mtimeTicks = preInfo.LastWriteTimeUtc.Ticks;
                if (preInfo.Length == stamp.Length
                    && mtimeTicks == stamp.LastWriteTicksUtc
                    && (DateTime.UtcNow.Ticks - mtimeTicks) >= RacyMtimeGuardTicks)
                {
                    canSkipHash = true;
                    matchedStamp = stamp;
                }
            }
            catch (IOException)
            {
                // Fall back to full hash verification on stat error.
            }
        }

        byte[] content;
        try
        {
            content = await File.ReadAllBytesAsync(resolved, cancellationToken).ConfigureAwait(false);
        }
        catch (FileNotFoundException)
        {
            _verifiedAssets.TryRemove(resolved, out _);
            return (false, [], string.Empty);
        }
        catch (DirectoryNotFoundException)
        {
            _verifiedAssets.TryRemove(resolved, out _);
            return (false, [], string.Empty);
        }

        return VerifyAssetBytes(resolved, expectedHash, content, canSkipHash, matchedStamp);
    }

    private bool TryReadAsset(string relativePath, string expectedHash, out byte[] bytes, out string path)
    {
        bytes = [];
        path = string.Empty;
        if (!TryResolveAssetPath(relativePath, out var resolved))
        {
            return false;
        }

        // 同文件并发冷读与 SHA-256 校验通过 Singleflight 合并为 1 次。
        var result = _assetReadFlight.Do(
            $"{resolved}|{expectedHash}",
            () => ReadAndVerifyAssetCore(resolved, expectedHash));
        if (!result.Ok)
        {
            return false;
        }

        bytes = result.Bytes;
        path = result.Path;
        return true;
    }

    private (bool Ok, byte[] Bytes, string Path) ReadAndVerifyAssetCore(string resolved, string expectedHash)
    {
        var canSkipHash = false;
        VerifiedAssetStamp matchedStamp = default;
        if (_verifiedAssets.TryGetValue(resolved, out var stamp)
            && string.Equals(stamp.ContentHash, expectedHash, StringComparison.OrdinalIgnoreCase))
        {
            try
            {
                var preInfo = new FileInfo(resolved);
                if (!preInfo.Exists)
                {
                    _verifiedAssets.TryRemove(resolved, out _);
                    return (false, [], string.Empty);
                }

                var mtimeTicks = preInfo.LastWriteTimeUtc.Ticks;
                if (preInfo.Length == stamp.Length
                    && mtimeTicks == stamp.LastWriteTicksUtc
                    && (DateTime.UtcNow.Ticks - mtimeTicks) >= RacyMtimeGuardTicks)
                {
                    canSkipHash = true;
                    matchedStamp = stamp;
                }
            }
            catch (IOException)
            {
                // Fall back to full hash verification on stat error.
            }
        }

        byte[] content;
        try
        {
            // Read once so the bytes returned are exactly the bytes whose metadata/hash was checked.
            content = ReadFileBytesStream(resolved);
        }
        catch (FileNotFoundException)
        {
            _verifiedAssets.TryRemove(resolved, out _);
            return (false, [], string.Empty);
        }
        catch (DirectoryNotFoundException)
        {
            _verifiedAssets.TryRemove(resolved, out _);
            return (false, [], string.Empty);
        }

        return VerifyAssetBytes(resolved, expectedHash, content, canSkipHash, matchedStamp);
    }

    private static byte[] ReadFileBytesStream(string path)
    {
        using var stream = File.OpenRead(path);
        using var buffer = new MemoryStream(stream.CanSeek ? (int)Math.Min(stream.Length, int.MaxValue) : 0);
        stream.CopyTo(buffer);
        return buffer.ToArray();
    }

    private (bool Ok, byte[] Bytes, string Path) VerifyAssetBytes(
        string resolved,
        string expectedHash,
        byte[] content,
        bool canSkipHash,
        VerifiedAssetStamp matchedStamp)
    {
        if (canSkipHash && content.Length == matchedStamp.Length)
        {
            try
            {
                var postInfo = new FileInfo(resolved);
                if (postInfo.Exists
                    && postInfo.Length == matchedStamp.Length
                    && postInfo.LastWriteTimeUtc.Ticks == matchedStamp.LastWriteTicksUtc)
                {
                    return (true, content, resolved);
                }
            }
            catch (IOException)
            {
                // Fall back to full hash verification on post-read stat error.
            }
        }

        var actualHash = Convert.ToHexStringLower(SHA256.HashData(content));
        if (!string.Equals(actualHash, expectedHash, StringComparison.OrdinalIgnoreCase))
        {
            _verifiedAssets.TryRemove(resolved, out _);
            return (false, [], string.Empty);
        }

        try
        {
            var info = new FileInfo(resolved);
            if (info.Exists && info.Length == content.Length)
            {
                _verifiedAssets[resolved] = new VerifiedAssetStamp(info.Length, info.LastWriteTimeUtc.Ticks, actualHash);
            }
        }
        catch (IOException)
        {
            // ignore stat error; fallback stays full hash check
        }

        return (true, content, resolved);
    }

    private bool TryGetVerifiedAssetHash(string relativePath, string expectedHash, out string contentHash)
    {
        contentHash = string.Empty;
        if (!TryResolveAssetPath(relativePath, out var resolved)
            || !_verifiedAssets.TryGetValue(resolved, out var stamp)
            || !string.Equals(stamp.ContentHash, expectedHash, StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        try
        {
            var info = new FileInfo(resolved);
            if (!info.Exists || info.Length != stamp.Length || info.LastWriteTimeUtc.Ticks != stamp.LastWriteTicksUtc)
            {
                _verifiedAssets.TryRemove(resolved, out _);
                return false;
            }

            contentHash = stamp.ContentHash;
            return true;
        }
        catch (IOException)
        {
            return false;
        }
    }

    private bool TryResolveAssetPath(string relativePath, out string path)
    {
        path = string.Empty;
        if (string.IsNullOrWhiteSpace(relativePath) || Path.IsPathRooted(relativePath))
        {
            return false;
        }

        var normalized = relativePath.Replace('/', Path.DirectorySeparatorChar)
            .Replace('\\', Path.DirectorySeparatorChar);
        string resolved;
        try
        {
            resolved = Path.GetFullPath(Path.Combine(_assetRoot, normalized));
        }
        catch (ArgumentException)
        {
            return false;
        }
        catch (NotSupportedException)
        {
            return false;
        }
        catch (PathTooLongException)
        {
            return false;
        }

        var rootWithSeparator = _assetRoot.EndsWith(Path.DirectorySeparatorChar)
            ? _assetRoot
            : _assetRoot + Path.DirectorySeparatorChar;
        var comparison = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
        if (!resolved.StartsWith(rootWithSeparator, comparison))
        {
            return false;
        }

        path = resolved;
        return true;
    }

    /// <summary>
    /// 角色本：一页一章，文字原样来自识别结果，不润色、不概括。
    /// 识别为空的那几页照实记在置信里，界面提示「可与原稿核对」。
    /// </summary>
    private IReadOnlyDictionary<string, RoleBookText> BuildRoleBooks(
        ScriptPackage package,
        IReadOnlyDictionary<string, IReadOnlyList<RoleSourcePage>> roleSourcePages)
    {
        var books = new Dictionary<string, RoleBookText>(StringComparer.Ordinal);

        foreach (var role in package.Roles)
        {
            var pages = roleSourcePages[role.RoleId];
            var chapters = new List<RoleBookChapter>();
            var sourcePageAssets = new List<string>();
            var allSourcePagesAvailable = pages.Count > 0;
            var usedSegmentIds = new HashSet<string>(StringComparer.Ordinal);
            var empty = 0;
            var characters = 0;

            for (var pageIndex = 0; pageIndex < pages.Count; pageIndex++)
            {
                var page = pages[pageIndex];
                var logicalPageNumber = pageIndex + 1;
                var pageSpanIds = page.SpanIds.ToHashSet(StringComparer.Ordinal);
                var text = string.Join(
                    "\n",
                    package.Segments
                        .Where(segment => segment.Visibility == SegmentVisibility.Private
                                          && !usedSegmentIds.Contains(segment.SegmentId)
                                          && segment.SourceSpanIds.Any(pageSpanIds.Contains))
                        .Where(segment => usedSegmentIds.Add(segment.SegmentId))
                        .Select(segment => segment.OriginalText)
                        .Where(part => !string.IsNullOrWhiteSpace(part)));

                if (text.Length == 0)
                {
                    empty++;
                }

                characters += text.Length;
                chapters.Add(new RoleBookChapter
                {
                    ChapterId = $"{role.RoleId}-chapter-{logicalPageNumber}",
                    Title = $"第 {logicalPageNumber} 页",
                    Blocks = text.Length == 0
                        ? []
                        : [new RoleBookBlock
                        {
                            BlockId = $"{role.RoleId}-chapter-{logicalPageNumber}-block-0",
                            Kind = RoleBookBlockKind.Paragraph,
                            Text = text,
                            SourceSpanId = page.SpanIds[0],
                            // Reader source URLs use the role's logical 1..N order;
                            // the frozen asset retains the source file's internal page number.
                            SourcePageNumber = logicalPageNumber,
                        }],
                });

                if (page.Asset is { } asset)
                {
                    sourcePageAssets.Add(asset.AssetId);
                }
                else
                {
                    allSourcePagesAvailable = false;
                }
            }

            books[role.RoleId] = new RoleBookText
            {
                RoleId = role.RoleId,
                Chapters = chapters,
                SourcePageAssetIds = allSourcePagesAvailable ? sourcePageAssets : [],
                CoverPageOffset = VerifiedCoverOffset(role.RoleId, pages),
                Confidence = new RoleBookTextConfidence
                {
                    TotalBlocks = chapters.Count,
                    EmptyOrSuspectBlocks = empty,
                    TotalCharacters = characters,
                    HasSourcePages = allSourcePagesAvailable,
                },
            };
        }

        return books;
    }

    private int VerifiedCoverOffset(string roleId, IReadOnlyList<RoleSourcePage> pages)
    {
        if (RoleBookSourceIndex.For(_script).DuplicateCover(roleId) is not { } image ||
            pages[0].Asset is not { } first) return 0;
        try
        {
            bool Verified(TabletAsset asset) =>
                TryGetVerifiedAssetHash(asset.RelativePath, asset.ContentHash, out _) ||
                TryReadAsset(asset.RelativePath, asset.ContentHash, out _, out _);
            return Verified(first) && Verified(image) ? 1 : 0;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // 文件不可核验时保留旧顺序，不凭外观或页号跳页。
            return 0;
        }
    }

    internal int RestoredOpenedPages(Session saved, string roleId)
    {
        if (saved.PackageId != _script.PackageId || saved.PackageVersion != _script.Version ||
            saved.ManifestHash != _script.ManifestHash || !RoleBooks.TryGetValue(roleId, out var book)) return 0;
        var physical = saved.EpistemicLedger.RoleBookProgressByRole.GetValueOrDefault(roleId);
        return physical > 0 && physical <= book.SourcePageAssetIds.Count ? physical : 0;
    }

    private static string ContentTypeFor(string path) =>
        Path.GetExtension(path).ToLowerInvariant() switch
        {
            ".png" => "image/png",
            ".jpg" or ".jpeg" => "image/jpeg",
            ".webp" => "image/webp",
            _ => "application/octet-stream",
        };

}
