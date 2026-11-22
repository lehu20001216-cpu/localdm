using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.Infrastructure.Import;

/// <summary>
/// 平板线索卡准备：把一处导入分组里的图片整理成可点名的冻结资产。
///
/// 两条准备路径，都用通用参数，不为任何一本剧本写专属尺寸或别名：
/// 1. 单卡文件：一张正面配一张卡背，按文件名里的编号与正背面标记提出候选；
/// 2. 整版：按 <see cref="GridLayout"/> 行列切出单张，正背面靠槽位映射配对。
///
/// 每个派生资产都记原文件 hash、页号、网格与槽位，任何一张都能回溯到原图上是哪一格。
/// 配不准、切不完整、名称还缺的组一律保持未准备好，不用整页代替单张。
/// </summary>
public static partial class TabletAssetBuilder
{
    /// <summary>
    /// 单卡配对候选：按文件名里的编号把「正面」与「卡背」配起来。
    /// 同一个编号出现两张正面、或只有卡背没有正面时，候选上会记下冲突，由调用方把整组标成未准备好。
    /// </summary>
    /// <param name="textLength">
    /// 「正 / 反」成对时哪面是卡面不写死：按整组识别出的字数猜，字多的那面是卡面（内容），另一面是列表面。
    /// 不给时默认「正」是卡面。向导里可以按组翻转，翻转结果存进版式文件。
    /// </param>
    public static IReadOnlyList<SingleCardCandidate> PairSingleCards(
        IReadOnlyList<string> filePaths,
        Func<string, int>? textLength = null)
    {
        ArgumentNullException.ThrowIfNull(filePaths);

        var byStem = new Dictionary<string, List<(string Path, CardSide Side)>>(StringComparer.Ordinal);
        foreach (var path in filePaths)
        {
            var (stem, side) = ParseCardFile(path);
            if (!byStem.TryGetValue(stem, out var entry))
            {
                entry = [];
                byStem[stem] = entry;
            }

            entry.Add((path, side));
        }

        // 正 / 反 成对的组：整组一起猜一次哪面是卡面，不逐张猜（逐张猜会让同组卡方向不一）。
        var reverseIsFace = textLength is not null && ReverseSideHasMoreText(byStem.Values, textLength);

        var stems = byStem.Keys.OrderBy(NaturalKey, StringComparer.Ordinal).ToArray();
        var orders = SourceOrders(stems);
        var candidates = new List<SingleCardCandidate>(stems.Length);
        foreach (var stem in stems)
        {
            var entry = byStem[stem];
            var reverseIsBack = !(reverseIsFace && entry.Any(f => f.Side == CardSide.Front) && entry.Any(f => f.Side == CardSide.Reverse));
            var fronts = entry.Where(f => IsFaceSide(f.Side, reverseIsBack)).Select(f => f.Path).Order(StringComparer.Ordinal).ToArray();
            var backs = entry.Where(f => !IsFaceSide(f.Side, reverseIsBack)).Select(f => f.Path).Order(StringComparer.Ordinal).ToArray();

            var conflicts = new List<TabletNotReadyReason>();
            if (fronts.Length == 0)
            {
                // 只有卡背
                conflicts.Add(TabletNotReadyReason.MissingFront);
            }
            else if (fronts.Length > 1 || backs.Length > 1)
            {
                // 同一个名字对上多张：正背面配不唯一
                conflicts.Add(TabletNotReadyReason.PairingConflict);
            }

            candidates.Add(new SingleCardCandidate
            {
                SourceOrder = orders[stem],
                Stem = stem,
                FrontPath = fronts.FirstOrDefault(),
                BackPath = backs.FirstOrDefault(),
                Conflicts = conflicts,
            });
        }

        return candidates;
    }

    private static bool IsFaceSide(CardSide side, bool reverseIsBack) => side switch
    {
        CardSide.Back => false,
        CardSide.Reverse => !reverseIsBack,
        CardSide.Front => reverseIsBack,
        _ => true,
    };

    private static bool ReverseSideHasMoreText(
        IEnumerable<List<(string Path, CardSide Side)>> stems,
        Func<string, int> textLength)
    {
        int front = 0, reverse = 0;
        foreach (var entry in stems.Where(e => e.Any(f => f.Side == CardSide.Front) && e.Any(f => f.Side == CardSide.Reverse)))
        {
            front += entry.Where(f => f.Side == CardSide.Front).Sum(f => textLength(f.Path));
            reverse += entry.Where(f => f.Side == CardSide.Reverse).Sum(f => textLength(f.Path));
        }

        return reverse > front;
    }

