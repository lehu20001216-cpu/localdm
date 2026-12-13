using System;
using System.IO;

namespace LocalDm.App.PcUi;

/// <summary>
/// 电脑界面的页面与打包资源，由 WebResourceRequested 统一提供。
///
/// 不能用 SetVirtualHostNameToFolderMapping：映射会独占整个域名，文件夹里没有的路径直接报
/// ERR_FILE_NOT_FOUND，同源的座位头像和录音就永远到不了处理代码。
/// </summary>
public static class PcStaticAsset
{
    public sealed record Asset(string FilePath, string ContentType);

    /// <summary>只认 /index.html 与 /assets/ 下实际存在的文件；其它一律返回 null。</summary>
    public static Asset? Resolve(string root, string absolutePath)
    {
        if (absolutePath != "/index.html" && !absolutePath.StartsWith("/assets/", StringComparison.Ordinal)) return null;
        var contentType = Path.GetExtension(absolutePath).ToLowerInvariant() switch
        {
            ".html" => "text/html; charset=utf-8",
            ".js" => "text/javascript; charset=utf-8",
            ".css" => "text/css; charset=utf-8",
            ".json" => "application/json; charset=utf-8",
            ".woff2" => "font/woff2",
            ".woff" => "font/woff",
            ".ttf" => "font/ttf",
            ".ico" => "image/x-icon",
            ".png" => "image/png",
            ".jpg" or ".jpeg" => "image/jpeg",
            ".webp" => "image/webp",
            ".svg" => "image/svg+xml",
            ".wav" => "audio/wav",
            ".mp3" => "audio/mpeg",
            _ => null,
        };
        if (contentType is null) return null;

        var allowed = absolutePath == "/index.html" ? Path.GetFullPath(root) : Path.GetFullPath(Path.Combine(root, "assets"));
        var full = Path.GetFullPath(Path.Combine(root, Uri.UnescapeDataString(absolutePath).TrimStart('/')));
        return full.StartsWith(Path.TrimEndingDirectorySeparator(allowed) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)
            && File.Exists(full)
            ? new Asset(full, contentType)
            : null;
    }
}
