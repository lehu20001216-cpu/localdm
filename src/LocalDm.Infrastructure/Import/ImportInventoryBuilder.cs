using System.Collections.Concurrent;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using LocalDm.Core.Domain;
using LocalDm.Core.Import;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Documents;

namespace LocalDm.Infrastructure.Import;

/// <summary>
/// 剧本文件夹「入库登记」扫描器、勘误/BGM 解析器与保留文件落盘器。
/// 规则：
/// 1. 文件夹里的每个物理文件都登记一行，只排除系统杂项和隐藏文件，且排除项同样登记原因；
/// 2. .zip 压缩包自身占一行（容器），并展开所有文件成员按 SHA-256 去重：
///    与文件夹中已有文件或已登记成员哈希相同的成员不再新增行，而是在保留行上标明重复来源；
/// 3. 严格满足 Entries.Count == FolderFileCount + UniqueZipMemberCount，且每个相对路径恰好出现一次；
/// 4. 主海报自动当书架封面；角色海报按文件名自动对应或人工指定进公开立绘（不放出角色本页）；
/// 5. 勘误 docx/txt 解析成纯文本；BGM 歌单与用法截图经本机 OCR 识别并按歌单顺序模糊匹配音频。
/// </summary>
public static class ImportInventoryBuilder
{
    private static readonly string[] BgmTracklistKeywords = ["歌单", "曲目", "bgm顺序", "音乐顺序", "配乐表", "配乐顺序"];
    private static readonly string[] BgmUsageKeywords = ["bgm用法", "用法", "备忘", "播放说明", "bgm说明", "配乐说明"];
    private static readonly string[] ReferenceLinkKeywords = ["链接", "网址", "url", "link", "网易云", "qq音乐"];
    private static readonly string[] ErrataKeywords = ["勘误", "修订", "更正", "修正", "补丁", "errata"];
    private static readonly string[] NonErrataDirectoryKeywords = ["真相", "角色", "人物本", "角色本", "truth", "role"];
    private static readonly string[] MainPosterKeywords = ["背景", "主海报", "封面"];
    private static readonly string[] PosterGroupKeywords = ["海报", "宣传", "主视觉", "开本资料", "封套", "立绘", "人设", "角色图", "人物图"];
    private static readonly string[] CoverImageExtensions = [".jpg", ".jpeg", ".png"];

    /// <summary>
    /// 同步扫描 <paramref name="storyRoot"/> 全部文件并展开 .zip 成员，生成入库清单（不含异步 OCR）。
    /// </summary>
    public static ImportInventory Build(
        string storyRoot,
        IReadOnlyList<ScriptGroup>? confirmedGroups = null,
        string? dataRoot = null,
        IReadOnlyList<string>? roleNames = null,
        IReadOnlyDictionary<string, string>? manualRolePosterAssignments = null,
        ConcurrentDictionary<string, string>? fileHashCache = null)
    {
        var (inventory, _) = BuildSyncCore(
            storyRoot,
            confirmedGroups,
            dataRoot,
            roleNames,
            manualRolePosterAssignments,
            fileHashCache);
        return inventory;
    }

    /// <summary>
    /// 异步扫描 <paramref name="storyRoot"/> 并对 BGM 歌单/用法截图执行本机 OCR 识别（可注入假实现或 <see cref="RapidOcrFallback"/>）。
    /// </summary>
    public static async Task<ImportInventory> BuildAsync(
        string storyRoot,
        IReadOnlyList<ScriptGroup>? confirmedGroups = null,
        string? dataRoot = null,
        IReadOnlyList<string>? roleNames = null,
        IReadOnlyDictionary<string, string>? manualRolePosterAssignments = null,
        IFallbackOcr? fallbackOcr = null,
        IReadOnlyDictionary<int, string>? manualBgmTrackMatches = null,
        CancellationToken cancellationToken = default,
        ConcurrentDictionary<string, string>? fileHashCache = null)
    {
        var (inventory, diskPathByRelPath) = BuildSyncCore(
            storyRoot,
            confirmedGroups,
            dataRoot,
            roleNames,
            manualRolePosterAssignments,
            fileHashCache);

        var (bgmManifest, updatedEntries) = await BuildBgmManifestAsync(
            inventory.Entries,
            diskPathByRelPath,
            fallbackOcr,
            manualBgmTrackMatches,
            cancellationToken).ConfigureAwait(false);

        if (bgmManifest is null)
        {
            return inventory;
        }

        return inventory with
        {
            Entries = updatedEntries,
            Bgm = bgmManifest,
        };
    }

    private static (ImportInventory Inventory, Dictionary<string, string> DiskPathByRelPath) BuildSyncCore(
        string storyRoot,
        IReadOnlyList<ScriptGroup>? confirmedGroups,
        string? dataRoot,
        IReadOnlyList<string>? roleNames,
        IReadOnlyDictionary<string, string>? manualRolePosterAssignments,
        ConcurrentDictionary<string, string>? fileHashCache = null)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(storyRoot);
        var root = Path.GetFullPath(storyRoot);
        if (!Directory.Exists(root))
        {
            throw new DirectoryNotFoundException("找不到这个剧本文件夹。");
        }

        var effectiveRoles = ResolveRoleNames(confirmedGroups, roleNames);

