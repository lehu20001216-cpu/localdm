using LocalDm.Core.Domain;

namespace LocalDm.Core.Import;

public enum PackageLintSeverity
{
    Warning = 0,
    Error = 1,
}

public sealed record PackageLintIssue(
    string Code,
    PackageLintSeverity Severity,
    string PhaseId,
    string? TargetId,
    string Message);

public sealed record PackageLintReport(IReadOnlyList<PackageLintIssue> Issues)
{
    public IReadOnlyList<PackageLintIssue> Errors { get; } =
        Issues.Where(issue => issue.Severity == PackageLintSeverity.Error).ToArray();

    public IReadOnlyList<PackageLintIssue> Warnings { get; } =
        Issues.Where(issue => issue.Severity == PackageLintSeverity.Warning).ToArray();

    public bool HasErrors => Errors.Count > 0;

    public bool IsClean => Issues.Count == 0;
}

/// <summary>
/// 剧本包静态校验器（Compile-Time Static Package Linter）：
/// 1) 校验 Kind=spoiler 且路径或触发说明指向单一角色/暗室单独听音的音频是否绑定了有效的 TargetRoleId；
/// 2) 校验每个环节的 MaterialIds 与 Submissions.UnlockMaterialIds 均能在包内解析（有平板清单时同步核对分组/卡表）；
/// 3) 校验声明了防卡死发卡规则（如破门工具至少发出一件）的环节具备有效可发材料与卡片。
/// </summary>
public static class PackageStaticLinter
{
    private static readonly string[] SoloCueMarkers =
    [
        "该角色",
        "进暗室",
        "单独听",
        "私发",
        "专属",
        "只给",
    ];

    private static readonly string[] BreachInvariantMarkers =
    [
        "破门工具",
        "至少发出一种",
        "至少发出一件",
        "至少发出其一",
    ];

    public static PackageLintReport Lint(ScriptPackage package)
    {
        ArgumentNullException.ThrowIfNull(package);

        var issues = new List<PackageLintIssue>();
        var roleIds = package.Roles
            .Select(role => role.RoleId)
            .Where(id => !string.IsNullOrWhiteSpace(id))
            .Distinct(StringComparer.Ordinal)
            .ToArray();
        var roleSet = new HashSet<string>(roleIds, StringComparer.Ordinal);
        var materialSet = package.Materials
            .Select(material => material.MaterialId)
            .Where(id => !string.IsNullOrWhiteSpace(id))
            .ToHashSet(StringComparer.Ordinal);

        foreach (var phase in package.Phases)
        {
            LintAudioCues(phase, roleIds, roleSet, issues);
            LintMaterials(package, phase, materialSet, issues);
            LintSubmissions(phase, materialSet, issues);
            LintPhaseInvariants(package, phase, issues);
        }

        LintBgmTracklist(package, issues);

        return new PackageLintReport(issues);
    }

