using System.Buffers.Binary;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Media.Imaging;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using Windows.Data.Pdf;
using Windows.Storage.Streams;
using Windows.UI;

namespace LocalDm.Infrastructure.Import;

/// <summary>
/// Copies or renders a role's original pages into the frozen tablet asset directory.
/// </summary>
public static class RoleSourceAssetBuilder
{
    private const string RenderingRecipe = "role-source-assets-v1|images=original-bytes|pdf=Windows.Data.Pdf-192dpi-PNG";

    /// <summary>
    /// Materializes the pages referenced by role indexes. Image bytes are preserved;
    /// PDF pages are rendered individually to PNG. Sources are read and verified once per file.
    /// </summary>
    public static IReadOnlyList<TabletAsset> Materialize(ScriptPackage package, string assetRoot)
    {
        ArgumentNullException.ThrowIfNull(package);
        ArgumentException.ThrowIfNullOrWhiteSpace(assetRoot);

        var pages = GetRolePages(package)
            .SelectMany(role => role.Pages)
            .DistinctBy(page => (page.File.FileId, page.PageNumber))
            .ToArray();
        return Materialize(pages, assetRoot, TabletAssetKind.RolePage, "role-page");
    }

    /// <summary>
    /// 完整组织者手册原稿页，按包内文件顺序、文件内页序返回。
    /// 排除角色本页与线索卡页，不按可见性筛选、不看审核指纹。
    /// </summary>
    public static IReadOnlyList<TabletAsset> MaterializeHandbook(ScriptPackage package, string assetRoot)
    {
        ArgumentNullException.ThrowIfNull(package);
        ArgumentException.ThrowIfNullOrWhiteSpace(assetRoot);
        return Materialize(AllHandbookPages(package), assetRoot, TabletAssetKind.HandbookPage, "handbook-page");
    }

    /// <summary>
    /// 真相/复盘页（<see cref="SegmentVisibility.Truth"/>），按包内文件顺序、文件内页序返回。
    /// 对所有平板、所有玩家随时开放。
    /// </summary>
    public static IReadOnlyList<TabletAsset> MaterializeTruth(ScriptPackage package, string assetRoot)
    {
        ArgumentNullException.ThrowIfNull(package);
        ArgumentException.ThrowIfNullOrWhiteSpace(assetRoot);
        return Materialize(HandbookPages(package, SegmentVisibility.Truth), assetRoot, TabletAssetKind.TruthPage, "truth-page");
    }

    private static IReadOnlyList<TabletAsset> Materialize(
        IReadOnlyList<RoleSourcePage> pages,
        string assetRoot,
        TabletAssetKind kind,
        string idPrefix)
    {
        if (pages.Count == 0)
        {
            return [];
        }

        if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 17763))
        {
            throw new PlatformNotSupportedException("原稿页需要 Windows 10 1809 或更新版本。");
        }

        var fullAssetRoot = Path.GetFullPath(assetRoot);
#pragma warning disable VSTHRD002 // Task.Run 在线程池上跑，内部不回 UI 线程，同步取结果不会死锁
        return Task.Run(() => MaterializeAsync(pages, fullAssetRoot, kind, idPrefix)).GetAwaiter().GetResult();
