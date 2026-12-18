using System.Text.Json.Serialization;

namespace LocalDm.Core.Domain;

/// <summary>导入清单中每个文件的去向分类。</summary>
public enum ImportFileDisposition
{
    /// <summary>组织者手册或真相/复盘手册。</summary>
    Handbook = 0,

    /// <summary>角色本。</summary>
    Role = 1,

    /// <summary>线索卡。</summary>
    ClueCard = 2,

    /// <summary>音频（BGM / 音效 / 专属语音）。</summary>
    Audio = 3,

    /// <summary>封面候选（官方主海报/背景图，经预览票据确认后才可公开）。</summary>
    CoverCandidate = 4,

    /// <summary>角色海报（登记备用：可用于入座页与角色介绍，界面接入留到后续）。</summary>
    RolePoster = 5,

    /// <summary>主持参考（勘误 docx / txt 等，本轮只登记，不接进主持上下文）。</summary>
    HostReference = 6,

    /// <summary>BGM 顺序（歌单图 / 歌单链接等）。</summary>
    BgmOrder = 7,

    /// <summary>待定用途（未能归类的文件或压缩包容器，原样保留登记）。</summary>
    Pending = 8,

    /// <summary>被排除的系统杂项或隐藏文件（如 thumbs.db、.DS_Store、desktop.ini）。</summary>
    Excluded = 9,
}

/// <summary>剧本导入入库清单的单条文件登记记录。</summary>
public sealed record ImportInventoryEntry
{
    /// <summary>相对剧本根目录的路径（统一用 / 分隔；zip 成员形如 archive.zip!/inner/path）。</summary>
    public required string RelativePath { get; init; }

    /// <summary>文件内容的 SHA-256 哈希（小写 64 位十六进制）。</summary>
    public required string Sha256 { get; init; }

    /// <summary>文件去向分类。</summary>
    public required ImportFileDisposition Disposition { get; init; }

    /// <summary>用途说明、未采用原因或排除原因。</summary>
    public string Reason { get; init; } = string.Empty;

    /// <summary>若来自 zip 压缩包展开，记录外层压缩包的相对路径；普通文件为 null。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? ArchiveRelativePath { get; init; }

    /// <summary>因 SHA-256 哈希相同而被去重合并的重复来源路径列表（如 zip 内重复成员）。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<string>? DuplicateSources { get; init; }

    /// <summary>原样保存到数据根下的相对路径（内容寻址，不暴露本机绝对路径）。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? PreservedRelativePath { get; init; }
}

/// <summary>
/// 剧本导入「入库登记」清单：剧本文件夹里的每个文件与 zip 去重后成员各占一行，
/// 严格满足 <c>Entries.Count == FolderFileCount + UniqueZipMemberCount</c>。
/// </summary>
public sealed record ImportInventory
{
    public const int CurrentSchemaVersion = 1;

    public int SchemaVersion { get; init; } = CurrentSchemaVersion;

    /// <summary>剧本文件夹内的物理文件总数（含被排除的系统杂项和 zip 文件本身）。</summary>
    public int FolderFileCount { get; init; }

    /// <summary>zip 展开后按 SHA-256 去重保留的新增成员数。</summary>
    public int UniqueZipMemberCount { get; init; }

    /// <summary>所有登记条目，每个文件恰好出现一次。</summary>
    public required IReadOnlyList<ImportInventoryEntry> Entries { get; init; }
}

/// <summary>去向分类的中文显示名称与分组排序。</summary>
public static class ImportInventoryLabels
{
    public static string LabelFor(ImportFileDisposition disposition) => disposition switch
    {
        ImportFileDisposition.Handbook => "手册",
        ImportFileDisposition.Role => "角色本",
        ImportFileDisposition.ClueCard => "线索卡",
        ImportFileDisposition.Audio => "音频",
        ImportFileDisposition.CoverCandidate => "封面候选",
        ImportFileDisposition.RolePoster => "角色海报",
        ImportFileDisposition.HostReference => "主持参考",
        ImportFileDisposition.BgmOrder => "BGM 顺序",
        ImportFileDisposition.Pending => "待定用途",
        ImportFileDisposition.Excluded => "被排除",
        _ => "待定用途",
    };
}
