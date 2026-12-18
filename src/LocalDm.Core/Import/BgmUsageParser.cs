using System.Text.RegularExpressions;
using LocalDm.Core.Domain;

namespace LocalDm.Core.Import;

/// <summary>单条从「BGM 用法」备忘录解析出的排曲指令。</summary>
public sealed record BgmUsageDirective(
    string SourceLine,
    string? StartPhaseHint,
    string? EndPhaseHint,
    bool UntilEndOfScript,
    IReadOnlyList<int> TrackIndices);

/// <summary>
/// 解析官方「BGM 用法」备忘录并按官方歌单为流程各环节填写 <see cref="PhaseAudioCue"/>（Kind=bgm）。
/// 支持：
/// - 「循环播放 N」→ 填 N 号曲目；
/// - 「循环播放 4-5」/「循环播放 4~5」/「循环播放 4、5」→ 按歌单顺序依次填 4、5 号；
/// - 「直至终章」/「直至复盘」/「直到某环节」→ 覆盖中间每个环节不中断；
/// - 「省事版本」→ 仅提取原文保存，不做切换开关。
/// </summary>
public static partial class BgmUsageParser
{
    [GeneratedRegex(@"(?:循环播放|单曲循环|循环|播放)\s*(?:第\s*)?(?<spec>\d{1,3}(?:\s*[-~～至到、,，和与]\s*\d{1,3})*)", RegexOptions.CultureInvariant)]
    private static partial Regex TrackSpecRegex();

    [GeneratedRegex(@"(?:直至|直到)\s*(?<end>[^，,。；;\n\r\)\）]+)", RegexOptions.CultureInvariant)]
    private static partial Regex UntilPhaseRegex();

    [GeneratedRegex(@"^\s*(?:第?\s*\d+\s*[\.、\)）]\s*)?(?<phase>[^：:，,。；;\(\（]+?)(?:环节|阶段)?\s*(?:开始|起)?\s*[：:，,\s]+.*(?:循环|播放)", RegexOptions.CultureInvariant)]
    private static partial Regex StartPhaseRegex();

    /// <summary>从用法原文中提取「省事版本」原文（若存在）。</summary>
    public static string? ExtractSimpleVersionRawText(string? usageText)
    {
        if (string.IsNullOrWhiteSpace(usageText))
        {
            return null;
        }

        var normalized = usageText.Replace("\r\n", "\n", StringComparison.Ordinal).Replace('\r', '\n');
        var idx = normalized.IndexOf("省事版", StringComparison.Ordinal);
        if (idx < 0)
        {
            return null;
        }

        // 从该行起始截取至文末
        var lineStart = normalized.LastIndexOf('\n', idx);
        var section = lineStart >= 0 ? normalized[(lineStart + 1)..] : normalized[idx..];
        var trimmed = section.Trim();
        return trimmed.Length > 0 ? trimmed : null;
    }

    /// <summary>解析用法正文中的各条排曲指令（忽略「省事版本」段，避免覆盖正式版）。</summary>
    public static IReadOnlyList<BgmUsageDirective> ParseDirectives(string? usageText)
    {
        if (string.IsNullOrWhiteSpace(usageText))
        {
            return [];
        }

        var normalized = usageText.Replace("\r\n", "\n", StringComparison.Ordinal).Replace('\r', '\n');
        var simpleIdx = normalized.IndexOf("省事版", StringComparison.Ordinal);
        var mainText = simpleIdx >= 0 ? normalized[..simpleIdx] : normalized;

        var lines = mainText.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        var directives = new List<BgmUsageDirective>();

        foreach (var line in lines)
        {
            var trackMatch = TrackSpecRegex().Match(line);
            if (!trackMatch.Success)
            {
                continue;
            }

            var indices = ExpandTrackSpec(trackMatch.Groups["spec"].Value);
            if (indices.Count == 0)
            {
                continue;
            }

            string? startHint = null;
            var startMatch = StartPhaseRegex().Match(line);
            if (startMatch.Success)
            {
                var candidate = CleanPhaseHint(startMatch.Groups["phase"].Value);
                if (!string.IsNullOrWhiteSpace(candidate))
                {
                    startHint = candidate;
                }
            }

            string? endHint = null;
            var untilEnd = false;
            var untilMatch = UntilPhaseRegex().Match(line);
            if (untilMatch.Success)
            {
                var rawEnd = CleanPhaseHint(untilMatch.Groups["end"].Value);
                if (rawEnd.Contains("结束", StringComparison.Ordinal) || rawEnd.Contains("尾声", StringComparison.Ordinal))
                {
                    untilEnd = true;
                }
                else if (!string.IsNullOrWhiteSpace(rawEnd))
                {
                    endHint = rawEnd;
                }
            }

            directives.Add(new BgmUsageDirective(line, startHint, endHint, untilEnd, indices));
        }

        return directives;
    }

