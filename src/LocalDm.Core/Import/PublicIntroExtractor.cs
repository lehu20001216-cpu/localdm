using System.Text.RegularExpressions;
using System.Text;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;

namespace LocalDm.Core.Import;

/// <summary>提供给模型的单个可公开候选页面。</summary>
public sealed record PublicIntroSourcePage
{
    public required int RefId { get; init; }
    public required string FileId { get; init; }
    public required string FileName { get; init; }
    public required int PageNumber { get; init; }
    public required string GroupLabel { get; init; }
    public string? RoleId { get; init; }
    public bool CanBePortrait { get; init; }
    public required string Text { get; init; }
}

public sealed record PublicIntroExtractInput
{
    public required string Title { get; init; }
    public required int PlayerCount { get; init; }
    public required IReadOnlyList<string> RoleIds { get; init; }
    public required IReadOnlyList<PublicIntroSourcePage> Pages { get; init; }
    public IReadOnlyList<string> TruthTexts { get; init; } = [];
    public IReadOnlyList<string> RestrictedTexts { get; init; } = [];
}

public sealed record ExtractedRoleIntro
{
    public required string RoleId { get; init; }
    public required string Description { get; init; }
    public required IReadOnlyList<PublicSourceRef> Sources { get; init; }
    public SeatFrame? SeatFrame { get; init; }
    public PublicSourceRef? PortraitSource { get; init; }
}

public sealed record PublicIntroExtractResult
{
    public PublicSynopsis? Synopsis { get; init; }
    public IReadOnlyDictionary<string, ExtractedRoleIntro> Roles { get; init; } =
        new Dictionary<string, ExtractedRoleIntro>(StringComparer.Ordinal);
    public string? FailureReason { get; init; }
    public int Attempts { get; init; }
    public bool Succeeded => Synopsis is not null && FailureReason is null;
}

/// <summary>
/// 从组织者手册公开部分、宣传/人物页与角色本第 1 页（及少字封面末页）中抽取剧本「公开简介」和每个角色的「公开人物介绍」，
/// 每条结果绑定原件文件与页码出处，默认处于待确认状态，严禁带出凶手、秘密或真相。
/// </summary>
public sealed class PublicIntroExtractor
{
    private readonly IMagpieGateway _gateway;

    public PublicIntroExtractor(IMagpieGateway gateway) =>
        _gateway = gateway ?? throw new ArgumentNullException(nameof(gateway));

    public const string Prompt =
        """
        你在为一个线下剧本杀软件抽取「选角前可给所有玩家看的公开资料」。
        输入包含剧本名、玩家人数、角色列表，以及编号为 [P1]、[P2]... 的原件页面文字（仅来自组织者手册、宣传页与各角色本第 1 页或少字末页封面）。

        必须严格遵守以下规则：
        1. 绝对防剧透：严禁在任何输出里带出凶手身份、真凶、幕后黑手、作案手法、犯罪经过、角色秘密、隐藏任务、真实动机、关键线索内容或结局真相。看到真相或剧透段落时必须忽略。
        2. 忠实原文：只能依据输入页面里的文字概括，不得编造原件中不存在的情节或人物关系。
        3. 「公开剧本简介」(synopsis)：用 2 到 4 句介绍故事背景、时代/地点与选角前的公开引子，供所有玩家开局前阅读。
        4. 「公开人物介绍」(roles)：必须覆盖输入里给出的**每一个** roleId（字段值与原文一字不差，一个都不能少）。每个角色写 1 到 3 句选角前可公开的身份、职业、表层性格或公开印象；如果手册没有单列该角色，从对应角色本第 1 页的公开信息提炼；即使字数很少也要给出无剧透的一句话公开说明。
        5. 强制出处 (sourceIds)：每条简介和每个角色介绍都必须填写 sourceIds（填入真实支撑该内容的 [P数字] 中的整数编号数组，至少 1 个，不可引用未提供的编号）。
        6. 可选立绘/人物页 (portraitSourceId)：如果某页是该角色的人物卡、海报或文字很少的角色本封面页（第 1 页或末页），填入对应的整数编号；没有或不确定就填 null。
        仅当对应公开图片已有明确可靠的头像位置时给 seatFrame: {"x":左边占宽比例,"y":上边占高比例,"size":正方形边长占短边比例}。取头肩，避开文字和边框。没有图像坐标、仅有文字描述、一张图有多人或无法确定时必须填 null，禁止猜测。
        7. 只输出 JSON，不要任何代码块以外的解释文字，严格使用以下字段名：
        {
          "synopsis": {
            "text": "2-4句无剧透公开剧本简介",
            "sourceIds": [1]
          },
          "roles": [
            {
              "roleId": "与输入完全一致的角色ID",
              "description": "1-3句无剧透公开人物介绍",
              "sourceIds": [2],
              "portraitSourceId": 2,
              "seatFrame": null
            }
          ]
        }
        """;

