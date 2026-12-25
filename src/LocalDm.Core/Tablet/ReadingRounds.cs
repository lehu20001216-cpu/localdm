using LocalDm.Core.Domain;

namespace LocalDm.Core.Tablet;

/// <summary>按流程环节标题统计到当前环节为止经历了第几次读本。</summary>
public static class ReadingRounds
{
    public static int At(IReadOnlyList<ScriptPhase> phases, string? phaseId)
    {
        if (string.IsNullOrEmpty(phaseId))
        {
            return 0;
        }

        var rounds = 0;
        foreach (var phase in phases)
        {
            if (IsReadingPhase(phase.Title))
            {
                rounds++;
            }

            if (string.Equals(phase.PhaseId, phaseId, StringComparison.Ordinal))
            {
                return rounds;
            }
        }

        return 0;
    }

    private static bool IsReadingPhase(string? title) =>
        !string.IsNullOrEmpty(title) &&
        (title.Contains('阅') ||
         title.Contains("读本", StringComparison.Ordinal) ||
         title.Contains("读剧本", StringComparison.Ordinal));
}
