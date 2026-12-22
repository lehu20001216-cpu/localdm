using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using LocalDm.Core.Domain;
using LocalDm.Core.Import;
using LocalDm.Core.Tablet;

namespace LocalDm.Infrastructure.Import;

/// <summary>
/// 将公开简介与角色公开介绍的抽取结果落盘、生成可选立绘资产、支持人工确认改字，
/// 并为 PC 预览页提供受严格白名单约束的原件缩略图渲染。
/// </summary>
public static class PublicIntroService
{
    private static readonly JsonSerializerOptions PackageJsonOptions = new() { WriteIndented = true };
    private static readonly RolePortraitCache PortraitCache = new();
    private const int MaxVerifiedSourceHashEntries = 512;
    private static readonly ConcurrentDictionary<SourceFileHashCacheKey, string> VerifiedSourceHashCache = new();

    private readonly record struct SourceFileHashCacheKey(string FullPath, long Length, long LastWriteTimeUtcTicks);

    public static ScriptPackage ApplyExtraction(
        ScriptPackage package,
        PublicIntroExtractResult extraction,
        string? packagePath = null,
        string? assetsDir = null,
        bool force = false)
    {
        ArgumentNullException.ThrowIfNull(package);
        ArgumentNullException.ThrowIfNull(extraction);
        if (!extraction.Succeeded)
        {
            throw new InvalidOperationException(extraction.FailureReason ?? "公开简介抽取未成功。");
        }

        var effectiveAssetsDir = assetsDir ?? (packagePath is not null ? TabletMaterials.AssetsDirectory(packagePath) : null);
        var basePackage = package;
        if (basePackage.Tablet is not { ManifestVersion: TabletManifest.CurrentManifestVersion } && packagePath is not null)
        {
            basePackage = TabletMaterials.Ensure(basePackage, packagePath);
        }

        var manifest = basePackage.Tablet ?? TabletManifest.Empty;
        var assets = new Dictionary<string, TabletAsset>(manifest.Assets, StringComparer.Ordinal);
        var intros = manifest.PublicRoleIntroductions is not null
            ? new Dictionary<string, TabletPublicRoleIntroduction>(manifest.PublicRoleIntroductions, StringComparer.Ordinal)
            : new Dictionary<string, TabletPublicRoleIntroduction>(StringComparer.Ordinal);

        var fileById = basePackage.SourceFiles.ToDictionary(f => f.FileId, StringComparer.Ordinal);
        var assetRoot = effectiveAssetsDir is not null
            ? TabletPathValidation.ResolveAssetRoot(effectiveAssetsDir, manifest.AssetRootFingerprint)
            : null;

        foreach (var role in basePackage.Roles)
        {
            var hasExisting = intros.TryGetValue(role.RoleId, out var existing);
            var hasRolePoster = hasExisting && existing?.ImageAssetId?.StartsWith("public-role-poster-", StringComparison.Ordinal) == true;
            if (!force && hasExisting && existing!.ApprovedForSelection && !string.IsNullOrWhiteSpace(existing.Description))
            {
                continue;
            }

            if (!extraction.Roles.TryGetValue(role.RoleId, out var extracted))
            {
                continue;
            }

            string? imageAssetId = hasRolePoster ? existing!.ImageAssetId : null;
            SeatArtFrame? art = hasRolePoster ? existing!.SeatArtFrame : null;
            SeatFrame? seatFrame = hasRolePoster ? existing!.SeatFrame : null;
            if (!hasRolePoster &&
                extracted.PortraitSource is { } portrait &&
                assetRoot is not null &&
                fileById.TryGetValue(portrait.FileId, out var portraitFile))
            {
                if (TryMaterializeRolePortrait(role.RoleId, portraitFile, portrait.PageNumber, assetRoot, out art) is { } asset)
                {
                    assets[asset.AssetId] = asset;
                    imageAssetId = asset.AssetId;
                    seatFrame = extracted.SeatFrame is { } frame &&
                        frame.TryPixels(asset.PixelWidth ?? 0, asset.PixelHeight ?? 0, out _)
                        ? frame
                        : (art is not null ? DetectDefaultSeatFrame(art, asset) : null);
                }
            }

            intros[role.RoleId] = new TabletPublicRoleIntroduction
            {
                ApprovedForSelection = true,
                Status = PublicIntroStatus.Confirmed,
                Description = extracted.Description,
                ImageAssetId = imageAssetId,
                SeatArtFrame = art,
                SeatFrame = seatFrame,
                Sources = extracted.Sources,
            };
        }

        var updatedSynopsis = (!force && basePackage.PublicSynopsis is { IsConfirmed: true })
            ? basePackage.PublicSynopsis
            : extraction.Synopsis is { Text: { Length: > 0 } } syn
                ? syn with { Status = PublicIntroStatus.Confirmed }
                : extraction.Synopsis;

        var updatedManifest = manifest with
        {
            Assets = assets,
            PublicRoleIntroductions = intros,
        };

        return basePackage with
        {
            PublicSynopsis = updatedSynopsis,
            Tablet = updatedManifest,
        };
    }

