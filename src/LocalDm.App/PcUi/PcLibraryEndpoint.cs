using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Serialization;
using LocalDm.App.ViewModels;
using LocalDm.Core.Diagnostics;

namespace LocalDm.App.PcUi;

public sealed record PcLibraryRow(PcPackageKey Key, string Title, int PlayerCount, bool CanStart, long? LastPlayedAt = null,
    [property:JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? CoverUrl = null,
    [property:JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? AccentColor = null,
    [property:JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ReadinessSummary = null);

/// <summary>Read-only endpoint for the loaded desktop catalog. Invoke on the host UI thread.
/// Public covers are pre-rendered; rows recheck their local approval before release.
/// No arbitrary file lookup, mutation or dispatch; rejected messages receive no data.
/// The WebView host must independently enforce top-level navigation and lifetime.</summary>
public sealed class PcLibraryEndpoint(Guid epoch, Func<IReadOnlyList<LibraryPackageRow>> catalog,
    Func<PcRequest, object?>? dispatch = null, Func<IReadOnlyDictionary<string, long>>? lastPlayedLookup = null
#if DEBUG
    , string? devOrigin = null
#endif
    , Func<IReadOnlyList<QuarantinedPackageEntry>>? quarantinedLookup = null
    )
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    // 只取命令名和版本号，不记载荷：载荷里可能有玩家发言
    private static string Describe(string? json)
    {
        try
        {
            if (json is null || json.Length > 65536) return "命令=? 前端版本=?";
            using var doc = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = 8 });
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return "命令=? 前端版本=?";
            var command = root.TryGetProperty("command", out var c) && c.ValueKind == JsonValueKind.String ? c.GetString() : null;
            var revision = root.TryGetProperty("revision", out var r) && r.ValueKind == JsonValueKind.Number && r.TryGetInt64(out var n) ? n.ToString() : "?";
            return $"命令={(command is { Length: <= 40 } && command.All(c => char.IsAsciiLetterOrDigit(c) || c is '.' or '-') ? command : "?")} 前端版本={revision}";
        }
        catch (JsonException) { return "命令=? 前端版本=?"; }
    }
#if DEBUG
    private readonly PcIpcGuard _guard = new(epoch, devOrigin);
#else
    private readonly PcIpcGuard _guard = new(epoch);
#endif
    public bool NeedsEpochRotation => _guard.NeedsEpochRotation;

    public string? Handle(string? sender, string? topDocument, long revision, string? json)
    {
        if (!_guard.TryAccept(sender, topDocument, revision, json, out var parsed, out var rejection))
        {
            // 被拒的命令不回复，前端只能显示兜底提示；留下原因才能查"点了没反应"
            RunLog.Write("PcIpc", $"拒绝 {rejection} {Describe(json)} 宿主版本={revision}");
            return null;
        }
        var request = parsed!;
        if (!IsLibraryReadCommand(request.Command))
        {
            if (dispatch is null) return null;
            return ExecuteDispatch(request);
        }

        IReadOnlyList<LibraryPackageRow> rows;
        IReadOnlyDictionary<string, long>? lastPlayed;
        try
        {
            rows = catalog();
            lastPlayed = request.Command == PcCommand.LibraryList ? lastPlayedLookup?.Invoke() : null;
        }
        catch (Exception)
        {
            return Error(request, "operation-failed");
        }

        return ExecuteLibraryRead(request, rows, lastPlayed);
    }

    public Task<string?> HandleAsync(
        string? sender,
        string? topDocument,
        long revision,
        string? json,
        CancellationToken cancellationToken = default)
    {
        if (!_guard.TryAccept(sender, topDocument, revision, json, out var parsed, out var rejection))
        {
            // 被拒的命令不回复，前端只能显示兜底提示；留下原因才能查"点了没反应"
            RunLog.Write("PcIpc", $"拒绝 {rejection} {Describe(json)} 宿主版本={revision}");
            return Task.FromResult<string?>(null);
        }

        var request = parsed!;
        if (!IsLibraryReadCommand(request.Command))
        {
            if (dispatch is null) return Task.FromResult<string?>(null);
            return Task.FromResult<string?>(ExecuteDispatch(request));
        }

        // 在调用线程（WPF UI 线程）完成轻量目录快照捕获，再把投影与缩略图渲染卸载到后台线程池。
        IReadOnlyList<LibraryPackageRow> rows;
        IReadOnlyDictionary<string, long>? lastPlayed;
        try
        {
            rows = catalog().ToArray();
            lastPlayed = request.Command == PcCommand.LibraryList ? lastPlayedLookup?.Invoke() : null;
        }
        catch (Exception)
        {
            return Task.FromResult<string?>(Error(request, "operation-failed"));
        }

        return Task.Run<string?>(() =>
        {
            cancellationToken.ThrowIfCancellationRequested();
            return ExecuteLibraryRead(request, rows, lastPlayed);
        }, cancellationToken);
    }

    private static bool IsLibraryReadCommand(PcCommand command) =>
        command is PcCommand.LibraryList
            or PcCommand.LibraryPreview
            or PcCommand.LibraryIntroReview
            or PcCommand.LibraryPreviewSource;

    private string ExecuteDispatch(PcRequest request)
    {
        object? data;
        try
        {
            data = dispatch?.Invoke(request);
        }
        catch (Exception)
        {
            // Do not serialize exceptions, local paths, or raw package data.
            return Error(request, "operation-failed");
        }

        return SerializeOutcome(request, data);
    }

    private string ExecuteLibraryRead(
        PcRequest request,
        IReadOnlyList<LibraryPackageRow> rows,
        IReadOnlyDictionary<string, long>? lastPlayed)
    {
        object? data;
        IReadOnlyList<QuarantinedPackageEntry>? quarantined = null;
        try
        {
            if (request.Command == PcCommand.LibraryList)
            {
                data = BuildLibraryRows(rows, lastPlayed);
                quarantined = ResolveQuarantinedPackages(rows);
            }
            else
            {
                data = request.Command switch
                {
                    PcCommand.LibraryPreview when request.Package is { } key => LibraryPreviewProjection.Find(rows, key),
                    PcCommand.LibraryIntroReview when request.Package is { } key => LibraryPreviewProjection.FindIntroReview(rows, key),
                    PcCommand.LibraryPreviewSource when request.SourcePreview is { } src => LibraryPreviewProjection.RenderSourceThumbnail(rows, src.Package, src.FileId, src.PageNumber),
                    _ => null,
                };
            }
        }
        catch (Exception)
        {
            // Do not serialize exceptions, local paths, or raw package data.
            return Error(request, "operation-failed");
        }

        if (request.Command == PcCommand.LibraryList && data is PcLibraryRow[] libraryRows)
        {
            var quarantinedList = quarantined ?? Array.Empty<QuarantinedPackageEntry>();
            return JsonSerializer.Serialize(new
            {
                version = 1,
                requestId = request.RequestId,
                epoch = request.Epoch,
                revision = request.Revision,
                ok = true,
                data = libraryRows,
                quarantinedCount = quarantinedList.Count,
                quarantinedPackages = quarantinedList.Select(q => new
                {
                    fileName = q.FileName,
                    reasonCode = q.ReasonCode,
                    publicReason = q.PublicReason,
                }).ToArray(),
            }, Json);
        }

        return SerializeOutcome(request, data);
    }

    private static readonly string[] CompanionJsonSuffixes =
    [
        ".flow.json",
        ".tablet.json",
        ".tablet.private.json",
        ".clue-groups.json",
        ".stop-points.json",
    ];

    private static bool IsCompanionJsonFile(string path) =>
        CompanionJsonSuffixes.Any(suffix => path.EndsWith(suffix, StringComparison.OrdinalIgnoreCase));

    private IReadOnlyList<QuarantinedPackageEntry> ResolveQuarantinedPackages(IReadOnlyList<LibraryPackageRow> rows)
    {
        if (quarantinedLookup is not null)
        {
            return quarantinedLookup() ?? Array.Empty<QuarantinedPackageEntry>();
        }

        var packagesDir = rows
            .Select(r => string.IsNullOrWhiteSpace(r.FilePath) ? null : Path.GetDirectoryName(r.FilePath))
            .FirstOrDefault(d => !string.IsNullOrWhiteSpace(d));

        if (string.IsNullOrWhiteSpace(packagesDir))
        {
            var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            if (!string.IsNullOrWhiteSpace(localAppData))
            {
                packagesDir = Path.Combine(localAppData, "LocalDm", "packages");
            }
        }

        if (string.IsNullOrWhiteSpace(packagesDir) || !Directory.Exists(packagesDir))
        {
            return Array.Empty<QuarantinedPackageEntry>();
        }

        var loadedFileNames = new HashSet<string>(
            rows.Select(r => Path.GetFileName(r.FilePath)).Where(n => !string.IsNullOrWhiteSpace(n)),
            StringComparer.OrdinalIgnoreCase);

        var found = new List<QuarantinedPackageEntry>();
        string[] files;
        try
        {
            files = Directory.GetFiles(packagesDir, "*.json");
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return [new QuarantinedPackageEntry("packages", "DIRECTORY_UNREADABLE", "剧本包目录暂时无法读取，原文件未改动")];
        }

        foreach (var file in files)
        {
            if (IsCompanionJsonFile(file)) continue;
            var fileName = Path.GetFileName(file);
            if (loadedFileNames.Contains(fileName)) continue;
            try
            {
                using var stream = File.OpenRead(file);
                using var doc = JsonDocument.Parse(stream);
                var root = doc.RootElement;
                if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("packageId", out _))
                {
                    found.Add(new QuarantinedPackageEntry(fileName, "CORRUPT_STRUCTURE", "剧本包结构异常或缺少必要字段，已跳过"));
                }
            }
            catch (JsonException)
            {
                found.Add(new QuarantinedPackageEntry(fileName, "INVALID_JSON", "剧本包 JSON 格式损坏或截断，已跳过"));
            }
            catch (UnauthorizedAccessException)
            {
                found.Add(new QuarantinedPackageEntry(fileName, "ACCESS_DENIED", "剧本包文件无读取权限，已跳过"));
            }
            catch (IOException)
            {
                found.Add(new QuarantinedPackageEntry(fileName, "FILE_LOCKED_OR_IO", "剧本包文件正被占用或读取失败，已跳过"));
            }
        }

        return found;
    }

    private static string SerializeOutcome(PcRequest request, object? data)
    {
        if (data is null) return Error(request, "not-found-or-rejected");
        return JsonSerializer.Serialize(new { version = 1, requestId = request.RequestId,
            epoch = request.Epoch, revision = request.Revision, ok = true, data }, Json);
    }

    private static PcLibraryRow[] BuildLibraryRows(
        IReadOnlyList<LibraryPackageRow> rows,
        IReadOnlyDictionary<string, long>? lastPlayed)
    {
        return rows.Select(row =>
        {
            long? playedAt = lastPlayed is not null && lastPlayed.TryGetValue(row.Package.PackageId, out var ts) ? ts : null;
            var cover = row.ApprovedCover;
            var readinessSummary = row.HasValidPrecomputedReadiness
                ? row.PrecomputedReadinessSummary
                : LibraryPreviewProjection.DescribeReadiness(row).Summary;
            return new PcLibraryRow(
                new PcPackageKey(row.Package.PackageId, row.Package.Version, row.Package.Identity),
                row.Package.Title, row.Package.PlayerCount,
                row.CanStart && row.Package.Validation == LocalDm.Core.Domain.PackageValidationState.Ready,
                playedAt, cover?.Url, cover?.Palette?.Dark.High, readinessSummary);
        }).ToArray();
    }

    private static string Error(PcRequest request, string error) =>
        JsonSerializer.Serialize(new { version = 1, requestId = request.RequestId,
            epoch = request.Epoch, revision = request.Revision, ok = false, error }, Json);
}