    public async Task<PublicIntroExtractResult> ExtractAsync(
        PublicIntroExtractInput input,
        string modelId,
        CancellationToken cancellationToken,
        string? modelProvider = null)
    {
        ArgumentNullException.ThrowIfNull(input);
        if (input.Pages.Count == 0)
        {
            return new PublicIntroExtractResult { FailureReason = "没有可用于抽取公开简介的页面。", Attempts = 0 };
        }

        var messagesBase = BuildMessages(input);
        string? failure = null;

        for (var attempt = 1; attempt <= 2; attempt++)
        {
            var messages = attempt == 1
                ? messagesBase
                :
                [
                    .. messagesBase,
                    new MagpieMessage
                    {
                        Role = "user",
                        Content = $"上一次输出不符合要求：{failure}。请修正后严格按规定 JSON 结构重新输出，确保包含全部角色且不剧透。"
                    }
                ];

            var reply = await _gateway.CompleteAsync(
                new MagpieCompletionRequest { ModelId = modelId, ModelProvider = modelProvider, Messages = messages },
                cancellationToken);

            var parsed = TryParse(reply, input, out failure);
            if (parsed is not null)
            {
                return parsed with { Attempts = attempt };
            }
        }

        return new PublicIntroExtractResult
        {
            FailureReason = failure ?? "模型未能抽取合法的公开简介与角色介绍。",
            Attempts = 2,
        };
    }

    public static IReadOnlyList<MagpieMessage> BuildMessages(PublicIntroExtractInput input)
    {
        var user = new StringBuilder();
        user.AppendLine($"剧本名：{input.Title}");
        user.AppendLine($"玩家人数：{input.PlayerCount}");
        user.AppendLine(input.RoleIds.Count == 0
            ? "角色列表：无"
            : $"角色列表（必须全部输出）：{string.Join("、", input.RoleIds)}");
        user.AppendLine();
        user.AppendLine("【可参考原件页面】");
        foreach (var page in input.Pages)
        {
            user.Append($"[P{page.RefId}] 分组={page.GroupLabel} | 文件={page.FileName} | 页码={page.PageNumber}");
            if (!string.IsNullOrEmpty(page.RoleId))
            {
                user.Append($" | 所属角色={page.RoleId}");
            }
            user.AppendLine();
            user.AppendLine(page.Text);
            user.AppendLine();
        }

        return
        [
            new MagpieMessage { Role = "system", Content = Prompt },
            new MagpieMessage { Role = "user", Content = user.ToString() },
        ];
    }

