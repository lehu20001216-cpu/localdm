using System.IO;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;

// 真实剧本包模式：给了包路径就服务那一本，没给就走合成探针。
// 给了路径却找不到文件必须报错退出：悄悄退回合成模式会让页面显示假卡，
// 看起来「能打开」，其实服务的是另一本剧本。
var packagePath = Environment.GetEnvironmentVariable("LOCALDM_TABLET_PACKAGE");
ITabletContent content;
if (!string.IsNullOrWhiteSpace(packagePath))
{
    if (!File.Exists(packagePath))
    {
        throw new FileNotFoundException($"找不到剧本包：{packagePath}", packagePath);
    }

    var package = System.Text.Json.JsonSerializer.Deserialize<LocalDm.Core.Domain.ScriptPackage>(
        File.ReadAllText(packagePath))
        ?? throw new InvalidOperationException("剧本包读不出来。");
    // 软件导入的包把清单放在 assets/<包标识>.tablet.json（规则同 Infrastructure 的 TabletMaterials；
    // 那边是 Windows 目标框架，这里引用不了，只读不生成）。
    var assetsDir = Path.GetFullPath(Path.Combine(Path.GetDirectoryName(Path.GetFullPath(packagePath))!, "..", "assets"));
    var sidecar = TabletPathValidation.ResolveSidecarPath(assetsDir, package.PackageId);
    var manifest = package.Tablet
        ?? (File.Exists(sidecar) ? System.Text.Json.JsonSerializer.Deserialize<TabletManifest>(File.ReadAllText(sidecar)) : null)
        ?? throw new InvalidOperationException("这个剧本包没有平板清单：先在软件里打开一次这本剧本，让它准备好。");
    if (manifest.ManifestVersion != TabletManifest.CurrentManifestVersion)
    {
        throw new InvalidOperationException("平板清单是旧版本：先在软件里打开一次这本剧本，让它重新准备。");
    }

    content = new PackageTabletContent(package with { Tablet = manifest }, TabletAssetRoot.Resolve(packagePath, manifest), packagePath: packagePath);
}
else
{
    content = new SpikeTabletContent(BuildSpikeData());
}

// 独立探针无桌面局对话：包模式用空来源，合成模式使用合成对话。
IPublicFeedSource source = content is SpikeTabletContent ? new SpikePublicFeedSource() : new EmptyPublicFeedSource();
var app = TabletWebHost.Create(
    content,
    source,
    args,
    Directory.GetCurrentDirectory(),
    content is SpikeTabletContent ? new SpikeTabletSpeech() : null,
    ui: content is SpikeTabletContent ? new SpikeTabletUiSource(source) : (ITabletUiSource?)null);
app.Run();
// 合成材料：6 个角色、6 张卡（含两张同名卡，用来验证同名不串图）。
static TabletSpikeData BuildSpikeData()
{
    var assetRoot = Path.Combine(Path.GetTempPath(), "localdm-tablet-blazor-" + Guid.NewGuid().ToString("N"));
    Directory.CreateDirectory(assetRoot);
    var roles = Enumerable.Range(1, 6)
        .Select(i => new TabletRole($"role-{i}", $"合成角色 {i}"))
        .ToArray();
    var cards = new[]
    {
        new TabletSpikeCard("card-1", "书房", "地点", 1),
        new TabletSpikeCard("card-2", "书房", "地点", 2),
        new TabletSpikeCard("card-3", "走廊", "地点", 3),
        new TabletSpikeCard("card-4", "信箱", "地点", 4),
        new TabletSpikeCard("card-5", "旧照片", "回忆", 5),
        new TabletSpikeCard("card-6", "钥匙", "回忆", 6),
    };
    foreach (var card in cards)
    {
        // 同名卡必须内容不同：用 cardId 而不是显示名做内容种子。
        SyntheticAssets.WriteCard(Path.Combine(assetRoot, card.CardId + ".png"), card.CardId);
    }

    // 角色本主阅读方式是文字排版；这里仍给每角色生成一页原稿图，
    // 用来验证「查看原稿」入口与角色页隔离。真实产品里原稿页来自导入资产。
    foreach (var role in roles)
    {
        for (var page = 1; page <= 3; page++)
        {
            SyntheticAssets.WritePage(Path.Combine(assetRoot, $"{role.RoleId}-source-{page}.png"), $"{role.RoleId}-source-{page}");
        }
    }

    const int handbookPages = 2;
    for (var page = 1; page <= handbookPages; page++)
    {
        SyntheticAssets.WritePage(Path.Combine(assetRoot, $"handbook-{page}.png"), $"handbook-{page}");
    }

    var book = SyntheticRoleBook.Create();
    var roleBooks = roles.ToDictionary(r => r.RoleId, r => book with
    {
        RoleId = r.RoleId,
        Chapters = book.Chapters.Select((chapter, index) => chapter with
        {
            Blocks = chapter.Blocks.Select(block => block with { SourcePageNumber = index + 1 }).ToArray(),
        }).ToArray(),
        SourcePageAssetIds = Enumerable.Range(1, 3).Select(page => $"{r.RoleId}-source-{page}").ToArray(),
        Confidence = book.Confidence with { HasSourcePages = true },
    }, StringComparer.Ordinal);

    return new TabletSpikeData
    {
        Roles = roles,
        Cards = cards,
        AssetRoot = assetRoot,
        StoryTitle = SyntheticRoleBook.Title,
        RoleBooks = roleBooks,
        HandbookPageCount = handbookPages,
    };
}