    /// <summary>
    /// 将用法备忘录的排曲指令应用到新起草的 <see cref="ScriptFlow"/>：
    /// 按官方歌单顺序填写各环节的 <see cref="PhaseAudioCue"/>（Kind=bgm），
    /// 并展开「直至某环节 / 直至终章」的跨环节覆盖。
    /// </summary>
    public static ScriptFlow ApplyToFlow(ScriptFlow flow, BgmManifest? bgm)
    {
        ArgumentNullException.ThrowIfNull(flow);
        if (bgm is null || bgm.Tracks.Count == 0 || flow.Steps.Count == 0)
        {
            return flow;
        }

        var usageText = bgm.UsageOcr?.EffectiveText;
        var directives = ParseDirectives(usageText);
        if (directives.Count == 0)
        {
            return flow;
        }

        var trackByIndex = bgm.Tracks
            .Where(t => !string.IsNullOrWhiteSpace(t.MatchedAudioRelativePath))
            .ToDictionary(t => t.Index);

        if (trackByIndex.Count == 0)
        {
            return flow;
        }

        // 记录每个步骤最终要排入的曲目序号列表（按歌单顺序）
        var stepTracks = new List<int>?[flow.Steps.Count];
        var nextAutoStep = 0;

        foreach (var directive in directives)
        {
            var resolvedTracks = directive.TrackIndices
                .Where(trackByIndex.ContainsKey)
                .Distinct()
                .ToArray();
            if (resolvedTracks.Length == 0)
            {
                continue;
            }

            var startIdx = MatchStepIndex(flow.Steps, directive.StartPhaseHint, fromIndex: 0);
            if (startIdx < 0)
            {
                if (nextAutoStep >= flow.Steps.Count)
                {
                    continue;
                }

                startIdx = nextAutoStep;
            }

            int endIdx;
            if (directive.UntilEndOfScript)
            {
                endIdx = flow.Steps.Count - 1;
            }
            else if (!string.IsNullOrWhiteSpace(directive.EndPhaseHint))
            {
                var matchedEnd = MatchStepIndex(flow.Steps, directive.EndPhaseHint, fromIndex: startIdx);
                endIdx = matchedEnd >= startIdx ? matchedEnd : startIdx;
            }
            else
            {
                endIdx = startIdx;
            }

            for (var s = startIdx; s <= endIdx && s < flow.Steps.Count; s++)
            {
                stepTracks[s] = [.. resolvedTracks];
            }

            nextAutoStep = Math.Min(flow.Steps.Count, endIdx + 1);
        }

        var updatedSteps = new ScriptFlowStep[flow.Steps.Count];
        for (var i = 0; i < flow.Steps.Count; i++)
        {
            var step = flow.Steps[i];
            var assigned = stepTracks[i];
            if (assigned is null || assigned.Count == 0)
            {
                updatedSteps[i] = step;
                continue;
            }

            // 保留非 bgm 以及私密/剧透 BGM cue，并用歌单顺序的公共 bgm cue 替换原公共 bgm
            var preserved = (step.AudioCues ?? [])
                .Where(c => !string.Equals(c.Kind, "bgm", StringComparison.OrdinalIgnoreCase)
                    || c.IsPrivateCue
                    || c.IsSpoilerCue)
                .ToList();

            var bgmCues = new List<PhaseAudioCue>(assigned.Count);
            foreach (var trackIdx in assigned)
            {
                var track = trackByIndex[trackIdx];
                bgmCues.Add(new PhaseAudioCue(
                    CueId: $"bgm-{step.StepId}-{track.Index}",
                    Kind: "bgm",
                    RelativePath: track.MatchedAudioRelativePath!,
                    TriggerNote: $"歌单第 {track.Index} 首：{track.Title}"));
            }

            updatedSteps[i] = step with
            {
                AudioCues = [.. bgmCues, .. preserved],
            };
        }

        return flow with { Steps = updatedSteps };
    }

