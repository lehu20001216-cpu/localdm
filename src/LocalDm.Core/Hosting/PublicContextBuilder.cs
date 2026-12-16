using LocalDm.Core.Domain;

namespace LocalDm.Core.Hosting;

/// <summary>
/// 主持上下文构造：只使用当前阶段允许公开的原文。
/// 不把完整剧本、私有角色本或真相交给普通文本模型。
/// </summary>
public sealed class PublicContextBuilder
{
    private const int MaxExcerptCharacters = 600;

    /// <summary>
    /// 构造模型可见的公开上下文：只取当前阶段允许公开的段落。
    /// 私有与真相段即使被误传也不会进入上下文。
    /// </summary>
    public string Build(ScriptPackage package, Session session, IReadOnlyList<string> allowedSegmentIds)
    {
        if (session.CurrentPhaseId is null)
        {
            return string.Empty;
        }

        var index = ScriptPackageIndex.For(package);
        if (!index.PublicSegmentsByPhase.TryGetValue(session.CurrentPhaseId, out var phasePublicSegments)
            || phasePublicSegments.Count == 0)
        {
            return string.Empty;
        }

        string text;
        if (allowedSegmentIds.Count == 0)
        {
            text = string.Join('\n', phasePublicSegments.Select(s => s.OriginalText));
        }
        else
        {
            var allowed = new HashSet<string>(allowedSegmentIds, StringComparer.Ordinal);
            var lines = new List<string>(Math.Min(allowed.Count, phasePublicSegments.Count));
            foreach (var segment in phasePublicSegments)
            {
                if (allowed.Contains(segment.SegmentId))
                {
                    lines.Add(segment.OriginalText);
                }
            }

            if (lines.Count == 0)
            {
                return string.Empty;
            }

            text = string.Join('\n', lines);
        }

        return text.Length > MaxExcerptCharacters ? text[..MaxExcerptCharacters] : text;
    }
}
