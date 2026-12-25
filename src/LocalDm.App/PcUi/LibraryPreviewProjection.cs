using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text.Json.Serialization;
using System.Threading;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Import;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;
using LocalDm.Tablet;

namespace LocalDm.App.PcUi;

public sealed record PcPreviewRole(string Name, string? Description);
public sealed record PcPreviewPhase(string Title);
public sealed record PcInventoryEntry(
    string FileName,
    string RelativePath,
    string Disposition,
    string DispositionLabel,
    string Reason,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<string>? DuplicateSources = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? AssignedRoleId = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? IsUnused = null);
public sealed record PcImportInventory(
    int FolderFileCount,
    int UniqueZipMemberCount,
    IReadOnlyList<PcInventoryEntry> Entries);
public sealed record PcErrataDocument(string Title, string PlainText, string RelativePath);
public sealed record PcBgmTrackDetail(
    int Order,
    string Title,
    string? Artist,
    string? MatchedAudioPath,
    IReadOnlyList<string> UsedInPhases,
    bool IsUnused,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? PreviewAudioUrl = null);
public sealed record PcBgmSummary(
    IReadOnlyList<PcBgmTrackDetail> Tracks,
    IReadOnlyList<string> UnmatchedTrackTitles,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? SimpleVersionRawText = null);