    private static PublicIntroExtractResult? TryParse(
        string reply,
        PublicIntroExtractInput input,
        out string? failure)
    {
        ExtractDto? dto;
        try
        {
            dto = JsonSerializer.Deserialize<ExtractDto>(StripCodeFence(reply), JsonOptions);
        }
        catch (JsonException)
        {
            failure = "JSON 解析失败";
            return null;
        }

        if (dto?.Synopsis is null || string.IsNullOrWhiteSpace(dto.Synopsis.Text))
        {
            failure = "缺少公开剧本简介 text";
            return null;
        }

        var pageByRef = input.Pages.ToDictionary(p => p.RefId);
        var synopsisRefs = ResolveSources(dto.Synopsis.SourceIds, pageByRef);
        if (synopsisRefs.Count == 0)
        {
            failure = "公开剧本简介缺少有效的 sourceIds 出处编号";
            return null;
        }

        var synopsisText = dto.Synopsis.Text.Trim();
        if (ContainsSpoilerLeak(synopsisText, input.TruthTexts, input.RestrictedTexts, input.Pages))
        {
            failure = "公开剧本简介涉嫌包含凶手、真相或非公开剧透片段";
            return null;
        }

        var roleEntries = new Dictionary<string, ExtractedRoleIntro>(StringComparer.Ordinal);
        foreach (var roleDto in dto.Roles ?? [])
        {
            if (string.IsNullOrWhiteSpace(roleDto.RoleId) || !input.RoleIds.Contains(roleDto.RoleId.Trim(), StringComparer.Ordinal))
            {
                continue;
            }

            var roleId = roleDto.RoleId.Trim();
            if (string.IsNullOrWhiteSpace(roleDto.Description))
            {
                failure = $"角色「{roleId}」的介绍为空";
                return null;
            }

            var desc = roleDto.Description.Trim();
            if (ContainsSpoilerLeak(desc, input.TruthTexts, input.RestrictedTexts, input.Pages))
            {
                failure = $"角色「{roleId}」的介绍涉嫌包含凶手、真相或非公开剧透片段";
                return null;
            }

            var roleSources = ResolveSources(roleDto.SourceIds, pageByRef);
            if (roleSources.Count == 0)
            {
                failure = $"角色「{roleId}」缺少有效的 sourceIds 出处编号";
                return null;
            }

            PublicSourceRef? portrait = null;
            if (roleDto.PortraitSourceId is int pid && pageByRef.TryGetValue(pid, out var portraitPage))
            {
                // 只允许绑定该角色自己的少字候选页（角色本第 1 页或末页封面）或公共宣传/人物卡页，不得绑定别的角色本。
                if (portraitPage.CanBePortrait && (portraitPage.RoleId is null || string.Equals(portraitPage.RoleId, roleId, StringComparison.Ordinal)))
                {
                    portrait = ToSourceRef(portraitPage);
                }
            }

            roleEntries[roleId] = new ExtractedRoleIntro
            {
                RoleId = roleId,
                Description = desc,
                Sources = roleSources,
                PortraitSource = portrait,
                SeatFrame = portrait is not null && roleDto.SeatFrame is { ValueKind: JsonValueKind.Object } box &&
                    box.TryGetProperty("x", out var x) && x.ValueKind == JsonValueKind.Number && x.TryGetDouble(out var left) &&
                    box.TryGetProperty("y", out var y) && y.ValueKind == JsonValueKind.Number && y.TryGetDouble(out var top) &&
                    box.TryGetProperty("size", out var s) && s.ValueKind == JsonValueKind.Number && s.TryGetDouble(out var edge)
                    ? new SeatFrame(left, top, edge) : null,
            };
        }

        var missingRoles = input.RoleIds.Where(id => !roleEntries.ContainsKey(id)).ToArray();
        if (missingRoles.Length > 0)
        {
            failure = $"遗漏了以下角色的公开介绍：{string.Join("、", missingRoles)}";
            return null;
        }

        failure = null;
        return new PublicIntroExtractResult
        {
            Synopsis = new PublicSynopsis
            {
                Text = synopsisText,
                Status = PublicIntroStatus.PendingReview,
                Sources = synopsisRefs,
            },
            Roles = roleEntries,
        };
    }

    private static IReadOnlyList<PublicSourceRef> ResolveSources(
        IReadOnlyList<int>? ids,
        IReadOnlyDictionary<int, PublicIntroSourcePage> pageByRef)
    {
        if (ids is null || ids.Count == 0)
        {
            return [];
        }

        var result = new List<PublicSourceRef>();
        var seen = new HashSet<(string FileId, int PageNumber)>();
        foreach (var id in ids)
        {
            if (pageByRef.TryGetValue(id, out var page) && seen.Add((page.FileId, page.PageNumber)))
            {
                result.Add(ToSourceRef(page));
            }
        }

        return result;
    }

    private static PublicSourceRef ToSourceRef(PublicIntroSourcePage page) => new()
    {
        FileId = page.FileId,
        FileName = page.FileName,
        PageNumber = page.PageNumber,
    };

