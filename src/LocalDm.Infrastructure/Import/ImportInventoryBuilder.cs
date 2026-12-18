using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.Infrastructure.Import;

/// <summary>
/// 剧本文件夹「入库登记」扫描器与保留文件落盘器。
/// 规则：
/// 1. 文件夹里的每个物理文件都登记一行，只排除系统杂项和隐藏文件，且排除项同样登记原因；
/// 2. .zip 压缩包自身占一行（容器），并展开所有文件成员按 SHA-256 去重：
///    与文件夹中已有文件或已登记成员哈希相同的成员不再新增行，而是在保留行上标明重复来源；
/// 3. 严格满足 Entries.Count == FolderFileCount + UniqueZipMemberCount，且每个相对路径恰好出现一次。
/// </summary>
public static class ImportInventoryBuilder
{
    private static readonly string[] BgmOrderKeywords = ["歌单", "bgm顺序", "音乐顺序", "配乐表", "配乐顺序", "曲目"];
    private static readonly string[] RolePosterKeywords = ["角色海报", "人物海报", "立绘", "人设", "角色图", "人物图"];
    private static readonly string[] CoverCandidateKeywords = ["海报", "封面", "背景", "主视觉", "宣传", "开本资料", "封套"];
    private static readonly string[] CoverImageExtensions = [".jpg", ".jpeg", ".png"];

    /// <summary>
    /// 扫描 <paramref name="storyRoot"/> 全部文件并展开 .zip 成员，生成入库清单。
    /// 若提供 <paramref name="dataRoot"/>，同时将待定用途与开本资料等非 OCR 文件原样保存到 <c>&lt;dataRoot&gt;/inventory-files/</c>。
    /// </summary>
    public static ImportInventory Build(
        string storyRoot,
        IReadOnlyList<ScriptGroup>? confirmedGroups = null,
        string? dataRoot = null)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(storyRoot);
        var root = Path.GetFullPath(storyRoot);
        if (!Directory.Exists(root))
        {
            throw new DirectoryNotFoundException("找不到这个剧本文件夹。");
        }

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

