using LocalDm.Core.Domain;

namespace LocalDm.Core.Import;

/// <summary>
/// 剧本分层规则：由剧本流程或导入向导显式声明，未声明时 Fail-Closed（全部默认为 Private，不猜任何分组）。
/// </summary>
public sealed record ScriptLayeringRule
{
    /// <summary>主组织者手册所在的目录名；允许为空（例如纯角色本或未声明分层）。</summary>
    public required string OrganizerGroupName { get; init; }

    /// <summary>显式归类为独立真相/复盘手册的目录名列表（0..N 个）。</summary>
    public IReadOnlyList<string> TruthGroups { get; init; } = [];

    /// <summary>组织者手册里可作为公共口播/玩家可见流程的页。</summary>
    public required IReadOnlyList<int> PublicOrganizerPages { get; init; }

    /// <summary>主持人私有页：流程说明、发放时机等，不上公共屏也不朗读。</summary>
    public required IReadOnlyList<int> HostOnlyOrganizerPages { get; init; }

    /// <summary>分界页：只作分层标识，不进入任何阶段。</summary>
    public required IReadOnlyList<int> MarkerPages { get; init; }

    /// <summary>真相页：只有揭秘后才允许公开。</summary>
    public required IReadOnlyList<int> TruthPages { get; init; }

    /// <summary>不纳入的页（版权封底等）。</summary>
    public required IReadOnlyList<int> IgnoredPages { get; init; }

    /// <summary>跨分组/多文件精确页级分层引用（优先于目录+页号旧规则）。</summary>
    public IReadOnlyList<ScriptPageRef> PublicPageRefs { get; init; } = [];
    public IReadOnlyList<ScriptPageRef> TruthPageRefs { get; init; } = [];
    public IReadOnlyList<ScriptPageRef> HostOnlyPageRefs { get; init; } = [];
    public IReadOnlyList<ScriptPageRef> IgnoredPageRefs { get; init; } = [];

    /// <summary>未声明分层时的安全兜底：不假设任何目录是组织者手册，所有页默认 Private。</summary>
    public static ScriptLayeringRule Empty { get; } = new()
    {
        OrganizerGroupName = string.Empty,
        TruthGroups = [],
        PublicOrganizerPages = [],
        HostOnlyOrganizerPages = [],
        MarkerPages = [],
        TruthPages = [],
        IgnoredPages = [],
    };

    /// <summary>
    /// 按流程声明里的分层生成规则；未声明时 Fail-Closed 返回 <see cref="Empty"/>。
    /// </summary>
    public static ScriptLayeringRule FromFlow(ScriptFlow? flow)
    {
        var layering = flow?.Layering;
        if (layering is null)
        {
            return Empty;
        }

        return new ScriptLayeringRule
        {
            OrganizerGroupName = layering.OrganizerGroup ?? string.Empty,
            TruthGroups = layering.TruthGroups,
            PublicOrganizerPages = layering.PublicPages,
            HostOnlyOrganizerPages = [],
            MarkerPages = [],
            TruthPages = layering.TruthPages,
            IgnoredPages = layering.IgnoredPages,
            PublicPageRefs = layering.PublicPageRefs,
            TruthPageRefs = layering.TruthPageRefs,
            HostOnlyPageRefs = layering.HostOnlyPageRefs,
            IgnoredPageRefs = layering.IgnoredPageRefs,
        };
    }

    public bool IsNonRoleGroup(string groupName) =>
        (!string.IsNullOrWhiteSpace(OrganizerGroupName) && string.Equals(groupName, OrganizerGroupName, StringComparison.Ordinal))
        || TruthGroups.Contains(groupName, StringComparer.Ordinal);

    /// <summary>判断某一页属于哪一层；未命中显式公共/真相规则时一律 Private（Fail-Closed）。</summary>
    public SegmentVisibility VisibilityFor(
        string groupName,
        int pageNumber,
        string? fileId = null,
        IReadOnlySet<(string Group, int Page)>? ambiguousGroupPages = null)
    {
        if (MatchesPageRef(TruthPageRefs, groupName, pageNumber, fileId, ambiguousGroupPages))
        {
            return SegmentVisibility.Truth;
        }

        if (MatchesPageRef(HostOnlyPageRefs, groupName, pageNumber, fileId, ambiguousGroupPages))
        {
            return SegmentVisibility.Private;
        }

        if (MatchesPageRef(PublicPageRefs, groupName, pageNumber, fileId, ambiguousGroupPages))
        {
            return SegmentVisibility.Public;
        }

        if (TruthGroups.Contains(groupName, StringComparer.Ordinal))
        {
            return SegmentVisibility.Truth;
        }

        if (string.IsNullOrWhiteSpace(OrganizerGroupName)
            || !string.Equals(groupName, OrganizerGroupName, StringComparison.Ordinal))
        {
            return SegmentVisibility.Private;
        }

        if (TruthPages.Contains(pageNumber))
        {
            return SegmentVisibility.Truth;
        }

        if (PublicOrganizerPages.Contains(pageNumber))
        {
            if (ambiguousGroupPages is not null && ambiguousGroupPages.Contains((groupName, pageNumber)))
            {
                return SegmentVisibility.Private;
            }

            return SegmentVisibility.Public;
        }

        return SegmentVisibility.Private;
    }

    /// <summary>这一页是否完全不进入剧本包。</summary>
    public bool IsIgnored(
        string groupName,
        int pageNumber,
        string? fileId = null,
        IReadOnlySet<(string Group, int Page)>? ambiguousGroupPages = null) =>
        MatchesPageRef(IgnoredPageRefs, groupName, pageNumber, fileId, ambiguousGroupPages)
        || (!string.IsNullOrWhiteSpace(OrganizerGroupName)
            && string.Equals(groupName, OrganizerGroupName, StringComparison.Ordinal)
            && (IgnoredPages.Contains(pageNumber) || MarkerPages.Contains(pageNumber)));

    private static bool MatchesPageRef(
        IReadOnlyList<ScriptPageRef> refs,
        string groupName,
        int pageNumber,
        string? fileId,
        IReadOnlySet<(string Group, int Page)>? ambiguousGroupPages)
    {
        foreach (var item in refs)
        {
            if (!string.Equals(item.GroupName, groupName, StringComparison.Ordinal) || item.PageNumber != pageNumber)
            {
                continue;
            }

            if (item.FileId is not null)
            {
                if (fileId is not null && string.Equals(item.FileId, fileId, StringComparison.Ordinal))
                {
                    return true;
                }

                continue;
            }

            // 缺 FileId 的旧引用在同组同页号存在多个文件时一律 Fail-Closed，不得授权给所有文件
            if (ambiguousGroupPages is not null && ambiguousGroupPages.Contains((groupName, pageNumber)))
            {
                continue;
            }

            return true;
        }

        return false;
    }
}
