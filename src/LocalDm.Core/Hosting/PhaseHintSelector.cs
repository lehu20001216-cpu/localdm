using LocalDm.Core.Domain;

namespace LocalDm.Core.Hosting;

/// <summary>
/// 一次「要一条提示」的结果：哪个环节的哪个节点、给到第几档、这一档的提示原文。
///
/// 只带一条：选择器每次只放一档，调用方也不许把别档拼进来。
/// </summary>
public sealed record CheckpointHintSelection(
    string PhaseId,
    string CheckpointId,
    int HintLevel,
    string Hint,
    CheckpointStatus Status);

/// <summary>
/// 单个公开提示议题的渐进档位状态（仅含公开议题名与档位计数，绝不含节点编号、Goal 或提示原文）。
/// </summary>
public sealed record HintTopicState(
    string TopicLabel,
    int HintLevelGiven,
    int MaxHintLevel,
    bool IsExhausted,
    bool IsSolved);

/// <summary>
/// 暗表的三级渐进提示选择器。
///
/// 选择规则是确定性的，不看措辞、不看模型：
/// 1. 未指定议题时，按「必过（<see cref="PhaseCheckpoint.RequiredToAdvance"/>）优先，再按声明顺序」
///    跳过已解决或已没有下一档可给的节点，找到第一个还能给下一档的节点；全部给完才返回 null。
/// 2. 指定议题时，只从 <see cref="PhaseCheckpoint.TopicLabel"/> 匹配的节点里挑下一档；
///    该议题已给完或不存在时直接返回 null，不改给别的节点。
/// 3. 按节点已经给到第几档（<see cref="CheckpointProgress.HintLevelGiven"/>）往后推一档：
///    0→轻、1→中、2→重。这一档没写就继续往后找第一个写了的档位，不编内容。
///
/// 玩家自己撞到（<see cref="CheckpointStatus.Solved"/>）的节点不再给提示。
/// </summary>
public static class PhaseHintSelector
{
    /// <summary>Use the player's topic, then the live conversation, then the last delivered tier.</summary>
    public static CheckpointHintSelection SelectForConversation(ScriptPackage package, ScriptPhase phase,
        IReadOnlyDictionary<string, CheckpointProgress>? progress, string? explicitTopic,
        string? question, DmConversation conversation)
    {
        var recent = conversation.Turns.TakeLast(8).Reverse().Select(t => t.Content).ToArray();
        var checkpoints = (phase.Checkpoints ?? []).Where(c =>
            !string.IsNullOrWhiteSpace(c.CheckpointId) && !IsSolved(phase, c, progress)).ToArray();
        var available = checkpoints.Where(c => !string.IsNullOrWhiteSpace(c.TopicLabel))
            .OrderByDescending(c => c.TopicLabel!.Length).ToArray();

        PhaseCheckpoint? Match(string? text) => string.IsNullOrWhiteSpace(text) ? null :
            available.FirstOrDefault(c => text.Contains(c.TopicLabel!.Trim(), StringComparison.Ordinal));
        var selected = explicitTopic is null
            ? Match(question) ?? recent.Select(Match).FirstOrDefault(c => c is not null)
            : available.FirstOrDefault(c => c.TopicLabel!.Trim() == explicitTopic.Trim());
        if (selected is null && explicitTopic is null)
        {
            selected = checkpoints.Where(c => HintLevelOf(phase, c.CheckpointId, progress) is > 0 and < 3)
                .OrderByDescending(c => FindProgress(phase, c.CheckpointId, progress)?.UpdatedAt)
                .FirstOrDefault();
            if (selected is null && SelectNextHint(phase, progress) is { } ordinary) return ordinary;
        }
        if (selected is not null && SelectNextHintForCheckpoint(phase, selected, progress) is { } match)
            return match;

        // In an investigation without authored hints borrow at most one public topic, never a
        // future goal, phase, tier or conclusion. Its delivery counter belongs to this phase only.
        var adjacent = new List<string>();
        var index = package.Phases.ToList().FindIndex(p => p.PhaseId == phase.PhaseId);
        if (phase.Checkpoints is not { Count: > 0 } && index >= 0)
        {
            foreach (var i in new[] { index - 1, index + 1 })
            {
                if (i < 0 || i >= package.Phases.Count) continue;
                foreach (var c in package.Phases[i].Checkpoints ?? [])
                    if (!string.IsNullOrWhiteSpace(c.TopicLabel)) adjacent.Add(c.TopicLabel.Trim());
            }
        }
        var nearby = new[] { question ?? "" }.Concat(recent)
            .Select(text => adjacent.OrderByDescending(label => label.Length)
                .FirstOrDefault(label => text.Contains(label, StringComparison.Ordinal)))
            .FirstOrDefault(label => label is not null) ?? adjacent.FirstOrDefault();
        var key = selected?.CheckpointId ?? $"local-help-{adjacent.IndexOf(nearby ?? "") + 1}";
        var level = Math.Min(3, Math.Max(0, HintLevelOf(phase, key, progress)) + 1);
        var anchor = selected?.TopicLabel ?? nearby;
        var hint = (anchor is null ? "" : $"仅作内部选题参考：{anchor}。")
            + "结合刚才的问题和本环节已翻开的证据现场生成。不得提及后续环节或未公开信息；没有合适的证据就指明下一张要翻的卡和本环节规则。若上一档已讲过，换例子拆解。";
        return new CheckpointHintSelection(phase.PhaseId, key, level, hint, StatusOf(phase, key, progress));
    }

