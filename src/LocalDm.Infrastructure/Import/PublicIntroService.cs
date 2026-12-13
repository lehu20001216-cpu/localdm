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
            ? Path.Combine(effectiveAssetsDir, manifest.AssetRootFingerprint)
            : null;

        foreach (var role in basePackage.Roles)
        {
            if (!force && intros.TryGetValue(role.RoleId, out var existing) && existing.ApprovedForSelection)
            {
                continue;
            }

            if (!extraction.Roles.TryGetValue(role.RoleId, out var extracted))
            {
                continue;
            }

            string? imageAssetId = null;
            if (extracted.PortraitSource is { } portrait &&
                assetRoot is not null &&
                fileById.TryGetValue(portrait.FileId, out var portraitFile))
            {
                if (TryMaterializeRolePortrait(role.RoleId, portraitFile, portrait.PageNumber, assetRoot) is { } asset)
                {
                    assets[asset.AssetId] = asset;
                    imageAssetId = asset.AssetId;
                }
            }

            intros[role.RoleId] = new TabletPublicRoleIntroduction
            {
                ApprovedForSelection = true,
                Status = PublicIntroStatus.Confirmed,
                Description = extracted.Description,
                ImageAssetId = imageAssetId,
                SeatFrame = imageAssetId is not null && extracted.SeatFrame is { } frame &&
                    frame.TryPixels(assets[imageAssetId].PixelWidth ?? 0, assets[imageAssetId].PixelHeight ?? 0, out _)
                    ? frame : null,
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

        File.WriteAllText(fullPackagePath, JsonSerializer.Serialize(package, PackageJsonOptions));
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
        var sidecar = Path.Combine(assetsDir, packageId + ".tablet.json");
        var privateSidecar = Path.Combine(assetsDir, packageId + ".tablet.private.json");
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
            Sources = existing?.Sources,
        };

        return package with
        {
            Tablet = manifest with { PublicRoleIntroductions = intros },
        };
    }

    /// <summary>
    /// 按已记录的公开简介/角色介绍出处白名单渲染原件缩略图（data URL）。
    /// 不允许请求未在 PublicSynopsis.Sources 或 PublicRoleIntroductions[*].Sources 中登记的任意页。
    /// </summary>
    public static string? TryRenderSourceThumbnailDataUrl(
        ScriptPackage package,
        string fileId,
        int pageNumber,
        int maxDimension = 760)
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

        try
        {
            var rawBytes = File.ReadAllBytes(file.PrivatePath);
            var actualHash = Convert.ToHexStringLower(SHA256.HashData(rawBytes));
            if (!string.Equals(actualHash, file.ContentHash, StringComparison.OrdinalIgnoreCase))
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
                pageBytes = rawBytes;
            }
            else
            {
                return null;
            }

            var jpegBytes = EncodeThumbnailJpeg(pageBytes, maxDimension);
            return "data:image/jpeg;base64," + Convert.ToBase64String(jpegBytes);
        }
        catch (Exception)
        {
            return null;
        }
    }

    /// <summary>为 PC 详情页渲染角色已绑定的立绘/人物页缩略图（仅限白名单资产）。</summary>
    public static string? TryRenderRoleImageDataUrl(
        ScriptPackage package,
        string roleId,
        string assetsDir,
        int maxDimension = 640)
    {
        ArgumentNullException.ThrowIfNull(package);
        if (package.Tablet?.PublicRoleIntroductions is null
            || !package.Tablet.PublicRoleIntroductions.TryGetValue(roleId, out var intro)
            || string.IsNullOrWhiteSpace(intro.ImageAssetId)
            || !package.Tablet.Assets.TryGetValue(intro.ImageAssetId, out var asset)
            || asset.Kind != TabletAssetKind.PublicRoleIntroduction)
        {
            return null;
        }

        var assetRoot = Path.GetFullPath(Path.Combine(assetsDir, package.Tablet.AssetRootFingerprint));
        var normalized = asset.RelativePath.Replace('/', Path.DirectorySeparatorChar).Replace('\\', Path.DirectorySeparatorChar);
        var fullPath = Path.GetFullPath(Path.Combine(assetRoot, normalized));
        if (!fullPath.StartsWith(assetRoot + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) || !File.Exists(fullPath))
        {
            return null;
        }

        try
        {
            var bytes = File.ReadAllBytes(fullPath);
            var actualHash = Convert.ToHexStringLower(SHA256.HashData(bytes));
            if (!string.Equals(actualHash, asset.ContentHash, StringComparison.OrdinalIgnoreCase))
            {
                return null;
            }

            var jpeg = EncodeThumbnailJpeg(bytes, maxDimension);
            return "data:image/jpeg;base64," + Convert.ToBase64String(jpeg);
        }
        catch (Exception)
        {
            return null;
        }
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
        string assetRoot)
    {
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
            return new TabletAsset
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
        }
        catch (Exception)
        {
            return null;
        }
    }

    public static byte[]? SeatThumbnail(byte[] bytes, SeatFrame frame)
    {
        using var input = new MemoryStream(bytes, writable: false);
        var original = BitmapDecoder.Create(input, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad).Frames[0];
        if (!frame.TryPixels(original.PixelWidth, original.PixelHeight, out var box)) return null;
        BitmapSource portrait = new CroppedBitmap(original, new System.Windows.Int32Rect(box.X, box.Y, box.Width, box.Height));
        if (box.Width > 512)
        {
            var ratio = 512d / box.Width;
            portrait = new TransformedBitmap(portrait, new ScaleTransform(ratio, ratio));
        }
        using var output = new MemoryStream();
        var encoder = new JpegBitmapEncoder { QualityLevel = 88 };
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