    private static bool ContainsSpoilerLeak(
        string candidate,
        IReadOnlyList<string> truthTexts,
        IReadOnlyList<string> restrictedTexts,
        IReadOnlyList<PublicIntroSourcePage> allowedPages)
    {
        if (candidate.Contains("真凶是", StringComparison.Ordinal) ||
            candidate.Contains("凶手是", StringComparison.Ordinal) ||
            candidate.Contains("作案手法是", StringComparison.Ordinal))
        {
            return true;
        }

        if (truthTexts.Count == 0 && restrictedTexts.Count == 0)
        {
            return false;
        }

        var normalizedCandidate = NormalizeForMatch(candidate);
        if (normalizedCandidate.Length < 16)
        {
            return false;
        }

        var normalizedTruth = truthTexts.Count == 0
            ? string.Empty
            : string.Join('\n', truthTexts.Select(NormalizeForMatch));
        var normalizedRestricted = restrictedTexts.Count == 0
            ? string.Empty
            : string.Join('\n', restrictedTexts.Select(NormalizeForMatch));
        var normalizedAllowed = allowedPages.Count == 0
            ? string.Empty
            : string.Join('\n', allowedPages.Select(p => NormalizeForMatch(p.Text)));

        for (var i = 0; i <= normalizedCandidate.Length - 16; i++)
        {
            var slice = normalizedCandidate.AsSpan(i, 16);
            if (normalizedAllowed.Length > 0 && normalizedAllowed.AsSpan().Contains(slice, StringComparison.Ordinal))
            {
                continue;
            }

            if ((normalizedTruth.Length > 0 && normalizedTruth.AsSpan().Contains(slice, StringComparison.Ordinal)) ||
                (normalizedRestricted.Length > 0 && normalizedRestricted.AsSpan().Contains(slice, StringComparison.Ordinal)))
            {
                return true;
            }
        }

        return false;
    }

    private static string NormalizeForMatch(string text)
    {
        var sb = new StringBuilder(text.Length);
        foreach (var ch in text)
        {
            if (char.IsLetterOrDigit(ch))
            {
                sb.Append(ch);
            }
        }

        return sb.ToString();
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

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
    };

    private sealed class ExtractDto
    {
        public SynopsisDto? Synopsis { get; set; }
        public List<RoleDto>? Roles { get; set; }
    }

    private sealed class SynopsisDto
    {
        public string? Text { get; set; }
        public List<int>? SourceIds { get; set; }
    }

    private sealed class RoleDto
    {
        public string? RoleId { get; set; }
        public string? Description { get; set; }
        public List<int>? SourceIds { get; set; }
        public JsonElement? SeatFrame { get; set; }
        public int? PortraitSourceId { get; set; }
    }
}

/// <summary>
/// 从已冻结或刚建好的剧本包中筛选可用于公开简介抽取的页面（绝不送入真相页、角色本中间页或普通线索卡；
/// 角色本仅取第 1 页与带图的少字末页封面）。
/// </summary>
public static class PublicIntroSourceSelector
{
    /// <summary>角色本第 1 页可作立绘的最大字数，超过视为正文页；人物卡式首页常带几十字简介。</summary>
    public const int MaxFirstPagePortraitText = 100;

    /// <summary>末页可能是剧透，只收带图且几乎没字的封面（通常只有角色名和出品方）。</summary>
    public const int MaxBackCoverText = 20;

    private static readonly string[] PromoMaterialKeywords =
        ["海报", "宣传", "人物卡", "角色卡", "人物介绍", "角色介绍", "简介", "介绍", "封面"];

