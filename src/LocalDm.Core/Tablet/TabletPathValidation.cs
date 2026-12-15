namespace LocalDm.Core.Tablet;

/// <summary>
/// 剧本包标识、资产根指纹与相对路径的统一校验与目录边界检查。
/// 在任何文件读写、复制或删除之前 fail-closed 拦截目录穿越与绝对路径。
/// </summary>
public static class TabletPathValidation
{
    private static readonly char[] PathSeparators = ['/', '\\'];

    /// <summary>
    /// 校验 <c>PackageId</c> 为单个安全文件名片段：禁止空值、路径分隔符、<c>.</c>/<c>..</c>、驱动器前缀与非法文件名字符。
    /// </summary>
    public static string ValidatePackageId(string? packageId, string paramName = "packageId")
    {
        if (string.IsNullOrWhiteSpace(packageId))
        {
            throw new ArgumentException("剧本包标识不能为空。", paramName);
        }

        if (packageId is "." or ".."
            || packageId.IndexOfAny(PathSeparators) >= 0
            || packageId.Contains(':', StringComparison.Ordinal)
            || packageId.Contains("..", StringComparison.Ordinal)
            || Path.IsPathRooted(packageId)
            || packageId.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
        {
            throw new ArgumentException("剧本包标识包含非法路径字符。", paramName);
        }

        return packageId;
    }

    /// <summary>
    /// 校验资产根指纹为 64 位小写十六进制 SHA-256。
    /// </summary>
    public static string ValidateAssetRootFingerprint(string? fingerprint, string paramName = "assetRootFingerprint")
    {
        if (string.IsNullOrEmpty(fingerprint)
            || fingerprint.Length != 64
            || !IsLowerHex(fingerprint))
        {
            throw new ArgumentException("平板资产根指纹必须是 64 位小写 SHA-256。", paramName);
        }

        return fingerprint;
    }

    /// <summary>
    /// 将相对路径规范化并解析到 <paramref name="baseDirectory"/> 内部，验证规范路径严格位于基准目录之下。
    /// 拒绝绝对路径、Windows 盘符前缀、任意 <c>..</c> 跳出与同前缀兄弟目录绕过。
    /// </summary>
    public static string ResolveContainedPath(string baseDirectory, string? relativePath, string paramName = "relativePath")
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(baseDirectory);
        if (string.IsNullOrWhiteSpace(relativePath))
        {
            throw new ArgumentException("相对路径不能为空。", paramName);
        }

        if (IsRootedOrDriveQualified(relativePath))
        {
            throw new ArgumentException("相对路径不能是绝对路径或带盘符路径。", paramName);
        }

        var normalized = relativePath
            .Replace('/', Path.DirectorySeparatorChar)
            .Replace('\\', Path.DirectorySeparatorChar);
        var fullBase = Path.GetFullPath(baseDirectory)
            .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        var basePrefix = fullBase + Path.DirectorySeparatorChar;
        var fullPath = Path.GetFullPath(Path.Combine(fullBase, normalized));

        var comparison = OperatingSystem.IsWindows()
            ? StringComparison.OrdinalIgnoreCase
            : StringComparison.Ordinal;
        if (!fullPath.StartsWith(basePrefix, comparison))
        {
            throw new ArgumentException("解析后的路径超出了允许的基准目录。", paramName);
        }

        return fullPath;
    }

    /// <summary>
    /// 在 <paramref name="assetsDir"/> 内安全解析剧本包的旁路平板清单路径。
    /// </summary>
    public static string ResolveSidecarPath(string assetsDir, string? packageId, bool isPrivate = false, string paramName = "packageId")
    {
        var safeId = ValidatePackageId(packageId, paramName);
        var suffix = isPrivate ? ".tablet.private.json" : ".tablet.json";
        return ResolveContainedPath(assetsDir, safeId + suffix, paramName);
    }

    /// <summary>
    /// 在 <paramref name="assetsDir"/> 内安全解析由 64 位小写十六进制指纹命名的资产根目录。
    /// </summary>
    public static string ResolveAssetRoot(string assetsDir, string? assetRootFingerprint, string paramName = "assetRootFingerprint")
    {
        var safeFingerprint = ValidateAssetRootFingerprint(assetRootFingerprint, paramName);
        return ResolveContainedPath(assetsDir, safeFingerprint, paramName);
    }

    private static bool IsLowerHex(string value)
    {
        foreach (var c in value)
        {
            if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f')))
            {
                return false;
            }
        }

        return true;
    }

    private static bool IsRootedOrDriveQualified(string path)
    {
        if (Path.IsPathRooted(path))
        {
            return true;
        }

        if (path[0] is '/' or '\\')
        {
            return true;
        }

        // Cross-platform guard for Windows drive-qualified paths (e.g. "C:\foo" or "C:foo") when running on Linux.
        return path.Length >= 2 && char.IsAsciiLetter(path[0]) && path[1] == ':';
    }
}