    public static void SavePackageAndSyncSidecar(
        ScriptPackage package,
        string packagePath,
        string? backupDir = null)
    {
        ArgumentNullException.ThrowIfNull(package);
        ArgumentException.ThrowIfNullOrWhiteSpace(packagePath);

        var fullPackagePath = Path.GetFullPath(packagePath);
        var assetsDir = TabletMaterials.AssetsDirectory(fullPackagePath);
        if (!string.IsNullOrWhiteSpace(backupDir))
        {
            BackupPackageFiles(fullPackagePath, package.PackageId, assetsDir, backupDir);
        }

        AtomicFile.WriteAllText(fullPackagePath, JsonSerializer.Serialize(package, PackageJsonOptions));
        if (package.Tablet is not null)
        {
            TabletMaterials.SyncSidecarIfPresent(package.PackageId, assetsDir, package.Tablet);
        }
    }

    public static void BackupPackageFiles(
        string packagePath,
        string packageId,
        string assetsDir,
        string backupDir)
    {
        Directory.CreateDirectory(backupDir);
        CopyIfNotBackedUp(packagePath, backupDir);
        var sidecar = TabletPathValidation.ResolveSidecarPath(assetsDir, packageId);
        var privateSidecar = TabletPathValidation.ResolveSidecarPath(assetsDir, packageId, isPrivate: true);
        CopyIfNotBackedUp(sidecar, backupDir);
        CopyIfNotBackedUp(privateSidecar, backupDir);
    }

    private static void CopyIfNotBackedUp(string sourcePath, string backupDir)
    {
        if (!File.Exists(sourcePath))
        {
            return;
        }

        var dest = Path.Combine(backupDir, Path.GetFileName(sourcePath));
        if (!File.Exists(dest))
        {
            File.Copy(sourcePath, dest, overwrite: false);
        }
    }

