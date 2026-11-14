using System.Text.Json;
using LocalDm.Core.Tablet;

namespace LocalDm.Infrastructure.Import;

/// <summary>
/// 线索 PDF 里的一组整版页：一页拍卡背、一页拍卡面，同一槽位是同一张卡。
/// 区域是人量好的（PDF 按 192dpi 渲染后的像素坐标）；卡面与卡背按同一槽位配对，不做镜像。
/// </summary>
public sealed record PdfCardSheet
{
    public required int BackPage { get; init; }

    public required int FacePage { get; init; }

    public required int Rows { get; init; }

    public required int Columns { get; init; }

    public required PixelRegion BackRegion { get; init; }

    public required PixelRegion FaceRegion { get; init; }

    /// <summary>有卡的槽位；为空表示整张网格每一格都是卡。</summary>
    public IReadOnlyList<GridSlot> Slots { get; init; } = [];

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
    /// 读资产目录下的 card-sheets.json：{ "PDF 内容 hash": [整版页, ...] }。没有文件返回空表。
    /// shortcut: 版式靠手写这个文件确认，导入向导里还没有逐组确认版式的界面；有了界面再改成向导写入。
    /// </summary>
    public static IReadOnlyDictionary<string, IReadOnlyList<PdfCardSheet>> LoadAll(string assetsDirectory)
    {
        var path = Path.Combine(assetsDirectory, "card-sheets.json");
        if (!File.Exists(path))
        {
            return new Dictionary<string, IReadOnlyList<PdfCardSheet>>();
        }

        var sheets = JsonSerializer.Deserialize<Dictionary<string, PdfCardSheet[]>>(File.ReadAllText(path))
            ?? throw new InvalidDataException("card-sheets.json 是空的。");
        return sheets.ToDictionary(
            pair => pair.Key,
            pair => (IReadOnlyList<PdfCardSheet>)pair.Value,
            StringComparer.OrdinalIgnoreCase);
    }
}