    /// <summary>本环节下一档该给的提示；没有可给的返回 null。</summary>
    public static CheckpointHintSelection? SelectNextHint(
        ScriptPhase phase,
        IReadOnlyDictionary<string, CheckpointProgress>? progress,
        string? topicLabel = null)
    {
        ArgumentNullException.ThrowIfNull(phase);
        if (phase.Checkpoints is not { Count: > 0 })
        {
            return null;
        }

        if (topicLabel is not null)
        {
            var requestedTopic = topicLabel.Trim();
            if (requestedTopic.Length == 0)
            {
                return null;
            }

            var matching = phase.Checkpoints
                .Where(cp => !string.IsNullOrWhiteSpace(cp.TopicLabel)
                    && string.Equals(cp.TopicLabel.Trim(), requestedTopic, StringComparison.Ordinal))
                .ToArray();

            return SelectFromCandidates(phase, matching, progress);
        }

        return SelectFromCandidates(phase, phase.Checkpoints, progress);
    }

    /// <summary>当前环节可选的公开议题列表：未 Solved、还有下一档可给、TopicLabel 非空，按声明顺序去重。</summary>
    public static IReadOnlyList<string> AvailableHintTopics(
        ScriptPhase phase,
        IReadOnlyDictionary<string, CheckpointProgress>? progress)
    {
        ArgumentNullException.ThrowIfNull(phase);
        if (phase.Checkpoints is not { Count: > 0 })
        {
            return [];
        }

        var topics = new List<string>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var checkpoint in phase.Checkpoints)
        {
            if (string.IsNullOrWhiteSpace(checkpoint.TopicLabel))
            {
                continue;
            }

            if (SelectNextHintForCheckpoint(phase, checkpoint, progress) is null)
            {
                continue;
            }

            var label = checkpoint.TopicLabel.Trim();
            if (seen.Add(label))
            {
                topics.Add(label);
            }
        }

