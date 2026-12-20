using System.Text.Json;
using LocalDm.Core.Tablet;

namespace LocalDm.Infrastructure.Import;

/// <summary>
/// 一组整版：列表面（玩家先看到的那面）一页，卡面（翻过来才看到的内容）一页，同一槽位是同一张卡。
/// 来源可以是 PDF 的两页，也可以是一对图片文件（<see cref="FaceFileHash"/> 指向卡面那张图）。
/// 按「列表面所在文件的内容 hash」存，换包编号也找得回来；区域是原图像素坐标（PDF 按 192dpi 渲染后）。
/// 一张卡一个文件的一对，也可以存成 1×1 的整版，用来记它是不是专属卡、归谁。
/// </summary>
public sealed record CardSheet
{
    /// <summary>列表面所在页（图片为 1）。</summary>
    public required int BackPage { get; init; }

    /// <summary>卡面所在页（图片为 1）。</summary>
    public required int FacePage { get; init; }

    public required int Rows { get; init; }

    public required int Columns { get; init; }

    public required PixelRegion BackRegion { get; init; }

    public required PixelRegion FaceRegion { get; init; }

    /// <summary>列表面上有卡的槽位；为空表示整张网格每一格都是卡。</summary>
    public IReadOnlyList<GridSlot> Slots { get; init; } = [];

    /// <summary>卡面在另一张图片里时，那张图的内容 hash；PDF 两页在同一文件里时为 null。</summary>
    public string? FaceFileHash { get; init; }

    /// <summary>卡面那一版左右反着排（双面印刷拍背面）：列表面第 c 列对应卡面第 列数-1-c 列。卡内像素不翻。</summary>
    public bool FaceMirrored { get; init; }

    /// <summary>这一版的卡按角色领取：主持人授权后只有对应角色的平板能看。</summary>
    public bool RequiresGrant { get; init; }

    /// <summary>领取者：槽位键（<see cref="SlotKey"/>）→ 角色（角色本分组名）。没写的槽位由主持人开局时选。</summary>
    public IReadOnlyDictionary<string, string> Recipients { get; init; } = new Dictionary<string, string>();

    /// <summary>人工标记这一版不进平板（例如纯物理计数标记）。</summary>
    public bool ExcludeFromTablet { get; init; }

    public const string LayoutsFileName = "card-layouts.json";

    public static string SlotKey(GridSlot slot) => $"r{slot.Row}c{slot.Column}";

    public GridSlot FaceSlot(GridSlot slot) => FaceMirrored ? slot with { Column = Columns - 1 - slot.Column } : slot;

    public GridLayout Layout(PixelRegion region, GridSlot slot) => new()
    {
        Rows = Rows,
        Columns = Columns,
        Region = region,
        ValidSlots = [slot],
    };

    public IReadOnlyList<GridSlot> EffectiveSlots() =>
        new GridLayout { Rows = Rows, Columns = Columns, Region = BackRegion, ValidSlots = Slots }.EffectiveSlots();

    /// <summary>
    /// 读资产目录下的版式：{ "列表面文件 hash": [整版, ...] }。
    /// 先读老的手写 card-sheets.json，再读向导写的 card-layouts.json，同一个 hash 以向导写的为准。没有文件返回空表。
    /// </summary>
    public static IReadOnlyDictionary<string, IReadOnlyList<CardSheet>> LoadAll(string assetsDirectory)
    {
        var all = new Dictionary<string, IReadOnlyList<CardSheet>>(StringComparer.OrdinalIgnoreCase);
        foreach (var name in new[] { "card-sheets.json", LayoutsFileName })
        {
            foreach (var (hash, sheets) in Read(Path.Combine(assetsDirectory, name)))
            {
                all[hash] = sheets;
            }
        }

        return all;
    }

    /// <summary>向导确认后写入：先删掉 <paramref name="removeHashes"/> 的旧条目（翻转正反面会换键），再写新条目。</summary>
    public static void Save(
        string assetsDirectory,
        IEnumerable<string> removeHashes,
        IReadOnlyDictionary<string, IReadOnlyList<CardSheet>> entries)
    {
        var path = Path.Combine(assetsDirectory, LayoutsFileName);
        var saved = Read(path);
        foreach (var hash in removeHashes)
        {
            saved.Remove(hash);
        }

        foreach (var (hash, sheets) in entries)
        {
            saved[hash] = sheets;
        }

        Directory.CreateDirectory(assetsDirectory);
        AtomicFile.WriteAllText(path, JsonSerializer.Serialize(saved, new JsonSerializerOptions { WriteIndented = true }));
    }

    /// <summary>读一份版式文件（格式同 card-layouts.json）；文件不存在返回空表。</summary>
    public static Dictionary<string, IReadOnlyList<CardSheet>> Read(string path)
    {
        if (!File.Exists(path))
        {
            return new Dictionary<string, IReadOnlyList<CardSheet>>(StringComparer.OrdinalIgnoreCase);
        }

        var sheets = JsonSerializer.Deserialize<Dictionary<string, CardSheet[]>>(File.ReadAllText(path))
            ?? throw new InvalidDataException($"{Path.GetFileName(path)} 是空的。");
        return sheets.ToDictionary(
            pair => pair.Key,
            pair => (IReadOnlyList<CardSheet>)pair.Value,
            StringComparer.OrdinalIgnoreCase);
    }
}
