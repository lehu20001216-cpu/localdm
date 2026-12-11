using System.Text.Json.Serialization;

namespace LocalDm.Core.Domain;

/// <summary>
/// 剧本流程的结构化声明：环节数量、顺序、标题、提示、动作与材料都从这里来。
///
/// 这是一份<b>来源依据</b>，不是默认模板：每个环节都必须带 <see cref="ScriptFlowStep.SourceRef"/>，
/// 指到剧本原文里写清楚该环节的那一页/那句话。缺依据的环节保持 NeedsReview，
/// 准备器不会替它补一个「看起来合理」的环节，也不会把某个固定流程套给所有剧本。
/// </summary>
public sealed record ScriptFlow
{
    public IReadOnlyList<ScriptFlowStep> Steps { get; init; } = [];

    /// <summary>
    /// 组织者手册的分层声明：哪一页可以公开、哪一页是真相、哪一页完全不进剧本包。
    /// 不写死目录名与页号，换一份剧本照样能用。
    /// 为空时按 <c>ScriptLayeringRule.Default</c> 处理。
    /// </summary>
    public ScriptLayering? Layering { get; init; }

    /// <summary>
    /// 全局或跨阶段条件剧情单元（Storylets），由确定性求值器执行。
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<PhaseStorylet>? Storylets { get; init; }

    /// <summary>
    /// 流程声明自身的问题：空环节、重复/空步骤 ID、自相矛盾的声明。
    ///
    /// 这些问题必须让整包待复核：重复 ID 会让「推进」永远停在同一个环节（引擎按 ID 找下一环），
    /// 而「要求材料发完却一份都没声明」是自相矛盾 —— 删掉要求来让它合法是错的。
    /// </summary>
    public IReadOnlyList<string> ValidationIssues
    {
        get
        {
            var issues = new List<string>();
            if (Steps.Count == 0)
            {
                issues.Add("FLOW_EMPTY");
                return issues;
            }

            var seen = new HashSet<string>(StringComparer.Ordinal);
            for (var i = 0; i < Steps.Count; i++)
            {
                var step = Steps[i];
                if (string.IsNullOrWhiteSpace(step.StepId))
                {
                    issues.Add($"FLOW_EMPTY_STEP_ID:{i + 1}");
                }
                else if (!seen.Add(step.StepId))
                {
                    issues.Add($"FLOW_DUPLICATE_STEP_ID:{step.StepId}");
                }

                if (step.RequiresAllMaterials && step.MaterialIds.Count == 0)
                {
                    issues.Add($"FLOW_MATERIAL_REQUIREMENT_WITHOUT_MATERIALS:{step.StepId}");
                }

                var cueIds = new HashSet<string>(StringComparer.Ordinal);
                foreach (var cue in step.AudioCues ?? [])
                {
                    if (string.IsNullOrWhiteSpace(cue.CueId))
                    {
                        issues.Add($"FLOW_EMPTY_AUDIO_CUE_ID:{step.StepId}");
                    }
                    else if (!cueIds.Add(cue.CueId))
                    {
                        issues.Add($"FLOW_DUPLICATE_AUDIO_CUE_ID:{step.StepId}:{cue.CueId}");
                    }

                    if (!string.Equals(cue.Kind, "bgm", StringComparison.OrdinalIgnoreCase)
                        && !string.Equals(cue.Kind, "sfx", StringComparison.OrdinalIgnoreCase)
                        && !string.Equals(cue.Kind, "spoiler", StringComparison.OrdinalIgnoreCase))
                    {
                        issues.Add($"FLOW_UNKNOWN_AUDIO_CUE_KIND:{step.StepId}:{cue.Kind}");
                    }

                    if (string.IsNullOrWhiteSpace(cue.RelativePath))
                    {
                        issues.Add($"FLOW_EMPTY_AUDIO_CUE_PATH:{step.StepId}:{cue.CueId}");
                    }
                }

                for (var sequenceIndex = 0; sequenceIndex < (step.ScriptedSequence?.Count ?? 0); sequenceIndex++)
                {
                    var performanceStep = step.ScriptedSequence![sequenceIndex];
                    switch (performanceStep)
                    {
                        case SpeakPerformanceStep speech when string.IsNullOrWhiteSpace(speech.Text):
                            issues.Add($"FLOW_EMPTY_SCRIPTED_SPEECH:{step.StepId}:{sequenceIndex + 1}");
                            break;
                        case PausePerformanceStep pause when pause.DurationMs < 0:
                            issues.Add($"FLOW_NEGATIVE_SCRIPTED_PAUSE:{step.StepId}:{sequenceIndex + 1}");
                            break;
                        case PlayAudioPerformanceStep audio when string.IsNullOrWhiteSpace(audio.CueId):
                            issues.Add($"FLOW_EMPTY_SCRIPTED_AUDIO_CUE:{step.StepId}:{sequenceIndex + 1}");
                            break;
                        case PlayAudioPerformanceStep audio when !cueIds.Contains(audio.CueId):
                            issues.Add($"FLOW_UNKNOWN_SCRIPTED_AUDIO_CUE:{step.StepId}:{audio.CueId}");
                            break;
                    }
                }
            }

            var knownStepIds = Steps.Select(s => s.StepId).Where(id => !string.IsNullOrWhiteSpace(id)).ToHashSet(StringComparer.Ordinal);
            var seenStorylets = new HashSet<string>(StringComparer.Ordinal);
            void ValidateStoryletList(IReadOnlyList<PhaseStorylet>? storylets, string scope)
            {
                if (storylets is null) return;
                foreach (var storylet in storylets)
                {
                    if (string.IsNullOrWhiteSpace(storylet.StoryletId))
                    {
                        issues.Add($"FLOW_EMPTY_STORYLET_ID:{scope}");
                    }
                    else if (!seenStorylets.Add(storylet.StoryletId))
                    {
                        issues.Add($"FLOW_DUPLICATE_STORYLET_ID:{storylet.StoryletId}");
                    }

                    if (storylet.Condition.ComputeDepth() > StoryletCondition.MaxDepth)
                    {
                        issues.Add($"FLOW_STORYLET_CONDITION_TOO_DEEP:{storylet.StoryletId}");
                    }

                    if (storylet.Effect is SelectPhaseTransitionEffect transition
                        && !knownStepIds.Contains(transition.TargetPhaseId))
                    {
                        issues.Add($"FLOW_STORYLET_UNKNOWN_TARGET:{storylet.StoryletId}:{transition.TargetPhaseId}");
                    }
                }
            }

            ValidateStoryletList(Storylets, "global");
            foreach (var step in Steps)
            {
                ValidateStoryletList(step.Storylets, step.StepId);
            }

            return issues;
        }
    }