    private static void LintBgmTracklist(ScriptPackage package, List<PackageLintIssue> issues)
    {
        if (package.ImportInventory?.Bgm is not { Tracks.Count: > 0 } bgm)
        {
            return;
        }

        var indexByPath = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var indexByFileName = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        foreach (var track in bgm.Tracks)
        {
            if (string.IsNullOrWhiteSpace(track.MatchedAudioRelativePath))
            {
                continue;
            }

            var norm = track.MatchedAudioRelativePath.Replace('\\', '/').Trim();
            indexByPath.TryAdd(norm, track.Index);
            var fileName = Path.GetFileName(norm);
            if (!string.IsNullOrWhiteSpace(fileName))
            {
                indexByFileName.TryAdd(fileName, track.Index);
            }
        }

        foreach (var phase in package.Phases)
        {
            var bgmCues = (phase.AudioCues ?? [])
                .Where(c => string.Equals(c.Kind, "bgm", StringComparison.OrdinalIgnoreCase)
                            && !c.IsSpoilerCue
                            && !c.IsPrivateCue
                            && !string.IsNullOrWhiteSpace(c.RelativePath))
                .ToArray();
            if (bgmCues.Length == 0)
            {
                continue;
            }

            var prevTrackIndex = -1;
            foreach (var cue in bgmCues)
            {
                var norm = cue.RelativePath.Replace('\\', '/').Trim();
                var fileName = Path.GetFileName(norm);
                var found = indexByPath.TryGetValue(norm, out var trackIdx)
                            || (!string.IsNullOrWhiteSpace(fileName) && indexByFileName.TryGetValue(fileName, out trackIdx));
                if (!found)
                {
                    issues.Add(new PackageLintIssue(
                        $"BGM_CUE_NOT_IN_TRACKLIST:{phase.PhaseId}:{cue.CueId}",
                        PackageLintSeverity.Error,
                        phase.PhaseId,
                        cue.CueId,
                        $"环节「{phase.Title}」的 BGM「{cue.RelativePath}」不在官方歌单中。"));
                    continue;
                }

                if (trackIdx < prevTrackIndex)
                {
                    issues.Add(new PackageLintIssue(
                        $"BGM_CUE_OUT_OF_ORDER:{phase.PhaseId}:{cue.CueId}",
                        PackageLintSeverity.Error,
                        phase.PhaseId,
                        cue.CueId,
                        $"环节「{phase.Title}」的 BGM 曲目顺序不符合官方歌单（第 {trackIdx} 首排在第 {prevTrackIndex} 首之后）。"));
                }

                prevTrackIndex = trackIdx;
            }
        }
    }

    private static void LintAudioCues(
        ScriptPhase phase,
        IReadOnlyList<string> roleIds,
        HashSet<string> roleSet,
        List<PackageLintIssue> issues)
    {
        foreach (var cue in phase.AudioCues ?? [])
        {
            if (string.IsNullOrWhiteSpace(cue.CueId))
            {
                continue;
            }

            if (!string.IsNullOrWhiteSpace(cue.TargetRoleId))
            {
                if (!roleSet.Contains(cue.TargetRoleId))
                {
                    issues.Add(new PackageLintIssue(
                        $"AUDIO_CUE_UNKNOWN_ROLE:{phase.PhaseId}:{cue.CueId}:{cue.TargetRoleId}",
                        PackageLintSeverity.Error,
                        phase.PhaseId,
                        cue.CueId,
                        $"环节「{phase.Title}」的音频「{cue.CueId}」绑定了不存在的角色「{cue.TargetRoleId}」。"));
                }

                continue;
            }

            var fileRoleMatch = AudioCueRoleBinder.MatchRoleInFileName(cue.RelativePath, roleIds);
            if (fileRoleMatch.Kind == AudioCueRoleMatchKind.Ambiguous)
            {
                issues.Add(new PackageLintIssue(
                    $"{AudioCueRoleBinder.AmbiguousRoleErrorCode}:{phase.PhaseId}:{cue.CueId}",
                    PackageLintSeverity.Error,
                    phase.PhaseId,
                    cue.CueId,
                    $"环节「{phase.Title}」的音频「{cue.CueId}」文件名同时命中多个角色（{string.Join("、", fileRoleMatch.MatchedRoleIds)}），无法唯一归属且禁止降级为全桌公放，请显式指定 TargetRoleId。"));
                continue;
            }

            if (!cue.IsSpoilerCue)
            {
                continue;
            }

            var hasSoloTriggerNote = !string.IsNullOrWhiteSpace(cue.TriggerNote)
                && SoloCueMarkers.Any(marker => cue.TriggerNote.Contains(marker, StringComparison.Ordinal));

            if (fileRoleMatch.Kind == AudioCueRoleMatchKind.Single || hasSoloTriggerNote)
            {
                issues.Add(new PackageLintIssue(
                    $"UNBOUND_PRIVATE_SPOILER_CUE:{phase.PhaseId}:{cue.CueId}",
                    PackageLintSeverity.Error,
                    phase.PhaseId,
                    cue.CueId,
                    $"环节「{phase.Title}」的剧透音频「{cue.CueId}」指向单人暗室/专属播放，但 TargetRoleId 为空。"));
            }
        }
    }