    /// <summary>
    /// 统计歌单曲目在各环节的使用情况：填充每首曲目的 <see cref="BgmTrackEntry.UsedInPhaseIds"/>，
    /// 并将歌单里有但未被任何环节用到的曲目及对应清单音频条目标记为「未用到」（<c>IsUnused = true</c>）。
    /// </summary>
    public static ImportInventory AnnotateBgmUsage(ImportInventory inventory, IReadOnlyList<ScriptPhase> phases)
    {
        ArgumentNullException.ThrowIfNull(inventory);
        ArgumentNullException.ThrowIfNull(phases);

        if (inventory.Bgm is not { Tracks.Count: > 0 } bgm)
        {
            return inventory;
        }

        var phasesByAudioPath = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
        var phasesByFileName = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);

        foreach (var phase in phases)
        {
            foreach (var cue in phase.AudioCues ?? [])
            {
                if (!string.Equals(cue.Kind, "bgm", StringComparison.OrdinalIgnoreCase)
                    || cue.IsSpoilerCue
                    || cue.IsPrivateCue
                    || string.IsNullOrWhiteSpace(cue.RelativePath))
                {
                    continue;
                }

                var normPath = cue.RelativePath.Replace('\\', '/').Trim();
                AddPhase(phasesByAudioPath, normPath, phase.PhaseId);
                var fileName = Path.GetFileName(normPath);
                if (!string.IsNullOrWhiteSpace(fileName))
                {
                    AddPhase(phasesByFileName, fileName, phase.PhaseId);
                }
            }
        }

        var unusedAudioPaths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var updatedTracks = new List<BgmTrackEntry>(bgm.Tracks.Count);

        foreach (var track in bgm.Tracks)
        {
            IReadOnlyList<string>? usedPhases = null;
            if (!string.IsNullOrWhiteSpace(track.MatchedAudioRelativePath))
            {
                var normTrackPath = track.MatchedAudioRelativePath.Replace('\\', '/').Trim();
                if (phasesByAudioPath.TryGetValue(normTrackPath, out var byPath))
                {
                    usedPhases = byPath;
                }
                else
                {
                    var fileName = Path.GetFileName(normTrackPath);
                    if (!string.IsNullOrWhiteSpace(fileName) && phasesByFileName.TryGetValue(fileName, out var byName))
                    {
                        usedPhases = byName;
                    }
                }
            }

            var isUnused = usedPhases is null || usedPhases.Count == 0;
            if (isUnused && !string.IsNullOrWhiteSpace(track.MatchedAudioRelativePath))
            {
                unusedAudioPaths.Add(track.MatchedAudioRelativePath.Replace('\\', '/').Trim());
            }

            updatedTracks.Add(track with
            {
                UsedInPhaseIds = usedPhases is { Count: > 0 } ? usedPhases : null,
                IsUnused = isUnused,
            });
        }

        var updatedEntries = inventory.Entries.Select(entry =>
        {
            if (entry.Disposition != ImportFileDisposition.Audio)
            {
                return entry;
            }

            var norm = entry.RelativePath.Replace('\\', '/').Trim();
            if (unusedAudioPaths.Contains(norm))
            {
                var reason = entry.Reason.Contains("未用到", StringComparison.Ordinal)
                    ? entry.Reason
                    : string.IsNullOrWhiteSpace(entry.Reason)
                        ? "歌单曲目，未被任何环节用到（未用到）"
                        : $"{entry.Reason}；未用到";
                return entry with { IsUnused = true, Reason = reason };
            }

            return entry with { IsUnused = false };
        }).ToArray();