    /// <summary>
    /// 每个环节都有标题与来源依据、且声明本身没有矛盾时，才算「已确定」；
    /// 否则整包只能进 NeedsReview。
    /// </summary>
    public bool IsFullyDeclared =>
        Steps.Count > 0
        && ValidationIssues.Count == 0
        && Steps.All(s => !string.IsNullOrWhiteSpace(s.Title) && !s.NeedsReview);

    /// <summary>缺依据的环节标题，用于准备报告里点名复核对象（不含剧情内容）。</summary>
    public IReadOnlyList<string> StepsNeedingReview =>
        Steps.Where(s => string.IsNullOrWhiteSpace(s.Title) || s.NeedsReview)
            .Select((s, i) => string.IsNullOrWhiteSpace(s.Title) ? $"第 {i + 1} 步" : s.Title)
            .ToArray();
}

/// <summary>环节在玩法上的类别，决定规则核心允许哪些动作，而不是靠中文标题判断。</summary>
public enum ScriptStepKind{
    /// <summary>阅本：开局，读自己的角色内容。</summary>
    Read = 0,

    /// <summary>开场说明：讲解规则与时长。</summary>
    Intro = 1,

    /// <summary>搜证：按编号逐个发放材料。</summary>
    Search = 2,

    /// <summary>讨论：玩家自由交流。</summary>
    Talk = 3,

    /// <summary>投票：录入纸笔汇总。</summary>
    Vote = 4,

    /// <summary>真相：公开结局。</summary>
    Reveal = 5,

    /// <summary>复盘：回顾。</summary>
    Review = 6,
}

[JsonPolymorphic(TypeDiscriminatorPropertyName = "kind")]
[JsonDerivedType(typeof(SpeakPerformanceStep), "speak")]
[JsonDerivedType(typeof(PausePerformanceStep), "pause")]
[JsonDerivedType(typeof(PlayAudioPerformanceStep), "playAudio")]
public abstract record PerformanceStep
{
    private protected PerformanceStep() { }
}

public sealed record SpeakPerformanceStep : PerformanceStep
{
    public required string Text { get; init; }

    /// <summary>空或 host 表示主持人主音色；其他标签使用可用的第二音色。</summary>
    public string? VoiceRole { get; init; }
}

public sealed record PausePerformanceStep : PerformanceStep
{
    public required int DurationMs { get; init; }
}