    /// <summary>
    /// 来源序号：每个名字里的编号互不相同时就用编号（纯数字文件名的卡号、卡片 ID 与以前一样）；
    /// 编号撞了（「调查1」「随身物品1」）或有名字没编号，就按自然排序给 1..N。
    /// </summary>
    private static Dictionary<string, int> SourceOrders(IReadOnlyList<string> sortedStems)
    {
        var numbers = sortedStems.Select(stem => NumberRegex().Match(stem)).ToArray();
        var useNumbers = numbers.All(m => m.Success && int.TryParse(m.Value, out _))
            && numbers.Select(m => int.Parse(m.Value)).Distinct().Count() == numbers.Length;
        var orders = new Dictionary<string, int>(StringComparer.Ordinal);
        for (var i = 0; i < sortedStems.Count; i++)
        {
            orders[sortedStems[i]] = useNumbers ? int.Parse(numbers[i].Value) : i + 1;
        }

        return orders;
    }

    /// <summary>自然排序键：数字补零，「调查2」排在「调查10」前面。</summary>
    internal static string NaturalKey(string stem) => NumberRegex().Replace(stem, m => m.Value.PadLeft(10, '0'));

    /// <summary>
    /// 把整版切出来的每一格落盘成资产，返回资产清单。
    /// <paramref name="assetRoot"/> 是本次包的资产目录；<paramref name="sourceFileId"/> 是来源文件 ID。
    /// </summary>
    public static IReadOnlyList<TabletAsset> MaterializeGrid(
        string assetRoot,
        string sourceFileId,
        string imagePath,
        GridLayout layout,
        int hashesStartingFrom = 1)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(assetRoot);
        ArgumentException.ThrowIfNullOrWhiteSpace(sourceFileId);
        ArgumentException.ThrowIfNullOrWhiteSpace(imagePath);
        ArgumentNullException.ThrowIfNull(layout);

        var sourceHash = ComputeFileHash(imagePath);
        var cuts = GridCardCropper.Crop(imagePath, layout);
        var assets = new List<TabletAsset>(cuts.Count);
        var relativePaths = cuts
            .Select(cut => GridRelativePath(sourceFileId, cut.Slot))
            .ToArray();
        EnsureUniqueRelativePaths(relativePaths);
        Directory.CreateDirectory(assetRoot);

        for (var i = 0; i < cuts.Count; i++)
        {
            var cut = cuts[i];
            var assetId = $"asset-{hashesStartingFrom}-card-r{cut.Slot.Row}c{cut.Slot.Column}";
            hashesStartingFrom++;
            // 派生文件用稳定编号命名，不改名、不覆盖原始资料。
            var relativePath = relativePaths[i];
            var file = Path.Combine(assetRoot, relativePath.Replace('/', Path.DirectorySeparatorChar));
            Directory.CreateDirectory(Path.GetDirectoryName(file)!);
            File.WriteAllBytes(file, cut.Png);

            assets.Add(new TabletAsset
            {
                AssetId = assetId,
                RelativePath = relativePath,
                ContentHash = PngCodec.Sha256(cut.Png),
                Kind = TabletAssetKind.CardFront,
                SourceFileId = sourceFileId,
                SourceContentHash = sourceHash,
                SourcePageNumber = 1,
                GridRows = layout.Rows,
                GridColumns = layout.Columns,
                GridMirrorHorizontally = layout.MirrorHorizontally,
                GridRegion = layout.Region,
                CropRegion = cut.Region,
                Slot = cut.Slot,
                PixelWidth = cut.Region.Width,
                PixelHeight = cut.Region.Height,
            });
        }

