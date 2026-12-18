using System.Collections.Immutable;
using System.Globalization;
using System.Runtime.CompilerServices;
using System.Text;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;

namespace LocalDm.Core.Hosting;

/// <summary>
/// 剧本包的单次 O(N) 只读索引与精简系统提示词缓存。
/// 消除每次刷新界面或构造请求时对 Segments × Spans 的 O(N×M) 重复扫描，
/// 并将全量剧本留在本机内存中按需检索，不再每轮塞进 system 消息。
/// </summary>
public sealed class ScriptPackageIndex
{
    private static readonly ConditionalWeakTable<ScriptPackage, ScriptPackageIndex> Cache = new();

    public static ScriptPackageIndex For(ScriptPackage package)
    {
        ArgumentNullException.ThrowIfNull(package);
        return Cache.GetValue(package, static p => new ScriptPackageIndex(p));
    }

    public ScriptPackage Package { get; }
    public IReadOnlyDictionary<string, SourceSpan> SpanById { get; }
    public IReadOnlyDictionary<string, ScriptPhase> PhaseById { get; }
    public IReadOnlyDictionary<string, int> PhaseIndexById { get; }
    public IReadOnlyDictionary<string, IReadOnlyList<string>> PublicSegmentIdsByPhase { get; }
    public IReadOnlyDictionary<string, IReadOnlyList<CanonicalSegment>> PublicSegmentsByPhase { get; }
    public IReadOnlySet<string> SecretSegmentIds { get; }
    public IReadOnlyList<PublicPhaseTrackItem> PhaseTrack { get; }
    public IReadOnlyList<string> RevealedTruthTexts { get; }
    public IReadOnlyDictionary<string, Material> MaterialById { get; }
    public IReadOnlyDictionary<string, string> RoleBySpanId { get; }
    public HashSet<string> RoleSpanIds { get; }
    public HashSet<string> MaterialSpanIds { get; }
    public IReadOnlyList<IndexedSegment> Segments { get; }
    public IReadOnlyList<IndexedSegment> HandbookSegments { get; }
    public IReadOnlyList<IndexedSegment> TruthSegments { get; }
    public IReadOnlyDictionary<string, IReadOnlyList<IndexedSegment>> ClueSegmentsByMaterialId { get; }
    public IReadOnlyDictionary<string, IReadOnlyList<IndexedSegment>> RoleBookSegmentsByRoleId { get; }
    private readonly Lazy<string> _compactSystemPrompt;
    private readonly Lazy<int> _estimatedSystemTokens;
    public string CompactSystemPrompt => _compactSystemPrompt.Value;
    public int EstimatedSystemTokens => _estimatedSystemTokens.Value;

