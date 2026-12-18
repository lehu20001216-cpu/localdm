namespace LocalDm.Infrastructure.Import;

/// <summary>一个导入分组的类别。扫描先猜，导入的人可以在界面上改。</summary>
public enum ScriptGroupKind
{
    /// <summary>组织者手册：含公共流程与主持人专用页。</summary>
    Organizer = 0,

    /// <summary>角色本：每位玩家一本，任何角色都不上公共屏。</summary>
    Role = 1,

    /// <summary>线索卡：正面与卡背都算页。</summary>
    Material = 2,

    /// <summary>导入的人明确不要进包的分组。</summary>
    Ignore = 3,

    /// <summary>独立的真相/复盘手册：整组默认归为真相层，未揭秘前严格隔离。</summary>
    Truth = 4,

    /// <summary>名字和路径里都没认出类别：要导入的人选一个，选之前不能继续。</summary>
    Unconfirmed = 5,

    /// <summary>开本资料：海报、角色海报、歌单、勘误等辅助资料，不走 OCR，按用途入库登记。</summary>
    OpeningMaterial = 6,
}

/// <summary>
/// 一个材料分组：文件夹（或单个 PDF）里的文件按页序排好。
/// 分组名会进段 ID 与材料编号，必须稳定，所以同名时改用相对路径。
/// </summary>
public sealed record ScriptGroup
{
    /// <summary>分组名：叶子文件夹名；同名时用相对路径（<c>/</c> 连接）。</summary>
    public required string Name { get; init; }

    /// <summary>相对剧本根目录的路径，界面显示用。</summary>
    public required string RelativePath { get; init; }

    /// <summary>已按页序排好的文件绝对路径。</summary>
    public required IReadOnlyList<string> Files { get; init; }

    /// <summary>
    /// 页数：PDF 按文件内页数算，图片一张一页。
    /// 这是 ② 页显示的数字，也是识别进度的分母，不能按文件个数算。
    /// 受密码保护的 PDF 不会在此处抛异常，页数记为 0 并由 <see cref="IsPasswordProtected"/> 标记。
    /// </summary>
    public int PageCount => EnsurePdfStats().PageCount;

    /// <summary>分组中是否包含受密码保护的 PDF 文件。</summary>
    public bool IsPasswordProtected => EnsurePdfStats().IsPasswordProtected;

    private (int PageCount, bool IsPasswordProtected)? _pdfStats;

    private (int PageCount, bool IsPasswordProtected) EnsurePdfStats()
    {
        if (_pdfStats is { } cached)
        {
            return cached;
        }

        var totalPages = 0;
        var passwordProtected = false;
        foreach (var path in Files)
        {
            if (ScriptFileTypes.IsPdf(path))
            {
                var inspection = ScriptImportService.InspectPdf(path);
                if (inspection.IsEncrypted)
                {
                    passwordProtected = true;
                }
                else
                {
                    totalPages += inspection.PageCount;
                }
            }
            else
            {
                totalPages += 1;
            }
        }

        _pdfStats = (totalPages, passwordProtected);
        return _pdfStats.Value;
    }

    /// <summary>类别：扫描时猜的，导入的人可改。</summary>
    public ScriptGroupKind Kind { get; init; } = ScriptGroupKind.Unconfirmed;

    /// <summary>猜测依据，例如「名称含“线索”」。只说名字与路径，不含任何正文。</summary>
    public string GuessReason { get; init; } = string.Empty;

    /// <summary>文件类型摘要，例如 <c>jpg</c> 或 <c>pdf</c>。</summary>
    public string FileTypeLabel
    {
        get
        {
            var kinds = Files
                .Select(path => Path.GetExtension(path).TrimStart('.').ToLowerInvariant())
                .Distinct(StringComparer.Ordinal)
                .OrderBy(kind => kind, StringComparer.Ordinal)
                .ToArray();
            return kinds.Length == 0 ? "—" : string.Join("/", kinds);
        }
    }
}

/// <summary>
/// 扫描结果：分组列表 + 需要导入的人处理的问题。
///
/// <see cref="Issues"/> 里只放问题类别与分组名，不放任何识别文字：
/// 导入的人可能就是这局的玩家。
/// </summary>
public sealed record ScriptScanResult
{
    public required IReadOnlyList<ScriptGroup> Groups { get; init; }

    public IReadOnlyList<string> Issues { get; init; } = [];

    /// <summary>允许 0..N 个组织者分组，不再强制单组阻塞。</summary>
    public bool NeedsOrganizerChoice => false;

    /// <summary>允许多个组织者/真相分组共存，不再报错。</summary>
    public bool HasMultipleOrganizerCandidates => false;

    /// <summary>主组织者手册分组名（若有多个取首个）；没有时为 null。</summary>
    public string? OrganizerGroupName =>
        Groups.FirstOrDefault(group => group.Kind == ScriptGroupKind.Organizer)?.Name;

    public IReadOnlyList<string> OrganizerGroupNames =>
        Groups.Where(group => group.Kind == ScriptGroupKind.Organizer).Select(group => group.Name).ToArray();

    public IReadOnlyList<string> TruthGroupNames =>
        Groups.Where(group => group.Kind == ScriptGroupKind.Truth).Select(group => group.Name).ToArray();

    /// <summary>导入的分组里没有这个目录名时用：挡住开局并点名。</summary>
    public const string OrganizerGroupMissing = "ORGANIZER_GROUP_MISSING";
}