public sealed record PcLibraryPreview(PcPackageKey Key, string Title, int PlayerCount, int MaterialCount,
    bool CanStart, string? Synopsis, IReadOnlyList<PcPreviewRole> Roles, IReadOnlyList<PcPreviewPhase> Phases,
    [property:JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<string>? ReadinessBlockers = null,
    [property:JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] PcImportInventory? ImportInventory = null,
    [property:JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<PcErrataDocument>? ErrataDocuments = null,
    [property:JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] PcBgmSummary? BgmSummary = null);

public sealed record PcIntroSource(
    string FileId,
    string FileName,
    int PageNumber,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ThumbnailUrl = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? GroupName = null);
public sealed record PcIntroRoleReview(string RoleId, string DisplayName, string? Description,
    string Status, string? ImageUrl, IReadOnlyList<PcIntroSource> Sources);
public sealed record PcRoleStageItem(int StageIndex, string Label, int StartPage, int EndPage,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? StopEvidence = null);
public sealed record PcRoleStagePlan(string RoleId, int TotalPages, string Source,
    IReadOnlyList<PcRoleStageItem> Stages);
public sealed record PcLibraryIntroReview(PcPackageKey Key, string? SynopsisText, string SynopsisStatus,
    IReadOnlyList<PcIntroSource> SynopsisSources, IReadOnlyList<PcIntroRoleReview> Roles)
{
    public IReadOnlyList<PcIntroSource> ClueSources { get; init; } = [];
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<PcIntroSource>? HandbookSources { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<PcIntroSource>? TruthSources { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<PcIntroSource>? RoleBookSources { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<PcRoleStagePlan>? RoleReadingStages { get; init; }
}
public sealed record PcSourceThumbnail(string Url);

/// <summary>Only explicitly public metadata crosses the PC presentation boundary.
/// Images remain unavailable until a separately authorized asset resolver exists.
/// Never read source documents or serialize the package itself.</summary>
public static class LibraryPreviewProjection
{
    internal static readonly AsyncLocal<Action?> OnLintInvokedForTest = new();

    public static (string? Summary, IReadOnlyList<string>? Blockers) DescribeReadiness(LibraryPackageRow row)
    {
        ArgumentNullException.ThrowIfNull(row);
        if (row.HasValidPrecomputedReadiness)
        {
            return (row.PrecomputedReadinessSummary, row.PrecomputedReadinessBlockers);
        }

        return ComputeReadiness(row.Package, row.CanStart);
    }

    internal static LibraryPackageRow WithPrecomputedReadiness(LibraryPackageRow row)
    {
        ArgumentNullException.ThrowIfNull(row);
        var (summary, blockers) = ComputeReadiness(row.Package, row.CanStart);
        return row with
        {
            PrecomputedReadinessSummary = summary,
            PrecomputedReadinessBlockers = blockers,
            HasPrecomputedReadiness = true,
            ReadinessComputedForPackage = row.Package,
            ReadinessComputedForCanStart = row.CanStart,
        };
    }

    internal static (string? Summary, IReadOnlyList<string>? Blockers) ComputeReadiness(ScriptPackage package, bool canStart)
    {
        ArgumentNullException.ThrowIfNull(package);
        var ready = canStart && package.Validation == PackageValidationState.Ready;
        if (ready)
        {
            return (null, null);
        }

        // 仅输出公开、静态、无剧透且不含本地路径的准备阻断项。
        var blockers = new List<string>();
        string? primaryShort = null;

        void AddBlocker(string shortLabel, string detail)
        {
            primaryShort ??= shortLabel;
            if (!blockers.Contains(detail, StringComparer.Ordinal))
            {
                blockers.Add(detail);
            }
        }

        if (package.Phases.Count == 0)
        {
            AddBlocker("待声明流程", "尚未声明剧本流程环节");
        }
        else
        {
            var unverifiedPhases = package.Phases.Count(phase => string.IsNullOrWhiteSpace(phase.SourceRef));
            if (unverifiedPhases > 0)
            {
                AddBlocker("待核实流程", $"有 {unverifiedPhases} 个流程环节待核实来源依据");
            }
        }

        OnLintInvokedForTest.Value?.Invoke();
        var lintReport = PackageLinter.Lint(package);
        foreach (var error in lintReport.Errors)
        {
            var (shortLabel, detail) = DescribePublicLintError(error.Code);
            AddBlocker(shortLabel, detail);
        }

        if (blockers.Count == 0)
        {
            AddBlocker("准备未完成", "仍有准备项待在导入向导中确认");
        }

        var summary = blockers.Count > 1
            ? $"{primaryShort}（共 {blockers.Count} 项待完成）"
            : primaryShort;
        return (summary, blockers.ToArray());
    }

    private static (string ShortLabel, string Detail) DescribePublicLintError(string code)
    {
        if (code.StartsWith("UNBOUND_PRIVATE_SPOILER_CUE:", StringComparison.Ordinal))
        {
            return ("待绑定专属音频", "存在专属音频尚未绑定对应角色");
        }
        if (code.StartsWith("AUDIO_CUE_UNKNOWN_ROLE:", StringComparison.Ordinal))
        {
            return ("待修正音频角色", "存在音频绑定了未登记的角色");
        }
        if (code.StartsWith("UNKNOWN_PHASE_MATERIAL:", StringComparison.Ordinal))
        {
            return ("待修正流程材料", "存在流程环节引用了未找到的线索材料");
        }
        if (code.StartsWith("UNKNOWN_SUBMISSION_MATERIAL:", StringComparison.Ordinal))
        {
            return ("待修正解锁材料", "存在环节提交引用了未找到的解锁材料");
        }
        if (code.StartsWith("PHASE_RULE_MISSING_MATERIALS:", StringComparison.Ordinal))
        {
            return ("待补全规则材料", "存在流程规则未配置可发放材料");
        }
        if (code.StartsWith("PHASE_RULE_EMPTY_CARDS:", StringComparison.Ordinal))
        {
            return ("待补全线索卡", "存在流程规则缺少可用线索卡");
        }
        return ("待修正包校验", "剧本包静态校验未通过，请在导入向导中核对");
    }

    public static PcLibraryPreview Create(LibraryPackageRow row)
    {
        ArgumentNullException.ThrowIfNull(row);
        var package = row.Package;
        var ready = row.CanStart && package.Validation == PackageValidationState.Ready;
        var (_, blockers) = DescribeReadiness(row);
        var synopsis = ready && !string.IsNullOrWhiteSpace(package.PublicSynopsis?.Text)
            ? package.PublicSynopsis!.Text.Trim()
            : null;
        var introductions = ready ? package.Tablet?.PublicRoleIntroductions : null;
        var roles = package.Roles.Select((role, index) =>
        {
            string? description = null;
            if (introductions is not null && introductions.TryGetValue(role.RoleId, out var entry) &&
                !string.IsNullOrWhiteSpace(entry.Description))
                description = entry.Description;
            return new PcPreviewRole(string.IsNullOrWhiteSpace(role.RoleId) ? $"角色 {index + 1:00}" : role.RoleId, description);
        }).ToArray();
        var phases = package.Phases.Select((phase, index) =>
            new PcPreviewPhase(string.IsNullOrWhiteSpace(phase.Title) ? $"流程环节 {index + 1}" : phase.Title)).ToArray();
        var inventory = package.ImportInventory is { } inv
            ? new PcImportInventory(
                inv.FolderFileCount,
                inv.UniqueZipMemberCount,
                inv.Entries.Select(entry =>
                {
                    var leaf = entry.RelativePath.Split('/').LastOrDefault(s => s.Length > 0) ?? entry.RelativePath;
                    return new PcInventoryEntry(
                        leaf,
                        entry.RelativePath,
                        entry.Disposition.ToString(),
                        ImportInventoryLabels.LabelFor(entry.Disposition),
                        entry.Reason,
                        entry.DuplicateSources,
                        entry.AssignedRoleId,
                        entry.IsUnused ? true : null);
                }).ToArray())
            : null;
        var errataDocs = package.ImportInventory?.ErrataDocuments is { Count: > 0 } errata
            ? errata.Select(e => new PcErrataDocument(e.Title, e.PlainText, e.SourceRelativePath)).ToArray()
            : null;
        PcBgmSummary? bgmSummary = null;
        if (BgmTracksOf(package) is { Count: > 0 } bgmTracks)
        {
            var tracks = bgmTracks
                .OrderBy(t => t.Index)
                .Select(track =>
                {
                    var usedPhases = new List<string>();
                    if (!string.IsNullOrWhiteSpace(track.MatchedAudioRelativePath))
                    {
                        var normTrackPath = track.MatchedAudioRelativePath.Replace('\\', '/').Trim();
                        var matchedFile = System.IO.Path.GetFileName(normTrackPath);
                        foreach (var phase in package.Phases)
                        {
                            var usesTrack = (phase.AudioCues ?? []).Any(cue =>
                                string.Equals(cue.Kind, "bgm", StringComparison.OrdinalIgnoreCase) &&
                                !cue.IsSpoilerCue &&
                                !cue.IsPrivateCue &&
                                !string.IsNullOrWhiteSpace(cue.RelativePath) &&
                                (string.Equals(cue.RelativePath.Replace('\\', '/').Trim(), normTrackPath, StringComparison.OrdinalIgnoreCase) ||
                                 string.Equals(System.IO.Path.GetFileName(cue.RelativePath.Replace('\\', '/').Trim()), matchedFile, StringComparison.OrdinalIgnoreCase)));
                            if (usesTrack && !usedPhases.Contains(phase.Title, StringComparer.Ordinal))
                            {
                                usedPhases.Add(phase.Title);
                            }
                        }
                    }

                    var previewAudioUrl = !string.IsNullOrWhiteSpace(track.MatchedAudioRelativePath)
                        ? PcAudioResource.BuildLibraryTrackUrl(package.PackageId, package.Identity, track.Index)
                        : null;

                    return new PcBgmTrackDetail(
                        track.Index,
                        track.Title,
                        track.Artist,
                        track.MatchedAudioRelativePath,
                        usedPhases,
                        usedPhases.Count == 0,
                        previewAudioUrl);
                })
                .ToArray();
            var unmatched = bgmTracks
                .Where(t => string.IsNullOrWhiteSpace(t.MatchedAudioRelativePath))
                .OrderBy(t => t.Index)
                .Select(t => t.Title)
                .ToArray();
            bgmSummary = new PcBgmSummary(tracks, unmatched, package.ImportInventory?.Bgm?.SimpleVersionRawText);
        }

        return new PcLibraryPreview(new PcPackageKey(package.PackageId, package.Version, package.Identity),
            package.Title, package.PlayerCount, package.Materials.Count, ready, synopsis, roles, phases, blockers,
            inventory, errataDocs, bgmSummary);
    }

    /// <summary>官方歌单；没认出歌单时，按环节先后列出流程里要放的歌，曲名取自「歌手 - 曲名」式的文件名。剧透和私有音频不列。</summary>
    internal static IReadOnlyList<BgmTrackEntry> BgmTracksOf(ScriptPackage package)
    {
        if (package.ImportInventory?.Bgm is { Tracks.Count: > 0 } bgm) return bgm.Tracks;
        return package.Phases
            .SelectMany(phase => phase.AudioCues ?? [])
            .Where(cue => string.Equals(cue.Kind, "bgm", StringComparison.OrdinalIgnoreCase) &&
                !cue.IsPrivateCue && !string.IsNullOrWhiteSpace(cue.RelativePath))
            .Select(cue => cue.RelativePath.Replace('\\', '/').Trim())
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Select((path, index) =>
            {
                var name = System.IO.Path.GetFileNameWithoutExtension(path);
                var cut = name.IndexOf(" - ", StringComparison.Ordinal);
                return new BgmTrackEntry
                {
                    Index = index + 1,
                    Title = cut > 0 ? name[(cut + 3)..].Trim() : name,
                    Artist = cut > 0 ? name[..cut].Trim() : string.Empty,
                    MatchedAudioRelativePath = path,
                };
            })
            .ToArray();
    }

    /// <summary>Tablet lobby whitelist. Reuse the desktop preview's approval checks;
    /// never serialize its phase list, source references, material counts or package key.</summary>
    public static TabletPackageOption CreateTabletOption(LibraryPackageRow row)
    {
        var preview = Create(row);
        var package = row.Package;
        var assetsDir = string.IsNullOrWhiteSpace(row.FilePath) ? null : TabletMaterials.AssetsDirectory(row.FilePath);
        var roles = preview.Roles.Select((role, index) =>
        {
            if (string.IsNullOrWhiteSpace(role.Description)) return null;
            var image = assetsDir is not null
                ? PublicIntroService.TryRenderRoleImageDataUrl(package, package.Roles[index].RoleId, assetsDir, 360)
                : null;
            return new TabletPublicPreviewRole(role.Name, role.Description, image);
        }).OfType<TabletPublicPreviewRole>().ToArray();
        // ScriptPackage currently has no approved duration field; never estimate from private material.
        return new TabletPackageOption(package.PackageId, preview.Title, preview.PlayerCount,
            DurationMinutes: null, Synopsis: preview.Synopsis, Roles: roles);
    }

    public static PcLibraryPreview? Find(IReadOnlyList<LibraryPackageRow> rows, PcPackageKey key)
    {
        var match = MatchSingle(rows, key);
        return match is null ? null : Create(match);
    }

    public static PcLibraryIntroReview CreateIntroReview(LibraryPackageRow row)
    {
        ArgumentNullException.ThrowIfNull(row);
        var package = row.Package;
        var syn = package.PublicSynopsis;
        var synStatus = syn is null || string.IsNullOrWhiteSpace(syn.Text)
            ? "missing"
            : syn.IsConfirmed ? "confirmed" : "pending";
        var synSources = (syn?.Sources ?? [])
            .Select(s => new PcIntroSource(
                s.FileId,
                string.IsNullOrWhiteSpace(s.FileName) ? s.FileId : s.FileName,
                s.PageNumber,
                PublicIntroService.TryGetExistingSourceThumbnailUrl(package, s.FileId, s.PageNumber)))
            .ToArray();

        var assetsDir = string.IsNullOrWhiteSpace(row.FilePath) ? null : TabletMaterials.AssetsDirectory(row.FilePath);
        var intros = package.Tablet?.PublicRoleIntroductions;
        var roles = package.Roles.Select(role =>
        {
            TabletPublicRoleIntroduction? entry = null;
            var hasEntry = intros is not null && intros.TryGetValue(role.RoleId, out entry);
            var desc = hasEntry && !string.IsNullOrWhiteSpace(entry!.Description) ? entry.Description : null;
            var status = desc is null
                ? "missing"
                : entry!.ApprovedForSelection && entry.Status != PublicIntroStatus.PendingReview
                    ? "confirmed"
                    : "pending";
            var imageUrl = assetsDir is not null && hasEntry && !string.IsNullOrWhiteSpace(entry!.ImageAssetId)
                ? PublicIntroService.TryRenderRoleImageDataUrl(package, role.RoleId, assetsDir, 360)
                : null;
            var sources = (entry?.Sources ?? [])
                .Select(s => new PcIntroSource(
                    s.FileId,
                    string.IsNullOrWhiteSpace(s.FileName) ? s.FileId : s.FileName,
                    s.PageNumber,
                    PublicIntroService.TryGetExistingSourceThumbnailUrl(package, s.FileId, s.PageNumber)))
                .ToArray();
            return new PcIntroRoleReview(role.RoleId, role.RoleId, desc, status, imageUrl, sources);
        }).ToArray();

        IReadOnlyList<PcRoleStagePlan>? roleReadingStages = null;
        if (assetsDir is not null && package.Tablet is { AssetRootFingerprint.Length: > 0 } tabletManifest)
        {
            try
            {
                var assetRoot = TabletPathValidation.ResolveAssetRoot(assetsDir, tabletManifest.AssetRootFingerprint);
                var stopCachePath = System.IO.Path.Combine(assetRoot, "stop-points.json");
                var cachedPlans = RoleStopPointAnalyzer.LoadAllFromCache(stopCachePath);
                var rolePages = RoleBookSourceIndex.For(package).Pages;
                var plans = new List<PcRoleStagePlan>(package.Roles.Count);
                foreach (var role in package.Roles)
                {
                    var totalPages = rolePages.TryGetValue(role.RoleId, out var rp) ? rp.Count : 0;
                    if (cachedPlans.TryGetValue(role.RoleId, out var plan) &&
                        plan.Stages.Count > 0 &&
                        RoleStopPointAnalyzer.IsTrustedSource(plan.Source))
                    {
                        plans.Add(new PcRoleStagePlan(
                            role.RoleId,
                            plan.TotalPages > 0 ? plan.TotalPages : totalPages,
                            plan.Source,
                            plan.Stages.Select(s => new PcRoleStageItem(
                                s.StageIndex, s.Label, s.StartPage, s.EndPage, s.StopEvidence)).ToArray()));
                    }
                    else
                    {
                        plans.Add(new PcRoleStagePlan(role.RoleId, totalPages, RoleStopPointAnalyzer.SourceUndetermined, []));
                    }
                }
                roleReadingStages = plans;
            }
            catch (Exception)
            {
                roleReadingStages = null;
            }
        }

        var (handbookSources, truthSources, roleBookSources) = BuildOriginalPageLists(package);

        return new PcLibraryIntroReview(
            new PcPackageKey(package.PackageId, package.Version, package.Identity),
            syn?.Text,
            synStatus,
            synSources,
            roles)
        {
            ClueSources = LibraryClueSources.For(row).BuildSourcesWithCurrentCache(),
            HandbookSources = handbookSources.Count > 0 ? handbookSources : null,
            TruthSources = truthSources.Count > 0 ? truthSources : null,
            RoleBookSources = roleBookSources.Count > 0 ? roleBookSources : null,
            RoleReadingStages = roleReadingStages,
        };
    }

    public static PcLibraryIntroReview? FindIntroReview(IReadOnlyList<LibraryPackageRow> rows, PcPackageKey key)
    {
        var match = MatchSingle(rows, key);
        return match is null ? null : CreateIntroReview(match);
    }

    private const int OriginalPageThumbnailMaxLongEdge = 1200;
    private static readonly WicTabletImageScaler OriginalPageScaler = new();

    public static PcSourceThumbnail? RenderSourceThumbnail(
        IReadOnlyList<LibraryPackageRow> rows,
        PcPackageKey key,
        string fileId,
        int pageNumber)
    {
        var match = MatchSingle(rows, key);
        if (match is null) return null;
        var url = LibraryClueSources.IsClue(fileId)
            ? LibraryClueSources.For(match).TryGetOrCreateUrl(match, fileId, pageNumber)
            : PublicIntroService.TryGetOrCreateSourceThumbnailUrl(match.Package, fileId, pageNumber)
              ?? TryGetOrCreatePackageSourceThumbnailUrl(match.Package, fileId, pageNumber);
        return url is null ? null : new PcSourceThumbnail(url);
    }

    /// <summary>
    /// 电脑端看原件：列出本包组织者手册、真相、角色本的整本原件页索引，
    /// 只返回文件显示名（绝不泄露本机 PrivatePath 全路径）与已缓存的缩略图地址。
    /// </summary>
    private static (IReadOnlyList<PcIntroSource> Handbook, IReadOnlyList<PcIntroSource> Truth, IReadOnlyList<PcIntroSource> RoleBooks)
        BuildOriginalPageLists(ScriptPackage package)
    {
        if (package.SourceFiles.Count == 0)
        {
            return ([], [], []);
        }

        var filesById = package.SourceFiles.ToDictionary(f => f.FileId, StringComparer.Ordinal);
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

        var truthSpanIds = package.Segments
            .Where(s => s.Visibility == SegmentVisibility.Truth)
            .SelectMany(s => s.SourceSpanIds)
            .ToHashSet(StringComparer.Ordinal);
        var truthPageKeys = truthSpanIds
            .Where(spans.ContainsKey)
            .Select(id => (spans[id].FileId, spans[id].PageNumber))
            .ToHashSet();

        static string SafeFileName(SourceFile file)
        {
            var leaf = Path.GetFileName(file.PrivatePath);
            return string.IsNullOrWhiteSpace(leaf) ? file.FileId : leaf;
        }

        static string? ExistingThumbUrl(SourceFile file, int pageNumber) =>
            string.IsNullOrWhiteSpace(file.ContentHash)
                ? null
                : SourceThumbnailCache.TryGetExistingUrl(file.ContentHash, pageNumber, OriginalPageThumbnailMaxLongEdge);

        var handbook = new List<PcIntroSource>();
        var truth = new List<PcIntroSource>();
        foreach (var file in package.SourceFiles)
        {
            var fileName = SafeFileName(file);
            for (var page = 1; page <= file.PageCount; page++)
            {
                var key = (file.FileId, page);
                if (truthPageKeys.Contains(key))
                {
                    truth.Add(new PcIntroSource(file.FileId, fileName, page, ExistingThumbUrl(file, page)));
                }

                if (!rolePages.Contains(key) && !materialPages.Contains(key) && segmentPages.Contains(key))
                {
                    handbook.Add(new PcIntroSource(file.FileId, fileName, page, ExistingThumbUrl(file, page)));
                }
            }
        }

        var roleBooks = new List<PcIntroSource>();
        foreach (var role in package.Roles)
        {
            var seen = new HashSet<(string FileId, int PageNumber)>();
            foreach (var spanId in role.SourceSpanIds)
            {
                if (!spans.TryGetValue(spanId, out var span)) continue;
                var key = (span.FileId, span.PageNumber);
                if (truthSpanIds.Contains(spanId) || truthPageKeys.Contains(key)) continue;
                if (!seen.Add(key) || !filesById.TryGetValue(span.FileId, out var file)) continue;
                roleBooks.Add(new PcIntroSource(
                    file.FileId,
                    SafeFileName(file),
                    span.PageNumber,
                    ExistingThumbUrl(file, span.PageNumber),
                    role.RoleId));
            }
        }

        return (handbook, truth, roleBooks);
    }

    /// <summary>
    /// 电脑端本包原件只读渲染：严格校验 fileId 属于当前剧本包 SourceFiles、页码在合法范围内且 SHA-256 一致，
    /// 不放宽 PublicIntroService.IsAllowedSource 的平板公开白名单。
    /// </summary>
    private static string? TryGetOrCreatePackageSourceThumbnailUrl(ScriptPackage package, string fileId, int pageNumber)
    {
        if (string.IsNullOrWhiteSpace(fileId) || pageNumber < 1) return null;
        var file = package.SourceFiles.FirstOrDefault(f => string.Equals(f.FileId, fileId, StringComparison.Ordinal));
        if (file is null || pageNumber > file.PageCount || string.IsNullOrWhiteSpace(file.ContentHash) ||
            string.IsNullOrWhiteSpace(file.PrivatePath) || !File.Exists(file.PrivatePath))
        {
            return null;
        }

        return SourceThumbnailCache.GetOrCreateUrl(
            file.ContentHash,
            pageNumber,
            OriginalPageThumbnailMaxLongEdge,
            () => RenderPackageSourcePageJpegBytes(file, pageNumber));
    }

    private static byte[]? RenderPackageSourcePageJpegBytes(SourceFile file, int pageNumber)
    {
        try
        {
            using (var stream = File.OpenRead(file.PrivatePath))
            {
                var actualHash = Convert.ToHexStringLower(SHA256.HashData(stream));
                if (!string.Equals(actualHash, file.ContentHash, StringComparison.OrdinalIgnoreCase))
                {
                    return null;
                }
            }

            var fileBytes = PublicIntroService.TryRenderSourcePageBytes(file, pageNumber);
            if (fileBytes is null || fileBytes.Length == 0)
            {
                return null;
            }

            var contentType = ScriptFileTypes.IsPdf(file.PrivatePath)
                ? "image/png"
                : Path.GetExtension(file.PrivatePath).ToLowerInvariant() switch
                {
                    ".jpg" or ".jpeg" => "image/jpeg",
                    ".webp" => "image/webp",
                    _ => "image/png",
                };

            return OriginalPageScaler.ScaleToTabletJpeg(
                fileBytes,
                contentType,
                maxLongEdge: OriginalPageThumbnailMaxLongEdge,
                quality: 85).Bytes;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or
            InvalidOperationException or NotSupportedException or OverflowException or
            System.Runtime.InteropServices.ExternalException or System.Security.SecurityException)
        {
            return null;
        }
    }

    public static LibraryPackageRow? MatchSingle(IReadOnlyList<LibraryPackageRow> rows, PcPackageKey key)
    {
        // Resolve only against the loaded catalog; no caller-controlled file access.
        var matches = rows.Where(row => row.Package.PackageId == key.PackageId &&
            row.Package.Version == key.PackageVersion && row.Package.Identity == key.Identity).Take(2).ToArray();
        return matches.Length == 1 ? matches[0] : null;
    }
}