#pragma warning restore VSTHRD002
    }

    /// <summary>
    /// 完整组织者手册原稿页：所有已入包（存在 Segment）且不属于角色本、不属于线索卡的页，
    /// 按来源文件顺序、文件内页序返回，不按 Visibility 筛选。
    /// </summary>
    private static RoleSourcePage[] AllHandbookPages(ScriptPackage package)
    {
        var spans = package.Spans.ToDictionary(s => s.SpanId, StringComparer.Ordinal);
        var rolePages = package.Roles
            .SelectMany(r => r.SourceSpanIds)
            .Where(spans.ContainsKey)
            .Select(id => (spans[id].FileId, spans[id].PageNumber))
            .ToHashSet();
        var materialPages = package.Materials
            .SelectMany(m => m.SourceSpanIds)
            .Where(spans.ContainsKey)
            .Select(id => (spans[id].FileId, spans[id].PageNumber))
            .ToHashSet();
        var segmentPages = package.Segments
            .SelectMany(s => s.SourceSpanIds)
            .Where(spans.ContainsKey)
            .Select(id => (spans[id].FileId, spans[id].PageNumber))
            .ToHashSet();

        var result = new List<RoleSourcePage>();
        foreach (var file in package.SourceFiles)
        {
            for (var page = 1; page <= file.PageCount; page++)
            {
                var key = (file.FileId, page);
                if (rolePages.Contains(key) || materialPages.Contains(key) || !segmentPages.Contains(key))
                {
                    continue;
                }

                result.Add(new RoleSourcePage(file, page, []));
            }
        }

        return [.. result];
    }

    private static RoleSourcePage[] HandbookPages(ScriptPackage package, SegmentVisibility targetVisibility)
    {
        var spanLookup = package.Spans.ToLookup(s => (s.FileId, s.PageNumber));
        var visibilityBySpan = new Dictionary<string, SegmentVisibility>(StringComparer.Ordinal);
        foreach (var segment in package.Segments)
        {
            foreach (var spanId in segment.SourceSpanIds)
            {
                if (!visibilityBySpan.TryGetValue(spanId, out var existing)
                    || segment.Visibility == SegmentVisibility.Truth
                    || (existing == SegmentVisibility.Private && segment.Visibility == SegmentVisibility.Public))
                {
                    visibilityBySpan[spanId] = segment.Visibility;
                }
            }
        }

        var result = new List<RoleSourcePage>();
        foreach (var file in package.SourceFiles)
        {
            for (var page = 1; page <= file.PageCount; page++)
            {
                var pageVisibilities = spanLookup[(file.FileId, page)]
                    .Select(s => visibilityBySpan.GetValueOrDefault(s.SpanId, SegmentVisibility.Private))
                    .ToArray();
                if (pageVisibilities.Length == 0)
                {
                    continue;
                }

                // 若同页存在 Truth 段，Fail-Closed 整体视为 Truth，绝不按 Public 下发
                if (pageVisibilities.Contains(SegmentVisibility.Truth))
                {
                    if (targetVisibility == SegmentVisibility.Truth)
                    {
                        result.Add(new RoleSourcePage(file, page, []));
                    }
                    continue;
                }

                // 若同一物理页同时包含 Private 与 Public 段，保守拒绝作为公开页下发
                if (pageVisibilities.Contains(SegmentVisibility.Private)
                    && pageVisibilities.Contains(SegmentVisibility.Public))
                {
                    continue;
                }

                var effectiveVisibility = pageVisibilities.Contains(SegmentVisibility.Public)
                    ? SegmentVisibility.Public
                    : SegmentVisibility.Private;

                if (effectiveVisibility == targetVisibility)
                {
                    result.Add(new RoleSourcePage(file, page, []));
                }
            }
        }

        return [.. result];
    }

    /// <summary>
    /// Stable fingerprint of ordered role source identities and the page rendering recipe.
    /// </summary>
    public static string SourceFingerprint(ScriptPackage package)
    {
        ArgumentNullException.ThrowIfNull(package);
        var rolePages = GetRolePages(package);

        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        Add(hash, RenderingRecipe);
        Add(hash, rolePages.Count.ToString(System.Globalization.CultureInfo.InvariantCulture));
        foreach (var role in rolePages)
        {
            Add(hash, role.RoleId);
            Add(hash, role.Pages.Count.ToString(System.Globalization.CultureInfo.InvariantCulture));
            foreach (var page in role.Pages)
            {
                Add(hash, page.File.FileId);
                Add(hash, page.File.ContentHash.ToLowerInvariant());
                Add(hash, page.File.PageCount.ToString(System.Globalization.CultureInfo.InvariantCulture));
                Add(hash, page.PageNumber.ToString(System.Globalization.CultureInfo.InvariantCulture));
                Add(hash, page.SpanIds.Count.ToString(System.Globalization.CultureInfo.InvariantCulture));
                foreach (var spanId in page.SpanIds)
                {
                    Add(hash, spanId);
                }
            }
        }

        var handbookPages = AllHandbookPages(package);
        Add(hash, "handbook=" + handbookPages.Length.ToString(System.Globalization.CultureInfo.InvariantCulture));
        foreach (var page in handbookPages)
        {
            Add(hash, page.File.FileId);
            Add(hash, page.File.ContentHash.ToLowerInvariant());
            Add(hash, page.PageNumber.ToString(System.Globalization.CultureInfo.InvariantCulture));
        }

        var truthPages = HandbookPages(package, SegmentVisibility.Truth);
        Add(hash, "truth=" + truthPages.Length.ToString(System.Globalization.CultureInfo.InvariantCulture));
        foreach (var page in truthPages)
        {
            Add(hash, page.File.FileId);
            Add(hash, page.File.ContentHash.ToLowerInvariant());
            Add(hash, page.PageNumber.ToString(System.Globalization.CultureInfo.InvariantCulture));
        }

        return Convert.ToHexStringLower(hash.GetHashAndReset());
    }

    private static async Task<IReadOnlyList<TabletAsset>> MaterializeAsync(
        IReadOnlyList<RoleSourcePage> pages,
        string assetRoot,
        TabletAssetKind kind,
        string idPrefix)
    {
        var assets = new List<TabletAsset>(pages.Count);
        Directory.CreateDirectory(assetRoot);

        foreach (var filePages in pages.GroupBy(page => page.File.FileId, StringComparer.Ordinal))
        {
            var file = filePages.First().File;
            var extension = Path.GetExtension(file.PrivatePath).ToLowerInvariant();

            if (extension == ".pdf")
            {
                VerifyFileHash(file);
                EnsurePdfNotEncrypted(file.PrivatePath);
                var rendered = await RenderPagesAsync(file, filePages.Select(page => page.PageNumber));
                foreach (var (pageNumber, png) in rendered)
                {
                    assets.Add(WriteAsset(assetRoot, file, pageNumber, ".png", png, kind, idPrefix));
                }
            }
            else if (extension is ".png" or ".jpg" or ".jpeg" or ".webp")
            {
                var sourceBytes = ReadAndVerify(file);
                if (filePages.Any(page => page.PageNumber != 1))
                {
                    throw new InvalidDataException($"角色图片来源文件 {file.FileId} 只能有第 1 页。");
                }

                foreach (var page in filePages)
                {
                    assets.Add(WriteAsset(assetRoot, file, page.PageNumber, extension, sourceBytes, kind, idPrefix));
                }
            }
            else
            {
                ReadAndVerify(file);
                throw new InvalidDataException($"角色来源文件 {file.FileId} 不是支持的图片或 PDF。");
            }
        }

        return assets;
    }

    /// <summary>
    /// Renders the given pages of a frozen PDF to PNG (same recipe as role pages), verifying the source hash first.
    /// </summary>
    internal static IReadOnlyList<(int PageNumber, byte[] Png)> RenderPdfPages(
        SourceFile file,
        IReadOnlyList<int> pageNumbers)
    {
        if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 17763))
        {
            throw new PlatformNotSupportedException("PDF 原稿需要 Windows 10 1809 或更新版本。");
        }

        VerifyFileHash(file);
        EnsurePdfNotEncrypted(file.PrivatePath);
