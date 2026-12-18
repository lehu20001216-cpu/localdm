using System.IO;
using System.Text.Json;
using System.Text.Json.Serialization;
using LocalDm.Core.Domain;
using LocalDm.Core.Storage;
using LocalDm.Core.Tablet;

namespace LocalDm.App.PcUi;

/// <summary>用户手动选择的封面单独保存在本机，不改写冻结包或外部覆盖目录。</summary>
internal static class CoverSelectionStore
{
    private sealed record Selection(bool? ApprovedForPublicDisplay, PcPackageKey Package, string ImageSha256,
        byte[] Png, string? AssetId, string? SourceSha256);

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        MaxDepth = 4, AllowDuplicateProperties = false, PropertyNameCaseInsensitive = true,
    };
    private const int Limit = 8 * 1024 * 1024;
    internal static PcPackageKey Key(ScriptPackage p) => new(p.PackageId, p.Version, p.Identity);

    internal static string Root(string packagesDir, ScriptPackage p)
    {
        if (!ReviewedArtwork.IsHash(p.Identity)
            || string.IsNullOrWhiteSpace(p.PackageId) || string.IsNullOrWhiteSpace(p.Version)
            || string.IsNullOrWhiteSpace(packagesDir))
            throw new InvalidDataException();
        var dir = new DirectoryInfo(packagesDir);
        if (dir.Name.Equals("packages", StringComparison.OrdinalIgnoreCase) && dir.Parent is { } parent)
            return parent.FullName;
        return dir.Parent?.FullName ?? dir.FullName;
    }

    internal static string? FindExternalImage(string root, ScriptPackage p)
    {
        var slot = Path.Combine(root, "public-covers", p.Identity.ToLowerInvariant());
        if (!Directory.Exists(slot)) return null;
        foreach (var name in new[] { "cover.png", "cover.jpg", "cover.jpeg" })
        {
            var path = Path.Combine(slot, name);
            if (File.Exists(path)) return path;
        }
        return null;
    }

    internal static bool External(string root, ScriptPackage p) => FindExternalImage(root, p) is not null;

    internal static string FileFor(string root, ScriptPackage p) =>
        Path.Combine(root, "cover-choices", p.Identity.ToLowerInvariant() + ".json");

    internal static PublicCover? Load(string packagesDir, ScriptPackage p)
    {
        var root = Root(packagesDir, p);
        var path = FileFor(root, p);
        if (!File.Exists(path) || External(root, p)) return null;
        var info = new FileInfo(path);
        if (info.Length is <= 0 or > Limit) return null;
        var stamp = (info.Length, info.LastWriteTimeUtc.Ticks);
        var data = JsonSerializer.Deserialize<Selection>(File.ReadAllBytes(path), JsonOptions);
        if (data is null || data.Package != Key(p) || data.Png is not { Length: > 0 }
            || data.ImageSha256 != ReviewedArtwork.Digest(data.Png)) return null;

        var image = PublicCoverImage.Create(data.Png);
        bool Current()
        {
            try
            {
                if (External(root, p) || !File.Exists(path)) return false;
                var now = new FileInfo(path);
                return now.Length == stamp.Length && now.LastWriteTimeUtc.Ticks == stamp.Ticks;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.Security.SecurityException)
            {
                return false;
            }
        }
        return new PublicCover(p.PackageId, p.Version, p.Identity, image.Jpeg, image.Url, image.Palette, Current);
    }

    // 保存用户手动挑选的封面；传 null 时清除手动覆盖以回退到剧本默认封面。
    internal static PublicCover? Save(string packagesDir, ScriptPackage p, byte[]? png, TabletAsset? candidate)
    {
        var root = Root(packagesDir, p);
        if (External(root, p)) throw new InvalidDataException();
        var path = FileFor(root, p);
        if (png is null)
        {
            if (File.Exists(path)) File.Delete(path);
            return null;
        }
        if (candidate is not null && !ReviewedArtwork.Read(ReviewedArtwork.Resolve(root, p, candidate), candidate.ContentHash)
            .AsSpan().SequenceEqual(png)) throw new InvalidDataException();
        var data = new Selection(true, Key(p), ReviewedArtwork.Digest(png),
            png, candidate?.AssetId, candidate?.ContentHash);
        var bytes = JsonSerializer.SerializeToUtf8Bytes(data, JsonOptions);
        if (bytes.Length > Limit) throw new InvalidDataException();
        var folder = Path.GetDirectoryName(path)!;
        Directory.CreateDirectory(folder);
        AtomicFileWriter.WriteAllBytes(path, bytes);
        return Load(packagesDir, p) ?? throw new InvalidDataException();
    }
}
