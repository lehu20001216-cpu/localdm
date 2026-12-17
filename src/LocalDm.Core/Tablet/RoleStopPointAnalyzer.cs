using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using LocalDm.Core.Ports;
using LocalDm.Core.Storage;

namespace LocalDm.Core.Tablet;

/// <summary>角色本的一个连续阅读阶段区间（1 起页码，含起止页）。</summary>
public sealed record RoleReadingStage
{
    public required int StageIndex { get; init; }

    public required string StageId { get; init; }

    public required string Label { get; init; }

    public required int StartPage { get; init; }

    public required int EndPage { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? StopEvidence { get; init; }
}

/// <summary>角色本停读点分析输入页。</summary>
public sealed record RoleStopPointPageInput(int PageNumber, string Text);

/// <summary>单个角色本的完整停读点与阅读区间方案。</summary>
public sealed record RoleStopPointPlan
{
    public const int CurrentSchemaVersion = 1;

    public int SchemaVersion { get; init; } = CurrentSchemaVersion;

    public required string RoleId { get; init; }

    public required int TotalPages { get; init; }

    public required string ContentFingerprint { get; init; }

    /// <summary>来源：ai / heuristic / reviewed。</summary>
    public required string Source { get; init; }

    public required IReadOnlyList<RoleReadingStage> Stages { get; init; }
}

/// <summary>
/// 角色本停读点识别器：优先调用现有 <see cref="IMagpieGateway"/> 结构化 JSON 识别，
/// 绑定内容指纹写入本地缓存；无可用 AI 或返回异常时自动退回确定性规则识别。
/// 所有输出区间保证连续、不重叠、严格单调递增，并完整覆盖 1..TotalPages。
/// </summary>
public sealed class RoleStopPointAnalyzer
{
    public const string SystemPrompt =
        """
        你在为一个线下剧本杀阅读器识别角色本中的「阶段停读点」。
        输入给出一个角色本每一页的页码和文字摘要。请找出所有表示「当前阶段阅读到此结束，需要等待主持人指令才能继续往后翻页」的停读边界页（例如“请停止阅读”、“此处停读”、“请勿继续翻页”、“等待主持人指令”、“第一幕结束”等）。

        严格遵守以下规则：
        1. 输出必须是严格 JSON，不要输出任何额外说明文字。
        2. stages 数组按页码严格递增排列，划分连续、不重叠的阅读区间，覆盖从第 1 页到最后一页。
        3. 每个区间包含：
           - label: 阶段标签（如识别出“第一幕”“第二幕”等幕次名则使用，否则使用“第 1 阶段”“第 2 阶段”）。
           - endPage: 该阶段的停读点所在页码（整数，1 <= endPage <= 总页数，且严格大于上一阶段的 endPage；最后一个阶段的 endPage 必须等于总页数）。
           - stopEvidence: 该页触发停读的原文短句依据（不超过 40 字，最后阶段若无明确停读语可为 null）。
        4. 如果全文没有任何停读提示，只输出 1 个阶段（endPage = 总页数）。

        JSON 格式：
        {
          "stages": [
            { "label": "第一幕", "endPage": 8, "stopEvidence": "第一幕结束，请停止阅读等待主持人指令" },
            { "label": "第二幕", "endPage": 15, "stopEvidence": "此处停读，请勿继续翻页" }
          ]
        }
        """;

    private static readonly JsonSerializerOptions CacheJsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        WriteIndented = true,
    };

    private static readonly Regex[] StopMarkerPatterns =
    [
        new(@"(?:请|到此|此处|这里|本阶段|本幕)?\s*(?:停止阅读|暂停阅读|停读|停止翻页|勿翻页|请勿继续翻页|不要继续翻页|请勿翻页|不要翻页|切勿翻页|不可继续阅读|禁止继续阅读)", RegexOptions.Compiled),
        new(@"等待\s*(?:主持人|主持|DM|dm|组织者)\s*(?:指令|通知|口令|发话|安排|继续)", RegexOptions.Compiled),
        new(@"第?[零〇一二两三四五六七八九十\d]+\s*[幕轮回合章阶段部分]\s*(?:结束|到此结束|完|阅读完毕|阅读结束)", RegexOptions.Compiled),
        new(@"(?:本幕|本轮|本阶段|本回合|上半场|下半场)\s*(?:结束|到此结束|阅读结束|停读)", RegexOptions.Compiled),
        new(@"(?:请合上剧本|合上剧本|以下内容请勿提前阅读|后面的内容请勿提前查看|未经允许请勿翻页)", RegexOptions.Compiled),
    ];