    private ScriptPackageIndex(ScriptPackage package)
    {
        Package = package;

        var spanById = new Dictionary<string, SourceSpan>(package.Spans.Count, StringComparer.Ordinal);
        foreach (var span in package.Spans)
        {
            spanById[span.SpanId] = span;
        }
        SpanById = spanById;

        var phaseById = new Dictionary<string, ScriptPhase>(package.Phases.Count, StringComparer.Ordinal);
        var phaseIndexById = new Dictionary<string, int>(package.Phases.Count, StringComparer.Ordinal);
        var phaseTrack = new PublicPhaseTrackItem[package.Phases.Count];
        var segmentToPhaseIds = new Dictionary<string, List<string>>(StringComparer.Ordinal);
        var publicSegmentsByPhaseLists = new Dictionary<string, List<CanonicalSegment>>(package.Phases.Count, StringComparer.Ordinal);
        for (var i = 0; i < package.Phases.Count; i++)
        {
            var phase = package.Phases[i];
            phaseTrack[i] = new PublicPhaseTrackItem { PhaseId = phase.PhaseId, Title = phase.Title };
            if (!phaseById.TryAdd(phase.PhaseId, phase))
            {
                continue;
            }

            phaseIndexById.TryAdd(phase.PhaseId, i);
            publicSegmentsByPhaseLists[phase.PhaseId] = [];
            var seenInPhase = new HashSet<string>(StringComparer.Ordinal);
            foreach (var segId in phase.PublicSegmentIds)
            {
                if (seenInPhase.Add(segId))
                {
                    if (!segmentToPhaseIds.TryGetValue(segId, out var phaseList))
                    {
                        phaseList = [];
                        segmentToPhaseIds[segId] = phaseList;
                    }
                    phaseList.Add(phase.PhaseId);
                }
            }
        }
        PhaseById = phaseById;
        PhaseIndexById = phaseIndexById;
        PhaseTrack = phaseTrack;

        var materialById = new Dictionary<string, Material>(package.Materials.Count, StringComparer.Ordinal);
        var materialSpans = new HashSet<string>(StringComparer.Ordinal);
        var spanToMaterials = new Dictionary<string, List<string>>(StringComparer.Ordinal);
        foreach (var material in package.Materials)
        {
            materialById[material.MaterialId] = material;
            foreach (var spanId in material.SourceSpanIds)
            {
                materialSpans.Add(spanId);
                if (!spanToMaterials.TryGetValue(spanId, out var list))
                {
                    list = [];
                    spanToMaterials[spanId] = list;
                }
                list.Add(material.MaterialId);
            }
        }
        MaterialById = materialById;
        MaterialSpanIds = materialSpans;

        var roleSpans = new HashSet<string>(StringComparer.Ordinal);
        var roleBySpanId = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var role in package.Roles)
        {
            foreach (var spanId in role.SourceSpanIds)
            {
                roleSpans.Add(spanId);
                roleBySpanId.TryAdd(spanId, role.RoleId);
            }
        }
        RoleSpanIds = roleSpans;
        RoleBySpanId = roleBySpanId;

        var allSegments = new List<IndexedSegment>(package.Segments.Count);
        var handbook = new List<IndexedSegment>();
        var truth = new List<IndexedSegment>();
        var cluesByMat = new Dictionary<string, List<IndexedSegment>>(StringComparer.Ordinal);
        var rolesByRole = new Dictionary<string, List<IndexedSegment>>(StringComparer.Ordinal);
        var publicSegmentIdSet = new HashSet<string>(StringComparer.Ordinal);
        var secretSegmentIds = new HashSet<string>(StringComparer.Ordinal);
        var truthSegmentById = new Dictionary<string, CanonicalSegment>(StringComparer.Ordinal);

        foreach (var segment in package.Segments)
        {
            if (segment.Visibility == SegmentVisibility.Public)
            {
                publicSegmentIdSet.Add(segment.SegmentId);
                if (segmentToPhaseIds.TryGetValue(segment.SegmentId, out var owningPhases))
                {
                    foreach (var phaseId in owningPhases)
                    {
                        publicSegmentsByPhaseLists[phaseId].Add(segment);
                    }
                }
            }
            else
            {
                secretSegmentIds.Add(segment.SegmentId);
                if (segment.Visibility == SegmentVisibility.Truth)
                {
                    truthSegmentById.TryAdd(segment.SegmentId, segment);
                }
            }
            var matIds = new HashSet<string>(StringComparer.Ordinal);
            string? roleId = null;
            foreach (var spanId in segment.SourceSpanIds)
            {
                if (spanToMaterials.TryGetValue(spanId, out var mats))
                {
                    foreach (var m in mats)
                    {
                        matIds.Add(m);
                    }
                }
                if (roleId is null && roleBySpanId.TryGetValue(spanId, out var r))
                {
                    roleId = r;
                }
            }

            var matList = matIds.Count == 0 ? Array.Empty<string>() : matIds.ToArray();
            SegmentCategory category;
            if (segment.Visibility == SegmentVisibility.Truth)
            {
                category = SegmentCategory.Truth;
            }
            else if (matList.Length > 0)
            {
                category = SegmentCategory.Clue;
            }
            else if (segment.Visibility == SegmentVisibility.Private && roleId is not null)
            {
                category = SegmentCategory.RoleBook;
            }
            else
            {
                category = SegmentCategory.Handbook;
            }

            var pageNumbers = new HashSet<int>();
            foreach (var spanId in segment.SourceSpanIds)
            {
                if (spanById.TryGetValue(spanId, out var span))
                {
                    pageNumbers.Add(span.PageNumber);
                }
            }

            var indexed = new IndexedSegment(segment, category, matList, roleId, ExtractSearchBigrams(segment.OriginalText), pageNumbers);
            allSegments.Add(indexed);

            switch (category)
            {
                case SegmentCategory.Clue:
                    foreach (var matId in matList)
                    {
                        if (!cluesByMat.TryGetValue(matId, out var list))
                        {
                            list = [];
                            cluesByMat[matId] = list;
                        }
                        list.Add(indexed);
                    }
                    break;
                case SegmentCategory.RoleBook:
                    if (roleId is not null)
                    {
                        if (!rolesByRole.TryGetValue(roleId, out var list))
                        {
                            list = [];
                            rolesByRole[roleId] = list;
                        }
                        list.Add(indexed);
                    }
                    break;
                case SegmentCategory.Truth:
                    truth.Add(indexed);
                    break;
                default:
                    handbook.Add(indexed);
                    break;
            }
        }

