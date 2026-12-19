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

    /// <summary>角色海报（对应角色的公开立绘，不放出角色本页）。</summary>
    RolePoster = 5,

    /// <summary>勘误（docx / txt，解析后进入主持上下文、平板手册末尾与 PC 详情页）。</summary>
    Errata = 6,

    /// <summary>BGM 歌单（歌单截图，经本机 OCR 识别并按序号匹配音频）。</summary>
    BgmTracklist = 7,

    /// <summary>BGM 用法（用法备忘录截图，经本机 OCR 识别并作为流程排曲依据）。</summary>
    BgmUsage = 8,

    /// <summary>参考链接（歌单链接 txt 等，仅登记不联网抓取）。</summary>
    ReferenceLink = 9,

    /// <summary>待定用途（未能归类的文件或压缩包容器，原样保留登记）。</summary>
    Pending = 10,

    /// <summary>被排除的系统杂项或隐藏文件（如 thumbs.db、.DS_Store、desktop.ini）。</summary>
    Excluded = 11,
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

    /// <summary>角色海报对应的角色 ID（未指定或非角色海报为 null）。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? AssignedRoleId { get; init; }

    /// <summary>标记歌单/音频等文件在最终流程中是否未被任何环节用到（PC 详情页置于顶部提示）。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool IsUnused { get; init; }

    /// <summary>导入时判定为主海报（官方宣传图）的封面候选；书架自动用它当封面。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool IsMainPoster { get; init; }
}

/// <summary>从勘误 docx / txt 解析出的纯文本组织者材料。</summary>
public sealed record ErrataDocument
{
    /// <summary>来源文件相对路径。</summary>
    public required string SourceRelativePath { get; init; }

    /// <summary>显示标题（通常为不含扩展名的文件名）。</summary>
    public required string Title { get; init; }

    /// <summary>解析后的纯文本全文。</summary>
    public required string PlainText { get; init; }
}

/// <summary>本机 OCR 识别的 BGM 歌单或用法截图产物（原图与识别文字一同存进包，支持人工改正）。</summary>
public sealed record BgmOcrArtifact
{
    /// <summary>来源截图相对路径。</summary>
    public required string SourceRelativePath { get; init; }

    /// <summary>原图 SHA-256。</summary>
    public required string Sha256 { get; init; }

    /// <summary>原图保存在数据根下的相对路径。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? PreservedRelativePath { get; init; }

    /// <summary>本机 OCR 原始识别文字。</summary>
    public string RawOcrText { get; init; } = string.Empty;

    /// <summary>用户在导入向导中手动改正后的文字；未改时为 null。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? EditedText { get; init; }

    /// <summary>实际产生结果的本机 OCR 引擎标识（如 windows-media-ocr、rapidocr）。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? OcrEngine { get; init; }

    /// <summary>本机 OCR 失败或无结果时的原因说明；成功时为 null。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? OcrError { get; init; }

    /// <summary>生效文字（优先采用人工改正后的文字）。</summary>
    [JsonIgnore]
    public string EffectiveText => !string.IsNullOrWhiteSpace(EditedText) ? EditedText! : RawOcrText;
}

/// <summary>官方歌单中的单首曲目及其与包内音频文件的匹配结果。</summary>
public sealed record BgmTrackEntry
{
    /// <summary>歌单序号（1 起，严格按官方歌单顺序，绝不按文件名排序）。</summary>
    public required int Index { get; init; }

    /// <summary>曲名。</summary>
    public required string Title { get; init; }

    /// <summary>歌手/作曲（可能为空）。</summary>
    public string Artist { get; init; } = string.Empty;

    /// <summary>匹配到的音频相对路径（匹配失败为 null）。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? MatchedAudioRelativePath { get; init; }

    /// <summary>匹配到的音频文件 SHA-256。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? MatchedAudioSha256 { get; init; }

    /// <summary>是否由用户在导入向导中手动指定。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool IsManualMatch { get; init; }

    /// <summary>该曲目被哪些环节使用（PhaseId 列表）。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<string>? UsedInPhaseIds { get; init; }

    /// <summary>歌单里有但未被任何环节使用。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool IsUnused { get; init; }
}

/// <summary>包内 BGM 歌单与用法的完整结构化产物。</summary>
public sealed record BgmManifest
{
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public BgmOcrArtifact? TracklistOcr { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public BgmOcrArtifact? UsageOcr { get; init; }

    /// <summary>「省事版本」原文：仅原样存进包，本轮不做切换开关。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? SimpleVersionRawText { get; init; }

    /// <summary>按官方歌单顺序排列的曲目表。</summary>
    public IReadOnlyList<BgmTrackEntry> Tracks { get; init; } = [];
}

/// <summary>
/// 剧本导入「入库登记」清单：剧本文件夹里的每个文件与 zip 去重后成员各占一行，
/// 严格满足 <c>Entries.Count == FolderFileCount + UniqueZipMemberCount</c>。
/// </summary>
public sealed record ImportInventory
{
    public const int CurrentSchemaVersion = 2;

    public int SchemaVersion { get; init; } = CurrentSchemaVersion;

    /// <summary>剧本文件夹内的物理文件总数（含被排除的系统杂项和 zip 文件本身）。</summary>
    public int FolderFileCount { get; init; }

    /// <summary>zip 展开后按 SHA-256 去重保留的新增成员数。</summary>
    public int UniqueZipMemberCount { get; init; }

    /// <summary>所有登记条目，每个文件恰好出现一次。</summary>
    public required IReadOnlyList<ImportInventoryEntry> Entries { get; init; }

    /// <summary>解析后的官方勘误纯文本列表（可选）。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<ErrataDocument>? ErrataDocuments { get; init; }

    /// <summary>本机 OCR 识别并解析出的 BGM 歌单与用法（可选）。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public BgmManifest? Bgm { get; init; }

    /// <summary>海报相对路径到角色 ID 的人工/自动对应表（可选）。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyDictionary<string, string>? RolePosterAssignments { get; init; }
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
        ImportFileDisposition.Errata => "勘误",
        ImportFileDisposition.BgmTracklist => "BGM 歌单",
        ImportFileDisposition.BgmUsage => "BGM 用法",
        ImportFileDisposition.ReferenceLink => "参考链接",
        ImportFileDisposition.Pending => "待定用途",
        ImportFileDisposition.Excluded => "被排除",
        _ => "待定用途",
    };
}