        var groupByFullPath = new Dictionary<string, ScriptGroupKind>(StringComparer.OrdinalIgnoreCase);
        var openingDirectories = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var group in confirmedGroups ?? [])
        {
            foreach (var file in group.Files)
            {
                groupByFullPath[Path.GetFullPath(file)] = group.Kind;
            }

            if (group.Kind == ScriptGroupKind.OpeningMaterial && !string.IsNullOrWhiteSpace(group.RelativePath))
            {
                openingDirectories.Add(group.RelativePath.Trim('/'));
            }
        }

        var allFiles = Directory.EnumerateFiles(root, "*", SearchOption.AllDirectories)
            .Select(fullPath => (FullPath: Path.GetFullPath(fullPath), RelativePath: NormalizeRelativePath(root, fullPath)))
            .OrderBy(item => item.RelativePath, StringComparer.Ordinal)
            .ToArray();

        var entries = new List<ImportInventoryEntry>(allFiles.Length);
        var firstIndexBySha256 = new Dictionary<string, int>(StringComparer.Ordinal);
        var zipFiles = new List<(string FullPath, string RelativePath, int EntryIndex)>();
        var errataDocs = new List<ErrataDocument>();
        var diskPathByRelPath = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

        foreach (var (fullPath, relativePath) in allFiles)
        {
            diskPathByRelPath[relativePath] = fullPath;
            var sha256 = fileHashCache is not null
                ? fileHashCache.GetOrAdd(fullPath, ComputeFileSha256)
                : ComputeFileSha256(fullPath);
            var isJunk = ScriptFileTypes.IsJunk(fullPath);
            var isHidden = IsHiddenRelativePath(relativePath) || IsFileOrParentHidden(root, fullPath);

            ImportFileDisposition disposition;
            string reason;
            string? assignedRole = null;

            if (isJunk)
            {
                disposition = ImportFileDisposition.Excluded;
                reason = $"系统杂项文件（{Path.GetFileName(fullPath)}），已排除";
            }
            else if (isHidden)
            {
                disposition = ImportFileDisposition.Excluded;
                reason = "隐藏文件或位于隐藏目录中，已排除";
            }
            else if (ScriptFileTypes.IsArchive(fullPath))
            {
                disposition = ImportFileDisposition.Pending;
                reason = "压缩包容器，待展开登记成员";
            }
            else
            {
                (disposition, reason, assignedRole) = ClassifyFile(
                    relativePath,
                    fullPath,
                    groupByFullPath.TryGetValue(fullPath, out var kind) ? kind : null,
                    IsInOpeningDirectory(relativePath, openingDirectories),
                    effectiveRoles,
                    manualRolePosterAssignments);
            }

            if (disposition == ImportFileDisposition.Errata)
            {
                var doc = ErrataDocumentParser.TryParseFromFile(fullPath, relativePath);
                if (doc is not null)
                {
                    errataDocs.Add(doc);
                }
            }

            string? preservedPath = null;
            if (!string.IsNullOrWhiteSpace(dataRoot) && ShouldPreserve(disposition))
            {
                preservedPath = PreserveFileFromDisk(dataRoot, fullPath, sha256, Path.GetExtension(fullPath));
            }

            var entryIndex = entries.Count;
            entries.Add(new ImportInventoryEntry
            {
                RelativePath = relativePath,
                Sha256 = sha256,
                Disposition = disposition,
                Reason = reason,
                PreservedRelativePath = preservedPath,
                AssignedRoleId = assignedRole,
            });

            if (!isJunk && !isHidden && !ScriptFileTypes.IsArchive(fullPath))
            {
                firstIndexBySha256.TryAdd(sha256, entryIndex);
            }

            if (!isJunk && !isHidden && ScriptFileTypes.IsArchive(fullPath))
            {
                zipFiles.Add((fullPath, relativePath, entryIndex));
            }
        }

        var uniqueZipMemberCount = 0;
        foreach (var (zipFullPath, zipRelPath, zipEntryIndex) in zipFiles)
        {
            var (totalMembers, addedMembers, dedupMembers, errorReason) = ExpandZip(
                zipFullPath,
                zipRelPath,
                openingDirectories,
                effectiveRoles,
                manualRolePosterAssignments,
                dataRoot,
                entries,
                firstIndexBySha256,
                errataDocs);

            uniqueZipMemberCount += addedMembers;

            var summary = errorReason is not null
                ? $"压缩包无法展开（{errorReason}），原样保留登记"
                : $"压缩包容器，已展开 {totalMembers} 个成员（新增 {addedMembers}，哈希去重 {dedupMembers}）";
            entries[zipEntryIndex] = entries[zipEntryIndex] with { Reason = summary };
        }

        // 压缩包/根目录里与已有角色本同名的 PDF 拆分版，归入角色本组并说明收录来源（不进角色本实际页面）
        RefineDuplicateRoleSplitEntries(entries);

        // 海报组二次判定：当海报组里已有角色海报且唯一剩下一张未对应角色的图时，标注为主海报封面候选
        RefineMainPosterReasons(entries);

        // 汇总角色海报映射表
        var posterAssignments = entries
            .Where(e => e.Disposition == ImportFileDisposition.RolePoster && !string.IsNullOrWhiteSpace(e.AssignedRoleId))
            .ToDictionary(e => e.RelativePath, e => e.AssignedRoleId!, StringComparer.OrdinalIgnoreCase);

        var inventory = new ImportInventory
        {
            SchemaVersion = ImportInventory.CurrentSchemaVersion,
            FolderFileCount = allFiles.Length,
            UniqueZipMemberCount = uniqueZipMemberCount,
            Entries = entries,
            ErrataDocuments = errataDocs.Count > 0 ? errataDocs : null,
            RolePosterAssignments = posterAssignments.Count > 0 ? posterAssignments : null,
        };
        return (inventory, diskPathByRelPath);
    }

    /// <summary>
    /// 在导入向导中手动指定或取消某张海报对应的角色：
    /// 指定角色 → 归为 <see cref="ImportFileDisposition.RolePoster"/>；
    /// 取消指定（空值）→ 退回 <see cref="ImportFileDisposition.CoverCandidate"/> 且不挂任何角色。
    /// </summary>
    public static ImportInventory ApplyRolePosterAssignments(
        ImportInventory inventory,
        IReadOnlySet<string> validRoleIds,
        IReadOnlyDictionary<string, string?> assignments)
    {
        ArgumentNullException.ThrowIfNull(inventory);
        ArgumentNullException.ThrowIfNull(validRoleIds);
        ArgumentNullException.ThrowIfNull(assignments);

        var updatedEntries = inventory.Entries.Select(entry =>
        {
            if (!assignments.TryGetValue(entry.RelativePath, out var roleId))
            {
                return entry;
            }

            if (entry.Disposition is not ImportFileDisposition.CoverCandidate and not ImportFileDisposition.RolePoster)
            {
                return entry;
            }

            var trimmed = roleId?.Trim();
            if (!string.IsNullOrWhiteSpace(trimmed) && validRoleIds.Contains(trimmed))
            {
                return entry with
                {
                    Disposition = ImportFileDisposition.RolePoster,
                    AssignedRoleId = trimmed,
                    Reason = $"角色海报（已指定角色：{trimmed}），用作公开立绘（不放出角色本页）",
                };
            }

            return entry with
            {
                Disposition = ImportFileDisposition.CoverCandidate,
                AssignedRoleId = null,
                Reason = "未指定对应角色，暂留书架封面候选（不挂任何角色，需预览票据确认后才公开）",
            };
        }).ToArray();

        var assignmentMap = updatedEntries
            .Where(e => e.Disposition == ImportFileDisposition.RolePoster && !string.IsNullOrWhiteSpace(e.AssignedRoleId))
            .ToDictionary(e => e.RelativePath, e => e.AssignedRoleId!, StringComparer.OrdinalIgnoreCase);

        return inventory with
        {
            Entries = updatedEntries,
            RolePosterAssignments = assignmentMap.Count > 0 ? assignmentMap : null,
        };
    }

    /// <summary>
    /// 在导入向导中手动改正 BGM 歌单/用法 OCR 文字或手动指定某首曲目的音频文件后，重新解析匹配。
    /// </summary>
    public static ImportInventory UpdateBgmManifest(
        ImportInventory inventory,
        string? editedTracklistText = null,
        string? editedUsageText = null,
        IReadOnlyDictionary<int, string>? manualTrackMatches = null)
    {
        ArgumentNullException.ThrowIfNull(inventory);
        var bgm = inventory.Bgm ?? new BgmManifest();

        var tracklistOcr = bgm.TracklistOcr;
        if (editedTracklistText is not null && tracklistOcr is not null)
        {
            tracklistOcr = tracklistOcr with { EditedText = editedTracklistText };
        }

        var usageOcr = bgm.UsageOcr;
        if (editedUsageText is not null && usageOcr is not null)
        {
            usageOcr = usageOcr with { EditedText = editedUsageText };
        }

        var mergedManual = new Dictionary<int, string>();
        foreach (var existing in bgm.Tracks)
        {
            if (existing.IsManualMatch && !string.IsNullOrWhiteSpace(existing.MatchedAudioRelativePath))
            {
                mergedManual[existing.Index] = existing.MatchedAudioRelativePath!;
            }
        }

        if (manualTrackMatches is not null)
        {
            foreach (var (idx, path) in manualTrackMatches)
            {
                if (string.IsNullOrWhiteSpace(path))
                {
                    mergedManual.Remove(idx);
                }
                else
                {
                    mergedManual[idx] = path.Trim();
                }
            }
        }

        var tracks = BgmTracklistParser.ParseAndMatch(
            tracklistOcr?.EffectiveText,
            inventory.Entries,
            mergedManual);
        var simpleVersion = BgmUsageParser.ExtractSimpleVersionRawText(usageOcr?.EffectiveText);

        return inventory with
        {
            Bgm = bgm with
            {
                TracklistOcr = tracklistOcr,
                UsageOcr = usageOcr,
                SimpleVersionRawText = simpleVersion,
                Tracks = tracks,
            },
        };
    }

    /// <summary>
    /// 若建包前未传 dataRoot，可在 BuildAsync 中补落盘需要原样保留的清单文件，返回更新后的清单。
    /// </summary>
    public static ImportInventory PreserveEntries(ImportInventory inventory, string storyRoot, string dataRoot)
    {
        ArgumentNullException.ThrowIfNull(inventory);
        ArgumentException.ThrowIfNullOrWhiteSpace(storyRoot);
        ArgumentException.ThrowIfNullOrWhiteSpace(dataRoot);

        var root = Path.GetFullPath(storyRoot);
        var updated = new List<ImportInventoryEntry>(inventory.Entries.Count);
        var openArchives = new Dictionary<string, ZipArchive>(StringComparer.OrdinalIgnoreCase);

        try
        {
            foreach (var entry in inventory.Entries)
            {
                if (!ShouldPreserve(entry.Disposition) || !string.IsNullOrWhiteSpace(entry.PreservedRelativePath))
                {
                    updated.Add(entry);
                    continue;
                }

                string? preserved = null;
                if (entry.ArchiveRelativePath is null)
                {
                    var diskPath = Path.Combine(root, entry.RelativePath.Replace('/', Path.DirectorySeparatorChar));
                    if (File.Exists(diskPath))
                    {
                        preserved = PreserveFileFromDisk(dataRoot, diskPath, entry.Sha256, Path.GetExtension(entry.RelativePath));
                    }
                }
                else
                {
                    var prefix = entry.ArchiveRelativePath + "!/";
                    var innerPath = entry.RelativePath.StartsWith(prefix, StringComparison.Ordinal)
                        ? entry.RelativePath[prefix.Length..]
                        : null;
                    var zipDiskPath = Path.Combine(root, entry.ArchiveRelativePath.Replace('/', Path.DirectorySeparatorChar));
                    if (innerPath is not null && File.Exists(zipDiskPath))
                    {
                        if (!openArchives.TryGetValue(zipDiskPath, out var archive))
                        {
                            archive = ZipFile.OpenRead(zipDiskPath);
                            openArchives[zipDiskPath] = archive;
                        }

                        var zipEntry = archive.Entries.FirstOrDefault(e =>
                            string.Equals(NormalizeZipEntryPath(e.FullName), innerPath, StringComparison.Ordinal));
                        if (zipEntry is not null)
                        {
                            using var stream = zipEntry.Open();
                            preserved = PreserveStream(dataRoot, stream, entry.Sha256, Path.GetExtension(innerPath));
                        }
                    }
                }

                updated.Add(preserved is null ? entry : entry with { PreservedRelativePath = preserved });
            }
        }
        finally
        {
            foreach (var archive in openArchives.Values)
            {
                archive.Dispose();
            }
        }

        // 同步回填 BGM OCR 产物的 PreservedRelativePath
        var preservedByRel = updated
            .Where(e => !string.IsNullOrWhiteSpace(e.PreservedRelativePath))
            .ToDictionary(e => e.RelativePath, e => e.PreservedRelativePath!, StringComparer.OrdinalIgnoreCase);

        var updatedBgm = inventory.Bgm;
        if (updatedBgm is not null)
        {
            var tracklist = updatedBgm.TracklistOcr is { PreservedRelativePath: null } tl
                && preservedByRel.TryGetValue(tl.SourceRelativePath, out var tlPath)
                ? tl with { PreservedRelativePath = tlPath }
                : updatedBgm.TracklistOcr;
            var usage = updatedBgm.UsageOcr is { PreservedRelativePath: null } us
                && preservedByRel.TryGetValue(us.SourceRelativePath, out var usPath)
                ? us with { PreservedRelativePath = usPath }
                : updatedBgm.UsageOcr;
            updatedBgm = updatedBgm with { TracklistOcr = tracklist, UsageOcr = usage };
        }

        return inventory with { Entries = updated, Bgm = updatedBgm };
    }

    /// <summary>
    /// 将清单中的海报封面候选（.jpg/.jpeg/.png）落盘到平板资产目录的 <c>cover-candidates/</c> 下，
    /// 供 <c>ReviewedArtwork.Eligible</c> 与 <c>LibraryCoverPicker</c> 预览票据确认使用（主海报由 PublicCoverStore 自动当封面）。
    /// 跨平台实现，不依赖 WIC/WinRT。
    /// </summary>
    public static IReadOnlyList<TabletAsset> MaterializeCoverCandidates(
        ScriptPackage package,
        string dataRoot,
        string assetRoot)
    {
        ArgumentNullException.ThrowIfNull(package);
        if (package.ImportInventory is not { Entries.Count: > 0 } inventory
            || string.IsNullOrWhiteSpace(dataRoot)
            || string.IsNullOrWhiteSpace(assetRoot))
        {
            return [];
        }

        var fullDataRoot = Path.GetFullPath(dataRoot);
        var fullAssetRoot = Path.GetFullPath(assetRoot);
        var result = new List<TabletAsset>();
        var seenIds = new HashSet<string>(StringComparer.Ordinal);

        foreach (var entry in inventory.Entries)
        {
            if (entry.Disposition != ImportFileDisposition.CoverCandidate
                || string.IsNullOrWhiteSpace(entry.PreservedRelativePath)
                || entry.Sha256 is not { Length: 64 })
            {
                continue;
            }

            var ext = Path.GetExtension(entry.RelativePath).ToLowerInvariant();
            if (!CoverImageExtensions.Contains(ext, StringComparer.Ordinal))
            {
                continue;
            }

            var sourcePath = Path.GetFullPath(Path.Combine(fullDataRoot, entry.PreservedRelativePath.Replace('/', Path.DirectorySeparatorChar)));
            if (!sourcePath.StartsWith(fullDataRoot + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)
                || !File.Exists(sourcePath))
            {
                continue;
            }

            var bytes = File.ReadAllBytes(sourcePath);
            var actualHash = Convert.ToHexStringLower(SHA256.HashData(bytes));
            if (!string.Equals(actualHash, entry.Sha256, StringComparison.Ordinal))
            {
                continue;
            }

            var key = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(entry.RelativePath)));
            var assetId = "cover-candidate-" + key;
            if (!seenIds.Add(assetId))
            {
                continue;
            }

            var relativePath = "cover-candidates/" + key + ext;
            var targetPath = Path.Combine(fullAssetRoot, "cover-candidates", key + ext);
            Directory.CreateDirectory(Path.GetDirectoryName(targetPath)!);
            File.WriteAllBytes(targetPath, bytes);

            var (pixelWidth, pixelHeight) = ReadImageDimensions(bytes);
            result.Add(new TabletAsset
            {
                AssetId = assetId,
                RelativePath = relativePath,
                ContentHash = actualHash,
                SourceContentHash = actualHash,
                Kind = TabletAssetKind.CoverCandidate,
                SourceFileId = entry.RelativePath,
                SourcePageNumber = 1,
                PixelWidth = pixelWidth,
                PixelHeight = pixelHeight,
            });
        }

        return result;
    }

    /// <summary>
    /// 将已对应角色的角色海报落盘为 <see cref="TabletAssetKind.PublicRoleIntroduction"/> 公开资产，
    /// 供 PC 入座页、角色介绍与平板选角色页三处共用；绝不放出任何角色本页。
    /// </summary>
    public static IReadOnlyList<(string RoleId, TabletAsset Asset, SeatFrame? DefaultSeatFrame)> MaterializeRolePosters(
        ScriptPackage package,
        string dataRoot,
        string assetRoot)
    {
        ArgumentNullException.ThrowIfNull(package);
        if (package.ImportInventory is not { Entries.Count: > 0 } inventory
            || string.IsNullOrWhiteSpace(dataRoot)
            || string.IsNullOrWhiteSpace(assetRoot))
        {
            return [];
        }

        var validRoleIds = package.Roles.Select(r => r.RoleId).ToHashSet(StringComparer.Ordinal);
        var fullDataRoot = Path.GetFullPath(dataRoot);
        var fullAssetRoot = Path.GetFullPath(assetRoot);
        var result = new List<(string RoleId, TabletAsset Asset, SeatFrame? DefaultSeatFrame)>();
        var seenRoles = new HashSet<string>(StringComparer.Ordinal);

        foreach (var entry in inventory.Entries)
        {
            if (entry.Disposition != ImportFileDisposition.RolePoster
                || string.IsNullOrWhiteSpace(entry.AssignedRoleId)
                || !validRoleIds.Contains(entry.AssignedRoleId)
                || string.IsNullOrWhiteSpace(entry.PreservedRelativePath)
                || entry.Sha256 is not { Length: 64 })
            {
                continue;
            }

            if (!seenRoles.Add(entry.AssignedRoleId))
            {
                continue;
            }

            var ext = Path.GetExtension(entry.RelativePath).ToLowerInvariant();
            if (!CoverImageExtensions.Contains(ext, StringComparer.Ordinal))
            {
                continue;
            }

            var sourcePath = Path.GetFullPath(Path.Combine(fullDataRoot, entry.PreservedRelativePath.Replace('/', Path.DirectorySeparatorChar)));
            if (!sourcePath.StartsWith(fullDataRoot + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)
                || !File.Exists(sourcePath))
            {
                continue;
            }

            var bytes = File.ReadAllBytes(sourcePath);
            var actualHash = Convert.ToHexStringLower(SHA256.HashData(bytes));
            if (!string.Equals(actualHash, entry.Sha256, StringComparison.Ordinal))
            {
                continue;
            }

            var roleKey = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(entry.AssignedRoleId)))[..16];
            var assetId = "public-role-poster-" + roleKey;
            var relativePath = $"public-role-intros/poster-{roleKey}{ext}";
            var targetPath = Path.Combine(fullAssetRoot, "public-role-intros", $"poster-{roleKey}{ext}");
            Directory.CreateDirectory(Path.GetDirectoryName(targetPath)!);
            File.WriteAllBytes(targetPath, bytes);

            var (pixelWidth, pixelHeight) = ReadImageDimensions(bytes);
            SeatFrame? defaultFrame = null;
            if (pixelWidth is >= 48 and int w && pixelHeight is >= 48 and int h)
            {
                // 居中靠上取最大正方形作为默认入座取景框
                var x = w > h ? (w - h) / (2.0 * w) : 0.0;
                var candidate = new SeatFrame(x, 0.0, 1.0);
                if (candidate.TryPixels(w, h, out _))
                {
                    defaultFrame = candidate;
                }
            }

            var asset = new TabletAsset
            {
                AssetId = assetId,
                RelativePath = relativePath,
                ContentHash = actualHash,
                SourceContentHash = actualHash,
                Kind = TabletAssetKind.PublicRoleIntroduction,
                SourceFileId = entry.RelativePath,
                SourcePageNumber = 1,
                PixelWidth = pixelWidth,
                PixelHeight = pixelHeight,
            };

            result.Add((entry.AssignedRoleId, asset, defaultFrame));
        }

        return result;
    }

    /// <summary>
    /// 计算封面候选与角色海报（含角色归属映射）的内容指纹条目，供 <see cref="TabletPackagePreparer"/> 纳入资产目录指纹。
    /// 若剧本包没有合格的封面候选或角色海报，返回空列表以保持既有资产指纹不变。
    /// </summary>
    public static IReadOnlyList<string> CollectPosterFingerprintLines(ScriptPackage package, string? dataRoot)
    {
        ArgumentNullException.ThrowIfNull(package);
        if (package.ImportInventory is not { Entries.Count: > 0 } inventory
            || string.IsNullOrWhiteSpace(dataRoot))
        {
            return [];
        }

        var fullDataRoot = Path.GetFullPath(dataRoot);
        var validRoleIds = package.Roles.Select(r => r.RoleId).ToHashSet(StringComparer.Ordinal);
        var seenCoverIds = new HashSet<string>(StringComparer.Ordinal);
        var seenRoles = new HashSet<string>(StringComparer.Ordinal);
        var lines = new List<string>();

        foreach (var entry in inventory.Entries)
        {
            if (string.IsNullOrWhiteSpace(entry.PreservedRelativePath)
                || entry.Sha256 is not { Length: 64 })
            {
                continue;
            }

            var ext = Path.GetExtension(entry.RelativePath).ToLowerInvariant();
            if (!CoverImageExtensions.Contains(ext, StringComparer.Ordinal))
            {
                continue;
            }

            var sourcePath = Path.GetFullPath(Path.Combine(fullDataRoot, entry.PreservedRelativePath.Replace('/', Path.DirectorySeparatorChar)));
            if (!sourcePath.StartsWith(fullDataRoot + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)
                || !File.Exists(sourcePath))
            {
                continue;
            }

            if (entry.Disposition == ImportFileDisposition.CoverCandidate)
            {
                var actualHash = ComputeFileSha256(sourcePath);
                if (!string.Equals(actualHash, entry.Sha256, StringComparison.Ordinal))
                {
                    continue;
                }

                var key = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(entry.RelativePath)));
                if (seenCoverIds.Add("cover-candidate-" + key))
                {
                    lines.Add($"cover-candidate:{entry.RelativePath}={actualHash}");
                }
            }
            else if (entry.Disposition == ImportFileDisposition.RolePoster
                && !string.IsNullOrWhiteSpace(entry.AssignedRoleId)
                && validRoleIds.Contains(entry.AssignedRoleId)
                && seenRoles.Add(entry.AssignedRoleId))
            {
                var actualHash = ComputeFileSha256(sourcePath);
                if (!string.Equals(actualHash, entry.Sha256, StringComparison.Ordinal))
                {
                    continue;
                }

                lines.Add($"role-poster:{entry.AssignedRoleId}:{entry.RelativePath}={actualHash}");
            }
        }

        return lines;
    }

    private static (int? Width, int? Height) ReadImageDimensions(byte[] bytes)
    {
        if (bytes.Length >= 24 &&
            bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4E && bytes[3] == 0x47 &&
            bytes[4] == 0x0D && bytes[5] == 0x0A && bytes[6] == 0x1A && bytes[7] == 0x0A)
        {
            var width = (bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19];
            var height = (bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23];
            return width > 0 && height > 0 ? (width, height) : (null, null);
        }

        if (bytes.Length >= 4 && bytes[0] == 0xFF && bytes[1] == 0xD8)
        {
            var i = 2;
            while (i + 9 < bytes.Length)
            {
                if (bytes[i] != 0xFF) break;
                var marker = bytes[i + 1];
                i += 2;
                if (marker is 0xD8 or 0xD9 or 0x01 || (marker >= 0xD0 && marker <= 0xD7)) continue;
                var len = (bytes[i] << 8) | bytes[i + 1];
                if (len < 2 || i + len > bytes.Length) break;
                if (marker is 0xC0 or 0xC1 or 0xC2 or 0xC3 or 0xC5 or 0xC6 or 0xC7 or 0xC9 or 0xCA or 0xCB or 0xCD or 0xCE or 0xCF)
                {
                    if (i + 7 < bytes.Length)
                    {
                        var height = (bytes[i + 3] << 8) | bytes[i + 4];
                        var width = (bytes[i + 5] << 8) | bytes[i + 6];
                        return width > 0 && height > 0 ? (width, height) : (null, null);
                    }
                    break;
                }
                i += len;
            }
        }

        return (null, null);
    }

    private static async Task<(BgmManifest? Manifest, IReadOnlyList<ImportInventoryEntry> Entries)> BuildBgmManifestAsync(
        IReadOnlyList<ImportInventoryEntry> entries,
        Dictionary<string, string> diskPathByRelPath,
        IFallbackOcr? fallbackOcr,
        IReadOnlyDictionary<int, string>? manualTrackMatches,
        CancellationToken cancellationToken)
    {
        var tracklistEntry = entries.FirstOrDefault(e => e.Disposition == ImportFileDisposition.BgmTracklist);
        var usageEntry = entries.FirstOrDefault(e => e.Disposition == ImportFileDisposition.BgmUsage);
        if (tracklistEntry is null && usageEntry is null)
        {
            return (null, entries);
        }

        var updatedEntries = entries.ToList();

        BgmOcrArtifact? tracklistOcr = null;
        if (tracklistEntry is not null)
        {
            tracklistOcr = await ResolveBgmArtifactAsync(
                tracklistEntry,
                diskPathByRelPath,
                fallbackOcr,
                cancellationToken).ConfigureAwait(false);
            AppendOcrErrorToEntry(updatedEntries, tracklistEntry.RelativePath, tracklistOcr);
        }

        BgmOcrArtifact? usageOcr = null;
        if (usageEntry is not null)
        {
            usageOcr = await ResolveBgmArtifactAsync(
                usageEntry,
                diskPathByRelPath,
                fallbackOcr,
                cancellationToken).ConfigureAwait(false);
            AppendOcrErrorToEntry(updatedEntries, usageEntry.RelativePath, usageOcr);
        }

        var tracks = BgmTracklistParser.ParseAndMatch(
            tracklistOcr?.EffectiveText,
            updatedEntries,
            manualTrackMatches);
        var simpleVersion = BgmUsageParser.ExtractSimpleVersionRawText(usageOcr?.EffectiveText);

        return (new BgmManifest
        {
            TracklistOcr = tracklistOcr,
            UsageOcr = usageOcr,
            SimpleVersionRawText = simpleVersion,
            Tracks = tracks,
        }, updatedEntries);
    }

    private static void AppendOcrErrorToEntry(
        List<ImportInventoryEntry> entries,
        string relativePath,
        BgmOcrArtifact? artifact)
    {
        if (artifact is null || string.IsNullOrWhiteSpace(artifact.OcrError))
        {
            return;
        }

        var idx = entries.FindIndex(e => string.Equals(e.RelativePath, relativePath, StringComparison.Ordinal));
        if (idx < 0)
        {
            return;
        }

        var current = entries[idx];
        var note = $"OCR 识别失败：{artifact.OcrError}";
        var nextReason = string.IsNullOrWhiteSpace(current.Reason) ? note : $"{current.Reason}；{note}";
        entries[idx] = current with { Reason = nextReason };
    }

    private static async Task<BgmOcrArtifact?> ResolveBgmArtifactAsync(
        ImportInventoryEntry entry,
        Dictionary<string, string> diskPathByRelPath,
        IFallbackOcr? fallbackOcr,
        CancellationToken cancellationToken)
    {
        if (!string.IsNullOrWhiteSpace(entry.ArchiveRelativePath))
        {
            var prefix = entry.ArchiveRelativePath + "!/";
            var innerPath = entry.RelativePath.StartsWith(prefix, StringComparison.Ordinal)
                ? entry.RelativePath[prefix.Length..]
                : null;
            var zipDiskPath = diskPathByRelPath.GetValueOrDefault(entry.ArchiveRelativePath);
            if (string.IsNullOrWhiteSpace(innerPath) || string.IsNullOrWhiteSpace(zipDiskPath) || !File.Exists(zipDiskPath))
            {
                return null;
            }

            byte[]? memberBytes = null;
            try
            {
                using var archive = ZipFile.OpenRead(zipDiskPath);
                var zipEntry = archive.Entries.FirstOrDefault(e =>
                    string.Equals(NormalizeZipEntryPath(e.FullName), innerPath, StringComparison.Ordinal));
                if (zipEntry is not null)
                {
                    using var stream = zipEntry.Open();
                    using var ms = new MemoryStream();
                    stream.CopyTo(ms);
                    memberBytes = ms.ToArray();
                }
            }
            catch (Exception ex) when (ex is InvalidDataException or IOException or UnauthorizedAccessException)
            {
                return null;
            }

            if (memberBytes is null)
            {
                return null;
            }

            if (ScriptFileTypes.IsImage(innerPath))
            {
                var ext = SanitizeExtension(Path.GetExtension(innerPath));
                var tempPath = Path.Combine(Path.GetTempPath(), $"localdm-bgm-ocr-{Guid.NewGuid():N}{ext}");
                try
                {
                    await File.WriteAllBytesAsync(tempPath, memberBytes, cancellationToken).ConfigureAwait(false);
                    return await BgmOcrService.RecognizeAsync(tempPath, entry, fallbackOcr, cancellationToken)
                        .ConfigureAwait(false);
                }
                finally
                {
                    try
                    {
                        if (File.Exists(tempPath))
                        {
                            File.Delete(tempPath);
                        }
                    }
                    catch (IOException)
                    {
                        // 临时文件清理失败不影响结果
                    }
                }
            }

            var docFromZip = ErrataDocumentParser.TryParseFromBytes(memberBytes, innerPath);
            return new BgmOcrArtifact
            {
                SourceRelativePath = entry.RelativePath,
                Sha256 = entry.Sha256,
                PreservedRelativePath = entry.PreservedRelativePath,
                RawOcrText = docFromZip?.PlainText ?? string.Empty,
            };
        }

        var path = diskPathByRelPath.GetValueOrDefault(entry.RelativePath) ?? string.Empty;
        if (ScriptFileTypes.IsImage(entry.RelativePath))
        {
            return await BgmOcrService.RecognizeAsync(path, entry, fallbackOcr, cancellationToken)
                .ConfigureAwait(false);
        }

        if (!string.IsNullOrWhiteSpace(path) && File.Exists(path))
        {
            var doc = ErrataDocumentParser.TryParseFromFile(path, entry.RelativePath);
            return new BgmOcrArtifact
            {
                SourceRelativePath = entry.RelativePath,
                Sha256 = entry.Sha256,
                PreservedRelativePath = entry.PreservedRelativePath,
                RawOcrText = doc?.PlainText ?? string.Empty,
            };
        }

        return null;
    }

    private static (int Total, int Added, int Dedup, string? Error) ExpandZip(
        string zipFullPath,
        string zipRelPath,
        HashSet<string> openingDirectories,
        IReadOnlyList<string> roleNames,
        IReadOnlyDictionary<string, string>? manualRolePosterAssignments,
        string? dataRoot,
        List<ImportInventoryEntry> entries,
        Dictionary<string, int> firstIndexBySha256,
        List<ErrataDocument> errataDocs)
    {
        try
        {
            using var archive = ZipFile.OpenRead(zipFullPath);
            var memberEntries = archive.Entries
                .Where(e => !string.IsNullOrEmpty(e.Name) && !e.FullName.EndsWith('/') && !e.FullName.EndsWith('\\'))
                .Select(e => (Entry: e, NormalizedInnerPath: NormalizeZipEntryPath(e.FullName)))
                .OrderBy(item => item.NormalizedInnerPath, StringComparer.Ordinal)
                .ToArray();

            var added = 0;
            var dedup = 0;
            foreach (var (zipEntry, innerPath) in memberEntries)
            {
                string sha256;
                using (var hashStream = zipEntry.Open())
                {
                    sha256 = Convert.ToHexStringLower(SHA256.HashData(hashStream));
                }

                var memberRelPath = $"{zipRelPath}!/{innerPath}";
                var isJunk = ScriptFileTypes.IsJunk(innerPath);
                var isHidden = IsHiddenRelativePath(innerPath);

                if (!isJunk && !isHidden && firstIndexBySha256.TryGetValue(sha256, out var existingIndex))
                {
                    dedup++;
                    var existing = entries[existingIndex];
                    var dupList = existing.DuplicateSources is null
                        ? new List<string> { memberRelPath }
                        : new List<string>(existing.DuplicateSources) { memberRelPath };
                    var dupNote = $"与 {memberRelPath} 内容哈希相同，已去重合并";
                    var nextReason = string.IsNullOrWhiteSpace(existing.Reason)
                        ? dupNote
                        : $"{existing.Reason}；{dupNote}";
                    entries[existingIndex] = existing with
                    {
                        DuplicateSources = dupList,
                        Reason = nextReason,
                    };
                    continue;
                }

                ImportFileDisposition disposition;
                string reason;
                string? assignedRole = null;
                if (isJunk)
                {
                    disposition = ImportFileDisposition.Excluded;
                    reason = $"压缩包内系统杂项文件（{Path.GetFileName(innerPath)}），已排除";
                }
                else if (isHidden)
                {
                    disposition = ImportFileDisposition.Excluded;
                    reason = "压缩包内隐藏文件或系统目录文件，已排除";
                }
                else
                {
                    byte[]? previewBytes = null;
                    if (Path.GetExtension(innerPath).Equals(".txt", StringComparison.OrdinalIgnoreCase))
                    {
                        using var previewStream = zipEntry.Open();
                        var buffer = new byte[512];
                        var read = previewStream.ReadAtLeast(buffer, buffer.Length, throwOnEndOfStream: false);
                        previewBytes = read == buffer.Length ? buffer : buffer[..read];
                    }

                    (disposition, reason, assignedRole) = ClassifyFile(
                        memberRelPath,
                        fullPathOnDisk: null,
                        confirmedKind: null,
                        inOpeningDirectory: IsInOpeningDirectory(zipRelPath, openingDirectories),
                        roleNames,
                        manualRolePosterAssignments,
                        bytesForContentCheck: previewBytes);
                }

                if (disposition == ImportFileDisposition.Errata)
                {
                    using var errataStream = zipEntry.Open();
                    using var ms = new MemoryStream();
                    errataStream.CopyTo(ms);
                    var doc = ErrataDocumentParser.TryParseFromBytes(ms.ToArray(), innerPath);
                    if (doc is not null)
                    {
                        errataDocs.Add(doc with { SourceRelativePath = memberRelPath });
                    }
                }

                string? preservedPath = null;
                if (!string.IsNullOrWhiteSpace(dataRoot) && ShouldPreserve(disposition))
                {
                    using var preserveStream = zipEntry.Open();
                    preservedPath = PreserveStream(dataRoot, preserveStream, sha256, Path.GetExtension(innerPath));
                }

                var nextIndex = entries.Count;
                entries.Add(new ImportInventoryEntry
                {
                    RelativePath = memberRelPath,
                    Sha256 = sha256,
                    Disposition = disposition,
                    Reason = reason,
                    ArchiveRelativePath = zipRelPath,
                    PreservedRelativePath = preservedPath,
                    AssignedRoleId = assignedRole,
                });
                if (!isJunk && !isHidden)
                {
                    firstIndexBySha256.TryAdd(sha256, nextIndex);
                }

                added++;
            }

            return (memberEntries.Length, added, dedup, null);
        }
        catch (Exception ex) when (ex is InvalidDataException or IOException or UnauthorizedAccessException)
        {
            return (0, 0, 0, ex.GetType().Name);
        }
    }

    private static (ImportFileDisposition Disposition, string Reason, string? AssignedRoleId) ClassifyFile(
        string relativePath,
        string? fullPathOnDisk,
        ScriptGroupKind? confirmedKind,
        bool inOpeningDirectory,
        IReadOnlyList<string> roleNames,
        IReadOnlyDictionary<string, string>? manualRolePosterAssignments,
        byte[]? bytesForContentCheck = null)
    {
        if (confirmedKind is { } kind)
        {
            switch (kind)
            {
                case ScriptGroupKind.Organizer:
                    return (ImportFileDisposition.Handbook, "组织者手册", null);
                case ScriptGroupKind.Truth:
                    return (ImportFileDisposition.Handbook, "真相手册（未揭秘前不上公屏）", null);
                case ScriptGroupKind.Role:
                    return (ImportFileDisposition.Role, "角色本", null);
                case ScriptGroupKind.Material:
                    return (ImportFileDisposition.ClueCard, "线索卡", null);
                case ScriptGroupKind.Ignore:
                    // 不进正文与线索卡，但仍按内容判断用途（用户要求：全部导入，用到啥取啥）
                    break;
                case ScriptGroupKind.OpeningMaterial:
                    inOpeningDirectory = true;
                    break;
            }
        }

        if (ScriptFileTypes.IsAudio(relativePath))
        {
            return (ImportFileDisposition.Audio, "音频文件，已登记", null);
        }

        var lowerPath = relativePath.ToLowerInvariant();
        var fileName = Path.GetFileName(relativePath);
        var lowerFileName = fileName.ToLowerInvariant();
        var ext = Path.GetExtension(relativePath).ToLowerInvariant();

        // 1. 歌单链接 txt → 参考链接（绝不联网抓取）
        if (ext == ".txt" && (ContainsAny(lowerFileName, ReferenceLinkKeywords) || LooksLikeLinkTxt(fullPathOnDisk, bytesForContentCheck)))
        {
            return (ImportFileDisposition.ReferenceLink, "歌单/参考链接文本，已登记（不联网抓取）", null);
        }

        // 2. BGM 用法备忘录截图/文档
        if (ContainsAny(lowerFileName, BgmUsageKeywords))
        {
            return (ImportFileDisposition.BgmUsage, "BGM 用法备忘录，已登记供本机 OCR 识别与流程排曲", null);
        }

        // 3. BGM 歌单截图/文档
        if ((ScriptFileTypes.IsImage(relativePath) || ext is ".txt" or ".docx") && ContainsAny(lowerFileName, BgmTracklistKeywords))
        {
            return (ImportFileDisposition.BgmTracklist, "BGM 歌单，已登记供本机识别与曲目匹配", null);
        }

        // 4. 勘误文档：仅当文件名命中勘误关键词且不在真相/角色目录里时才归为勘误
        if ((ext is ".docx" or ".txt" || ScriptFileTypes.IsDocument(relativePath))
            && ContainsAny(lowerFileName, ErrataKeywords)
            && !IsInTruthOrRoleDirectory(relativePath))
        {
            return (ImportFileDisposition.Errata, "勘误文档，已解析为纯文本并接入主持上下文、平板手册与 PC 详情页", null);
        }

        // 5. 图片：角色海报 / 主海报封面候选
        if (ScriptFileTypes.IsImage(relativePath))
        {
            // 5a. 手动指定的角色海报优先
            if (manualRolePosterAssignments is not null
                && manualRolePosterAssignments.TryGetValue(relativePath, out var manualRole)
                && !string.IsNullOrWhiteSpace(manualRole))
            {
                return (ImportFileDisposition.RolePoster, $"角色海报（已指定角色：{manualRole}），用作公开立绘（不放出角色本页）", manualRole.Trim());
            }

            var isPosterContext = inOpeningDirectory || ContainsAny(lowerPath, PosterGroupKeywords) || ContainsAny(lowerFileName, MainPosterKeywords);
            if (isPosterContext)
            {
                // 5b. 文件名明确含「背景」「主海报」「封面」→ 主海报封面候选
                if (IsMainPosterName(relativePath))
                {
                    return (ImportFileDisposition.CoverCandidate, "主海报，自动用作书架封面（可在看详情里换封面）", null);
                }

                // 5c. 文件名包含唯一角色名 → 自动对应为角色海报
                var matchedRole = MatchUniqueRoleName(Path.GetFileNameWithoutExtension(fileName), roleNames);
                if (matchedRole is not null)
                {
                    return (ImportFileDisposition.RolePoster, $"角色海报（按文件名自动对应角色：{matchedRole}），用作公开立绘（不放出角色本页）", matchedRole);
                }

                // 5d. 未能对应到角色的海报（如 mmexport+数字）暂留在封面候选，不挂任何角色
                return (ImportFileDisposition.CoverCandidate, "未指定对应角色，暂留书架封面候选（不挂任何角色，可在导入向导指定角色或经预览票据选为封面）", null);
            }
        }

        return (ImportFileDisposition.Pending, "未识别的文件类型或用途，原样保留登记", null);
    }

    private static bool IsInTruthOrRoleDirectory(string relativePath)
    {
        var normalized = relativePath.Replace('\\', '/').Replace("!/", "/", StringComparison.Ordinal);
        var segments = normalized.Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length <= 1)
        {
            return false;
        }

        // 仅检查目录段，不检查最后的文件名段
        for (var i = 0; i < segments.Length - 1; i++)
        {
            var dirLower = segments[i].ToLowerInvariant();
            if (ContainsAny(dirLower, NonErrataDirectoryKeywords))
            {
                return true;
            }
        }

        return false;
    }

    // shortcut: 只按文件名认主海报，认不出的交给 AI 级（已批准的级联方案，待做）
    private static bool IsMainPosterName(string relativePath)
    {
        var stem = Path.GetFileNameWithoutExtension(relativePath).Trim().ToLowerInvariant();
        return ContainsAny(stem, MainPosterKeywords);
    }

    /// <summary>
    /// 当本包已有磁盘上的角色本 PDF（如 <c>人物剧本/&lt;名&gt;.pdf</c>）时，
    /// 压缩包或其它目录中主干名（去掉 <c>.1</c>/<c>.2</c> 等数字后缀）相同的 Pending PDF
    /// 不再标为「待定用途」，而是归入角色本组并注明收录来源；不改变角色本实际页面。
    /// </summary>
    private static void RefineDuplicateRoleSplitEntries(List<ImportInventoryEntry> entries)
    {
        var primaryRoleByName = new Dictionary<string, ImportInventoryEntry>(StringComparer.OrdinalIgnoreCase);
        foreach (var entry in entries)
        {
            if (entry.Disposition != ImportFileDisposition.Role
                || entry.ArchiveRelativePath is not null
                || !ScriptFileTypes.IsPdf(entry.RelativePath))
            {
                continue;
            }

            var stem = ExtractPdfFileStem(entry.RelativePath);
            if (!string.IsNullOrWhiteSpace(stem))
            {
                primaryRoleByName.TryAdd(stem, entry);
            }
        }

        if (primaryRoleByName.Count == 0)
        {
            return;
        }

        for (var i = 0; i < entries.Count; i++)
        {
            var entry = entries[i];
            if (entry.Disposition != ImportFileDisposition.Pending
                || !ScriptFileTypes.IsPdf(entry.RelativePath))
            {
                continue;
            }

            var stem = ExtractPdfFileStem(entry.RelativePath);
            var normalizedStem = StripTrailingNumericSuffix(stem);
            if (string.IsNullOrWhiteSpace(normalizedStem)
                || !primaryRoleByName.TryGetValue(normalizedStem, out var primary)
                || string.Equals(entry.RelativePath, primary.RelativePath, StringComparison.Ordinal))
            {
                continue;
            }

            entries[i] = entry with
            {
                Disposition = ImportFileDisposition.Role,
                Reason = $"原始拆分版，已由 {primary.RelativePath} 收录",
            };
        }
    }

    private static string ExtractPdfFileStem(string relativePath)
    {
        var normalized = relativePath.Replace('\\', '/');
        var inner = normalized.Contains("!/", StringComparison.Ordinal)
            ? normalized[(normalized.LastIndexOf("!/", StringComparison.Ordinal) + 2)..]
            : normalized;
        var fileName = Path.GetFileName(inner);
        return Path.GetFileNameWithoutExtension(fileName).Trim();
    }

    private static string StripTrailingNumericSuffix(string stem)
    {
        var current = stem.Trim();
        while (true)
        {
            var dot = current.LastIndexOf('.');
            if (dot <= 0 || dot == current.Length - 1)
            {
                return current;
            }

            var suffix = current[(dot + 1)..];
            if (!suffix.All(char.IsAsciiDigit))
            {
                return current;
            }

            current = current[..dot].Trim();
        }
    }

    private static void RefineMainPosterReasons(List<ImportInventoryEntry> entries)
    {
        for (var i = 0; i < entries.Count; i++)
        {
            if (entries[i].Disposition == ImportFileDisposition.CoverCandidate && IsMainPosterName(entries[i].RelativePath))
            {
                entries[i] = entries[i] with { IsMainPoster = true };
            }
        }

        var hasRolePoster = entries.Any(e => e.Disposition == ImportFileDisposition.RolePoster);
        if (!hasRolePoster || entries.Any(e => e.IsMainPoster))
        {
            return;
        }

        var unmatchedCoverIndices = new List<int>();
        for (var i = 0; i < entries.Count; i++)
        {
            if (entries[i].Disposition == ImportFileDisposition.CoverCandidate)
            {
                unmatchedCoverIndices.Add(i);
            }
        }

        if (unmatchedCoverIndices.Count == 1)
        {
            var idx = unmatchedCoverIndices[0];
            entries[idx] = entries[idx] with
            {
                IsMainPoster = true,
                Reason = "海报组唯一未对应角色的图片，判定为主海报，自动用作书架封面（可在看详情里换封面）",
            };
        }
    }

    private static string? MatchUniqueRoleName(string stem, IReadOnlyList<string> roleNames)
    {
        if (string.IsNullOrWhiteSpace(stem) || roleNames.Count == 0)
        {
            return null;
        }

        var matches = roleNames
            .Where(r => !string.IsNullOrWhiteSpace(r) && stem.Contains(r, StringComparison.OrdinalIgnoreCase))
            .Distinct(StringComparer.Ordinal)
            .ToArray();

        return matches.Length == 1 ? matches[0] : null;
    }

    private static IReadOnlyList<string> ResolveRoleNames(
        IReadOnlyList<ScriptGroup>? confirmedGroups,
        IReadOnlyList<string>? explicitRoleNames)
    {
        var set = new HashSet<string>(StringComparer.Ordinal);
        foreach (var r in explicitRoleNames ?? [])
        {
            if (!string.IsNullOrWhiteSpace(r))
            {
                set.Add(r.Trim());
            }
        }

        foreach (var group in confirmedGroups ?? [])
        {
            if (group.Kind == ScriptGroupKind.Role && !string.IsNullOrWhiteSpace(group.Name))
            {
                set.Add(group.Name.Trim());
            }
        }

        return [.. set];
    }

    private static bool LooksLikeLinkTxt(string? fullPathOnDisk, byte[]? bytes)
    {
        try
        {
            string? preview = null;
            if (bytes is { Length: > 0 })
            {
                preview = Encoding.UTF8.GetString(bytes, 0, Math.Min(bytes.Length, 512));
            }
            else if (!string.IsNullOrWhiteSpace(fullPathOnDisk) && File.Exists(fullPathOnDisk))
            {
                using var reader = new StreamReader(fullPathOnDisk, Encoding.UTF8);
                var buf = new char[512];
                var read = reader.Read(buf, 0, buf.Length);
                preview = new string(buf, 0, read);
            }

            if (string.IsNullOrWhiteSpace(preview))
            {
                return false;
            }

            return preview.Contains("http://", StringComparison.OrdinalIgnoreCase)
                || preview.Contains("https://", StringComparison.OrdinalIgnoreCase)
                || preview.Contains("music.163.com", StringComparison.OrdinalIgnoreCase)
                || preview.Contains("y.qq.com", StringComparison.OrdinalIgnoreCase);
        }
        catch (Exception)
        {
            return false;
        }
    }

    private static bool ShouldPreserve(ImportFileDisposition disposition) => disposition is
        ImportFileDisposition.CoverCandidate or
        ImportFileDisposition.RolePoster or
        ImportFileDisposition.Errata or
        ImportFileDisposition.BgmTracklist or
        ImportFileDisposition.BgmUsage or
        ImportFileDisposition.ReferenceLink or
        ImportFileDisposition.Pending;

    private static string PreserveFileFromDisk(string dataRoot, string sourcePath, string sha256, string extension)
    {
        var safeExt = SanitizeExtension(extension);
        var rel = $"inventory-files/{sha256}{safeExt}";
        var target = Path.Combine(dataRoot, "inventory-files", sha256 + safeExt);
        Directory.CreateDirectory(Path.GetDirectoryName(target)!);
        if (!File.Exists(target))
        {
            File.Copy(sourcePath, target, overwrite: false);
        }

        return rel;
    }

    private static string PreserveStream(string dataRoot, Stream stream, string sha256, string extension)
    {
        var safeExt = SanitizeExtension(extension);
        var rel = $"inventory-files/{sha256}{safeExt}";
        var target = Path.Combine(dataRoot, "inventory-files", sha256 + safeExt);
        Directory.CreateDirectory(Path.GetDirectoryName(target)!);
        if (!File.Exists(target))
        {
            using var output = new FileStream(target, FileMode.CreateNew, FileAccess.Write, FileShare.None);
            stream.CopyTo(output);
        }

        return rel;
    }

    private static string SanitizeExtension(string? ext)
    {
        if (string.IsNullOrWhiteSpace(ext)) return string.Empty;
        var lower = ext.Trim().ToLowerInvariant();
        if (lower.Length > 16 || !lower.StartsWith('.')) return string.Empty;
        return lower.Skip(1).All(char.IsAsciiLetterOrDigit) ? lower : string.Empty;
    }

    private static bool IsInOpeningDirectory(string relativePath, HashSet<string> openingDirectories)
    {
        if (openingDirectories.Count == 0) return false;
        foreach (var dir in openingDirectories)
        {
            if (relativePath.Equals(dir, StringComparison.OrdinalIgnoreCase)
                || relativePath.StartsWith(dir + "/", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
        }

        return false;
    }

    private static bool ContainsAny(string text, IReadOnlyList<string> keywords)
    {
        foreach (var keyword in keywords)
        {
            if (text.Contains(keyword, StringComparison.Ordinal))
            {
                return true;
            }
        }

        return false;
    }

    private static bool IsHiddenRelativePath(string relativePath)
    {
        foreach (var segment in relativePath.Split('/', StringSplitOptions.RemoveEmptyEntries))
        {
            if (segment.StartsWith('.') || string.Equals(segment, "__MACOSX", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
        }

        return false;
    }

    private static bool IsFileOrParentHidden(string root, string fullPath)
    {
        var current = fullPath;
        while (!string.IsNullOrEmpty(current) && !string.Equals(current, root, StringComparison.OrdinalIgnoreCase))
        {
            if (File.Exists(current) || Directory.Exists(current))
            {
                var attrs = File.GetAttributes(current);
                if ((attrs & FileAttributes.Hidden) != 0)
                {
                    return true;
                }
            }

            var parent = Path.GetDirectoryName(current);
            if (string.IsNullOrEmpty(parent) || string.Equals(parent, current, StringComparison.OrdinalIgnoreCase))
            {
                break;
            }

            current = parent;
        }

        return false;
    }

    private static string NormalizeRelativePath(string root, string fullPath) =>
        Path.GetRelativePath(root, fullPath).Replace('\\', '/');

    private static string NormalizeZipEntryPath(string fullName) =>
        fullName.Replace('\\', '/').TrimStart('/');

    private static string ComputeFileSha256(string path)
    {
        using var stream = File.OpenRead(path);
        return Convert.ToHexStringLower(SHA256.HashData(stream));
    }
}