    private static readonly Regex StageLabelPattern = new(
        @"(第[零〇一二两三四五六七八九十\d]+[幕轮回合阶段章]|序幕|尾声|终章)",
        RegexOptions.Compiled);

    private readonly IMagpieGateway? _gateway;

    public RoleStopPointAnalyzer(IMagpieGateway? gateway = null) => _gateway = gateway;

    public static string ComputeContentFingerprint(
        string packageIdentity,
        string roleId,
        IReadOnlyList<RoleStopPointPageInput> pages)
    {
        ArgumentNullException.ThrowIfNull(pages);
        var sb = new StringBuilder();
        sb.Append("stop-points:v").Append(RoleStopPointPlan.CurrentSchemaVersion).Append('|');
        sb.Append(packageIdentity ?? string.Empty).Append('|');
        sb.Append(roleId ?? string.Empty).Append('|');
        sb.Append(pages.Count);
        foreach (var page in pages.OrderBy(p => p.PageNumber))
        {
            sb.Append('\n').Append(page.PageNumber).Append(':').Append(page.Text ?? string.Empty);
        }

        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(sb.ToString())));
    }

    public async Task<RoleStopPointPlan> AnalyzeAsync(
        string roleId,
        IReadOnlyList<RoleStopPointPageInput> pages,
        string packageIdentity,
        string? modelId = null,
        string? modelProvider = null,
        string? cachePath = null,
        CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(roleId);
        ArgumentNullException.ThrowIfNull(pages);

        var orderedPages = NormalizeInputPages(pages);
        var fingerprint = ComputeContentFingerprint(packageIdentity, roleId, orderedPages);

        if (orderedPages.Count == 0)
        {
            return new RoleStopPointPlan
            {
                RoleId = roleId,
                TotalPages = 0,
                ContentFingerprint = fingerprint,
                Source = "heuristic",
                Stages = [],
            };
        }

        if (!string.IsNullOrWhiteSpace(cachePath) &&
            TryLoadFromCache(cachePath, roleId, fingerprint) is { } cached &&
            (_gateway is null || string.IsNullOrWhiteSpace(modelId) ||
             !string.Equals(cached.Source, "heuristic", StringComparison.OrdinalIgnoreCase)))
        {
            return cached;
        }

        RoleStopPointPlan? plan = null;
        if (_gateway is not null && !string.IsNullOrWhiteSpace(modelId))
        {
            try
            {
                var reply = await _gateway.CompleteAsync(
                    new MagpieCompletionRequest
                    {
                        ModelId = modelId,
                        ModelProvider = modelProvider,
                        Messages = BuildMessages(roleId, orderedPages),
                    },
                    cancellationToken).ConfigureAwait(false);

                plan = TryParseAiReply(reply, roleId, orderedPages.Count, fingerprint);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                plan = null;
            }
        }

        plan ??= AnalyzeFallback(roleId, orderedPages, packageIdentity);

        if (!string.IsNullOrWhiteSpace(cachePath))
        {
            SaveToCache(cachePath, plan);
        }

        return plan;
    }

    public static RoleStopPointPlan AnalyzeFallback(
        string roleId,
        IReadOnlyList<RoleStopPointPageInput> pages,
        string packageIdentity = "")
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(roleId);
        ArgumentNullException.ThrowIfNull(pages);

        var orderedPages = NormalizeInputPages(pages);
        var fingerprint = ComputeContentFingerprint(packageIdentity, roleId, orderedPages);
        if (orderedPages.Count == 0)
        {
            return new RoleStopPointPlan
            {
                RoleId = roleId,
                TotalPages = 0,
                ContentFingerprint = fingerprint,
                Source = "heuristic",
                Stages = [],
            };
        }

        var totalPages = orderedPages.Count;
        var rawStops = new List<(int EndPage, string? Label, string? Evidence)>();

        for (var i = 0; i < orderedPages.Count; i++)
        {
            var pageNum = i + 1;
            var text = orderedPages[i].Text ?? string.Empty;
            if (string.IsNullOrWhiteSpace(text))
            {
                continue;
            }

            if (TryFindStopMarker(text, out var evidence))
            {
                var detectedLabel = ExtractStageLabel(text);
                rawStops.Add((pageNum, detectedLabel, evidence));
            }
        }

        // 兜底：若没有任何停读标记，整本作为单一阶段 1..totalPages。
        var stages = BuildContiguousStages(totalPages, rawStops, orderedPages);
        return new RoleStopPointPlan
        {
            RoleId = roleId,
            TotalPages = totalPages,
            ContentFingerprint = fingerprint,
            Source = "heuristic",
            Stages = stages,
        };
    }

    public static RoleStopPointPlan? TryLoadFromCache(string cachePath, string roleId, string expectedFingerprint)
    {
        if (string.IsNullOrWhiteSpace(cachePath) || !File.Exists(cachePath))
        {
            return null;
        }

        try
        {
            var json = File.ReadAllText(cachePath, Encoding.UTF8);
            var doc = JsonSerializer.Deserialize<StopPointCacheDocument>(json, CacheJsonOptions);
            if (doc is null || doc.SchemaVersion != RoleStopPointPlan.CurrentSchemaVersion || doc.Roles is null)
            {
                return null;
            }

            if (!doc.Roles.TryGetValue(roleId, out var plan) || plan is null)
            {
                return null;
            }

            if (!string.Equals(plan.ContentFingerprint, expectedFingerprint, StringComparison.Ordinal) ||
                !ValidateContiguousStages(plan.Stages, plan.TotalPages))
            {
                return null;
            }

            return plan;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
        {
            return null;
        }
    }

    public static void SaveToCache(string cachePath, RoleStopPointPlan plan)
    {
        if (string.IsNullOrWhiteSpace(cachePath))
        {
            return;
        }

        ArgumentNullException.ThrowIfNull(plan);

        try
        {
            Dictionary<string, RoleStopPointPlan> roles;
            if (File.Exists(cachePath))
            {
                try
                {
                    var existing = JsonSerializer.Deserialize<StopPointCacheDocument>(
                        File.ReadAllText(cachePath, Encoding.UTF8), CacheJsonOptions);
                    roles = existing?.Roles is not null
                        ? new Dictionary<string, RoleStopPointPlan>(existing.Roles, StringComparer.Ordinal)
                        : new Dictionary<string, RoleStopPointPlan>(StringComparer.Ordinal);
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
                {
                    roles = new Dictionary<string, RoleStopPointPlan>(StringComparer.Ordinal);
                }
            }
            else
            {
                roles = new Dictionary<string, RoleStopPointPlan>(StringComparer.Ordinal);
            }

            roles[plan.RoleId] = plan;
            var doc = new StopPointCacheDocument
            {
                SchemaVersion = RoleStopPointPlan.CurrentSchemaVersion,
                Roles = roles,
            };
            AtomicFileWriter.WriteAllText(cachePath, JsonSerializer.Serialize(doc, CacheJsonOptions));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // 缓存写盘失败不应阻断阅读流程。
        }
    }

    public static bool ValidateContiguousStages(IReadOnlyList<RoleReadingStage>? stages, int totalPages)
    {
        if (totalPages == 0)
        {
            return stages is { Count: 0 };
        }

        if (stages is null || stages.Count == 0)
        {
            return false;
        }

        var expectedStart = 1;
        for (var i = 0; i < stages.Count; i++)
        {
            var stage = stages[i];
            if (stage is null ||
                stage.StageIndex != i + 1 ||
                stage.StartPage != expectedStart ||
                stage.EndPage < stage.StartPage ||
                stage.EndPage > totalPages ||
                string.IsNullOrWhiteSpace(stage.StageId) ||
                string.IsNullOrWhiteSpace(stage.Label))
            {
                return false;
            }

            expectedStart = stage.EndPage + 1;
        }

        return stages[^1].EndPage == totalPages;
    }

    public static IReadOnlyList<MagpieMessage> BuildMessages(string roleId, IReadOnlyList<RoleStopPointPageInput> pages)
    {
        var sb = new StringBuilder();
        sb.AppendLine($"角色：{roleId}");
        sb.AppendLine($"总页数：{pages.Count}");
        sb.AppendLine();
        for (var i = 0; i < pages.Count; i++)
        {
            var pageNum = i + 1;
            var text = (pages[i].Text ?? string.Empty).Trim();
            if (text.Length > 600)
            {
                // 保留页首与页尾，因为幕次标题常在页首、停读提示常在页尾。
                text = text[..260] + "\n...\n" + text[^280..];
            }

            sb.AppendLine($"[第 {pageNum} 页]");
            sb.AppendLine(string.IsNullOrWhiteSpace(text) ? "（无文字/纯图页）" : text);
            sb.AppendLine();
        }

        return
        [
            new MagpieMessage { Role = "system", Content = SystemPrompt },
            new MagpieMessage { Role = "user", Content = sb.ToString() },
        ];
    }

    private static RoleStopPointPlan? TryParseAiReply(
        string reply,
        string roleId,
        int totalPages,
        string fingerprint)
    {
        if (string.IsNullOrWhiteSpace(reply))
        {
            return null;
        }

        AiStopPointResponseDto? dto;
        try
        {
            dto = JsonSerializer.Deserialize<AiStopPointResponseDto>(StripCodeFence(reply), CacheJsonOptions);
        }
        catch (JsonException)
        {
            return null;
        }

        if (dto?.Stages is null || dto.Stages.Count == 0)
        {
            return null;
        }

        var stops = new List<(int EndPage, string? Label, string? Evidence)>();
        var lastEnd = 0;
        foreach (var item in dto.Stages)
        {
            if (item is null || item.EndPage <= lastEnd || item.EndPage > totalPages)
            {
                return null;
            }

            var label = string.IsNullOrWhiteSpace(item.Label) ? null : item.Label.Trim();
            var evidence = string.IsNullOrWhiteSpace(item.StopEvidence)
                ? null
                : TrimEvidence(item.StopEvidence);
            stops.Add((item.EndPage, label, evidence));
            lastEnd = item.EndPage;
        }

        var stages = BuildContiguousStages(totalPages, stops, null);
        if (!ValidateContiguousStages(stages, totalPages))
        {
            return null;
        }

        return new RoleStopPointPlan
        {
            RoleId = roleId,
            TotalPages = totalPages,
            ContentFingerprint = fingerprint,
            Source = "ai",
            Stages = stages,
        };
    }

    private static IReadOnlyList<RoleReadingStage> BuildContiguousStages(
        int totalPages,
        IReadOnlyList<(int EndPage, string? Label, string? Evidence)> stops,
        IReadOnlyList<RoleStopPointPageInput>? orderedPages)
    {
        var stages = new List<RoleReadingStage>();
        var start = 1;
        var stageIndex = 1;

        foreach (var stop in stops)
        {
            if (stop.EndPage < start || stop.EndPage > totalPages)
            {
                continue;
            }

            var label = ResolveStageLabel(stageIndex, stop.Label, orderedPages, start, stop.EndPage);
            stages.Add(new RoleReadingStage
            {
                StageIndex = stageIndex,
                StageId = $"stage-{stageIndex}",
                Label = label,
                StartPage = start,
                EndPage = stop.EndPage,
                StopEvidence = stop.Evidence,
            });
            start = stop.EndPage + 1;
            stageIndex++;
        }

        if (start <= totalPages)
        {
            var label = ResolveStageLabel(stageIndex, null, orderedPages, start, totalPages);
            stages.Add(new RoleReadingStage
            {
                StageIndex = stageIndex,
                StageId = $"stage-{stageIndex}",
                Label = label,
                StartPage = start,
                EndPage = totalPages,
                StopEvidence = null,
            });
        }

        return stages.AsReadOnly();
    }

    private static string ResolveStageLabel(
        int stageIndex,
        string? explicitLabel,
        IReadOnlyList<RoleStopPointPageInput>? pages,
        int startPage,
        int endPage)
    {
        if (!string.IsNullOrWhiteSpace(explicitLabel))
        {
            return explicitLabel.Trim();
        }

        if (pages is not null && startPage >= 1 && startPage <= pages.Count)
        {
            // 优先在区间首页找幕次标题。
            var headLabel = ExtractStageLabel(pages[startPage - 1].Text);
            if (!string.IsNullOrWhiteSpace(headLabel))
            {
                return headLabel;
            }

            if (endPage >= startPage && endPage <= pages.Count)
            {
                var tailLabel = ExtractStageLabel(pages[endPage - 1].Text);
                if (!string.IsNullOrWhiteSpace(tailLabel))
                {
                    return tailLabel;
                }
            }
        }

        return $"第 {stageIndex} 阶段";
    }

    private static bool TryFindStopMarker(string text, out string? evidence)
    {
        foreach (var pattern in StopMarkerPatterns)
        {
            var match = pattern.Match(text);
            if (match.Success)
            {
                evidence = ExtractEvidenceSentence(text, match.Index, match.Length);
                return true;
            }
        }

        evidence = null;
        return false;
    }

    private static string? ExtractStageLabel(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return null;
        }

        var match = StageLabelPattern.Match(text);
        return match.Success ? match.Groups[1].Value : null;
    }

    private static string ExtractEvidenceSentence(string text, int matchIndex, int matchLength)
    {
        var lineStart = text.LastIndexOf('\n', Math.Max(0, matchIndex));
        lineStart = lineStart < 0 ? 0 : lineStart + 1;
        var lineEnd = text.IndexOf('\n', Math.Min(text.Length, matchIndex + matchLength));
        if (lineEnd < 0)
        {
            lineEnd = text.Length;
        }

        var line = text[lineStart..lineEnd].Trim();
        return TrimEvidence(string.IsNullOrWhiteSpace(line) ? text.Substring(matchIndex, matchLength) : line);
    }

    private static string TrimEvidence(string raw)
    {
        var compact = Regex.Replace(raw.Trim(), @"\s+", " ");
        return compact.Length <= 48 ? compact : compact[..48];
    }

    private static IReadOnlyList<RoleStopPointPageInput> NormalizeInputPages(IReadOnlyList<RoleStopPointPageInput> pages) =>
        pages
            .OrderBy(p => p.PageNumber)
            .Select((p, idx) => new RoleStopPointPageInput(idx + 1, p.Text ?? string.Empty))
            .ToArray();

    private static string StripCodeFence(string reply)
    {
        var text = reply.Trim();
        if (!text.StartsWith("```", StringComparison.Ordinal))
        {
            return text;
        }

        var firstLineEnd = text.IndexOf('\n');
        if (firstLineEnd < 0)
        {
            return text;
        }

        var body = text[(firstLineEnd + 1)..];
        var fence = body.LastIndexOf("```", StringComparison.Ordinal);
        return fence >= 0 ? body[..fence].TrimEnd() : body;
    }

    private sealed class StopPointCacheDocument
    {
        public int SchemaVersion { get; set; }
        public Dictionary<string, RoleStopPointPlan>? Roles { get; set; }
    }

    private sealed class AiStopPointResponseDto
    {
        public List<AiStopPointStageDto>? Stages { get; set; }
    }

    private sealed class AiStopPointStageDto
    {
        public string? Label { get; set; }
        public int EndPage { get; set; }
        public string? StopEvidence { get; set; }
    }
}
