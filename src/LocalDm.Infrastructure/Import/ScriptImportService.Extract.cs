using System.Collections.Concurrent;
using System.Diagnostics;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Import;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.Infrastructure.Import;

/// <summary>剧本导入服务：识别与建包（扫描与猜类别在 <c>ScriptImportService.Scan.cs</c>）。</summary>
public sealed partial class ScriptImportService
{
    /// <summary>识别缓存的版本号：缓存内容一旦改结构就加一，旧缓存自然失效。</summary>
    private const int CacheVersion = 2; // 2：版本 1 可能存过没跑完的识别，作废重识别

    /// <summary>
    /// 逐页识别。progress 每完成一页报一次；可取消；已识别的页走缓存。
    ///
    /// 取消用抛 <see cref="OperationCanceledException"/> 表达：调用方据此知道没有写出任何包文件。
    /// </summary>
    public async Task<ScriptExtraction> ExtractAsync(
        string storyRoot,
        IReadOnlyList<ScriptGroup> confirmedGroups,
        IProgress<ImportProgress>? progress,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(confirmedGroups);
        var usable = confirmedGroups
            .Where(group => group.Kind is not ScriptGroupKind.Ignore and not ScriptGroupKind.OpeningMaterial)
            .ToArray();
        if (usable.Length == 0)
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "没有任何要识别的材料分组。");
        }

        var files = usable
            .SelectMany(group => group.Files.Select(path => (Group: group, Path: path)))
            .ToArray();
        var fileHashCache = new ConcurrentDictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var manifestHash = ManifestHashFor(files.Select(f => f.Path), fileHashCache);
        var identity = await _extractor.GetIdentityAsync(cancellationToken);
        var consent = new DataConsent
        {
            ToolIdentity = identity.Tool,
            Destination = "local",
            DataKind = DataKind.RealScript,
            SourceManifestHash = manifestHash,
            Scope = ConsentScope.LocalProcessingOnly,
        };

        // 页数先算清：一份 N 页的 PDF 算 N 页，一张图片算 1 页。进度分母与「共几页」都用它。
        // 加密/受密码保护的 PDF 在此处直接拦截，避免误数成 1 页或把原始解码异常抛给界面。
        var jobs = new List<ImportJob>(files.Length);
        foreach (var file in files)
        {
            if (ScriptFileTypes.IsPdf(file.Path))
            {
                var inspection = PdfInspector.Inspect(file.Path);
                if (inspection.IsEncrypted)
                {
                    return ScriptExtraction.Blocked(
                        inspection.ErrorCode ?? PdfInspector.PasswordProtectedErrorCode,
                        inspection.ErrorMessage ?? PdfInspector.PasswordProtectedDefaultMessage);
                }

                jobs.Add(new ImportJob(file.Group, file.Path, DocumentKind.ScanPdf, inspection.PageCount));
            }
            else
            {
                jobs.Add(new ImportJob(file.Group, file.Path, DocumentKind.Image, 1));
            }
        }
        var totalPages = jobs.Sum(job => job.PageCount);

        var pages = new List<RealScriptPackageBuilder.ExtractedPage>();
        var sources = new List<SourceFile>();
        var failed = new List<string>();
        var blank = new List<string>();
        var failedLocations = new List<ImportIssueLocation>();
        var blankLocations = new List<ImportIssueLocation>();
        var nextPageByGroup = new int[usable.Length];
        var stopwatch = Stopwatch.StartNew();
        var completed = 0;

        foreach (var job in jobs)
        {
            cancellationToken.ThrowIfCancellationRequested();

            var label = System.IO.Path.GetFileNameWithoutExtension(job.Path);
            var fileId = $"{job.Group.Name}-{label}";
            var groupSequence = Array.FindIndex(usable, group => ReferenceEquals(group, job.Group));
            var firstPageSequence = nextPageByGroup[groupSequence] + 1;
            var lastPageSequence = firstPageSequence + job.PageCount - 1;
            nextPageByGroup[groupSequence] = lastPageSequence;
            var location = new ImportIssueLocation(groupSequence + 1, firstPageSequence, lastPageSequence);

            var extracted = await ExtractOneAsync(fileId, job.Path, job.Kind, job.PageCount, identity, consent, fileHashCache, cancellationToken);
            if (extracted.Blocked is { } blocked)
            {
                // 预检或授权没过：整批停下，界面显示脱敏原因，不再继续上送别的页。
                return ScriptExtraction.Blocked(blocked.Code, blocked.Reason);
            }

            // 进度按页走：一个文件识别完，把它那几页一次算上。
            completed += job.PageCount;
            if (extracted.Source is null || extracted.ToolFailed)
            {
                failed.Add(fileId);
                failedLocations.Add(location);
            }
            else if (extracted.Spans.Count == 0)
            {
                blank.Add(fileId); // 工具正常跑完但没有字：多半是插图或空白页
                blankLocations.Add(location);
            }
            else
            {
                sources.Add(extracted.Source);
                AddPages(pages, job.Group, job.Kind, label, extracted.Spans);
            }

            progress?.Report(new ImportProgress
            {
                Completed = completed,
                Total = totalPages,
                PageLabel = label,
                FailedCount = failed.Count,
                EstimatedRemaining = EstimateRemaining(stopwatch.Elapsed, completed, totalPages),
            });
        }

        var inventory = !string.IsNullOrWhiteSpace(storyRoot) && Directory.Exists(storyRoot)
            ? await ImportInventoryBuilder.BuildAsync(
                storyRoot,
                confirmedGroups,
                fallbackOcr: BgmOcrService.CreateDefaultLocalOcr(),
                cancellationToken: cancellationToken,
                fileHashCache: fileHashCache).ConfigureAwait(false)
            : null;

        return new ScriptExtraction
        {
            Pages = pages,
            Sources = sources,
            FailedPages = failed,
            BlankFiles = blank,
            FailedLocations = failedLocations,
            BlankLocations = blankLocations,
            Inventory = inventory,
            StoryRoot = !string.IsNullOrWhiteSpace(storyRoot) ? Path.GetFullPath(storyRoot) : null,
        };
    }

    /// <summary>
    /// 一份文件的识别结果 → 包里的页。
    ///
    /// 图片一页一条；PDF 按 span 的页号分组，同一页的 span 按原顺序拼成一条，
    /// 页号用 PDF 内的页号（从 1 开始），页标签写成 <c>p{页号}</c> 保证段 ID 唯一。
    /// </summary>
    private static void AddPages(
        List<RealScriptPackageBuilder.ExtractedPage> pages,
        ScriptGroup group,
        DocumentKind kind,
        string label,
        IReadOnlyList<SourceSpan> spans)
    {
        if (kind == DocumentKind.Image)
        {
            pages.Add(new RealScriptPackageBuilder.ExtractedPage
            {
                Group = group.Name,
                GroupKind = ToExtractedKind(group.Kind),
                PageNumber = int.TryParse(label, out var page) ? page : 0,
                PageLabel = label,
                SourcePageNumber = 1,
                Text = string.Join("\n", spans.Select(span => span.OriginalText)),
                FileId = spans[0].FileId,
                SpanId = spans[0].SpanId,
            });
            return;
        }

        foreach (var pageSpans in spans.GroupBy(span => span.PageNumber).OrderBy(group => group.Key))
        {
            pages.Add(new RealScriptPackageBuilder.ExtractedPage
            {
                Group = group.Name,
                GroupKind = ToExtractedKind(group.Kind),
                PageNumber = pageSpans.Key,
                PageLabel = $"p{pageSpans.Key}",
                SourcePageNumber = pageSpans.Key,
                Text = string.Join("\n", pageSpans.Select(span => span.OriginalText)),
                FileId = pageSpans.First().FileId,
                SpanId = pageSpans.First().SpanId,
            });
        }
    }

    /// <summary>
    /// 按确认过的分类与流程建包、登记、写包文件。
    ///
    /// 流程声明单独存一份 <c>&lt;包&gt;.flow.json</c>：以后可以「重新整理流程」，
    /// 不必重新识别。改流程会得到新的包标识，这是现有内容指纹规则。
    /// </summary>
    public async Task<ScriptImportResult> BuildAsync(
        ScriptExtraction extraction,
        string title,
        int playerCount,
        ScriptFlow flow,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(extraction);
        ArgumentNullException.ThrowIfNull(flow);
        if (extraction.IsBlocked)
        {
            var code = string.Equals(extraction.BlockedCode, PdfInspector.PasswordProtectedErrorCode, StringComparison.Ordinal)
                ? DomainErrorCode.PDF_PASSWORD_PROTECTED
                : DomainErrorCode.CONSENT_REQUIRED;
            throw new DomainRuleException(code, extraction.BlockedReason!);
        }

        // 向导已挡住，这里再挡一次：命令行建包不经过向导。
        if (extraction.FailedPages.Count > 0)
        {
            throw new DomainRuleException(
                DomainErrorCode.MISSING_SOURCE,
                $"{extraction.FailedPages.Count} 个文件识别出错，不能建包：{string.Join("、", extraction.FailedPages)}。");
        }

        if (extraction.BlankFiles.Count > 0 && !extraction.BlankFilesConfirmed)
        {
            throw new DomainRuleException(
                DomainErrorCode.MISSING_SOURCE,
                $"{extraction.BlankFiles.Count} 个文件没识别出文字，确认是插图或空白页后才能建包：{string.Join("、", extraction.BlankFiles)}。");
        }

        var built = RealScriptPackageBuilder.Build(
            title,
            playerCount,
            extraction.Pages,
            extraction.Sources,
            ScriptLayeringRule.FromFlow(flow),
            flow);

        if (extraction.Inventory is { } rawInventory)
        {
            var preservedInventory = !string.IsNullOrWhiteSpace(extraction.StoryRoot) && Directory.Exists(extraction.StoryRoot)
                ? ImportInventoryBuilder.PreserveEntries(rawInventory, extraction.StoryRoot, _options.DataRoot)
                : rawInventory;
            preservedInventory = BgmUsageParser.AnnotateBgmUsage(preservedInventory, built.Package.Phases);
            built = built with
            {
                Package = built.Package with { ImportInventory = preservedInventory },
            };
        }

        using var store = new SessionStore(Path.Combine(_options.DataRoot, "sessions.db"));
        await store.InitializeAsync(cancellationToken);
        await store.RegisterPackageAsync(built.Package, cancellationToken);

        var packagesDir = Path.Combine(_options.DataRoot, "packages");
        Directory.CreateDirectory(packagesDir);
        var stem = $"{built.Package.PackageId}-{built.Package.Version}";
        var packagePath = Path.Combine(packagesDir, stem + ".json");
        var flowPath = Path.Combine(packagesDir, stem + ".flow.json");

        var options = new JsonSerializerOptions { WriteIndented = true };
        await AtomicFile.WriteAllTextAsync(
            packagePath,
            JsonSerializer.Serialize(built.Package, options),
            cancellationToken);
        await AtomicFile.WriteAllTextAsync(
            flowPath,
            JsonSerializer.Serialize(flow, options),
            cancellationToken);

        LocalDm.Core.Diagnostics.RunLog.Write(
            "Import",
            $"建包 {built.Package.PackageId}：{built.Package.Phases.Count} 个环节，角色本 {built.RoleGroupCount} 份，线索组 {built.MaterialGroupCount} 个，"
            + (built.Readiness.CanStart ? "可以开局" : "需复核：" + string.Join("、", built.Readiness.IssueCategories)));

        // 第一次导入就把平板材料备好；失败不拦导入，开局时还会再补一次。
        LocalDm.Core.Tablet.TabletManifest? tablet = null;
#if LOCALDM_WINDOWS
        try
        {
            tablet = (await Task.Run(() => TabletMaterials.Ensure(built.Package, packagePath), cancellationToken)).Tablet;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            LocalDm.Core.Diagnostics.RunLog.Write("Tablet", "导入时备平板材料失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex.GetType().Name)));
        }
#endif

        return new ScriptImportResult { Build = built, PackagePath = packagePath, FlowPath = flowPath, Tablet = tablet };
    }

    /// <summary>识别一页：先查缓存，未命中才调真正的识别实现，成功后写回缓存。</summary>
    private async Task<ExtractedOne> ExtractOneAsync(
        string fileId,
        string path,
        DocumentKind kind,
        int pageCount,
        ToolIdentity identity,
        DataConsent consent,
        ConcurrentDictionary<string, string>? fileHashCache,
        CancellationToken cancellationToken)
    {
        var hash = GetOrComputeFileHash(path, fileHashCache);
        var source = SourceIndex.BuildSourceFile(
            fileId,
            path,
            kind,
            pageCount,
            SourceOrder.ManifestOrder,
            $"{identity.Tool} {identity.Version}");

        // 缓存里的空记录表示识别跑完了但没字（插图、纯图卡）：照样算空白，不再重识别。
        if (ReadCache(hash) is { } cached)
        {
            return new ExtractedOne(source, BuildSpans(source, cached), null);
        }

        var result = await _extractor.ExtractAsync(fileId, path, consent, cancellationToken);
        if (result.State == ImportFileState.Blocked)
        {
            return new ExtractedOne(null, [], (result.ErrorCode ?? "BLOCKED", result.PublicReason ?? "识别未获授权。"));
        }

        // 没跑完的识别哪怕带了部分文字也算失败：正文可能缺页，不能进缓存冒充完整结果。
        if (result.State is not ImportFileState.Complete)
        {
            return new ExtractedOne(source, [], null, ToolFailed: true);
        }

        WriteCache(hash, result.Spans);
        return new ExtractedOne(source, result.Spans, null);
    }

    private static IReadOnlyList<SourceSpan> BuildSpans(SourceFile source, IReadOnlyList<CachedBatch> batches) =>
        batches
            .Select((batch, index) => new SourceSpan
            {
                SpanId = $"{source.FileId}-b{index}",
                FileId = source.FileId,
                PageNumber = Math.Max(1, batch.Page),
                BlockNumber = batch.Block,
                ToolLocator = batch.Locator,
                TextHash = SourceIndex.ComputeTextHash(batch.Text),
                OriginalText = batch.Text,
            })
            .ToArray();

    /// <summary>缓存按文件内容 hash 存：同一页不论放在哪本剧本里，识别一次就够了。</summary>
    private string CachePath(string hash) =>
        Path.Combine(_options.DataRoot, "ocr-cache", hash + ".json");

    private IReadOnlyList<CachedBatch>? ReadCache(string hash)
    {
        var path = CachePath(hash);
        if (!File.Exists(path))
        {
            return null;
        }

        try
        {
            var cached = JsonSerializer.Deserialize<CachedPage>(File.ReadAllText(path));
            return cached is { Version: CacheVersion } ? cached.Batches : null;
        }
        catch (JsonException)
        {
            // 缓存坏了就当没有：宁可重识别一页，也不要让损坏的缓存卡住整次导入。
            return null;
        }
    }

    private void WriteCache(string hash, IReadOnlyList<SourceSpan> spans)
    {
        try
        {
            var directory = Path.Combine(_options.DataRoot, "ocr-cache");
            Directory.CreateDirectory(directory);
            var payload = new CachedPage(
                CacheVersion,
                spans.Select(span => new CachedBatch(span.PageNumber, span.BlockNumber, span.ToolLocator, span.OriginalText)).ToArray());
            AtomicFile.WriteAllText(CachePath(hash), JsonSerializer.Serialize(payload));
        }
        catch (IOException)
        {
            // 缓存写不进去只是下次要重识别，不该让导入失败。
        }
    }

    private static RealScriptPackageBuilder.ExtractedGroupKind ToExtractedKind(ScriptGroupKind kind) => kind switch
    {
        ScriptGroupKind.Material => RealScriptPackageBuilder.ExtractedGroupKind.Material,
        ScriptGroupKind.Role => RealScriptPackageBuilder.ExtractedGroupKind.Role,
        ScriptGroupKind.Organizer => RealScriptPackageBuilder.ExtractedGroupKind.Organizer,
        ScriptGroupKind.Truth => RealScriptPackageBuilder.ExtractedGroupKind.Truth,
        ScriptGroupKind.Ignore => RealScriptPackageBuilder.ExtractedGroupKind.Ignore,
        _ => RealScriptPackageBuilder.ExtractedGroupKind.Unknown,
    };

    private static TimeSpan? EstimateRemaining(TimeSpan elapsed, int completed, int total)
    {
        if (completed <= 0 || total <= completed || elapsed <= TimeSpan.Zero)
        {
            return null;
        }

        var perPage = elapsed.TotalSeconds / completed;
        return TimeSpan.FromSeconds(perPage * (total - completed));
    }

    /// <summary>
    /// 材料清单 hash：文件名 + 内容 hash，与命令行原有算法一致。
    /// 授权绑定的是这一批材料，而不是单个文件。
    /// </summary>
    private static string ManifestHashFor(
        IEnumerable<string> files,
        ConcurrentDictionary<string, string>? hashCache = null)
    {
        var builder = new System.Text.StringBuilder();
        foreach (var file in files)
        {
            var fullPath = Path.GetFullPath(file);
            var hash = hashCache is not null
                ? hashCache.GetOrAdd(fullPath, SourceIndex.ComputeFileHash)
                : SourceIndex.ComputeFileHash(fullPath);
            builder.Append(Path.GetFileName(file)).Append('|')
                .Append(hash)
                .Append('\n');
        }

        return ManifestFingerprint.ComputeSha256Text(builder.ToString());
    }

    private static string GetOrComputeFileHash(
        string path,
        ConcurrentDictionary<string, string>? hashCache)
    {
        var fullPath = Path.GetFullPath(path);
        return hashCache is not null
            ? hashCache.GetOrAdd(fullPath, SourceIndex.ComputeFileHash)
            : SourceIndex.ComputeFileHash(fullPath);
    }

    /// <summary>
    /// 流式检测 PDF 页数与加密状态：不把整份 PDF 读入内存，支持压缩对象流（<c>/ObjStm</c>），
    /// 并前置识别加密/受密码保护的 PDF。
    /// </summary>
    public static PdfInspectionResult InspectPdf(string path) => PdfInspector.Inspect(path);

    /// <summary>
    /// PDF 的页数：通过流式解析统计页对象（含 <c>/ObjStm</c> 压缩对象流与 <c>/Pages /Count</c>）。
    /// <c>SourceSpan</c> 的页号要落在页数以内，所以建来源时必须先知道这本 PDF 有几页。
    /// 若检测到受密码保护的 PDF，直接抛出带 <see cref="DomainErrorCode.PDF_PASSWORD_PROTECTED"/> 的领域异常。
    /// </summary>
    public static int CountPdfPages(string path)
    {
        var inspection = PdfInspector.Inspect(path);
        if (inspection.IsEncrypted)
        {
            throw new DomainRuleException(
                DomainErrorCode.PDF_PASSWORD_PROTECTED,
                inspection.ErrorMessage ?? PdfInspector.PasswordProtectedDefaultMessage);
        }

        return inspection.PageCount;
    }

    /// <summary>一个待识别的文件：分组、路径、文档类型与页数。</summary>
    private sealed record ImportJob(ScriptGroup Group, string Path, DocumentKind Kind, int PageCount);

    private sealed record ExtractedOne(
        SourceFile? Source,
        IReadOnlyList<SourceSpan> Spans,
        (string Code, string Reason)? Blocked,
        bool ToolFailed = false);

    private sealed record CachedPage(int Version, IReadOnlyList<CachedBatch> Batches);

    private sealed record CachedBatch(int Page, int Block, string Locator, string Text);
}