public sealed record PlayAudioPerformanceStep : PerformanceStep
{
    public required string CueId { get; init; }
}

/// <summary>离开可选发牌环节时未发完材料的处理策略。</summary>
[JsonConverter(typeof(JsonStringEnumConverter))]
public enum MaterialResidualPolicy
{
    /// <summary>兼容旧行为：离开阶段自动将剩余材料并入已发放集合。</summary>
    AutoDumpOnExit = 0,

    /// <summary>不自动公开，移入可补发残余池，仅允许显式 BackfillMaterials 补发。</summary>
    CarryToBackfill = 1,

    /// <summary>离开阶段直接封存归档，既不公开也不进入补发池。</summary>
    DiscardUnused = 2,
}

/// <summary>一个环节的声明。字段全部来自剧本来源，不由软件推断。</summary>
public sealed record ScriptFlowStep
{
    public required string StepId { get; init; }

    public required string Title { get; init; }

    public ScriptStepKind Kind { get; init; } = ScriptStepKind.Talk;

    /// <summary>左侧「当前流程提示」的一句话，同时是可传模型的公开依据。留空则退回按条件拼接。</summary>
    public string? Hint { get; init; }

    /// <summary>本环节原本条件（无剧透）。</summary>
    public IReadOnlyList<string> Conditions { get; init; } = [];

    /// <summary>推进动作名，例如「进入第二轮搜证」。留空则按下一环节标题生成。</summary>
    public string? AdvanceLabel { get; init; }

    /// <summary>揭秘动作名，例如「公开结局」。留空则用「公开真相」。</summary>
    public string? RevealLabel { get; init; }

    /// <summary>本环节发放的材料编号（对应 <see cref="Material.MaterialId"/>）。</summary>
    public IReadOnlyList<string> MaterialIds { get; init; } = [];

    /// <summary>本环节材料必须逐个发完才能推进（两轮搜证这类流程的真实条件）。</summary>
    public bool RequiresAllMaterials { get; init; }

    /// <summary>本环节允许公开的段落 ID；为空时按 <see cref="PublicGroups"/> 解析。</summary>
    public IReadOnlyList<string> PublicSegmentIds { get; init; } = [];

    /// <summary>
    /// 本环节允许公开的来源分组名（导入时的目录名，例如「组织」「序章」）。
    /// 由分组名解析到实际段 ID，准备者不必知道软件生成的段 ID 规则。
    /// </summary>
    public IReadOnlyList<string> PublicGroups { get; init; } = [];

    /// <summary>
    /// 本环节提供「请主持人开场」这个动作。由流程声明决定，
    /// 不按「是不是第一个环节」这种固定序号推断 —— 序章本身可能就是第一步。
    /// </summary>
    public bool OffersOpeningSpeech { get; init; }

    /// <summary>来源依据：剧本原文里的页/句位置。为空表示这一步待复核。</summary>
    public string? SourceRef { get; init; }

    /// <summary>
    /// 本环节的暗表节点（只有主持人可见的「卡点清单」）。
    /// 为空表示这一环节没有声明暗表；不写进任何公开投影与平板接口。
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<PhaseCheckpoint>? Checkpoints { get; init; }

    /// <summary>本环节的勘误（来源写错、印错之处）；只在当前环节的主持上下文里出现。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<string>? PhaseErrata { get; init; }

    /// <summary>本环节的主持规则；只在当前环节的主持上下文里出现，不提前注入后续环节。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<string>? PhaseRules { get; init; }

    /// <summary>
    /// 本环节的音频提示（背景音乐、音效、剧透提醒片段）。
    /// 只是索引，播放与否由主持人决定；不自动播放。
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<PhaseAudioCue>? AudioCues { get; init; }

    /// <summary>单段固定公开台词；保存与播放时都保留原文。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? VerbatimSpeech { get; init; }

    /// <summary>有序演出步骤；非空时优先于 VerbatimSpeech。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<PerformanceStep>? ScriptedSequence { get; init; }

    /// <summary>离开本环节时未发放材料的残余处理策略；为空时按 AutoDumpOnExit 兼容旧包。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public MaterialResidualPolicy? ResidualPolicy { get; init; }

    /// <summary>本环节绑定的条件剧情单元（Storylets）。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<PhaseStorylet>? Storylets { get; init; }

    /// <summary>本环节需要玩家在平板上秘密提交的题目；题目标题玩家可见，答案只进主持端。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<PhaseSubmissionPrompt>? Submissions { get; init; }

    public bool NeedsReview => string.IsNullOrWhiteSpace(SourceRef);
}