        return topics;
    }

    /// <summary>
    /// 当前环节公开提示议题的渐进档位状态：保留已耗尽议题以向玩家说明无更深提示，
    /// 仅暴露公开议题名、已给档数、总档数、是否耗尽与是否已解，绝不暴露节点编号、Goal 或提示原文。
    /// </summary>
    public static IReadOnlyList<HintTopicState> HintTopicStates(
        ScriptPhase phase,
        IReadOnlyDictionary<string, CheckpointProgress>? progress)
    {
        ArgumentNullException.ThrowIfNull(phase);
        if (phase.Checkpoints is not { Count: > 0 })
        {
            return [];
        }

        var order = new List<string>();
        var groups = new Dictionary<string, List<PhaseCheckpoint>>(StringComparer.Ordinal);
        foreach (var checkpoint in phase.Checkpoints)
        {
            if (string.IsNullOrWhiteSpace(checkpoint.CheckpointId)
                || string.IsNullOrWhiteSpace(checkpoint.TopicLabel)
                || CountAuthoredHints(checkpoint) == 0)
            {
                continue;
            }

            var label = checkpoint.TopicLabel.Trim();
            if (!groups.TryGetValue(label, out var list))
            {
                list = [];
                groups[label] = list;
                order.Add(label);
            }

            list.Add(checkpoint);
        }

        var states = new List<HintTopicState>(order.Count);
        foreach (var label in order)
        {
            var group = groups[label];
            var nextSelection = SelectFromCandidates(phase, group, progress);
            if (nextSelection is not null)
            {
                var active = group.First(cp => string.Equals(cp.CheckpointId, nextSelection.CheckpointId, StringComparison.Ordinal));
                var max = CountAuthoredHints(active);
                var given = CountGivenHints(phase, active, progress);
                states.Add(new HintTopicState(label, given, max, IsExhausted: false, IsSolved: false));
                continue;
            }

            var firstUnsolved = group.FirstOrDefault(cp => !IsSolved(phase, cp, progress));
            if (firstUnsolved is not null)
            {
                var max = CountAuthoredHints(firstUnsolved);
                var given = CountGivenHints(phase, firstUnsolved, progress);
                states.Add(new HintTopicState(label, given, max, IsExhausted: true, IsSolved: false));
                continue;
            }

            var representative = group[0];
            var repMax = CountAuthoredHints(representative);
            var repGiven = CountGivenHints(phase, representative, progress);
            states.Add(new HintTopicState(label, repGiven, repMax, IsExhausted: repGiven >= repMax, IsSolved: true));
        }

        return states;
    }

    private static int CountAuthoredHints(PhaseCheckpoint checkpoint) =>
        (checkpoint.HasHint(1) ? 1 : 0)
        + (checkpoint.HasHint(2) ? 1 : 0)
        + (checkpoint.HasHint(3) ? 1 : 0);

    private static int CountGivenHints(
        ScriptPhase phase,
        PhaseCheckpoint checkpoint,
        IReadOnlyDictionary<string, CheckpointProgress>? progress)
    {
        var raw = HintLevelOf(phase, checkpoint.CheckpointId, progress);
        if (raw <= 0)
        {
            return 0;
        }

        return (raw >= 1 && checkpoint.HasHint(1) ? 1 : 0)
            + (raw >= 2 && checkpoint.HasHint(2) ? 1 : 0)
            + (raw >= 3 && checkpoint.HasHint(3) ? 1 : 0);
    }

    private static CheckpointHintSelection? SelectFromCandidates(
        ScriptPhase phase,
        IReadOnlyList<PhaseCheckpoint> candidates,
        IReadOnlyDictionary<string, CheckpointProgress>? progress)
    {
        if (candidates.Count == 0)
        {
            return null;
        }

        foreach (var checkpoint in candidates)
        {
            if (!checkpoint.RequiredToAdvance)
            {
                continue;
            }

            var selection = SelectNextHintForCheckpoint(phase, checkpoint, progress);
            if (selection is not null)
            {
                return selection;
            }
        }

        foreach (var checkpoint in candidates)
        {
            if (checkpoint.RequiredToAdvance)
            {
                continue;
            }

            var selection = SelectNextHintForCheckpoint(phase, checkpoint, progress);
            if (selection is not null)
            {
                return selection;
            }
        }

        return null;
    }

    private static CheckpointHintSelection? SelectNextHintForCheckpoint(
        ScriptPhase phase,
        PhaseCheckpoint checkpoint,
        IReadOnlyDictionary<string, CheckpointProgress>? progress)
    {
        if (string.IsNullOrWhiteSpace(checkpoint.CheckpointId) || IsSolved(phase, checkpoint, progress))
        {
            return null;
        }

        var existing = FindProgress(phase, checkpoint.CheckpointId, progress);
        var given = existing?.HintLevelGiven ?? 0;
        // 已经给到重档就不再重复给：玩家没往前走，重复同一句话只会消耗提示。
        // 脏数据（负值、越界）一律当「一档都没给」，从头开始。
        if (given >= 3)
        {
            return null;
        }

        var nextLevel = given <= 0 ? 1 : given + 1;
        for (var level = nextLevel; level <= 3; level++)
        {
            var hint = HintAt(checkpoint, level);
            if (!string.IsNullOrWhiteSpace(hint))
            {
                var status = existing?.Status ?? CheckpointStatus.Untouched;
                return new CheckpointHintSelection(phase.PhaseId, checkpoint.CheckpointId, level, hint, status);
            }
        }

        return null;
    }

    /// <summary>本环节某节点当前的状态；没有记录就是没碰过。</summary>
    public static CheckpointStatus StatusOf(
        ScriptPhase phase,
        string checkpointId,
        IReadOnlyDictionary<string, CheckpointProgress>? progress) =>
        FindProgress(phase, checkpointId, progress)?.Status ?? CheckpointStatus.Untouched;

    /// <summary>节点已给到第几档提示；没有记录就是 0。</summary>
    public static int HintLevelOf(
        ScriptPhase phase,
        string checkpointId,
        IReadOnlyDictionary<string, CheckpointProgress>? progress) =>
        FindProgress(phase, checkpointId, progress)?.HintLevelGiven ?? 0;

    /// <summary>
    /// 取某一档的提示原文。档位越界、或这一档没写，都返回 null：
    /// 空档就该跳过，而不是补一句看起来合理的提示。
    /// </summary>
    public static string? HintAt(PhaseCheckpoint checkpoint, int level)
    {
        ArgumentNullException.ThrowIfNull(checkpoint);
        var hint = level switch
        {
            1 => checkpoint.LightHint,
            2 => checkpoint.MediumHint,
            3 => checkpoint.HeavyHint,
            _ => null,
        };
        return string.IsNullOrWhiteSpace(hint) ? null : hint;
    }

    private static bool IsSolved(
        ScriptPhase phase,
        PhaseCheckpoint checkpoint,
        IReadOnlyDictionary<string, CheckpointProgress>? progress) =>
        string.IsNullOrWhiteSpace(checkpoint.CheckpointId)
        || FindProgress(phase, checkpoint.CheckpointId, progress)?.Status == CheckpointStatus.Solved;

    /// <summary>
    /// 进度表的键：优先按节点编号，其次按「环节/节点」。
    /// 两种都认，调用方不必为了取一条提示重建字典的键。
    /// </summary>
    private static CheckpointProgress? FindProgress(
        ScriptPhase phase,
        string checkpointId,
        IReadOnlyDictionary<string, CheckpointProgress>? progress)
    {
        if (progress is null || progress.Count == 0 || string.IsNullOrWhiteSpace(checkpointId))
        {
            return null;
        }

        if (progress.TryGetValue(checkpointId, out var direct))
        {
            return direct;
        }

        return progress.TryGetValue($"{phase.PhaseId}/{checkpointId}", out var scoped) ? scoped : null;
    }
}