        return inventory with
        {
            Entries = updatedEntries,
            Bgm = bgm with { Tracks = updatedTracks },
        };
    }

    private static void AddPhase(Dictionary<string, List<string>> map, string key, string phaseId)
    {
        if (!map.TryGetValue(key, out var list))
        {
            list = [];
            map[key] = list;
        }

        if (!list.Contains(phaseId, StringComparer.Ordinal))
        {
            list.Add(phaseId);
        }
    }

    internal static IReadOnlyList<int> ExpandTrackSpec(string spec)
    {
        var result = new List<int>();
        if (string.IsNullOrWhiteSpace(spec))
        {
            return result;
        }

        // 先按顿号/逗号/和/与拆成子项，子项里若有 "-"/"~"/"至"/"到" 则展开闭区间
        var parts = Regex.Split(spec, @"[、,，和与]+");
        foreach (var rawPart in parts)
        {
            var part = rawPart.Trim();
            if (string.IsNullOrEmpty(part))
            {
                continue;
            }

            var range = Regex.Split(part, @"[-~～至到]+");
            if (range.Length == 2
                && int.TryParse(range[0].Trim(), out var start)
                && int.TryParse(range[1].Trim(), out var end)
                && start > 0
                && end >= start
                && end - start <= 50)
            {
                for (var n = start; n <= end; n++)
                {
                    if (!result.Contains(n))
                    {
                        result.Add(n);
                    }
                }
            }
            else if (int.TryParse(part, out var single) && single > 0)
            {
                if (!result.Contains(single))
                {
                    result.Add(single);
                }
            }
        }

        return result;
    }

    private static int MatchStepIndex(IReadOnlyList<ScriptFlowStep> steps, string? hint, int fromIndex)
    {
        if (string.IsNullOrWhiteSpace(hint))
        {
            return -1;
        }

        var clean = BgmTracklistParser.Normalize(hint);
        if (string.IsNullOrEmpty(clean))
        {
            return -1;
        }

        // 1. 标题包含匹配
        for (var i = fromIndex; i < steps.Count; i++)
        {
            var title = BgmTracklistParser.Normalize(steps[i].Title);
            if (!string.IsNullOrEmpty(title)
                && (title.Contains(clean, StringComparison.Ordinal) || clean.Contains(title, StringComparison.Ordinal)))
            {
                return i;
            }
        }

        // 2. 常见环节关键词语义映射（如「终章」「复盘」「揭秘」「投票」「阅本」「开场」）
        for (var i = fromIndex; i < steps.Count; i++)
        {
            var step = steps[i];
            if ((clean.Contains("终章", StringComparison.Ordinal) || clean.Contains("结局", StringComparison.Ordinal) || clean.Contains("揭秘", StringComparison.Ordinal) || clean.Contains("真相", StringComparison.Ordinal))
                && step.Kind == ScriptStepKind.Reveal)
            {
                return i;
            }

            if (clean.Contains("复盘", StringComparison.Ordinal) && step.Kind == ScriptStepKind.Review)
            {
                return i;
            }

            if (clean.Contains("投票", StringComparison.Ordinal) && step.Kind == ScriptStepKind.Vote)
            {
                return i;
            }

            if ((clean.Contains("阅本", StringComparison.Ordinal) || clean.Contains("读本", StringComparison.Ordinal)) && step.Kind == ScriptStepKind.Read)
            {
                return i;
            }

            if (clean.Contains("开场", StringComparison.Ordinal) && step.Kind == ScriptStepKind.Intro)
            {
                return i;
            }
        }

        return -1;
    }

    private static string CleanPhaseHint(string raw)
    {
        var s = raw.Trim().Trim('「', '」', '【', '】', '(', ')', '（', '）', ' ', '的');
        if (s.StartsWith("从", StringComparison.Ordinal))
        {
            s = s[1..].Trim();
        }

        return s;
    }
}
