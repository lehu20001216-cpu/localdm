using System.IO;
using System.Text.Json;
using System.Text.Json.Serialization;
using LocalDm.Core.Domain;
using LocalDm.Core.Storage;
using LocalDm.Core.Tablet;

namespace LocalDm.App.PcUi;

/// <summary>上架决定单独保存在本机，不写冻结包、外部覆盖或共享资产。每次只存一张净化副本。</summary>
internal static class CoverSelectionStore
{
    private sealed record Selection(bool ApprovedForPublicDisplay, PcPackageKey Package, string ImageSha256,
        byte[] Png, string? AssetId, string? SourceSha256);

    private static readonly JsonSerializerOptions Strict = new(JsonSerializerDefaults.Web)
    {
        MaxDepth = 4, AllowDuplicateProperties = false, PropertyNameCaseInsensitive = false,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectNullableAnnotations = true, RespectRequiredConstructorParameters = true,
    };
    private const int Limit = 8 * 1024 * 1024;
    internal static PcPackageKey Key(ScriptPackage p) => new(p.PackageId, p.Version, p.Identity);

    internal static string Root(string packagesDir, ScriptPackage p)
    {
        var dir = new DirectoryInfo(packagesDir);
        if (!ReviewedArtwork.IsHash(p.Identity) || p.Validation != PackageValidationState.Ready
            || string.IsNullOrWhiteSpace(p.PackageId) || string.IsNullOrWhiteSpace(p.Version)
            || !dir.Name.Equals("packages", StringComparison.OrdinalIgnoreCase) || dir.Parent is not { } root
            || dir.FullName.StartsWith(@"\\", StringComparison.Ordinal)
            || new DriveInfo(dir.Root.Name).DriveType != DriveType.Fixed || !PublicCoverStore.SafePath(dir.FullName))
            throw new InvalidDataException();
        return root.FullName;
    }

    internal static bool External(string root, ScriptPackage p)
    {
        var parent = Path.Combine(root, "public-covers");
        if (!Directory.Exists(parent)) return false;
        if (!PublicCoverStore.SafePath(parent)) return true;
        var slot = Path.Combine(parent, p.Identity.ToLowerInvariant());
        return Directory.Exists(slot) || File.Exists(slot);
    }

    private static string FileFor(string root, ScriptPackage p) =>
        Path.Combine(root, "cover-choices", p.Identity.ToLowerInvariant() + ".json");

    internal static bool HasRecord(string root, ScriptPackage p)
    {
        var parent = Path.Combine(root, "cover-choices");
        if (!Directory.Exists(parent)) return false;
        if (!PublicCoverStore.SafePath(parent)) return true;
        return File.Exists(FileFor(root, p));
    }

    internal static PublicCover? Load(string packagesDir, ScriptPackage p)
    {
        var root = Root(packagesDir, p);
        var path = FileFor(root, p);
        if (!File.Exists(path) || External(root, p)) return null;
        using var file = PublicCoverStore.Open(path, Limit, out var stamp);
        var data = JsonSerializer.Deserialize<Selection>(PublicCoverStore.ReadBytes(file), Strict);
        if (data is not { ApprovedForPublicDisplay: true } || data.Package != Key(p)
            || data.ImageSha256 != ReviewedArtwork.Digest(data.Png)) return null;

        string? source = null;
        PublicCoverStore.Stamp sourceStamp = default;
        if (data.AssetId is not null || data.SourceSha256 is not null)
        {
            var asset = ReviewedArtwork.Eligible(p).SingleOrDefault(a => a.AssetId == data.AssetId && a.ContentHash == data.SourceSha256);
            if (asset is null) return null;
            source = ReviewedArtwork.Resolve(root, p, asset);
            using var original = PublicCoverStore.Open(source, Limit, out sourceStamp);
            if (ReviewedArtwork.Digest(PublicCoverStore.ReadBytes(original)) != asset.ContentHash) return null;
        }

        var image = PublicCoverImage.Create(data.Png);
        bool Current()
        {
            try
            {
                if (External(root, p)) return false;
                using var now = PublicCoverStore.Open(path, Limit, out var current);
                if (stamp != current) return false;
                if (source is null) return true;
                using var asset = PublicCoverStore.Open(source, Limit, out var currentSource);
                return currentSource == sourceStamp;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.Security.SecurityException)
            {
                return false;
            }
        }
        return new PublicCover(p.PackageId, p.Version, p.Identity, image.Jpeg, image.Url, image.Palette, Current);
    }

    // 审核结果与像素同文件发布，撤回写入明确的空记录；绝不改写管理员的外部槽位。
    internal static PublicCover? Save(string packagesDir, ScriptPackage p, byte[]? png, TabletAsset? candidate)
    {
        var root = Root(packagesDir, p);
        if (External(root, p)) throw new InvalidDataException();
        if (candidate is not null && (!ReviewedArtwork.Eligible(p).Contains(candidate)
            || !ReviewedArtwork.Read(ReviewedArtwork.Resolve(root, p, candidate), candidate.ContentHash)
                .AsSpan().SequenceEqual(png))) throw new InvalidDataException();
        var data = new Selection(png is not null, Key(p), ReviewedArtwork.Digest(png ?? []),
            png ?? [], candidate?.AssetId, candidate?.ContentHash);
        var bytes = JsonSerializer.SerializeToUtf8Bytes(data, Strict);
        if (bytes.Length > Limit) throw new InvalidDataException();
        var path = FileFor(root, p);
        var folder = Path.GetDirectoryName(path)!;
        Directory.CreateDirectory(folder);
        if (!PublicCoverStore.SafePath(folder)) throw new IOException();
        if (File.Exists(path))
        {
            using var existing = PublicCoverStore.Open(path, Limit, out _);
        }
        AtomicFileWriter.WriteAllBytes(path, bytes);
        return png is null ? null : Load(packagesDir, p) ?? throw new InvalidDataException();
    }
}
