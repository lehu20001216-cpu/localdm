using System;
using System.Collections.Generic;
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
        if (request.Command is not (PcCommand.LibraryList or PcCommand.LibraryPreview or PcCommand.LibraryIntroReview or PcCommand.LibraryPreviewSource) && dispatch is null) return null;
        object? data;
        try
        {
            IReadOnlyList<LibraryPackageRow> rows = request.Command is PcCommand.LibraryList or PcCommand.LibraryPreview or PcCommand.LibraryIntroReview or PcCommand.LibraryPreviewSource ? catalog() : [];
            data = request.Command switch
            {
                PcCommand.LibraryList => BuildLibraryRows(rows),
                PcCommand.LibraryPreview when request.Package is { } key => LibraryPreviewProjection.Find(rows, key),
                PcCommand.LibraryIntroReview when request.Package is { } key => LibraryPreviewProjection.FindIntroReview(rows, key),
                PcCommand.LibraryPreviewSource when request.SourcePreview is { } src => LibraryPreviewProjection.RenderSourceThumbnail(rows, src.Package, src.FileId, src.PageNumber),
                _ => dispatch?.Invoke(request),
            };
        }
        catch (Exception)
        {
            // Do not serialize exceptions, local paths, or raw package data.
            return Error(request, "operation-failed");
        }
        if (data is null) return Error(request, "not-found-or-rejected");
        return JsonSerializer.Serialize(new { version = 1, requestId = request.RequestId,
            epoch = request.Epoch, revision = request.Revision, ok = true, data }, Json);
    }

    private PcLibraryRow[] BuildLibraryRows(IReadOnlyList<LibraryPackageRow> rows)
    {
        var lastPlayed = lastPlayedLookup?.Invoke();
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