    public static PublicIntroExtractInput BuildInput(ScriptPackage package)
    {
        ArgumentNullException.ThrowIfNull(package);

        var fileById = package.SourceFiles.ToDictionary(f => f.FileId, StringComparer.Ordinal);
        var spanById = package.Spans.ToDictionary(s => s.SpanId, StringComparer.Ordinal);

        var publicSpanIds = package.Segments
            .Where(s => s.Visibility == SegmentVisibility.Public)
            .SelectMany(s => s.SourceSpanIds)
            .ToHashSet(StringComparer.Ordinal);
        var segmentedSpanIds = package.Segments
            .SelectMany(s => s.SourceSpanIds)
            .ToHashSet(StringComparer.Ordinal);

        var truthSpanIds = package.Segments
            .Where(s => s.Visibility == SegmentVisibility.Truth)
            .SelectMany(s => s.SourceSpanIds)
            .ToHashSet(StringComparer.Ordinal);
        if (package.Truth.RevealedSegmentIds.Count > 0)
        {
            var truthSegSet = package.Truth.RevealedSegmentIds.ToHashSet(StringComparer.Ordinal);
            foreach (var seg in package.Segments.Where(s => truthSegSet.Contains(s.SegmentId)))
            {
                foreach (var sid in seg.SourceSpanIds)
                {
                    truthSpanIds.Add(sid);
                }
            }
        }

        var truthPages = truthSpanIds
            .Where(spanById.ContainsKey)
            .Select(id => (spanById[id].FileId, spanById[id].PageNumber))
            .ToHashSet();

        var roleSpanToRole = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var role in package.Roles)
        {
            foreach (var sid in role.SourceSpanIds)
            {
                roleSpanToRole.TryAdd(sid, role.RoleId);
            }
        }