        Segments = allSegments;
        HandbookSegments = handbook;
        TruthSegments = truth;
        ClueSegmentsByMaterialId = cluesByMat.ToDictionary(kv => kv.Key, kv => (IReadOnlyList<IndexedSegment>)kv.Value, StringComparer.Ordinal);
        RoleBookSegmentsByRoleId = rolesByRole.ToDictionary(kv => kv.Key, kv => (IReadOnlyList<IndexedSegment>)kv.Value, StringComparer.Ordinal);

        var publicSegmentIdsByPhase = new Dictionary<string, IReadOnlyList<string>>(phaseById.Count, StringComparer.Ordinal);
        foreach (var (phaseId, phase) in phaseById)
        {
            var filtered = new List<string>(phase.PublicSegmentIds.Count);
            foreach (var segId in phase.PublicSegmentIds)
            {
                if (publicSegmentIdSet.Contains(segId))
                {
                    filtered.Add(segId);
                }
            }
            publicSegmentIdsByPhase[phaseId] = filtered.Count == 0 ? Array.Empty<string>() : filtered.ToArray();
        }
        PublicSegmentIdsByPhase = publicSegmentIdsByPhase;
        PublicSegmentsByPhase = publicSegmentsByPhaseLists.ToDictionary(
            kv => kv.Key,
            kv => (IReadOnlyList<CanonicalSegment>)(kv.Value.Count == 0 ? Array.Empty<CanonicalSegment>() : kv.Value.ToArray()),
            StringComparer.Ordinal);
        SecretSegmentIds = secretSegmentIds;

        var revealedTruthTexts = new List<string>(package.Truth.RevealedSegmentIds.Count);
        foreach (var segId in package.Truth.RevealedSegmentIds)
        {
            if (truthSegmentById.TryGetValue(segId, out var seg) && !string.IsNullOrWhiteSpace(seg.OriginalText))
            {
                revealedTruthTexts.Add(seg.OriginalText);
            }
        }
        RevealedTruthTexts = revealedTruthTexts.Count == 0 ? Array.Empty<string>() : revealedTruthTexts.ToArray();