#pragma warning disable VSTHRD002 // Task.Run 在线程池上跑，内部不回 UI 线程，同步取结果不会死锁
        return Task.Run(() => RenderPagesAsync(file, pageNumbers)).GetAwaiter().GetResult();
#pragma warning restore VSTHRD002
    }

    /// <summary>导入向导的预览：文件还没冻结，没有 hash 和页数可核对。</summary>
    internal static byte[]? RenderPdfPreview(string path, int pageNumber)
    {
        if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 17763)) return null;
#pragma warning disable VSTHRD002 // 同上：在线程池上跑
        return Task.Run(async () =>
        {
            using var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
            using var stream = file.AsRandomAccessStream();
            var document = await PdfDocument.LoadFromStreamAsync(stream);
            return pageNumber >= 1 && pageNumber <= document.PageCount ? await RenderPdfPageAsync(document, pageNumber - 1) : null;
        }).GetAwaiter().GetResult();
#pragma warning restore VSTHRD002
    }

    private static async Task<IReadOnlyList<(int PageNumber, byte[] Png)>> RenderPagesAsync(
        SourceFile file,
        IEnumerable<int> pageNumbers)
    {
        using var fileStream = new FileStream(file.PrivatePath, FileMode.Open, FileAccess.Read, FileShare.Read);
        using var randomAccessStream = fileStream.AsRandomAccessStream();
        PdfDocument document;
        try
        {
            document = await PdfDocument.LoadFromStreamAsync(randomAccessStream);
        }
        catch (Exception ex) when (ex is UnauthorizedAccessException or System.Runtime.InteropServices.COMException)
        {
            var inspection = PdfInspector.Inspect(file.PrivatePath);
            if (inspection.IsEncrypted)
            {
                throw new DomainRuleException(
                    DomainErrorCode.PDF_PASSWORD_PROTECTED,
                    inspection.ErrorMessage ?? PdfInspector.PasswordProtectedDefaultMessage);
            }

            throw;
        }

        if (document.IsPasswordProtected)
        {
            throw new DomainRuleException(
                DomainErrorCode.PDF_PASSWORD_PROTECTED,
                PdfInspector.PasswordProtectedDefaultMessage);
        }

        if (document.PageCount != file.PageCount)
        {
            throw new InvalidDataException($"来源文件 {file.FileId} 的页数与冻结记录不符。");
        }

        var rendered = new List<(int, byte[])>();
        foreach (var pageNumber in pageNumbers)
        {
            rendered.Add((pageNumber, await RenderPdfPageAsync(document, pageNumber - 1)));
        }

        return rendered;
    }

    private static void EnsurePdfNotEncrypted(string path)
    {
        var inspection = PdfInspector.Inspect(path);
        if (inspection.IsEncrypted)
        {
            throw new DomainRuleException(
                DomainErrorCode.PDF_PASSWORD_PROTECTED,
                inspection.ErrorMessage ?? PdfInspector.PasswordProtectedDefaultMessage);
        }
    }

    private static void VerifyFileHash(SourceFile file)
    {
        if (!File.Exists(file.PrivatePath))
        {
            throw new InvalidDataException($"角色来源文件 {file.FileId} 缺失。");
        }

        using var stream = new FileStream(file.PrivatePath, FileMode.Open, FileAccess.Read, FileShare.Read);
        var actualHash = Convert.ToHexStringLower(SHA256.HashData(stream));
        if (!string.Equals(actualHash, file.ContentHash, StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidDataException($"角色来源文件 {file.FileId} 与冻结 hash 不符。");
        }
    }

    private static byte[] ReadAndVerify(SourceFile file)
    {
        if (!File.Exists(file.PrivatePath))
        {
            throw new InvalidDataException($"角色来源文件 {file.FileId} 缺失。");
        }

        var bytes = File.ReadAllBytes(file.PrivatePath);
        var actualHash = Convert.ToHexStringLower(SHA256.HashData(bytes));
        if (!string.Equals(actualHash, file.ContentHash, StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidDataException($"角色来源文件 {file.FileId} 与冻结 hash 不符。");
        }

        return bytes;
    }

    public static (uint Width, uint Height) ComputePdfRenderDimensions(double pageWidthPt, double pageHeightPt)
    {
        var safeW = Math.Max(1.0, pageWidthPt);
        var safeH = Math.Max(1.0, pageHeightPt);
        var longEdgePt = Math.Max(safeW, safeH);
        // 至少按 2x 渲染；若页面点尺寸较小（如 A5/小开本），提升倍率使长边对齐 TabletImageDefaults.MaxLongEdge(2048px)，上限 4x 防异常放大。
        var scale = Math.Clamp(TabletImageDefaults.MaxLongEdge / longEdgePt, 2.0, 4.0);
        return (
            (uint)Math.Max(1, Math.Ceiling(safeW * scale)),
            (uint)Math.Max(1, Math.Ceiling(safeH * scale)));
    }

    private static async Task<byte[]> RenderPdfPageAsync(PdfDocument document, int pageIndex)
    {
        using var page = document.GetPage((uint)pageIndex);
        var (destW, destH) = ComputePdfRenderDimensions(page.Size.Width, page.Size.Height);
        using var rendered = new InMemoryRandomAccessStream();
        await page.RenderToStreamAsync(rendered, new PdfPageRenderOptions
        {
            DestinationWidth = destW,
            DestinationHeight = destH,
            BackgroundColor = Color.FromArgb(255, 255, 255, 255),
        });

        rendered.Seek(0);
        using var inputStream = rendered.GetInputStreamAt(0);
        using var reader = new DataReader(inputStream);
        var renderedLength = checked((uint)rendered.Size);
        await reader.LoadAsync(renderedLength);
        var renderedBytes = new byte[checked((int)renderedLength)];
        reader.ReadBytes(renderedBytes);

        using var source = new MemoryStream(renderedBytes, writable: false);
        var decoder = BitmapDecoder.Create(source, BitmapCreateOptions.None, BitmapCacheOption.OnLoad);
        using var pngStream = new MemoryStream();
        var encoder = new PngBitmapEncoder();
        encoder.Frames.Add(decoder.Frames[0]);
        encoder.Save(pngStream);
        return pngStream.ToArray();
    }

    private static TabletAsset WriteAsset(
        string assetRoot,
        SourceFile file,
        int pageNumber,
        string extension,
        byte[] bytes,
        TabletAssetKind kind,
        string idPrefix)
    {
        var fileKey = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(file.FileId)));
        var assetId = $"{idPrefix}-{fileKey}-p{pageNumber}";
        var relativePath = $"{idPrefix}s/{fileKey}-p{pageNumber}{extension}";
        var fullPath = Path.Combine(assetRoot, $"{idPrefix}s", $"{fileKey}-p{pageNumber}{extension}");
        Directory.CreateDirectory(Path.GetDirectoryName(fullPath)!);
        File.WriteAllBytes(fullPath, bytes);

        return new TabletAsset
        {
            AssetId = assetId,
            RelativePath = relativePath,
            ContentHash = Convert.ToHexStringLower(SHA256.HashData(bytes)),
            Kind = kind,
            SourceFileId = file.FileId,
            SourceContentHash = file.ContentHash,
            SourcePageNumber = pageNumber,
        };
    }

    private static IReadOnlyList<RoleSourcePages> GetRolePages(ScriptPackage package)
    {
        if (package.Roles.Count == 0)
        {
            return [];
        }

        var files = package.SourceFiles.ToDictionary(file => file.FileId, StringComparer.Ordinal);
        var spans = package.Spans.ToDictionary(span => span.SpanId, StringComparer.Ordinal);
        var truthSpanIds = package.Segments
            .Where(s => s.Visibility == SegmentVisibility.Truth)
            .SelectMany(s => s.SourceSpanIds)
            .ToHashSet(StringComparer.Ordinal);
        var truthPages = truthSpanIds
            .Where(spans.ContainsKey)
            .Select(id => (spans[id].FileId, spans[id].PageNumber))
            .ToHashSet();
        var result = new List<RoleSourcePages>(package.Roles.Count);

        foreach (var role in package.Roles)
        {
            var pages = new List<RoleSourcePage>();
            var spanIdsByPage = new Dictionary<(string FileId, int PageNumber), List<string>>();

            foreach (var spanId in role.SourceSpanIds)
            {
                if (!spans.TryGetValue(spanId, out var span)
                    || !files.TryGetValue(span.FileId, out var file)
                    || span.PageNumber < 1
                    || span.PageNumber > file.PageCount)
                {
                    throw new InvalidDataException($"角色 {role.RoleId} 引用了无效的来源页。");
                }

                var key = (span.FileId, span.PageNumber);
                if (truthSpanIds.Contains(spanId) || truthPages.Contains(key))
                {
                    continue;
                }
                if (spanIdsByPage.TryGetValue(key, out var spanIds))
                {
                    spanIds.Add(spanId);
                    continue;
                }

                spanIdsByPage.Add(key, [spanId]);
                pages.Add(new RoleSourcePage(file, span.PageNumber, spanIdsByPage[key]));
            }

            result.Add(new RoleSourcePages(role.RoleId, pages));
        }

        return result;
    }

    private static void Add(IncrementalHash hash, string value)
    {
        var bytes = Encoding.UTF8.GetBytes(value);
        Span<byte> length = stackalloc byte[sizeof(int)];
        BinaryPrimitives.WriteInt32BigEndian(length, bytes.Length);
        hash.AppendData(length);
        hash.AppendData(bytes);
    }

    private sealed record RoleSourcePages(string RoleId, IReadOnlyList<RoleSourcePage> Pages);

    private sealed record RoleSourcePage(SourceFile File, int PageNumber, IReadOnlyList<string> SpanIds);
}
