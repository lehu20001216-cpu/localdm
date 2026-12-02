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
/// 暗表的三级渐进提示选择器。
///
/// 选择规则是确定性的，不看措辞、不看模型：
/// 1. 先挑本环节里「必过（<see cref="PhaseCheckpoint.RequiredToAdvance"/>）且没解决」的第一个节点；
///    没有这样的节点，就按声明顺序挑第一个没解决的节点。
/// 2. 按这个节点已经给到第几档（<see cref="CheckpointProgress.HintLevelGiven"/>）往后推一档：
///    0→轻、1→中、2→重。这一档没写就继续往后找第一个写了的档位，不编内容。
/// 3. 已经给到重档、或这个节点根本没有可用提示时返回 null —— 不重复，也不硬凑。
///
/// 玩家自己撞到（<see cref="CheckpointStatus.Solved"/>）的节点不再给提示。
/// </summary>
public static class PhaseHintSelector
{
    /// <summary>本环节下一档该给的提示；没有可给的返回 null。</summary>
    public static CheckpointHintSelection? SelectNextHint(
        ScriptPhase phase,
        IReadOnlyDictionary<string, CheckpointProgress>? progress)
    {
        ArgumentNullException.ThrowIfNull(phase);
        if (phase.Checkpoints is not { Count: > 0 })
        {
            return null;
        }

        var target = phase.Checkpoints
                .FirstOrDefault(checkpoint => checkpoint.RequiredToAdvance && !IsSolved(phase, checkpoint, progress))
            ?? phase.Checkpoints
                .FirstOrDefault(checkpoint => !IsSolved(phase, checkpoint, progress));

        if (target is null || string.IsNullOrWhiteSpace(target.CheckpointId))
        {
            return null;
        }

        var given = FindProgress(phase, target.CheckpointId, progress)?.HintLevelGiven ?? 0;
        // 已经给到重档就不再重复给：玩家没往前走，重复同一句话只会消耗提示。
        // 脏数据（负值、越界）一律当「一档都没给」，从头开始。
        if (given >= 3)
        {
            return null;
        }

        var nextLevel = given <= 0 ? 1 : given + 1;

        for (var level = nextLevel; level <= 3; level++)
        {
            var hint = HintAt(target, level);
            if (!string.IsNullOrWhiteSpace(hint))
            {
                var status = FindProgress(phase, target.CheckpointId, progress)?.Status ?? CheckpointStatus.Untouched;
                return new CheckpointHintSelection(phase.PhaseId, target.CheckpointId, level, hint, status);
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