        _compactSystemPrompt = new Lazy<string>(() => BuildCompactSystemPrompt(package, handbook), LazyThreadSafetyMode.ExecutionAndPublication);
        _estimatedSystemTokens = new Lazy<int>(() => ContextBudget.EstimateTokens(_compactSystemPrompt.Value), LazyThreadSafetyMode.ExecutionAndPublication);
    }

    private static string BuildCompactSystemPrompt(ScriptPackage package, IReadOnlyList<IndexedSegment> handbookSegments)
    {
        var basePrompt = HostNarration.FixedPromptTemplate
            .Replace("{剧本名}", package.Title, StringComparison.Ordinal)
            .Replace("{人数}", package.PlayerCount.ToString(CultureInfo.InvariantCulture), StringComparison.Ordinal);

        var sb = new StringBuilder(basePrompt.Length + 4096);
        sb.Append(basePrompt);
        sb.AppendLine();
        sb.AppendLine();
        sb.AppendLine("【主持资料索引（完整角色本与未发线索留在本机按需检索，组织者手册如下）】");

        if (package.Phases.Count > 0)
        {
            sb.AppendLine("【完整流程目录】");
            for (var i = 0; i < package.Phases.Count; i++)
            {
                var p = package.Phases[i];
                sb.AppendLine($"{i + 1}/{package.Phases.Count} {p.Title}");
            }
        }

        if (package.Roles.Count > 0)
        {
            sb.AppendLine("【角色索引】" + string.Join("、", package.Roles.Select(r => r.RoleId)));
        }

        if (package.Materials.Count > 0)
        {
            sb.AppendLine("【材料索引】");
            foreach (var m in package.Materials)
            {
                sb.AppendLine($"{m.MaterialId}：{m.Label}");
            }
        }

        if (handbookSegments.Count > 0)
        {
            sb.AppendLine("【组织者手册原文】");
            foreach (var item in handbookSegments)
            {
                sb.AppendLine($"[{item.Segment.Visibility}] {item.Segment.OriginalText}");
            }
        }

        if (package.ImportInventory?.ErrataDocuments is { Count: > 0 } errataDocs)
        {
            var nonEmpty = errataDocs.Where(doc => !string.IsNullOrWhiteSpace(doc.PlainText)).ToArray();
            if (nonEmpty.Length > 0)
            {
                sb.AppendLine();
                sb.AppendLine("【官方勘误（与手册冲突时以勘误为准）】");
                foreach (var doc in nonEmpty)
                {
                    if (!string.IsNullOrWhiteSpace(doc.Title))
                    {
                        sb.AppendLine($"（{doc.Title}）");
                    }

                    sb.AppendLine(doc.PlainText.Trim());
                }
            }
        }

        return sb.ToString().TrimEnd();
    }

    /// <summary>
    /// 按玩家提问、附带线索卡与已揭秘状态，从本地完整剧本中检索最相关的 Top-K 原文段。
    /// 未揭秘时物理排除 Truth 段；不重复已注入的当前环节段。
    /// </summary>
    public IReadOnlyList<IndexedSegment> RetrieveRelevantSegments(
        Session session,
        string? queryText,
        IReadOnlyList<ClueCardRef>? attachedCards,
        HashSet<string>? alreadyIncludedIds = null,
        int maxResults = 6,
        int maxChars = 3200)
    {
        if (string.IsNullOrWhiteSpace(queryText) && (attachedCards is null || attachedCards.Count == 0))
        {
            return [];
        }

        var truthUnlocked = TruthAccess.IsUnlocked(session);
        var query = queryText ?? string.Empty;
        var queryBigrams = ExtractSearchBigrams(query);
        var targetMatIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var targetCardNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        if (attachedCards is not null)
        {
            foreach (var card in attachedCards)
            {
                if (!string.IsNullOrWhiteSpace(card.CardId))
                {
                    targetMatIds.Add(card.CardId);
                    if (Package.Tablet?.Cards is { } cards && cards.TryGetValue(card.CardId, out var tabletCard))
                    {
                        if (!string.IsNullOrWhiteSpace(tabletCard.GroupName))
                        {
                            targetCardNames.Add(tabletCard.GroupName);
                        }
                        if (!string.IsNullOrWhiteSpace(tabletCard.DisplayName))
                        {
                            targetCardNames.Add(tabletCard.DisplayName);
                        }
                    }
                }
                if (!string.IsNullOrWhiteSpace(card.Label))
                {
                    targetCardNames.Add(card.Label);
                }
            }
        }

        foreach (var mat in Package.Materials)
        {
            if ((!string.IsNullOrWhiteSpace(mat.MaterialId) && query.Contains(mat.MaterialId, StringComparison.OrdinalIgnoreCase))
                || (!string.IsNullOrWhiteSpace(mat.Label) && (query.Contains(mat.Label, StringComparison.OrdinalIgnoreCase) || targetCardNames.Contains(mat.Label)))
                || targetCardNames.Any(n => !string.IsNullOrWhiteSpace(mat.Label) && mat.Label.Contains(n, StringComparison.OrdinalIgnoreCase)))
            {
                targetMatIds.Add(mat.MaterialId);
            }
        }

        var targetRoles = new HashSet<string>(StringComparer.Ordinal);
        foreach (var role in Package.Roles)
        {
            if (query.Contains(role.RoleId, StringComparison.OrdinalIgnoreCase))
            {
                targetRoles.Add(role.RoleId);
            }
        }

        var targetPages = ExtractQueryPageNumbers(query);
        var wantsLastPage = query.Contains("最后一页", StringComparison.Ordinal) || query.Contains("末页", StringComparison.Ordinal) || query.Contains("结尾", StringComparison.Ordinal);

        var scored = new List<(IndexedSegment Seg, int Score)>();
        foreach (var seg in Segments)
        {
            var isExplicitMatMatch = seg.MaterialIds.Any(targetMatIds.Contains);
            var isRolePageMatch = seg.RoleId is not null
                && targetRoles.Contains(seg.RoleId)
                && ((targetPages.Count > 0 && seg.PageNumbers.Any(targetPages.Contains)) || wantsLastPage);
            if (!isExplicitMatMatch && !isRolePageMatch && alreadyIncludedIds is not null && alreadyIncludedIds.Contains(seg.Segment.SegmentId))
            {
                continue;
            }

            if (seg.Category == SegmentCategory.Truth && !truthUnlocked)
            {
                continue;
            }

            var score = 0;
            if (isExplicitMatMatch)
            {
                score += 100;
            }

            if (seg.RoleId is not null && targetRoles.Contains(seg.RoleId))
            {
                score += 40;
                if (targetPages.Count > 0 && seg.PageNumbers.Any(targetPages.Contains))
                {
                    score += 80;
                }
                else if (wantsLastPage && RoleBookSegmentsByRoleId.TryGetValue(seg.RoleId, out var rSegs) && rSegs.Count > 0 && ReferenceEquals(seg, rSegs[^1]))
                {
                    score += 80;
                }
            }

            if (targetCardNames.Count > 0 && targetCardNames.Any(n => seg.Segment.OriginalText.Contains(n, StringComparison.OrdinalIgnoreCase)))
            {
                score += 30;
            }

            if (queryBigrams.Count > 0 && seg.Bigrams.Count > 0)
            {
                var hits = 0;
                foreach (var bg in queryBigrams)
                {
                    if (seg.Bigrams.Contains(bg))
                    {
                        hits++;
                    }
                }
                score += hits * 4;
            }

            if (score > 0)
            {
                scored.Add((seg, score));
            }
        }

        if (scored.Count == 0 || maxResults <= 0 || maxChars <= 0)
        {
            return [];
        }

        var ordered = scored.OrderByDescending(x => x.Score).ToArray();
        var results = new List<IndexedSegment>(maxResults);
        var selectedIds = new HashSet<string>(StringComparer.Ordinal);
        var totalChars = 0;

        // 多卡附带场景：按卡数均分基础预算并保底每张卡至少命中 1 段，避免单张长卡把总预算吃光。
        if (attachedCards is { Count: > 0 })
        {
            var distinctCards = attachedCards
                .Where(c => !string.IsNullOrWhiteSpace(c.CardId) || !string.IsNullOrWhiteSpace(c.Label))
                .DistinctBy(c => string.IsNullOrWhiteSpace(c.CardId) ? c.Label : c.CardId, StringComparer.OrdinalIgnoreCase)
                .ToArray();
            if (distinctCards.Length > 0)
            {
                var perCardBudget = Math.Max(1, maxChars / distinctCards.Length);
                foreach (var card in distinctCards)
                {
                    if (results.Count >= maxResults || totalChars >= maxChars)
                    {
                        break;
                    }

                    var cardMatIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                    var cardNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                    if (!string.IsNullOrWhiteSpace(card.CardId))
                    {
                        cardMatIds.Add(card.CardId);
                        if (Package.Tablet?.Cards is { } cards && cards.TryGetValue(card.CardId, out var tabletCard))
                        {
                            if (!string.IsNullOrWhiteSpace(tabletCard.GroupName)) cardNames.Add(tabletCard.GroupName);
                            if (!string.IsNullOrWhiteSpace(tabletCard.DisplayName)) cardNames.Add(tabletCard.DisplayName);
                        }
                    }
                    if (!string.IsNullOrWhiteSpace(card.Label))
                    {
                        cardNames.Add(card.Label);
                    }
                    foreach (var mat in Package.Materials)
                    {
                        if ((!string.IsNullOrWhiteSpace(mat.Label) && cardNames.Contains(mat.Label))
                            || cardNames.Any(n => !string.IsNullOrWhiteSpace(mat.Label) && mat.Label.Contains(n, StringComparison.OrdinalIgnoreCase)))
                        {
                            cardMatIds.Add(mat.MaterialId);
                        }
                    }

                    var matched = ordered.FirstOrDefault(x =>
                        x.Seg.MaterialIds.Any(cardMatIds.Contains)
                        || cardNames.Any(n => x.Seg.Segment.OriginalText.Contains(n, StringComparison.OrdinalIgnoreCase))).Seg;
                    if (matched is null)
                    {
                        continue;
                    }

                    if (selectedIds.Contains(matched.Segment.SegmentId))
                    {
                        continue;
                    }

                    var budget = Math.Min(maxChars - totalChars, perCardBudget);
                    if (budget <= 0)
                    {
                        break;
                    }

                    var fitted = FitSegmentToBudget(matched, budget);
                    results.Add(fitted);
                    selectedIds.Add(fitted.Segment.SegmentId);
                    totalChars += fitted.Segment.OriginalText.Length;
                }
            }
        }

        foreach (var (seg, _) in ordered)
        {
            if (results.Count >= maxResults || totalChars >= maxChars)
            {
                break;
            }

            if (selectedIds.Contains(seg.Segment.SegmentId))
            {
                continue;
            }

            var remaining = maxChars - totalChars;
            var len = seg.Segment.OriginalText.Length;
            if (len > remaining)
            {
                if (results.Count == 0)
                {
                    var fitted = FitSegmentToBudget(seg, remaining);
                    results.Add(fitted);
                    selectedIds.Add(fitted.Segment.SegmentId);
                    totalChars += fitted.Segment.OriginalText.Length;
                }
                continue;
            }

            results.Add(seg);
            selectedIds.Add(seg.Segment.SegmentId);
            totalChars += len;
        }

        return results;
    }

    private static IndexedSegment FitSegmentToBudget(IndexedSegment seg, int maxLen)
    {
        var text = seg.Segment.OriginalText;
        if (text.Length <= maxLen)
        {
            return seg;
        }

        var truncated = maxLen >= 2 ? string.Concat(text.AsSpan(0, maxLen - 1), "…") : text[..maxLen];
        return seg with
        {
            Segment = seg.Segment with { OriginalText = truncated },
        };
    }

    private static HashSet<string> ExtractSearchBigrams(string text)
    {
        var set = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (string.IsNullOrWhiteSpace(text))
        {
            return set;
        }

        char? prevWide = null;
        var ascii = new StringBuilder();
        foreach (var ch in text)
        {
            if (ch >= '\u4e00' && ch <= '\u9fff')
            {
                if (ascii.Length >= 2)
                {
                    set.Add(ascii.ToString());
                }
                ascii.Clear();
                if (prevWide is { } p)
                {
                    set.Add(string.Concat(p, ch));
                }
                prevWide = ch;
            }
            else if (char.IsLetterOrDigit(ch))
            {
                prevWide = null;
                ascii.Append(ch);
            }
            else
            {
                prevWide = null;
                if (ascii.Length >= 2)
                {
                    set.Add(ascii.ToString());
                }
                ascii.Clear();
            }
        }

        if (ascii.Length >= 2)
        {
            set.Add(ascii.ToString());
        }

        return set;
    }

    private static HashSet<int> ExtractQueryPageNumbers(string query)
    {
        var pages = new HashSet<int>();
        foreach (System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(query, @"(?:第\s*|p\.?\s*)(\d{1,4})\s*页?", System.Text.RegularExpressions.RegexOptions.IgnoreCase))
        {
            if (int.TryParse(m.Groups[1].Value, out var p))
            {
                pages.Add(p);
            }
        }
        return pages;
    }
}

public enum SegmentCategory
{
    Handbook = 0,
    RoleBook = 1,
    Clue = 2,
    Truth = 3,
}

public sealed record IndexedSegment(
    CanonicalSegment Segment,
    SegmentCategory Category,
    IReadOnlyList<string> MaterialIds,
    string? RoleId,
    HashSet<string> Bigrams,
    HashSet<int> PageNumbers);