        return assets;
    }

    /// <summary>
    /// 把一张单卡文件落盘成资产（复制字节，不重新编码：不损失原图质量）。
    /// </summary>
    public static TabletAsset MaterializeSingle(
        string assetRoot,
        string assetId,
        string sourceFileId,
        string imagePath,
        TabletAssetKind kind)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(assetRoot);
        ArgumentException.ThrowIfNullOrWhiteSpace(imagePath);

        var bytes = File.ReadAllBytes(imagePath);
        var (pixelWidth, pixelHeight) = ReadImageDimensions(bytes, imagePath);
        var extension = Path.GetExtension(imagePath).TrimStart('.').ToLowerInvariant();
        var relativePath = SingleAssetRelativePath(assetId, extension);
        var file = Path.Combine(assetRoot, relativePath.Replace('/', Path.DirectorySeparatorChar));
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        File.WriteAllBytes(file, bytes);

        return new TabletAsset
        {
            AssetId = assetId,
            RelativePath = relativePath,
            ContentHash = PngCodec.Sha256(bytes),
            Kind = kind,
            SourceFileId = sourceFileId,
            SourceContentHash = PngCodec.Sha256(bytes),
            SourcePageNumber = 1,
            PixelWidth = pixelWidth,
            PixelHeight = pixelHeight,
        };
    }

    /// <summary>读图片像素宽高：优先直接读 PNG IHDR 头，其他格式（JPG/WEBP 等）回退 WIC 解码。</summary>
    internal static (int? Width, int? Height) ReadImageDimensions(byte[] bytes, string? fallbackPath = null)
    {
        if (bytes.Length >= 24
            && bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4E && bytes[3] == 0x47
            && bytes[12] == (byte)'I' && bytes[13] == (byte)'H' && bytes[14] == (byte)'D' && bytes[15] == (byte)'R')
        {
            var width = (bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19];
            var height = (bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23];
            if (width > 0 && height > 0)
            {
                return (width, height);
            }
        }

        try
        {
            using var stream = new MemoryStream(bytes, writable: false);
            var img = RasterImage.Load(stream);
            return img.Width > 0 && img.Height > 0 ? (img.Width, img.Height) : (null, null);
        }
        catch
        {
            if (fallbackPath is not null && File.Exists(fallbackPath))
            {
                try
                {
                    var img = RasterImage.Load(fallbackPath);
                    return img.Width > 0 && img.Height > 0 ? (img.Width, img.Height) : (null, null);
                }
                catch
                {
                }
            }

            return (null, null);
        }
    }

    /// <summary>文件内容 hash（SHA-256 小写十六进制），与来源文件同一算法。</summary>
    public static string ComputeFileHash(string path)
    {
        using var stream = File.OpenRead(path);
        return Convert.ToHexStringLower(SHA256.HashData(stream));
    }

    /// <summary>
    /// 从文件名里读「名字主干 + 哪一面」。主干是去掉末尾正反标记后的文件名，正背面靠它配对，
    /// 所以「调查1」「随身物品1」不会撞，没编号的「人物卡正 / 人物卡反」也能配上。
    /// 只认「背 / 正 / 反 / back / front / b」这类通用字面，不认任何剧本专属别名。
    /// </summary>
    internal static (string Stem, CardSide Side) ParseCardFile(string path)
    {
        var name = Path.GetFileNameWithoutExtension(path).Trim();
        var marker = SideMarkerRegex().Match(name);
        if (marker.Success && marker.Index > 0)
        {
            var word = marker.Groups["word"].Value.ToLowerInvariant();
            var side = word switch
            {
                "正" or "正面" or "卡面" or "front" => CardSide.Front,
                "反" or "反面" => CardSide.Reverse,
                _ => CardSide.Back,
            };
            return (name[..marker.Index].TrimEnd(' ', '_', '-'), side);
        }

        // 「背」不在末尾（如「背3」）也算卡背：沿用以前的认法。
        return name.Contains('背', StringComparison.Ordinal)
            ? (name.Replace("背面", string.Empty, StringComparison.Ordinal).Replace("背", string.Empty, StringComparison.Ordinal), CardSide.Back)
            : (name, CardSide.Plain);
    }

    internal static string SingleAssetRelativePath(string assetId, string extension) =>
        $"cards/{StableStem(assetId)}.{extension}";

    private static string GridRelativePath(string sourceFileId, GridSlot slot) =>
        $"cards/{StableStem(sourceFileId)}-r{slot.Row}c{slot.Column}.png";

    private static string StableStem(string semanticId) => Convert.ToHexStringLower(
        SHA256.HashData(Encoding.UTF8.GetBytes(semanticId)));

    private static void EnsureUniqueRelativePaths(IReadOnlyList<string> paths)
    {
        var unique = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var path in paths)
        {
            if (!unique.Add(path.Replace('\\', '/')))
            {
                throw new InvalidOperationException("多个网格槽位对应同一个资产文件路径。");
            }
        }
    }

    /// <summary>文件名末尾的正反标记：卡背 / 卡面 / 背面 / 背 / 正面 / 正 / 反面 / 反 / back / front / 分隔符后的 b，大小写不限。</summary>
    [GeneratedRegex(@"(?:[\s_\-]*(?<word>卡背面|卡背|背面|背|卡面|正面|正|反面|反|back|front)|[\s_\-]+(?<word>b))$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex SideMarkerRegex();

    [GeneratedRegex(@"\d+")]
    private static partial Regex NumberRegex();
}

/// <summary>文件名标出的是哪一面。</summary>
public enum CardSide
{
    /// <summary>没有标记：卡面。</summary>
    Plain,

    /// <summary>背 / back / b：卡背。</summary>
    Back,

    /// <summary>正 / front。</summary>
    Front,

    /// <summary>反：和「正」成对时哪面是卡面要猜、要人确认；单独配无标记文件时当卡背。</summary>
    Reverse,
}

/// <summary>单卡配对的一个候选：一个名字主干 + 它的正背面文件与冲突。</summary>
public sealed record SingleCardCandidate
{
    /// <summary>来源序号：名字里的编号互不相同时就是编号，否则按自然排序的位次。</summary>
    public required int SourceOrder { get; init; }

    /// <summary>去掉正反标记后的文件名，同组里唯一。</summary>
    public string Stem { get; init; } = string.Empty;

    public string? FrontPath { get; init; }

    public string? BackPath { get; init; }

    /// <summary>冲突原因；为空表示这一对是明确的。</summary>
    public required IReadOnlyList<TabletNotReadyReason> Conflicts { get; init; }

    public bool IsConsistent => Conflicts.Count == 0;
}