    private static void LintMaterials(
        ScriptPackage package,
        ScriptPhase phase,
        HashSet<string> materialSet,
        List<PackageLintIssue> issues)
    {
        foreach (var materialId in phase.MaterialIds)
        {
            if (!materialSet.Contains(materialId))
            {
                issues.Add(new PackageLintIssue(
                    $"UNKNOWN_PHASE_MATERIAL:{phase.PhaseId}:{materialId}",
                    PackageLintSeverity.Error,
                    phase.PhaseId,
                    materialId,
                    $"环节「{phase.Title}」引用了包内不存在的材料「{materialId}」。"));
                continue;
            }

            if (package.Tablet is { } tablet
                && !tablet.Groups.ContainsKey(materialId)
                && !tablet.Cards.ContainsKey(materialId))
            {
                issues.Add(new PackageLintIssue(
                    $"UNRESOLVED_TABLET_MATERIAL:{phase.PhaseId}:{materialId}",
                    PackageLintSeverity.Warning,
                    phase.PhaseId,
                    materialId,
                    $"环节「{phase.Title}」的材料「{materialId}」在平板清单中没有对应卡片或分组。"));
            }
        }
    }

    private static void LintSubmissions(
        ScriptPhase phase,
        HashSet<string> materialSet,
        List<PackageLintIssue> issues)
    {
        foreach (var submission in phase.Submissions ?? [])
        {
            foreach (var materialId in submission.UnlockMaterialIds ?? [])
            {
                if (!materialSet.Contains(materialId))
                {
                    issues.Add(new PackageLintIssue(
                        $"UNKNOWN_SUBMISSION_MATERIAL:{phase.PhaseId}:{submission.SubmissionId}:{materialId}",
                        PackageLintSeverity.Error,
                        phase.PhaseId,
                        materialId,
                        $"环节「{phase.Title}」的私密提交「{submission.Title}」引用了不存在的解锁材料「{materialId}」。"));
                }
            }
        }
    }

    private static void LintPhaseInvariants(
        ScriptPackage package,
        ScriptPhase phase,
        List<PackageLintIssue> issues)
    {
        var ruleTexts = (phase.PhaseRules ?? [])
            .Concat(phase.Hint is { Length: > 0 } hint ? [hint] : Array.Empty<string>())
            .ToArray();
        var hasBreachInvariant = ruleTexts.Any(text =>
            BreachInvariantMarkers.Any(marker => text.Contains(marker, StringComparison.Ordinal)));
        if (!hasBreachInvariant)
        {
            return;
        }

        if (phase.MaterialIds.Count == 0)
        {
            issues.Add(new PackageLintIssue(
                $"PHASE_RULE_MISSING_MATERIALS:{phase.PhaseId}",
                PackageLintSeverity.Error,
                phase.PhaseId,
                null,
                $"环节「{phase.Title}」声明了防卡死发卡规则，但未配置任何可发材料。"));
            return;
        }

        if (package.Tablet is { } tablet)
        {
            var cardCount = tablet.Cards.Values.Count(card =>
                phase.MaterialIds.Contains(card.GroupName, StringComparer.Ordinal)
                || phase.MaterialIds.Contains(card.CardId, StringComparer.Ordinal));
            if (cardCount == 0)
            {
                issues.Add(new PackageLintIssue(
                    $"PHASE_RULE_EMPTY_CARDS:{phase.PhaseId}",
                    PackageLintSeverity.Error,
                    phase.PhaseId,
                    null,
                    $"环节「{phase.Title}」声明了防卡死发卡规则，但关联材料在平板清单中没有可用线索卡。"));
            }
        }
    }
}