/// <summary>阅读进度请求体。偏移量 0 是有效值（第一页开头）。</summary>
public sealed record ReadingProgressRequest(
    long CharacterOffset,
    int FontSize,
    string LineSpacing,
    bool FocusMode)
{
    public TabletTaskIdentity? Identity { get; init; }
    public bool? PreferText { get; init; }
    public int? SourcePageNumber { get; init; }
    public int? Columns { get; init; }
}

/// <summary>合成图片写入：探针自己造内容，不读任何真实材料。</summary>
/// <remarks>
/// 必须是浏览器能真正解码的 PNG：只写 9 字节的假签名会让 <c>&lt;img&gt;</c> 显示裂图，
/// 而「响应 200 + Content-Type image/png」照样成立，所以测试必须解码校验。
/// 每张图带编号条带与文字大小的标记，肉眼和程序都能区分不同卡片与页码。
/// </remarks>
internal static class SyntheticAssets
{
    public static void WriteCard(string path, string label) => Write(path, label, 300, 200, bands: 4);

    public static void WritePage(string path, string label) => Write(path, label, 400, 600, bands: 8);

    private static void Write(string path, string label, int width, int height, int bands)
    {
        var seed = StableHash(label);
        var pixels = new byte[width * height * 3];
        var bandHeight = height / bands;
        for (var y = 0; y < height; y++)
        {
            // 每带一个由种子推导的底色：不同卡片颜色不同，同卡不同页也不同。
            var band = Math.Min(bands - 1, y / Math.Max(1, bandHeight));
            var r = (byte)(((seed >> (band * 3)) & 0x3F) * 3 + 40);
            var g = (byte)(((seed >> (band * 3 + 1)) & 0x3F) * 2 + 30);
            var b = (byte)(((seed >> (band * 3 + 2)) & 0x3F) * 4 + 20);
            for (var x = 0; x < width; x++)
            {
                var index = (y * width + x) * 3;
                pixels[index] = r;
                pixels[index + 1] = g;
                pixels[index + 2] = b;
                // 左上角一块固定黑条：断言图片内容时用来定位。
                if (x < 12 && y < 12)
                {
                    pixels[index] = 0;
                    pixels[index + 1] = 0;
                    pixels[index + 2] = 0;
                }
            }
        }

        File.WriteAllBytes(path, LocalDm.Core.RgbPngEncoder.Encode(pixels, width, height));
    }

    /// <summary>跨进程稳定的哈希：string.GetHashCode 每次进程都不同，会让两张卡恰好同色。</summary>
    private static int StableHash(string text)
    {
        unchecked
        {
            var hash = 17;
            foreach (var c in text)
            {
                hash = (hash * 31) + c;
            }

            return hash;
        }
    }
}