/// <summary>
/// 一个阶段内的暗表节点（卡点）：主持人拿着它判断「玩家走到哪一步了」。
///
/// 三级提示由轻到重，任何一档都可以不写：没写的那一档就跳过，不编内容。
/// 节点编号、Goal 与三档提示都是主持人专用内容，绝不进入公共投影、平板接口、PC 状态或日志；
/// 只有 <see cref="TopicLabel"/> 是不剧透的公开议题名，可供玩家选择提示方向。
/// </summary>
public sealed record PhaseCheckpoint(
    string CheckpointId,
    string Goal,
    string? LightHint = null,
    string? MediumHint = null,
    string? HeavyHint = null,
    bool RequiredToAdvance = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? TopicLabel = null)
{
    /// <summary>这一档有没有写提示：空或空白都算没写。</summary>
    public bool HasHint(int level) => level switch
    {
        1 => !string.IsNullOrWhiteSpace(LightHint),
        2 => !string.IsNullOrWhiteSpace(MediumHint),
        3 => !string.IsNullOrWhiteSpace(HeavyHint),
        _ => false,
    };
}

/// <summary>
/// 一段与环节绑定的音频索引。<see cref="Kind"/> 取 <c>bgm</c> / <c>sfx</c> / <c>spoiler</c>：
/// <c>spoiler</c> 是含剧透的音频，只能由主持人显式播放，不随环节自动播。
/// </summary>
public sealed record PhaseAudioCue(
    string CueId,
    string Kind,
    string RelativePath,
    string? TriggerNote = null,
    string? TargetRoleId = null)
{
    /// <summary>是否为含剧透的音频（只能主持人显式触发）。</summary>
    [JsonIgnore]
    public bool IsSpoilerCue => string.Equals(Kind, "spoiler", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// 是否为某个角色的专属私有音频。
    ///
    /// 私有音频只走平板私聊定向推送，绝不经过电脑公放通道（<c>PlaySpoilerCue</c> 与
    /// <c>ShowControlBus</c> 必须拦截）。为空表示全桌公放。
    /// </summary>
    [JsonIgnore]
    public bool IsPrivateCue => !string.IsNullOrWhiteSpace(TargetRoleId);
}

/// <summary>按分组、文件与页号精确定位一页（兼容散图多文件各自页号为 0/1 的情况）。</summary>
public sealed record ScriptPageRef(string GroupName, int PageNumber, string? FileId = null);

/// <summary>
/// 组织者手册与真相卷的分层声明。
/// 显式区分公共流程页、真相页与不入包页；其余未声明页一律保守归为主持人专用页（Private）。
/// </summary>
public sealed record ScriptLayering
{
    /// <summary>主组织者手册所在的导入目录名（旧字段兼容）。</summary>
    public string? OrganizerGroup { get; init; }

    /// <summary>独立真相/复盘手册目录名列表（0..N 个）。</summary>
    public IReadOnlyList<string> TruthGroups { get; init; } = [];

    /// <summary>导入时确认过的每个分组的类别（分组名 → 类别名），重新整理流程时照原样恢复。</summary>
    public IReadOnlyDictionary<string, string> GroupKinds { get; init; } = new Dictionary<string, string>();

    /// <summary>可以上公共屏幕的页（旧整型列表兼容，按 OrganizerGroup 匹配）。</summary>
    public IReadOnlyList<int> PublicPages { get; init; } = [];

    /// <summary>真相页：揭秘后才上公共屏幕（旧整型列表兼容，按 OrganizerGroup 匹配）。</summary>
    public IReadOnlyList<int> TruthPages { get; init; } = [];

    /// <summary>完全不进剧本包的页（旧整型列表兼容，按 OrganizerGroup 匹配）。</summary>
    public IReadOnlyList<int> IgnoredPages { get; init; } = [];

    /// <summary>跨组/按文件精确指定的公共流程页。</summary>
    public IReadOnlyList<ScriptPageRef> PublicPageRefs { get; init; } = [];

    /// <summary>跨组/按文件精确指定的真相复盘页。</summary>
    public IReadOnlyList<ScriptPageRef> TruthPageRefs { get; init; } = [];

    /// <summary>跨组/按文件精确指定的主持人专用页。</summary>
    public IReadOnlyList<ScriptPageRef> HostOnlyPageRefs { get; init; } = [];

    /// <summary>跨组/按文件精确指定的不入包页。</summary>
    public IReadOnlyList<ScriptPageRef> IgnoredPageRefs { get; init; } = [];

    /// <summary>逐文件公共流程页是否已由人工显式确认。</summary>
    public bool PublicLayerReviewConfirmed { get; init; }

    /// <summary>逐文件公共流程页人工审核指纹（绑定文件哈希+页号+最终层级）。</summary>
    public string? PublicLayerReviewFingerprint { get; init; }

    public static string ComputePackageReviewFingerprint(
        IReadOnlyList<SourceFile> files,
        IReadOnlyList<SourceSpan> spans,
        IReadOnlyList<CanonicalSegment> segments)
    {
        var spanLookup = spans.ToLookup(s => (s.FileId, s.PageNumber));
        var visibilityBySpan = new Dictionary<string, SegmentVisibility>(StringComparer.Ordinal);
        foreach (var segment in segments)
        {
            foreach (var spanId in segment.SourceSpanIds)
            {
                if (!visibilityBySpan.TryGetValue(spanId, out var existing)
                    || segment.Visibility == SegmentVisibility.Truth
                    || (existing == SegmentVisibility.Private && segment.Visibility == SegmentVisibility.Public))
                {
                    visibilityBySpan[spanId] = segment.Visibility;
                }
            }
        }

        var entries = new List<string>();
        foreach (var file in files.OrderBy(f => f.FileId, StringComparer.Ordinal))
        {
            for (var page = 1; page <= file.PageCount; page++)
            {
                var visibilities = spanLookup[(file.FileId, page)]
                    .Select(s => visibilityBySpan.GetValueOrDefault(s.SpanId, SegmentVisibility.Private))
                    .ToArray();
                var effective = visibilities.Length == 0
                    ? "Ignored"
                    : visibilities.Contains(SegmentVisibility.Truth)
                        ? "Truth"
                        : visibilities.Contains(SegmentVisibility.Public)
                            ? "Public"
                            : "Private";
                entries.Add($"{file.FileId}|{file.ContentHash}|{page}|{effective}");
            }
        }

        var raw = "layer-review-v2\n" + string.Join('\n', entries);
        return Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(raw)));
    }

    public static bool VerifyPackageReviewFingerprint(ScriptPackage package)
    {
        ArgumentNullException.ThrowIfNull(package);
        if (string.IsNullOrWhiteSpace(package.PublicLayerReviewFingerprint))
        {
            return false;
        }

        var expected = ComputePackageReviewFingerprint(package.SourceFiles, package.Spans, package.Segments);
        return string.Equals(package.PublicLayerReviewFingerprint, expected, StringComparison.Ordinal);
    }

    public static string ComputeReviewFingerprint(
        IReadOnlyList<SourceFile> files,
        ScriptLayering layering)
    {
        var hashByFile = files.ToDictionary(f => f.FileId, f => f.ContentHash, StringComparer.Ordinal);
        // 审核凭据必须同时绑定全部来源文件与新旧分层规则。
        // 旧 PublicPages 不能因没有 ScriptPageRef 就绕过内容哈希核验。
        var entries = new List<string>();
        foreach (var file in files)
        {
            entries.Add($"file|{file.FileId}|{file.ContentHash}|{file.PageCount}");
        }

        entries.Add($"organizer|{layering.OrganizerGroup ?? string.Empty}");
        foreach (var group in layering.TruthGroups)
        {
            entries.Add($"truth-group|{group}");
        }
        foreach (var kind in layering.GroupKinds)
        {
            entries.Add($"group-kind|{kind.Key}|{kind.Value}");
        }
        foreach (var page in layering.PublicPages)
        {
            entries.Add($"legacy-public|{page}");
        }
        foreach (var page in layering.TruthPages)
        {
            entries.Add($"legacy-truth|{page}");
        }
        foreach (var page in layering.IgnoredPages)
        {
            entries.Add($"legacy-ignored|{page}");
        }

        void AddRefs(string layer, IReadOnlyList<ScriptPageRef> refs)
        {
            foreach (var r in refs)
            {
                var fileHash = r.FileId is not null && hashByFile.TryGetValue(r.FileId, out var h) ? h : string.Empty;
                entries.Add($"{layer}|{r.GroupName}|{r.FileId ?? string.Empty}|{fileHash}|{r.PageNumber}");
            }
        }

        AddRefs("Public", layering.PublicPageRefs);
        AddRefs("Truth", layering.TruthPageRefs);
        AddRefs("HostOnly", layering.HostOnlyPageRefs);
        AddRefs("Ignore", layering.IgnoredPageRefs);
        entries.Sort(StringComparer.Ordinal);

        var raw = "layer-review-v2\n" + string.Join('\n', entries);
        return Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(raw)));
    }
}
