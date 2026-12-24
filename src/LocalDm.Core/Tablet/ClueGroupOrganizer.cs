using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using LocalDm.Core.Ports;
using LocalDm.Core.Storage;

namespace LocalDm.Core.Tablet;

/// <summary>线索分组整理输入。</summary>
public sealed record ClueGroupInput(
    string RawKey,
    int FirstSourceOrder = 0,
    IReadOnlyList<string>? SampleCardNames = null);

/// <summary>清洗重排后的单个线索分组。</summary>
public sealed record OrganizedClueGroup
{
    /// <summary>原始分组键/路径，仅作内部索引与筛选 ID，不直接展示给玩家。</summary>
    public required string RawKey { get; init; }

    /// <summary>清洗后的简洁中文展示名称（2–6 字，无路径斜杠与原始编号前缀）。</summary>
    public required string DisplayName { get; init; }

    /// <summary>按游戏流程推进顺序排列的序号（0 起，严格递增）。</summary>
    public required int SortOrder { get; init; }
}

/// <summary>整本剧本的线索分组整理方案（可持久化本地缓存）。</summary>
public sealed record ClueGroupOrganizationPlan
{
    public const int CurrentSchemaVersion = 1;

    public int SchemaVersion { get; init; } = CurrentSchemaVersion;

    public required string GroupsFingerprint { get; init; }

    /// <summary>来源：ai / heuristic。</summary>
    public required string Source { get; init; }

    public required IReadOnlyList<OrganizedClueGroup> Groups { get; init; }
}