        foreach (var (fullPath, relativePath) in allFiles)
        {
            var sha256 = ComputeFileSha256(fullPath);
            var isJunk = ScriptFileTypes.IsJunk(fullPath);
            var isHidden = IsHiddenRelativePath(relativePath) || IsFileOrParentHidden(root, fullPath);

            ImportFileDisposition disposition;
            string reason;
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
                (disposition, reason) = ClassifyFile(
                    relativePath,
                    groupByFullPath.TryGetValue(fullPath, out var kind) ? kind : null,
                    IsInOpeningDirectory(relativePath, openingDirectories));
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
            });

            firstIndexBySha256.TryAdd(sha256, entryIndex);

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
                dataRoot,
                entries,
                firstIndexBySha256);

            uniqueZipMemberCount += addedMembers;

            var summary = errorReason is not null
                ? $"压缩包无法展开（{errorReason}），原样保留登记"
                : $"压缩包容器，已展开 {totalMembers} 个成员（新增 {addedMembers}，哈希去重 {dedupMembers}）";
            entries[zipEntryIndex] = entries[zipEntryIndex] with { Reason = summary };
        }

        return new ImportInventory
        {
            SchemaVersion = ImportInventory.CurrentSchemaVersion,
            FolderFileCount = allFiles.Length,
            UniqueZipMemberCount = uniqueZipMemberCount,
            Entries = entries,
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

        return inventory with { Entries = updated };
    }

    /// <summary>
    /// 将清单中的海报封面候选（.jpg/.jpeg/.png）落盘到平板资产目录的 <c>cover-candidates/</c> 下，
    /// 供 <c>ReviewedArtwork.Eligible</c> 与 <c>LibraryCoverPicker</c> 预览票据确认使用（不自动公开）。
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

            result.Add(new TabletAsset
            {
                AssetId = assetId,
                RelativePath = relativePath,
                ContentHash = actualHash,
                SourceContentHash = actualHash,
                Kind = TabletAssetKind.CoverCandidate,
                SourceFileId = entry.RelativePath,
                SourcePageNumber = 1,
            });
        }

        return result;
    }

    private static (int Total, int Added, int Dedup, string? Error) ExpandZip(
        string zipFullPath,
        string zipRelPath,
        HashSet<string> openingDirectories,
        string? dataRoot,
        List<ImportInventoryEntry> entries,
        Dictionary<string, int> firstIndexBySha256)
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
                byte[] bytes;
                using (var stream = zipEntry.Open())
                using (var ms = new MemoryStream())
                {
                    stream.CopyTo(ms);
                    bytes = ms.ToArray();
                }

                var sha256 = Convert.ToHexStringLower(SHA256.HashData(bytes));
                var memberRelPath = $"{zipRelPath}!/{innerPath}";

                if (firstIndexBySha256.TryGetValue(sha256, out var existingIndex))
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

                var isJunk = ScriptFileTypes.IsJunk(innerPath);
                var isHidden = IsHiddenRelativePath(innerPath);
                ImportFileDisposition disposition;
                string reason;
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
                    (disposition, reason) = ClassifyFile(
                        innerPath,
                        confirmedKind: null,
                        inOpeningDirectory: IsInOpeningDirectory(zipRelPath, openingDirectories));
                }

                string? preservedPath = null;
                if (!string.IsNullOrWhiteSpace(dataRoot) && ShouldPreserve(disposition))
                {
                    using var ms = new MemoryStream(bytes, writable: false);
                    preservedPath = PreserveStream(dataRoot, ms, sha256, Path.GetExtension(innerPath));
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
                });
                firstIndexBySha256[sha256] = nextIndex;
                added++;
            }

            return (memberEntries.Length, added, dedup, null);
        }
        catch (Exception ex) when (ex is InvalidDataException or IOException or UnauthorizedAccessException)
        {
            return (0, 0, 0, ex.GetType().Name);
        }
    }

    private static (ImportFileDisposition Disposition, string Reason) ClassifyFile(
        string relativePath,
        ScriptGroupKind? confirmedKind,
        bool inOpeningDirectory)
    {
        if (confirmedKind is { } kind)
        {
            switch (kind)
            {
                case ScriptGroupKind.Organizer:
                    return (ImportFileDisposition.Handbook, "组织者手册");
                case ScriptGroupKind.Truth:
                    return (ImportFileDisposition.Handbook, "真相手册（未揭秘前不上公屏）");
                case ScriptGroupKind.Role:
                    return (ImportFileDisposition.Role, "角色本");
                case ScriptGroupKind.Material:
                    return (ImportFileDisposition.ClueCard, "线索卡");
                case ScriptGroupKind.Ignore:
                    return (ImportFileDisposition.Pending, "导入时设为不进包，未进入正文与线索卡");
                case ScriptGroupKind.OpeningMaterial:
                    inOpeningDirectory = true;
                    break;
            }
        }

        if (ScriptFileTypes.IsAudio(relativePath))
        {
            return (ImportFileDisposition.Audio, "音频文件，已登记");
        }

        var lowerPath = relativePath.ToLowerInvariant();
        if (ContainsAny(lowerPath, BgmOrderKeywords))
        {
            return (ImportFileDisposition.BgmOrder, "BGM 顺序/歌单参考，已登记");
        }

        if (ScriptFileTypes.IsImage(relativePath))
        {
            if (ContainsAny(lowerPath, RolePosterKeywords))
            {
                return (ImportFileDisposition.RolePoster, "角色海报，可用于入座页与角色介绍（界面接入留到后续）");
            }

            if (inOpeningDirectory || ContainsAny(lowerPath, CoverCandidateKeywords))
            {
                return (ImportFileDisposition.CoverCandidate, "海报/宣传图，已加入书架封面候选（需经预览票据确认后才公开）");
            }
        }

        if (ScriptFileTypes.IsDocument(relativePath))
        {
            return (ImportFileDisposition.HostReference, "勘误/说明文档，仅作主持参考登记（本轮不接进主持上下文）");
        }

        return (ImportFileDisposition.Pending, "未识别的文件类型或用途，原样保留登记");
    }

    private static bool ShouldPreserve(ImportFileDisposition disposition) => disposition is
        ImportFileDisposition.CoverCandidate or
        ImportFileDisposition.RolePoster or
        ImportFileDisposition.HostReference or
        ImportFileDisposition.BgmOrder or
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
