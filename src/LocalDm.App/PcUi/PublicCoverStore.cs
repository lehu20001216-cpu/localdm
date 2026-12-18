using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using Microsoft.Win32.SafeHandles;

namespace LocalDm.App.PcUi;

/// <summary>已核准的本机衍生物；绝不序列化原画、路径或审核记录。</summary>
internal sealed class PublicCover(string packageId, string version, string identity, byte[] jpeg,
    string url, TabletPalettePair? palette, Func<bool> stillApproved)
{
    internal string Hash { get; } = Convert.ToHexStringLower(SHA256.HashData(jpeg));
    internal byte[] Jpeg { get; } = jpeg;
    internal string Url { get; } = url;
    internal TabletPalettePair? Palette { get; } = palette;

    internal bool AppliesTo(ScriptPackage? package) => package is { Validation: PackageValidationState.Ready }
        && package.PackageId == packageId && package.Version == version && package.Identity == identity
        && stillApproved();
}

/// <summary>只读已安装包旁的显式授权；不枚举素材、不接受来自剧本或 WebView 的文件路径。</summary>
internal static class PublicCoverStore
{
    private sealed record Approval(bool ApprovedForPublicDisplay, string PackageId, string Version,
        string Identity, string ImageSha256);

    private static readonly JsonSerializerOptions Strict = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase, MaxDepth = 3,
        AllowDuplicateProperties = false, UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectNullableAnnotations = true, RespectRequiredConstructorParameters = true,
    };

    internal static PublicCover? Load(string packagesDir, ScriptPackage package)
    {
        if (package.Validation != PackageValidationState.Ready || string.IsNullOrWhiteSpace(package.PackageId)
            || string.IsNullOrWhiteSpace(package.Version) || package.Identity is not { Length: 64 } id
            || !id.All(char.IsAsciiHexDigit)) return null;

        try
        {
            var packages = new DirectoryInfo(packagesDir);
            if (!packages.Name.Equals("packages", StringComparison.OrdinalIgnoreCase)
                || packages.Parent is not { } root || packages.FullName.StartsWith(@"\\", StringComparison.Ordinal)
                || new DriveInfo(packages.Root.Name).DriveType != DriveType.Fixed
                || !SafePath(packages.FullName)) return null;
            var folder = Path.Combine(root.FullName, "public-covers", id.ToLowerInvariant());
            var approval = Path.Combine(folder, "cover.json");
            var image = Path.Combine(folder, "cover.png");
            // 管理员配置的包外槽位始终优先；有槽位但授权不完整也不偷用以前的选择。
            if (!CoverSelectionStore.External(root.FullName, package))
            {
                if (CoverSelectionStore.HasRecord(root.FullName, package))
                    return CoverSelectionStore.Load(packages.FullName, package);
                return LoadAutomatic(root.FullName, package);
            }
            if (!SafePath(folder) || !File.Exists(approval)) return null;
            using var approvalFile = Open(approval, 4096, out var approvalStamp);
            var data = ReadBytes(approvalFile);
            var review = JsonSerializer.Deserialize<Approval>(data, Strict);
            if (review is not { ApprovedForPublicDisplay: true } || review.PackageId != package.PackageId
                || review.Version != package.Version || review.Identity != id) return null;
            using var imageFile = Open(image, 8 * 1024 * 1024, out var imageStamp);
            var bytes = ReadBytes(imageFile);
            if (Convert.ToHexStringLower(SHA256.HashData(bytes)) != review.ImageSha256) return null;

            // 像素解码、缩放、重编码、取色仅在后台加载库时执行。撤销或换图后旧投影立即失效；
            // 重新授权与新图须经下一次加载验摘要，不能原地换图继续沿用旧许可。
            var derived = PublicCoverImage.Create(bytes);
            return new PublicCover(package.PackageId, package.Version, id, derived.Jpeg, derived.Url, derived.Palette,
                () => IsCurrent(approval, data, approvalStamp, image, imageStamp));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException or FormatException
            or ArgumentException or NullReferenceException or NotSupportedException or InvalidOperationException or ExternalException
            or System.Security.SecurityException or OverflowException or InvalidDataException)
        {
            // 可选的外部资料不应使已安装剧本无法开局。
            return null;
        }
    }

    private static PublicCover? LoadAutomatic(string root, ScriptPackage package)
    {
        foreach (var candidate in ReviewedArtwork.Eligible(package))
        {
            // 开本资料海报只作封面候选，须经 LibraryCoverPicker 预览票据确认后才可公开，不得自动公开。
            if (candidate.Kind == TabletAssetKind.CoverCandidate) continue;
            try
            {
                var path = ReviewedArtwork.Resolve(root, package, candidate);
                if (!Path.IsPathFullyQualified(path) || path.StartsWith(@"\\", StringComparison.Ordinal)
                    || Path.GetFullPath(path) != path || path.AsSpan(2).Contains(':')
                    || new DriveInfo(Path.GetPathRoot(path)!).DriveType != DriveType.Fixed)
                    continue;
                using var file = Open(path, 8 * 1024 * 1024, out var sourceStamp);
                var raw = ReadBytes(file);
                if (ReviewedArtwork.Digest(raw) != candidate.ContentHash) continue;
                var png = PublicCoverImage.Normalize(raw, Path.GetExtension(path).ToLowerInvariant());
                var derived = PublicCoverImage.Create(png);
                bool Current()
                {
                    try
                    {
                        if (CoverSelectionStore.External(root, package) || CoverSelectionStore.HasRecord(root, package))
                            return false;
                        using var now = Open(path, 8 * 1024 * 1024, out var currentStamp);
                        return currentStamp == sourceStamp;
                    }
                    catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.Security.SecurityException)
                    {
                        return false;
                    }
                }
                return new PublicCover(package.PackageId, package.Version, package.Identity, derived.Jpeg, derived.Url, derived.Palette, Current);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidDataException
                or FormatException or ArgumentException or NotSupportedException or InvalidOperationException
                or ExternalException or System.Security.SecurityException or OverflowException)
            {
                continue;
            }
        }
        return null;
    }

    private static bool IsCurrent(string approval, byte[] data, Stamp approvalStamp, string image, Stamp imageStamp)
    {
        try
        {
            using var file = Open(approval, 4096, out var current);
            if (current != approvalStamp || !ReadBytes(file).AsSpan().SequenceEqual(data)) return false;
            using var png = Open(image, 8 * 1024 * 1024, out var stamp);
            return stamp == imageStamp;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.Security.SecurityException)
        {
            return false;
        }
    }

    internal static bool SafePath(string path)
    {
        // 自上而下检查，避免为检查下层节点而先穿过 junction。
        if (Path.GetDirectoryName(path) is { } parent && !SafePath(parent)) return false;
        return (File.GetAttributes(path) & FileAttributes.ReparsePoint) == 0;
    }

    internal static byte[] ReadBytes(FileStream file)
    {
        var bytes = new byte[checked((int)file.Length)];
        file.ReadExactly(bytes);
        return bytes;
    }

    internal readonly record struct Stamp(uint Volume, uint IndexHigh, uint IndexLow, uint Size,
        uint WrittenHigh, uint WrittenLow);

    // 与 Win32 BY_HANDLE_FILE_INFORMATION 同布局；拒绝硬链接和打开前后换目标。
    [StructLayout(LayoutKind.Sequential)]
    private struct FileInfoByHandle
    {
        public uint Attributes, CreatedLow, CreatedHigh, AccessLow, AccessHigh, WrittenLow, WrittenHigh,
            Volume, SizeHigh, Size, Links, IndexHigh, IndexLow;
    }

    [DllImport("kernel32.dll")]
    private static extern bool GetFileInformationByHandle(SafeFileHandle file, out FileInfoByHandle info);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern uint GetFinalPathNameByHandle(SafeFileHandle file, [Out] char[] path, uint length, uint flags);

    internal static FileStream Open(string path, int maxBytes, out Stamp stamp)
    {
        if (!SafePath(path)) throw new IOException();
        var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        try
        {
            var handle = stream.SafeFileHandle;
            var full = new char[path.Length + 5];
            var count = GetFinalPathNameByHandle(handle, full, (uint)full.Length, 0);
            if (count != full.Length - 1 || !new string(full, 0, (int)count).Equals(@"\\?\" + path, StringComparison.OrdinalIgnoreCase)
                || !GetFileInformationByHandle(handle, out var info) || info.Links != 1
                || info.SizeHigh != 0 || info.Size == 0 || info.Size > maxBytes
                || (info.Attributes & (uint)FileAttributes.ReparsePoint) != 0)
                throw new IOException();
            stamp = new Stamp(info.Volume, info.IndexHigh, info.IndexLow, info.Size, info.WrittenHigh, info.WrittenLow);
            return stream;
        }
        catch
        {
            stream.Dispose();
            throw;
        }
    }
}