        var materialSpanToId = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var mat in package.Materials)
        {
            foreach (var sid in mat.SourceSpanIds)
            {
                materialSpanToId.TryAdd(sid, mat.MaterialId);
            }
        }

        var pages = new List<PublicIntroSourcePage>();
        var selectedSpanIds = new HashSet<string>(StringComparer.Ordinal);
        var refId = 0;

        void AddPage(string fileId, int pageNumber, string groupLabel, string? roleId, bool canBePortrait, IEnumerable<SourceSpan> pageSpans)
        {
            var spanList = pageSpans as IReadOnlyList<SourceSpan> ?? pageSpans.ToArray();
            var text = JoinPageText(spanList);
            if (string.IsNullOrWhiteSpace(text))
            {
                return;
            }

            foreach (var span in spanList)
            {
                selectedSpanIds.Add(span.SpanId);
            }

            var fileName = fileById.TryGetValue(fileId, out var sf)
                ? Path.GetFileName(sf.PrivatePath)
                : fileId;
            pages.Add(new PublicIntroSourcePage
            {
                RefId = ++refId,
                FileId = fileId,
                FileName = fileName,
                PageNumber = pageNumber,
                GroupLabel = groupLabel,
                RoleId = roleId,
                CanBePortrait = canBePortrait,
                Text = text,
            });
        }

        // 1. 组织者手册公开页（仅允许显式标记为 Public 的片段，严格排除 Private / Ignored / Truth）
        var organizerSpans = package.Spans
            .Where(s => publicSpanIds.Contains(s.SpanId)
                        && !roleSpanToRole.ContainsKey(s.SpanId)
                        && !materialSpanToId.ContainsKey(s.SpanId)
                        && !truthSpanIds.Contains(s.SpanId)
                        && !truthPages.Contains((s.FileId, s.PageNumber)))
            .ToArray();
        foreach (var grp in organizerSpans.GroupBy(s => (s.FileId, s.PageNumber)))
        {
            AddPage(grp.Key.FileId, grp.Key.PageNumber, "组织者手册", roleId: null, canBePortrait: false, grp);
        }

        // 2. 宣传页 / 海报 / 人物卡等明确属于公开展示的材料（仅允许 Public 片段，不送普通线索卡或非公开材料）
        var promoSpans = package.Spans
            .Where(s => publicSpanIds.Contains(s.SpanId)
                        && materialSpanToId.TryGetValue(s.SpanId, out var matId)
                        && !truthSpanIds.Contains(s.SpanId)
                        && !truthPages.Contains((s.FileId, s.PageNumber))
                        && IsPromoOrCharacterMaterial(matId, s.FileId, fileById))
            .ToArray();
        foreach (var grp in promoSpans.GroupBy(s => (s.FileId, s.PageNumber)))
        {
            AddPage(grp.Key.FileId, grp.Key.PageNumber, "宣传或人物资料", roleId: null, canBePortrait: true, grp);
        }

        // 3. 每个角色本取第 1 页（可作介绍出处；仅当文字很少时可作立绘）与最后一页（仅带图且几乎没字的封面才送入，防止末页剧透）
        foreach (var role in package.Roles)
        {
            var roleSpans = role.SourceSpanIds
                .Where(spanById.ContainsKey)
                .Where(segmentedSpanIds.Contains)
                .Select(id => spanById[id])
                .Where(s => !truthSpanIds.Contains(s.SpanId) && !truthPages.Contains((s.FileId, s.PageNumber)))
                .ToArray();
            if (roleSpans.Length == 0)
            {
                continue;
            }

            var firstKey = (roleSpans[0].FileId, roleSpans[0].PageNumber);
            var firstPageSpans = roleSpans.Where(s => (s.FileId, s.PageNumber) == firstKey).ToArray();
            AddPage(firstKey.FileId, firstKey.PageNumber, $"角色本第1页（{role.RoleId}）", role.RoleId,
                canBePortrait: CountPageText(JoinPageText(firstPageSpans)) <= MaxFirstPagePortraitText, firstPageSpans);

            var lastKey = (roleSpans[^1].FileId, roleSpans[^1].PageNumber);
            if (lastKey != firstKey)
            {
                var lastPageSpans = roleSpans.Where(s => (s.FileId, s.PageNumber) == lastKey).ToArray();
                var lastText = JoinPageText(lastPageSpans);
                if (lastText.Contains("![", StringComparison.Ordinal) && CountPageText(lastText) <= MaxBackCoverText)
                {
                    AddPage(lastKey.FileId, lastKey.PageNumber, $"角色本末页封面（{role.RoleId}）", role.RoleId, canBePortrait: true, lastPageSpans);
                }
            }
        }

        var truthTexts = package.Segments
            .Where(s => s.Visibility == SegmentVisibility.Truth)
            .Select(s => s.OriginalText)
            .Where(t => !string.IsNullOrWhiteSpace(t))
            .ToArray();

        var privateNonRoleTexts = package.Segments
            .Where(s => s.Visibility == SegmentVisibility.Private
                        && (s.SourceSpanIds.Count == 0
                            || s.SourceSpanIds.Any(id => !roleSpanToRole.ContainsKey(id) && !selectedSpanIds.Contains(id))))
            .Select(s => s.OriginalText)
            .Where(t => !string.IsNullOrWhiteSpace(t));

        var ignoredSpanTexts = package.Spans
            .Where(s => !segmentedSpanIds.Contains(s.SpanId)
                        && !selectedSpanIds.Contains(s.SpanId))
            .Select(s => s.OriginalText)
            .Where(t => !string.IsNullOrWhiteSpace(t));

        var restrictedTexts = privateNonRoleTexts
            .Concat(ignoredSpanTexts)
            .Distinct(StringComparer.Ordinal)
            .ToArray();

        return new PublicIntroExtractInput
        {
            Title = package.Title,
            PlayerCount = package.PlayerCount,
            RoleIds = package.Roles.Select(r => r.RoleId).ToArray(),
            Pages = pages,
            TruthTexts = truthTexts,
            RestrictedTexts = restrictedTexts,
        };
    }

    private static bool IsPromoOrCharacterMaterial(
        string materialId,
        string fileId,
        IReadOnlyDictionary<string, SourceFile> fileById)
    {
        var fileName = fileById.TryGetValue(fileId, out var sf) ? Path.GetFileName(sf.PrivatePath) : string.Empty;
        foreach (var kw in PromoMaterialKeywords)
        {
            if (materialId.Contains(kw, StringComparison.OrdinalIgnoreCase) ||
                fileId.Contains(kw, StringComparison.OrdinalIgnoreCase) ||
                fileName.Contains(kw, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
        }

        return false;
    }

    private static string JoinPageText(IEnumerable<SourceSpan> pageSpans) =>
        string.Join("\n", pageSpans.Select(s => s.OriginalText).Where(t => !string.IsNullOrWhiteSpace(t)));

    // 识别结果用 ![..](..) 标出图片块，标记本身不是页面上的字。
    private static int CountPageText(string text) =>
        Regex.Replace(text, @"!\[[^\]]*\]\([^)]*\)", "").Count(ch => !char.IsWhiteSpace(ch));
}
