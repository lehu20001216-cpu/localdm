using LocalDm.Core.Domain;

namespace LocalDm.Core.Tablet;

/// <summary>按流程环节标题统计到当前环节为止（含当前）经历了第几轮读本。</summary>
public static class ReadingRounds
{
    /// <summary>判断环节标题是否表示一次读本环节（阅本 / 读本 / 阅读）。</summary>
    public static bool IsReadingPhaseTitle(string? title) =>
        !string.IsNullOrWhiteSpace(title)
        && (title.Contains("阅本", StringComparison.Ordinal)
            || title.Contains("读本", StringComparison.Ordinal)
            || title.Contains("阅读", StringComparison.Ordinal));

    /// <summary>返回到 <paramref name="phaseId"/> 为止（含当前环节）累计经过的读本轮次；找不到或为空时返回 0。</summary>
    public static int At(IReadOnlyList<ScriptPhase>? phases, string? phaseId)
    {
        if (phases is null || phases.Count == 0 || string.IsNullOrWhiteSpace(phaseId))
        {
            return 0;
        }

        var count = 0;
        foreach (var phase in phases)
        {
            if (IsReadingPhaseTitle(phase.Title))
            {
                count++;
            }

            if (string.Equals(phase.PhaseId, phaseId, StringComparison.Ordinal))
            {
                return count;
            }
        }

        return 0;
    }
}