/// <summary>
/// 线索分组 AI 清洗与重排器：
/// 1. 优先使用现有 <see cref="IMagpieGateway"/> 按结构化 JSON 输出清洗后的 2–6 字中文短标签与流程顺序；
/// 2. 绑定线索集合指纹持久化到本地缓存，避免重复调用；
/// 3. 无可用 AI 或 AI 返回异常时，提供高质量确定性离线清洗与流程排序兜底，
///    绝不向玩家暴露带斜杠或原始编号前缀的路径名。
/// </summary>
public sealed class ClueGroupOrganizer
{
    public const string SystemPrompt =
        """
        你在为一个线下剧本杀平板端整理「线索底部分类标签」。
        原始分类名往往直接来自压缩包文件夹路径（如“2.线索/上 15/人物线索”、“2.线索/下 41/人物线索”、“图”），杂乱难懂且顺序不按游戏流程。

        请严格遵守以下规则：
        1. 按游戏推进流程重排分组：
           第一轮搜证/上半场 -> 第二轮搜证/下半场 -> 第三轮/深入搜证 -> 手机记录/解锁手机 -> 日记/实验日志/信件 -> 现场照片/图片 -> 补充材料/其他。
        2. 清洗展示名称 (displayName)：
           - 去除数字编号前缀（如“1.”、“2.”、“01_”）、斜杠路径（“/”、“\”）、计数后缀或冗余字样（如“上 15”、“下 41”、“(12张)”）。
           - 产出简洁自然、玩家一眼能懂的中文短标签，长度控制在 2 到 6 个汉字（如“第一轮人物”、“第二轮人物”、“现场图片”、“实验日志”、“手机记录”、“解锁手机”、“教授日记”）。
           - 不同分组的 displayName 不应重复。
        3. 必须覆盖输入中给出的每一个 rawKey（与输入完全一致，不可遗漏或篡改）。
        4. 只输出严格 JSON，不要输出任何额外解释文字：
        {
          "groups": [
            { "rawKey": "2.线索/上 15/人物线索", "displayName": "第一轮人物", "sortOrder": 0 },
            { "rawKey": "2.线索/下 41/人物线索", "displayName": "第二轮人物", "sortOrder": 1 }
          ]
        }
        """;

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        WriteIndented = true,
    };

    private static readonly Regex LeadingNumberPrefixRegex = new(
        @"^(?:[\(（【\[]?\s*\d+\s*[\)）】\]]?[\.\-_、:：\s]+|\d+[\.\-_、]+|[一二三四五六七八九十]+[、\.]\s*)",
        RegexOptions.Compiled);

    private static readonly Regex TrailingCountSuffixRegex = new(
        @"(?:\s*[\(（【\[]\s*\d+\s*[张页份个件条]?\s*[\)）】\]]|\s+\d+\s*[张页份个件条]?$|\s*\d+\s*[张页份个件条]$)",
        RegexOptions.Compiled);

    private static readonly Regex RoundOneTokenRegex = new(
        @"^(?:第?[一1]轮|一搜|第?[一1]幕|上半场|上半|上\s*\d*|前半|初搜|一轮搜证|第一轮搜证)$",
        RegexOptions.Compiled);

    private static readonly Regex RoundTwoTokenRegex = new(
        @"^(?:第?[二两2]轮|二搜|第?[二两2]幕|下半场|下半|下\s*\d*|后半|复搜|二轮搜证|第二轮搜证)$",
        RegexOptions.Compiled);

    private static readonly Regex RoundThreeTokenRegex = new(
        @"^(?:第?[三3]轮|三搜|第?[三3]幕|终搜|三轮搜证|第三轮搜证)$",
        RegexOptions.Compiled);

    private static readonly Regex GenericContainerRegex = new(
        @"^(?:线索|线索卡|线索卡牌|材料|搜证|搜证线索|卡牌|道具卡|公共线索|全部线索|附件|资料)$",
        RegexOptions.Compiled);

    private static readonly Dictionary<string, string> ShortNameMap = new(StringComparer.Ordinal)
    {
        ["图"] = "现场图片",
        ["图片"] = "现场图片",
        ["照片"] = "现场照片",
        ["现场图"] = "现场图片",
        ["卡"] = "现场线索",
        ["线索"] = "现场线索",
        ["手机"] = "手机记录",
        ["日记"] = "角色日记",
        ["日志"] = "实验日志",
        ["信"] = "往来信件",
        ["信件"] = "往来信件",
        ["表"] = "记录表格",
        ["书"] = "相关书籍",
        ["药"] = "药品线索",
        ["物"] = "现场物品",
        ["人"] = "人物线索",
    };

    private readonly IMagpieGateway? _gateway;

    public ClueGroupOrganizer(IMagpieGateway? gateway = null) => _gateway = gateway;

    public static string ComputeGroupsFingerprint(IReadOnlyList<ClueGroupInput> groups)
    {
        ArgumentNullException.ThrowIfNull(groups);
        var sb = new StringBuilder();
        sb.Append("clue-groups:v").Append(ClueGroupOrganizationPlan.CurrentSchemaVersion);
        foreach (var group in groups.OrderBy(g => g.RawKey, StringComparer.Ordinal))
        {
            sb.Append('\n').Append(group.RawKey);
            if (group.SampleCardNames is { Count: > 0 })
            {
                sb.Append('|').Append(string.Join(',', group.SampleCardNames.Take(5)));
            }
        }

        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(sb.ToString())));
    }

    public async Task<ClueGroupOrganizationPlan> OrganizeAsync(
        IReadOnlyList<ClueGroupInput> groups,
        string? modelId = null,
        string? modelProvider = null,
        string? cachePath = null,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(groups);
        var distinct = groups
            .Where(g => !string.IsNullOrWhiteSpace(g.RawKey))
            .GroupBy(g => g.RawKey, StringComparer.Ordinal)
            .Select(g => g.First())
            .ToArray();

        var fingerprint = ComputeGroupsFingerprint(distinct);
        if (distinct.Length == 0)
        {
            return new ClueGroupOrganizationPlan
            {
                GroupsFingerprint = fingerprint,
                Source = "heuristic",
                Groups = [],
            };
        }

        if (!string.IsNullOrWhiteSpace(cachePath) &&
            TryLoadFromCache(cachePath, fingerprint) is { } cached &&
            (_gateway is null || string.IsNullOrWhiteSpace(modelId) ||
             string.Equals(cached.Source, "ai", StringComparison.OrdinalIgnoreCase)))
        {
            return cached;
        }

        ClueGroupOrganizationPlan? plan = null;
        if (_gateway is not null && !string.IsNullOrWhiteSpace(modelId))
        {
            try
            {
                var reply = await _gateway.CompleteAsync(
                    new MagpieCompletionRequest
                    {
                        ModelId = modelId,
                        ModelProvider = modelProvider,
                        Messages = BuildMessages(distinct),
                    },
                    cancellationToken).ConfigureAwait(false);

                plan = TryParseAiReply(reply, distinct, fingerprint);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                plan = null;
            }
        }

        plan ??= OrganizeFallback(distinct);

        if (!string.IsNullOrWhiteSpace(cachePath))
        {
            SaveToCache(cachePath, plan);
        }

        return plan;
    }

    public static ClueGroupOrganizationPlan OrganizeFallback(IReadOnlyList<ClueGroupInput> groups)
    {
        ArgumentNullException.ThrowIfNull(groups);
        var distinct = groups
            .Where(g => !string.IsNullOrWhiteSpace(g.RawKey))
            .GroupBy(g => g.RawKey, StringComparer.Ordinal)
            .Select(g => g.First())
            .ToArray();

        var fingerprint = ComputeGroupsFingerprint(distinct);
        if (distinct.Length == 0)
        {
            return new ClueGroupOrganizationPlan
            {
                GroupsFingerprint = fingerprint,
                Source = "heuristic",
                Groups = [],
            };
        }

        var ordered = distinct
            .Select(item => (
                Item: item,
                Rank: ComputeFlowPriority(item.RawKey),
                Label: CleanDisplayName(item.RawKey)))
            .OrderBy(x => x.Rank)
            .ThenBy(x => x.Item.FirstSourceOrder)
            .ThenBy(x => x.Item.RawKey, StringComparer.Ordinal)
            .ToArray();

        var disambiguated = DisambiguateLabels(ordered.Select(x => (x.Item.RawKey, x.Label)).ToArray());
        var result = new List<OrganizedClueGroup>(disambiguated.Count);
        for (var i = 0; i < disambiguated.Count; i++)
        {
            result.Add(new OrganizedClueGroup
            {
                RawKey = disambiguated[i].RawKey,
                DisplayName = disambiguated[i].DisplayName,
                SortOrder = i,
            });
        }

        return new ClueGroupOrganizationPlan
        {
            GroupsFingerprint = fingerprint,
            Source = "heuristic",
            Groups = result.AsReadOnly(),
        };
    }

    /// <summary>
    /// 确定性清洗单个分组名：去除路径分隔符、数字编号前缀、计数后缀与冗余容器词，
    /// 映射模糊短名，确保输出为干净的中文短标签（绝不含 /、\ 或原始数字前缀）。
    /// </summary>
    public static string CleanDisplayName(string rawKey)
    {
        if (string.IsNullOrWhiteSpace(rawKey))
        {
            return "现场线索";
        }

        var segments = rawKey
            .Replace('\\', '/')
            .Replace('／', '/')
            .Split('/', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

        var roundPrefix = string.Empty;
        var topicSegments = new List<string>();

        foreach (var rawSegment in segments)
        {
            var seg = StripPrefixesAndCounts(rawSegment);
            if (string.IsNullOrWhiteSpace(seg))
            {
                continue;
            }

            if (RoundOneTokenRegex.IsMatch(seg))
            {
                roundPrefix = "第一轮";
                continue;
            }

            if (RoundTwoTokenRegex.IsMatch(seg))
            {
                roundPrefix = "第二轮";
                continue;
            }

            if (RoundThreeTokenRegex.IsMatch(seg))
            {
                roundPrefix = "第三轮";
                continue;
            }

            if (GenericContainerRegex.IsMatch(seg))
            {
                continue;
            }

            topicSegments.Add(seg);
        }

        string candidate;
        if (topicSegments.Count == 0)
        {
            candidate = !string.IsNullOrEmpty(roundPrefix)
                ? roundPrefix + "线索"
                : MapShortName(StripPrefixesAndCounts(rawKey));
        }
        else
        {
            var primary = topicSegments[^1];
            primary = MapShortName(primary);

            if (!string.IsNullOrEmpty(roundPrefix))
            {
                // 如果主题自带“线索”且与轮次拼接超过 6 字，精简掉尾部“线索”：如 第一轮 + 人物线索 -> 第一轮人物
                if (primary.StartsWith(roundPrefix, StringComparison.Ordinal))
                {
                    candidate = primary;
                }
                else
                {
                    var trimmedTopic = primary.EndsWith("线索", StringComparison.Ordinal) && primary.Length >= 4
                        ? primary[..^2]
                        : primary;
                    candidate = roundPrefix + trimmedTopic;
                }
            }
            else if (topicSegments.Count >= 2 && primary.Length <= 2)
            {
                var parent = MapShortName(topicSegments[^2]);
                candidate = parent.Contains(primary, StringComparison.Ordinal) ? parent : parent + primary;
            }
            else
            {
                candidate = primary;
            }
        }

        return FinalizeCleanLabel(candidate);
    }

    public static bool IsCleanDisplayName(string? label)
    {
        if (string.IsNullOrWhiteSpace(label))
        {
            return false;
        }

        var trimmed = label.Trim();
        if (trimmed.Contains('/') || trimmed.Contains('\\') || trimmed.Contains('／'))
        {
            return false;
        }

        if (LeadingNumberPrefixRegex.IsMatch(trimmed))
        {
            return false;
        }

        return trimmed.Length is >= 2 and <= 12;
    }

    public static ClueGroupOrganizationPlan? TryLoadFromCache(string cachePath, string expectedFingerprint)
    {
        if (string.IsNullOrWhiteSpace(cachePath) || !File.Exists(cachePath))
        {
            return null;
        }

        try
        {
            var json = File.ReadAllText(cachePath, Encoding.UTF8);
            var plan = JsonSerializer.Deserialize<ClueGroupOrganizationPlan>(json, JsonOptions);
            if (plan is null ||
                plan.SchemaVersion != ClueGroupOrganizationPlan.CurrentSchemaVersion ||
                !string.Equals(plan.GroupsFingerprint, expectedFingerprint, StringComparison.Ordinal) ||
                plan.Groups is null ||
                plan.Groups.Count == 0 ||
                plan.Groups.Any(g => string.IsNullOrWhiteSpace(g.RawKey) || !IsCleanDisplayName(g.DisplayName)))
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

    public static void SaveToCache(string cachePath, ClueGroupOrganizationPlan plan)
    {
        if (string.IsNullOrWhiteSpace(cachePath))
        {
            return;
        }

        ArgumentNullException.ThrowIfNull(plan);
        try
        {
            AtomicFileWriter.WriteAllText(cachePath, JsonSerializer.Serialize(plan, JsonOptions));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // 缓存写盘失败不影响正常展示。
        }
    }

    public static IReadOnlyList<MagpieMessage> BuildMessages(IReadOnlyList<ClueGroupInput> groups)
    {
        var sb = new StringBuilder();
        sb.AppendLine("需要整理的原始线索分组列表：");
        foreach (var group in groups)
        {
            sb.Append("- rawKey: ").Append(group.RawKey);
            if (group.SampleCardNames is { Count: > 0 })
            {
                sb.Append(" | 样例卡名: ").Append(string.Join("、", group.SampleCardNames.Take(4)));
            }

            sb.AppendLine();
        }

        return
        [
            new MagpieMessage { Role = "system", Content = SystemPrompt },
            new MagpieMessage { Role = "user", Content = sb.ToString() },
        ];
    }

    private static ClueGroupOrganizationPlan? TryParseAiReply(
        string reply,
        IReadOnlyList<ClueGroupInput> inputs,
        string fingerprint)
    {
        if (string.IsNullOrWhiteSpace(reply))
        {
            return null;
        }

        AiClueGroupResponseDto? dto;
        try
        {
            dto = JsonSerializer.Deserialize<AiClueGroupResponseDto>(StripCodeFence(reply), JsonOptions);
        }
        catch (JsonException)
        {
            return null;
        }

        if (dto?.Groups is null || dto.Groups.Count == 0)
        {
            return null;
        }

        var inputByKey = inputs.ToDictionary(g => g.RawKey, StringComparer.Ordinal);
        var parsed = new Dictionary<string, (string Label, int SortOrder)>(StringComparer.Ordinal);
        foreach (var item in dto.Groups)
        {
            if (item is null || string.IsNullOrWhiteSpace(item.RawKey) || !inputByKey.ContainsKey(item.RawKey))
            {
                continue;
            }

            var cleanedLabel = IsCleanDisplayName(item.DisplayName)
                ? FinalizeCleanLabel(item.DisplayName!)
                : CleanDisplayName(item.RawKey);
            parsed[item.RawKey] = (cleanedLabel, item.SortOrder);
        }

        if (parsed.Count == 0)
        {
            return null;
        }

        // 若模型遗漏了个别分组，用确定性规则补齐，保证全覆盖。
        var maxOrder = parsed.Values.Max(v => v.SortOrder);
        foreach (var missing in inputs.Where(i => !parsed.ContainsKey(i.RawKey))
                     .OrderBy(i => ComputeFlowPriority(i.RawKey))
                     .ThenBy(i => i.FirstSourceOrder))
        {
            parsed[missing.RawKey] = (CleanDisplayName(missing.RawKey), ++maxOrder);
        }

        var ordered = parsed
            .OrderBy(kv => kv.Value.SortOrder)
            .ThenBy(kv => inputByKey[kv.Key].FirstSourceOrder)
            .ThenBy(kv => kv.Key, StringComparer.Ordinal)
            .Select(kv => (kv.Key, kv.Value.Label))
            .ToArray();

        var disambiguated = DisambiguateLabels(ordered);
        var result = new List<OrganizedClueGroup>(disambiguated.Count);
        for (var i = 0; i < disambiguated.Count; i++)
        {
            result.Add(new OrganizedClueGroup
            {
                RawKey = disambiguated[i].RawKey,
                DisplayName = disambiguated[i].DisplayName,
                SortOrder = i,
            });
        }

        return new ClueGroupOrganizationPlan
        {
            GroupsFingerprint = fingerprint,
            Source = "ai",
            Groups = result.AsReadOnly(),
        };
    }

    internal static int ComputeFlowPriority(string rawKey)
    {
        var normalized = rawKey.Replace('\\', '/').Replace('／', '/');

        // 1. 第一轮 / 上半场 / 一幕
        if (Regex.IsMatch(normalized, @"(?:第一轮|一轮|一搜|第一幕|上半|(^|/)上(\s*\d+)?($|/)|初搜|前半)"))
        {
            return 10 + SubTopicWeight(normalized);
        }

        // 2. 第二轮 / 下半场 / 二幕
        if (Regex.IsMatch(normalized, @"(?:第二轮|二轮|二搜|第二幕|下半|(^|/)下(\s*\d+)?($|/)|复搜|后半)"))
        {
            return 20 + SubTopicWeight(normalized);
        }

        // 3. 第三轮 / 深入搜证 / 三幕
        if (Regex.IsMatch(normalized, @"(?:第三轮|三轮|三搜|第三幕|深入|终搜)"))
        {
            return 30 + SubTopicWeight(normalized);
        }

        // 4. 手机线索 / 解锁手机 / 聊天记录
        if (Regex.IsMatch(normalized, @"(?:手机|微信|短信|通话|聊天|解锁)"))
        {
            return 40 + (normalized.Contains("解锁", StringComparison.Ordinal) ? 2 : 0);
        }

        // 5. 日记 / 实验日志 / 信件 / 卷宗 / 档案
        if (Regex.IsMatch(normalized, @"(?:日记|日志|信件|手记|笔记|卷宗|档案|报告|病历)"))
        {
            return 50;
        }

        // 6. 现场照片 / 图片
        if (Regex.IsMatch(normalized, @"(?:照片|图片|现场图|^图$|/图$)"))
        {
            return 60;
        }

        // 7. 补充 / 额外 / 秘密 / 隐藏
        if (Regex.IsMatch(normalized, @"(?:补充|额外|附加|秘密|隐藏|其他|其它|结局|复盘)"))
        {
            return 80;
        }

        return 70;
    }

    private static int SubTopicWeight(string normalized)
    {
        if (Regex.IsMatch(normalized, @"(?:现场|公共|环境|地点|房间)")) return 1;
        if (Regex.IsMatch(normalized, @"(?:人物|角色|个人|随身)")) return 2;
        if (Regex.IsMatch(normalized, @"(?:物品|道具|物证)")) return 3;
        return 4;
    }

    private static string StripPrefixesAndCounts(string raw)
    {
        var text = raw.Trim();
        // 连续剥离多层编号前缀（如 "2. 01_xxx"）
        for (var i = 0; i < 3; i++)
        {
            var next = LeadingNumberPrefixRegex.Replace(text, string.Empty).Trim();
            if (next == text) break;
            text = next;
        }

        text = TrailingCountSuffixRegex.Replace(text, string.Empty).Trim();
        return text;
    }

    private static string MapShortName(string value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return "现场线索";
        }

        return ShortNameMap.TryGetValue(value, out var mapped) ? mapped : value;
    }

    private static string FinalizeCleanLabel(string value)
    {
        var cleaned = value
            .Replace('/', ' ')
            .Replace('\\', ' ')
            .Replace('／', ' ');
        cleaned = StripPrefixesAndCounts(cleaned);
        cleaned = Regex.Replace(cleaned, @"\s+", string.Empty).Trim();
        cleaned = MapShortName(cleaned);

        if (cleaned.Length < 2)
        {
            cleaned = string.IsNullOrEmpty(cleaned) ? "现场线索" : cleaned + "线索";
        }

        if (cleaned.Length > 6)
        {
            cleaned = cleaned[..6];
        }

        return cleaned;
    }

    internal static List<(string RawKey, string DisplayName)> DisambiguateLabels(
        IReadOnlyList<(string RawKey, string Label)> items)
    {
        var counts = items
            .GroupBy(i => i.Label, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.Count(), StringComparer.Ordinal);
        var seen = new Dictionary<string, int>(StringComparer.Ordinal);
        var result = new List<(string RawKey, string DisplayName)>(items.Count);

        foreach (var (rawKey, label) in items)
        {
            if (counts[label] <= 1)
            {
                result.Add((rawKey, label));
                continue;
            }

            var index = seen.TryGetValue(label, out var prev) ? prev + 1 : 1;
            seen[label] = index;
            var baseLabel = label.Length >= 5 ? label[..4] : label;
            result.Add((rawKey, $"{baseLabel}{index}"));
        }

        return result;
    }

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

    private sealed class AiClueGroupResponseDto
    {
        public List<AiClueGroupItemDto>? Groups { get; set; }
    }

    private sealed class AiClueGroupItemDto
    {
        public string? RawKey { get; set; }
        public string? DisplayName { get; set; }
        public int SortOrder { get; set; }
    }
}
