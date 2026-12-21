using System.Security.Cryptography;
using System.Text;

namespace LocalDm.Core.Tablet;

/// <summary>
/// 平板离线清单的一项：一条可下载路径，加上决定「这份文件在平板本地还算不算最新」的内容哈希。
///
/// 只认原件内容与输出规格，不认电脑地址、对局号、代次 —— 同一份内容在电脑重启、
/// 换一局、换地址之后必须给出同一个版本，平板才不会把已经下好的东西再下一次。
/// </summary>
public sealed record TabletReaderManifestItem
{
    /// <summary>平板直接请求的路径，与现有图片接口一致。</summary>
    public required string Path { get; init; }

    /// <summary>剧本包声明、并在读取时逐次校验的原件哈希。</summary>
    public required string ContentHash { get; init; }

    /// <summary>原件的实际字节数；文件不在或读不到时为 null。缩放规格由调用方决定是否公开。</summary>
    public long? OriginalSize { get; init; }

    /// <summary>书页正文外接框（占整页比例）；可选，缺省或不适用时为 null。</summary>
    public PageContentBox? ContentBox { get; init; }
}

/// <summary>清单版本号的唯一算法：原件哈希 + 输出规格。改规格就换版本，改内容也换版本。</summary>
public static class TabletReaderManifestVersions
{
    /// <summary>规格前缀；将来换编码方式时改它，老版本文件自然失效。</summary>
    public const string Scheme = "reader-v1";

    public static string Resolve(
        string contentHash,
        bool scaled,
        int maxLongEdge = TabletImageDefaults.MaxLongEdge,
        int quality = TabletImageDefaults.JpegQuality)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(contentHash);
        var spec = scaled ? $"jpeg:{maxLongEdge}:{quality}" : "raw";
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes($"{Scheme}|{contentHash.ToLowerInvariant()}|{spec}"));
        return Convert.ToHexStringLower(hash.AsSpan(0, 16));
    }
}