    public static ScriptPackage ConfirmSynopsis(ScriptPackage package, string text)
    {
        ArgumentNullException.ThrowIfNull(package);
        var trimmed = text.Trim();
        if (string.IsNullOrWhiteSpace(trimmed))
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "公开简介不能为空。");
        }

        var existingSources = package.PublicSynopsis?.Sources ?? [];
        return package with
        {
            PublicSynopsis = new PublicSynopsis
            {
                Text = trimmed,
                Status = PublicIntroStatus.Confirmed,
                Sources = existingSources,
            },
        };
    }

    public static ScriptPackage ConfirmRoleIntroduction(
        ScriptPackage package,
        string roleId,
        string description,
        bool clearImage = false)
    {
        ArgumentNullException.ThrowIfNull(package);
        ArgumentException.ThrowIfNullOrWhiteSpace(roleId);
        var trimmed = description.Trim();
        if (string.IsNullOrWhiteSpace(trimmed))
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "角色公开介绍不能为空。");
        }

        if (!package.Roles.Any(r => string.Equals(r.RoleId, roleId, StringComparison.Ordinal)))
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, $"剧本中不存在角色「{roleId}」。");
        }

        var manifest = package.Tablet ?? TabletManifest.Empty;
        var intros = manifest.PublicRoleIntroductions is not null
            ? new Dictionary<string, TabletPublicRoleIntroduction>(manifest.PublicRoleIntroductions, StringComparer.Ordinal)
            : new Dictionary<string, TabletPublicRoleIntroduction>(StringComparer.Ordinal);
        intros.TryGetValue(roleId, out var existing);

        intros[roleId] = new TabletPublicRoleIntroduction
        {
            ApprovedForSelection = true,
            Status = PublicIntroStatus.Confirmed,
            Description = trimmed,
            ImageAssetId = clearImage ? null : existing?.ImageAssetId,
            SeatFrame = clearImage ? null : existing?.SeatFrame,
            SeatArtFrame = !clearImage && existing is { ApprovedForSelection: true, SeatArtFrame: { } kept, ImageAssetId: { } id }
                && kept.ImageAssetId == id && manifest.Assets.TryGetValue(id, out var asset)
                && kept.Matches(asset) ? kept : null,
            Sources = existing?.Sources,
        };

        return package with
        {
            Tablet = manifest with { PublicRoleIntroductions = intros },
        };
    }

    /// <summary>
    /// 直接从来源图片或 PDF 提取指定页的图像字节，用于本机书架默认封面展示。
    /// </summary>
    public static byte[]? TryRenderSourcePageBytes(SourceFile file, int pageNumber = 1)
    {
        ArgumentNullException.ThrowIfNull(file);
        if (pageNumber < 1 || pageNumber > file.PageCount || string.IsNullOrWhiteSpace(file.PrivatePath) || !File.Exists(file.PrivatePath))
        {
            return null;
        }

        try
        {
            if (ScriptFileTypes.IsPdf(file.PrivatePath))
            {
                if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 17763))
                {
                    return null;
                }

                var rendered = RoleSourceAssetBuilder.RenderPdfPages(file, [pageNumber]);
                return rendered.Count > 0 ? rendered[0].Png : null;
            }

            if (ScriptFileTypes.IsImage(file.PrivatePath) && pageNumber == 1)
            {
                return File.ReadAllBytes(file.PrivatePath);
            }

            return null;
        }
        catch (Exception)
        {
            return null;
        }
    }

    /// <summary>导入时给人认的小图，取不到就是 null。</summary>
    public static byte[]? TryRenderPreview(string path, int pageNumber, int maxDimension = DefaultSourceThumbnailMaxDimension)
    {
        try
        {
            var bytes = ScriptFileTypes.IsPdf(path) ? RoleSourceAssetBuilder.RenderPdfPreview(path, pageNumber)
                : ScriptFileTypes.IsImage(path) && pageNumber == 1 ? File.ReadAllBytes(path) : null;
            return bytes is null ? null : EncodeThumbnailJpeg(bytes, maxDimension);
        }
        catch (Exception)
        {
            return null;
        }
    }

    public const int DefaultSourceThumbnailMaxDimension = 760;

    /// <summary>
    /// 仅检查白名单原件缩略图是否已在磁盘缓存中存在，不读取原文件也不触发渲染。
    /// </summary>
    public static string? TryGetExistingSourceThumbnailUrl(
        ScriptPackage package,
        string fileId,
        int pageNumber,
        int maxDimension = DefaultSourceThumbnailMaxDimension,
        string? cacheDirectory = null)
    {
        ArgumentNullException.ThrowIfNull(package);
        if (string.IsNullOrWhiteSpace(fileId) || pageNumber < 1 || !IsAllowedSource(package, fileId, pageNumber))
        {
            return null;
        }

        var file = package.SourceFiles.FirstOrDefault(f => string.Equals(f.FileId, fileId, StringComparison.Ordinal));
        if (file is null || pageNumber > file.PageCount || string.IsNullOrWhiteSpace(file.ContentHash))
        {
            return null;
        }

        return SourceThumbnailCache.TryGetExistingUrl(file.ContentHash, pageNumber, maxDimension, cacheDirectory);
    }

    /// <summary>
    /// 按已记录的公开简介/角色介绍出处白名单获取或生成缩略图，返回虚拟主机不可变 URL。
    /// </summary>
    public static string? TryGetOrCreateSourceThumbnailUrl(
        ScriptPackage package,
        string fileId,
        int pageNumber,
        int maxDimension = DefaultSourceThumbnailMaxDimension,
        string? cacheDirectory = null)
    {
        ArgumentNullException.ThrowIfNull(package);
        if (string.IsNullOrWhiteSpace(fileId) || pageNumber < 1 || !IsAllowedSource(package, fileId, pageNumber))
        {
            return null;
        }

        var file = package.SourceFiles.FirstOrDefault(f => string.Equals(f.FileId, fileId, StringComparison.Ordinal));
        if (file is null || pageNumber > file.PageCount || string.IsNullOrWhiteSpace(file.ContentHash))
        {
            return null;
        }

        return SourceThumbnailCache.GetOrCreateUrl(
            file.ContentHash,
            pageNumber,
            maxDimension,
            () => RenderSourceThumbnailJpegBytes(file, pageNumber, maxDimension),
            cacheDirectory);
    }

    /// <summary>
    /// 导入完成后预生成剧本包全部白名单原件缩略图（幂等：已缓存的自动跳过）。
    /// </summary>
    public static int PrewarmSourceThumbnails(
        ScriptPackage package,
        int maxDimension = DefaultSourceThumbnailMaxDimension,
        string? cacheDirectory = null)
    {
        ArgumentNullException.ThrowIfNull(package);
        var seen = new HashSet<(string FileId, int PageNumber)>();
        var generated = 0;

        void TryWarm(IEnumerable<PublicSourceRef>? sources)
        {
            if (sources is null) return;
            foreach (var source in sources)
            {
                if (!seen.Add((source.FileId, source.PageNumber))) continue;
                if (TryGetExistingSourceThumbnailUrl(package, source.FileId, source.PageNumber, maxDimension, cacheDirectory) is not null)
                    continue;
                if (TryGetOrCreateSourceThumbnailUrl(package, source.FileId, source.PageNumber, maxDimension, cacheDirectory) is not null)
                    generated++;
            }
        }

        TryWarm(package.PublicSynopsis?.Sources);
        if (package.Tablet?.PublicRoleIntroductions is { } intros)
        {
            foreach (var intro in intros.Values)
            {
                TryWarm(intro.Sources);
            }
        }

        return generated;
    }

    /// <summary>
    /// 按已记录的公开简介/角色介绍出处白名单渲染原件缩略图（data URL）。
    /// 不允许请求未在 PublicSynopsis.Sources 或 PublicRoleIntroductions[*].Sources 中登记的任意页。
    /// </summary>
    public static string? TryRenderSourceThumbnailDataUrl(
        ScriptPackage package,
        string fileId,
        int pageNumber,
        int maxDimension = DefaultSourceThumbnailMaxDimension)
    {
        ArgumentNullException.ThrowIfNull(package);
        if (string.IsNullOrWhiteSpace(fileId) || pageNumber < 1)
        {
            return null;
        }

        var allowed = IsAllowedSource(package, fileId, pageNumber);
        if (!allowed)
        {
            return null;
        }

        var file = package.SourceFiles.FirstOrDefault(f => string.Equals(f.FileId, fileId, StringComparison.Ordinal));
        if (file is null || pageNumber > file.PageCount || !File.Exists(file.PrivatePath))
        {
            return null;
        }

        var jpegBytes = RenderSourceThumbnailJpegBytes(file, pageNumber, maxDimension);
        return jpegBytes is null ? null : "data:image/jpeg;base64," + Convert.ToBase64String(jpegBytes);
    }

    private static byte[]? RenderSourceThumbnailJpegBytes(SourceFile file, int pageNumber, int maxDimension)
    {
        if (pageNumber < 1 || pageNumber > file.PageCount || !File.Exists(file.PrivatePath))
        {
            return null;
        }

        try
        {
            if (!VerifySourceFileHash(file.PrivatePath, file.ContentHash))
            {
                return null;
            }

            byte[] pageBytes;
            if (ScriptFileTypes.IsPdf(file.PrivatePath))
            {
                pageBytes = RoleSourceAssetBuilder.RenderPdfPages(file, [pageNumber])[0].Png;
            }
            else if (ScriptFileTypes.IsImage(file.PrivatePath))
            {
                if (pageNumber != 1)
                {
                    return null;
                }
                pageBytes = File.ReadAllBytes(file.PrivatePath);
            }
            else
            {
                return null;
            }

            return EncodeThumbnailJpeg(pageBytes, maxDimension);
        }
        catch (Exception)
        {
            return null;
        }
    }

    private static bool VerifySourceFileHash(string path, string? expectedHash)
    {
        if (string.IsNullOrWhiteSpace(expectedHash))
        {
            return false;
        }

        var info = new FileInfo(path);
        if (!info.Exists)
        {
            return false;
        }

        var key = new SourceFileHashCacheKey(info.FullName, info.Length, info.LastWriteTimeUtc.Ticks);
        if (!VerifiedSourceHashCache.TryGetValue(key, out var actualHash))
        {
            using var stream = File.OpenRead(info.FullName);
            actualHash = Convert.ToHexStringLower(SHA256.HashData(stream));
            if (VerifiedSourceHashCache.Count >= MaxVerifiedSourceHashEntries)
            {
                VerifiedSourceHashCache.Clear();
            }
            VerifiedSourceHashCache[key] = actualHash;
        }

        return string.Equals(actualHash, expectedHash, StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>为 PC 详情页渲染角色已绑定的立绘/人物页缩略图（仅限白名单资产）。</summary>
    public static string? TryRenderRoleImageDataUrl(
        ScriptPackage package,
        string roleId,
        string assetsDir,
        int maxDimension = 640) =>
        TryRenderRoleImageDataUrl(package, roleId, assetsDir, maxDimension, PortraitCache, EncodeThumbnailJpeg);

    internal static string? TryRenderRoleImageDataUrl(
        ScriptPackage package,
        string roleId,
        string assetsDir,
        int maxDimension,
        RolePortraitCache cache,
        Func<byte[], int, byte[]> encodeThumbnailJpeg)
    {
        ArgumentNullException.ThrowIfNull(package);
        ArgumentNullException.ThrowIfNull(cache);
        ArgumentNullException.ThrowIfNull(encodeThumbnailJpeg);
        if (package.Tablet?.PublicRoleIntroductions is null
            || !package.Tablet.PublicRoleIntroductions.TryGetValue(roleId, out var intro)
            || string.IsNullOrWhiteSpace(intro.ImageAssetId)
            || !package.Tablet.Assets.TryGetValue(intro.ImageAssetId, out var asset)
            || asset.Kind != TabletAssetKind.PublicRoleIntroduction
            || string.IsNullOrWhiteSpace(asset.ContentHash))
        {
            return null;
        }

        string fullPath;
        try
        {
            var assetRoot = TabletPathValidation.ResolveAssetRoot(assetsDir, package.Tablet.AssetRootFingerprint);
            fullPath = TabletPathValidation.ResolveContainedPath(assetRoot, asset.RelativePath);
        }
        catch (ArgumentException)
        {
            return null;
        }

        // 优先使用与平板一致的方形头像裁框（SeatFrame），其次使用插画框（SeatArtFrame），否则退回整页缩略图。
        var cropKey = intro.SeatFrame is { } sf
            ? $"{asset.ContentHash}:sf:{sf.X:F4},{sf.Y:F4},{sf.Size:F4}"
            : intro.SeatArtFrame is { } af && af.Matches(asset)
                ? $"{asset.ContentHash}:af:{af.X:F4},{af.Y:F4},{af.Width:F4},{af.Height:F4}"
                : asset.ContentHash;
        var cacheKey = new RolePortraitCacheKey(fullPath, cropKey, maxDimension);
        if (!File.Exists(fullPath))
        {
            cache.Invalidate(cacheKey);
            return null;
        }

        byte[] bytes;
        try
        {
            bytes = File.ReadAllBytes(fullPath);
            var actualHash = Convert.ToHexStringLower(SHA256.HashData(bytes));
            if (!string.Equals(actualHash, asset.ContentHash, StringComparison.OrdinalIgnoreCase))
            {
                cache.Invalidate(cacheKey);
                return null;
            }
        }
        catch (Exception)
        {
            cache.Invalidate(cacheKey);
            return null;
        }

        byte[] sourceForThumb = bytes;
        if (intro.SeatFrame is { } seatFrame)
        {
            try
            {
                if (SeatThumbnail(bytes, seatFrame) is { Length: > 0 } cropped)
                {
                    sourceForThumb = cropped;
                }
            }
            catch (Exception ex) when (ex is not OutOfMemoryException)
            {
            }
        }
        else if (intro.SeatArtFrame is { } artFrame && artFrame.Matches(asset))
        {
            try
            {
                if (SeatThumbnail(bytes, artFrame) is { Length: > 0 } cropped)
                {
                    sourceForThumb = cropped;
                }
            }
            catch (Exception ex) when (ex is not OutOfMemoryException)
            {
            }
        }

        return cache.GetOrAdd(cacheKey, sourceForThumb, encodeThumbnailJpeg);
    }

    private static bool IsAllowedSource(ScriptPackage package, string fileId, int pageNumber)
    {
        if (package.PublicSynopsis?.Sources.Any(s =>
                string.Equals(s.FileId, fileId, StringComparison.Ordinal) && s.PageNumber == pageNumber) == true)
        {
            return true;
        }

        if (package.Tablet?.PublicRoleIntroductions is { } intros)
        {
            foreach (var intro in intros.Values)
            {
                if (intro.Sources?.Any(s =>
                        string.Equals(s.FileId, fileId, StringComparison.Ordinal) && s.PageNumber == pageNumber) == true)
                {
                    return true;
                }
            }
        }

        return false;
    }

    private static TabletAsset? TryMaterializeRolePortrait(
        string roleId,
        SourceFile file,
        int pageNumber,
        string assetRoot, out SeatArtFrame? art)
    {
        art = null;
        if (!File.Exists(file.PrivatePath) || pageNumber < 1 || pageNumber > file.PageCount)
        {
            return null;
        }

        try
        {
            var sourceBytes = File.ReadAllBytes(file.PrivatePath);
            var actualHash = Convert.ToHexStringLower(SHA256.HashData(sourceBytes));
            if (!string.Equals(actualHash, file.ContentHash, StringComparison.OrdinalIgnoreCase))
            {
                return null;
            }

            byte[] outBytes;
            string extension;
            if (ScriptFileTypes.IsPdf(file.PrivatePath))
            {
                if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 17763))
                {
                    return null;
                }

                outBytes = RoleSourceAssetBuilder.RenderPdfPages(file, [pageNumber])[0].Png;
                extension = ".png";
            }
            else if (ScriptFileTypes.IsImage(file.PrivatePath))
            {
                if (pageNumber != 1)
                {
                    return null;
                }

                outBytes = sourceBytes;
                extension = Path.GetExtension(file.PrivatePath).ToLowerInvariant();
            }
            else
            {
                return null;
            }

            var roleKey = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(roleId)))[..16];
            var assetId = $"public-role-intro-{roleKey}";
            var relativePath = $"public-role-intros/{roleKey}-p{pageNumber}{extension}";
            var fullPath = Path.Combine(assetRoot, "public-role-intros", $"{roleKey}-p{pageNumber}{extension}");
            Directory.CreateDirectory(Path.GetDirectoryName(fullPath)!);
            File.WriteAllBytes(fullPath, outBytes);

            var (pixelWidth, pixelHeight) = TabletAssetBuilder.ReadImageDimensions(outBytes);
            var asset = new TabletAsset
            {
                AssetId = assetId,
                RelativePath = relativePath,
                ContentHash = Convert.ToHexStringLower(SHA256.HashData(outBytes)),
                Kind = TabletAssetKind.PublicRoleIntroduction,
                SourceFileId = file.FileId,
                SourceContentHash = file.ContentHash,
                SourcePageNumber = pageNumber,
                PixelWidth = pixelWidth,
                PixelHeight = pixelHeight,
            };
            art = DetectSeatArtFrame(asset, outBytes);
            return asset;
        }
        catch (Exception)
        {
            return null;
        }
    }

    /// <summary>修改或撤回某一公开人物图的裁框。不新增选人权限，也不改原图和小头像。</summary>
    public static ScriptPackage SetSeatArtFrame(ScriptPackage package, string roleId, SeatArtFrame? frame)
    {
        if (package.Tablet is not { PublicRoleIntroductions: { } intros } manifest ||
            !package.Roles.Any(r => r.RoleId == roleId) || !intros.TryGetValue(roleId, out var intro))
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "请先确认公开人物介绍。");
        if (frame is not null && (!intro.ApprovedForSelection || intro.ImageAssetId is not { } id ||
            id != frame.ImageAssetId || !manifest.Assets.TryGetValue(id, out var asset) || !frame.Matches(asset) ||
            !frame.TryPixels(asset.PixelWidth ?? 0, asset.PixelHeight ?? 0, out _)))
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "请用当前公开图片重新框选。");
        var updated = new Dictionary<string, TabletPublicRoleIntroduction>(intros, StringComparer.Ordinal)
        {
            [roleId] = intro with { SeatArtFrame = frame },
        };
        return package with { Tablet = manifest with { PublicRoleIntroductions = updated } };
    }

    /// <summary>
    /// 仅自动接受白底版面中四周留白、边界分明的一块横画。
    /// 剪影、通栏插图和多块候选都不猜测；保留人工确认途径。
    /// </summary>
    public static SeatArtFrame? DetectSeatArtFrame(TabletAsset asset, byte[] bytes)
    {
        if (asset.Kind != TabletAssetKind.PublicRoleIntroduction ||
            !string.Equals(asset.ContentHash, Convert.ToHexString(SHA256.HashData(bytes)), StringComparison.OrdinalIgnoreCase))
            return null;
        try
        {
            using var input = new MemoryStream(bytes, writable: false);
            var decoder = BitmapDecoder.Create(input, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad);
            var source = decoder.Frames[0];
            int w = source.PixelWidth, h = source.PixelHeight;
            if (w != asset.PixelWidth || h != asset.PixelHeight || w < 32 || h < 32 || (long)w * h > 32_000_000) return null;
            var gray = new FormatConvertedBitmap(source, PixelFormats.Gray8, null, 0);
            var pixels = new byte[w * h];
            gray.CopyPixels(pixels, w, 0);
            var rows = new int[h];
            for (var y = 0; y < h; y++)
                for (var x = 0; x < w; x++)
                    if (pixels[y * w + x] < 210) rows[y]++;
            // 先按行找唯一连续实色区，再按列排掉左右边缘。容忍内部高光。
            int top = Array.FindIndex(rows, n => n > w * .42);
            int bottom = Array.FindLastIndex(rows, n => n > w * .42) + 1;
            if (top < 2 || bottom > h - 2 || bottom - top < h * .18 || bottom - top > h * .65 ||
                rows[top - 2] > w * .06 || rows[bottom + 1] > w * .06) return null;
            var columns = new int[w];
            for (var y = top; y < bottom; y++)
            {
                if (rows[y] < w * .28) return null;
                for (var x = 0; x < w; x++)
                    if (pixels[y * w + x] < 210) columns[x]++;
            }
            int left = Array.FindIndex(columns, n => n > (bottom - top) * .68);
            int right = Array.FindLastIndex(columns, n => n > (bottom - top) * .68) + 1;
            if (left < 2 || right > w - 2 || right - left <= bottom - top ||
                columns[left - 2] > (bottom - top) * .06 || columns[right + 1] > (bottom - top) * .06) return null;
            for (var x = left; x < right; x++)
                if (columns[x] < (bottom - top) * .22) return null;
            int inset = Math.Max(1, Math.Min(w, h) / 260);
            return new SeatArtFrame((left + inset) / (double)w, (top + inset) / (double)h,
                (right - left - 2 * inset) / (double)w, (bottom - top - 2 * inset) / (double)h,
                asset.AssetId, asset.ContentHash);
        }
        catch (Exception ex) when (ex is not OutOfMemoryException)
        {
            return null; // 可选增强失败时原介绍与头像仍然保留。
        }
    }

    /// <summary>
    /// 按设计稿取图深.py 的同一规则，从检测到的插画框中裁出人物中心正方形头像框。
    /// 坐标遵循 <see cref="SeatFrame"/> 约定：X 按宽归一化，Y 按高归一化，Size 按短边归一化。
    /// </summary>
    public static SeatFrame? DetectDefaultSeatFrame(SeatArtFrame art, TabletAsset asset, double centerX = 0.5)
    {
        if (asset.PixelWidth is not { } w || asset.PixelHeight is not { } h || w < 48 || h < 48)
        {
            return null;
        }

        if (!art.TryPixels(w, h, out var box) || box.Width < 48 || box.Height < 48)
        {
            return null;
        }

        var sidePx = Math.Min(Math.Min(box.Width, box.Height), (int)Math.Round(box.Height * 0.8));
        if (sidePx < 48)
        {
            return null;
        }

        var cx = Math.Clamp(centerX, 0.0, 1.0);
        var xPx = Math.Clamp(box.X + box.Width * cx - sidePx / 2.0, box.X, box.X + box.Width - sidePx);
        var yPx = Math.Clamp(box.Y + box.Height * 0.12, box.Y, box.Y + box.Height - sidePx);
        var size = sidePx / (double)Math.Min(w, h);
        var frame = new SeatFrame(xPx / w, yPx / h, size);
        return frame.TryPixels(w, h, out _) ? frame : null;
    }

    /// <summary>手动替换角色头像图片（PC 详情页上传后 PC 与平板共用同一张头像）。</summary>
    public static ScriptPackage ReplaceRoleAvatar(
        ScriptPackage package,
        string roleId,
        byte[] imageBytes,
        string extension,
        string assetsDir)
    {
        ArgumentNullException.ThrowIfNull(package);
        ArgumentException.ThrowIfNullOrWhiteSpace(roleId);
        ArgumentNullException.ThrowIfNull(imageBytes);
        if (imageBytes.Length == 0)
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "头像图片不能为空。");
        }

        if (!package.Roles.Any(r => string.Equals(r.RoleId, roleId, StringComparison.Ordinal)))
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, $"剧本中不存在角色「{roleId}」。");
        }

        var ext = string.IsNullOrWhiteSpace(extension) ? ".png" : extension.Trim().ToLowerInvariant();
        if (!ext.StartsWith('.'))
        {
            ext = "." + ext;
        }

        if (ext is not (".png" or ".jpg" or ".jpeg" or ".webp"))
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "仅支持 PNG、JPG 或 WebP 图片。");
        }

        var manifest = package.Tablet ?? TabletManifest.Empty;
        var assetRoot = TabletPathValidation.ResolveAssetRoot(assetsDir, manifest.AssetRootFingerprint);
        var roleKey = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(roleId)))[..16];
        var hash = Convert.ToHexStringLower(SHA256.HashData(imageBytes));
        var assetId = $"public-role-intro-{roleKey}";
        var relativePath = $"public-role-intros/{roleKey}-custom-{hash[..8]}{ext}";
        var fullPath = TabletPathValidation.ResolveContainedPath(assetRoot, relativePath);
        Directory.CreateDirectory(Path.GetDirectoryName(fullPath)!);
        File.WriteAllBytes(fullPath, imageBytes);

        var (pixelWidth, pixelHeight) = TabletAssetBuilder.ReadImageDimensions(imageBytes);
        var asset = new TabletAsset
        {
            AssetId = assetId,
            RelativePath = relativePath,
            ContentHash = hash,
            Kind = TabletAssetKind.PublicRoleIntroduction,
            SourceFileId = $"custom-avatar-{roleKey}",
            SourceContentHash = hash,
            SourcePageNumber = 1,
            PixelWidth = pixelWidth,
            PixelHeight = pixelHeight,
        };

        var assets = new Dictionary<string, TabletAsset>(manifest.Assets, StringComparer.Ordinal)
        {
            [assetId] = asset,
        };
        var intros = manifest.PublicRoleIntroductions is not null
            ? new Dictionary<string, TabletPublicRoleIntroduction>(manifest.PublicRoleIntroductions, StringComparer.Ordinal)
            : new Dictionary<string, TabletPublicRoleIntroduction>(StringComparer.Ordinal);
        intros.TryGetValue(roleId, out var existing);

        SeatFrame? seatFrame = null;
        if (pixelWidth is >= 48 && pixelHeight is >= 48)
        {
            var side = Math.Min(pixelWidth.Value, pixelHeight.Value);
            var x = (pixelWidth.Value - side) / 2.0 / pixelWidth.Value;
            var y = (pixelHeight.Value - side) / 2.0 / pixelHeight.Value;
            seatFrame = new SeatFrame(x, y, 1.0);
        }

        intros[roleId] = new TabletPublicRoleIntroduction
        {
            ApprovedForSelection = true,
            Status = PublicIntroStatus.Confirmed,
            Description = existing?.Description ?? string.Empty,
            ImageAssetId = assetId,
            SeatFrame = seatFrame,
            SeatArtFrame = null,
            Sources = existing?.Sources,
        };

        return package with
        {
            Tablet = manifest with
            {
                Assets = assets,
                PublicRoleIntroductions = intros,
            },
        };
    }

    public static byte[]? SeatThumbnail(byte[] bytes, ISeatCrop frame)
    {
        using var input = new MemoryStream(bytes, writable: false);
        var original = BitmapDecoder.Create(input, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad).Frames[0];
        if (!frame.TryPixels(original.PixelWidth, original.PixelHeight, out var box)) return null;
        BitmapSource portrait = new CroppedBitmap(original, new System.Windows.Int32Rect(box.X, box.Y, box.Width, box.Height));
        if (frame is SeatFrame && box.Width > 512)
        {
            var ratio = 512d / box.Width;
            portrait = new TransformedBitmap(portrait, new ScaleTransform(ratio, ratio));
        }
        using var output = new MemoryStream();
        var encoder = new JpegBitmapEncoder { QualityLevel = frame is SeatArtFrame ? 94 : 88 };
        encoder.Frames.Add(BitmapFrame.Create(portrait));
        encoder.Save(output);
        return output.ToArray();
    }

    private static byte[] EncodeThumbnailJpeg(byte[] imageBytes, int maxDimension)
    {
        using var input = new MemoryStream(imageBytes, writable: false);
        var decoder = BitmapDecoder.Create(input, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad);
        var frame = decoder.Frames[0];
        BitmapSource source = frame;
        var maxSide = Math.Max(frame.PixelWidth, frame.PixelHeight);
        if (maxSide > maxDimension && maxDimension > 0)
        {
            var scale = (double)maxDimension / maxSide;
            source = new TransformedBitmap(frame, new ScaleTransform(scale, scale));
        }

        using var output = new MemoryStream();
        var encoder = new JpegBitmapEncoder { QualityLevel = 82 };
        encoder.Frames.Add(BitmapFrame.Create(source));
        encoder.Save(output);
        return output.ToArray();
    }
}
