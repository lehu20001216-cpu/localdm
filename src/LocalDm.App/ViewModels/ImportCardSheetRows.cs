using System.Collections.ObjectModel;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;

namespace LocalDm.App.ViewModels;

/// <summary>
/// ⑤ 页「平板线索卡」的一组：自动检测的版式给人确认或微调（行列数、空格、镜像、哪面先看），
/// 也在这里设「按角色领取」和每张的领取者。确认后按源文件 hash 写进版式文件，换包编号也找得回来。
///
/// 防剧透：默认不显示任何卡图；只有勾了「按角色领取」才显示列表面（标签那面）的小图，好挑领取者。
/// </summary>
public sealed class ImportCardGroupRow : ObservableObject
{
    private bool _requiresGrant;
    private bool _flipped;

    public ImportCardGroupRow(string name, IReadOnlyList<SheetProposal> proposals, IReadOnlyList<string> roles)
    {
        Name = name;
        RoleOptions = ["（开局时选）", .. roles];
        Sheets = [.. proposals.Select(p => new ImportCardSheetRow(p, this))];
        _requiresGrant = proposals.Any(p => p.Saved?.RequiresGrant == true);
    }

    public string Name { get; }

    public IReadOnlyList<string> RoleOptions { get; }

    public ObservableCollection<ImportCardSheetRow> Sheets { get; }

    public int CardCount => Sheets.Sum(s => s.CardCount);

    public string Summary => $"{Sheets.Count} 版，{CardCount} 张";

    /// <summary>整组按角色领取：生成专属卡，主持人开局时按角色授权。</summary>
    public bool RequiresGrant
    {
        get => _requiresGrant;
        set
        {
            if (SetProperty(ref _requiresGrant, value))
            {
                foreach (var sheet in Sheets)
                {
                    sheet.Refresh();
                }
            }
        }
    }

    /// <summary>整组翻转：哪面先给玩家看、哪面是翻过来的内容。按组翻，不逐张翻。</summary>
    public bool Flipped
    {
        get => _flipped;
        set
        {
            if (SetProperty(ref _flipped, value))
            {
                foreach (var sheet in Sheets)
                {
                    sheet.ForgetImage();
                    sheet.Relayout();
                }
            }
        }
    }

    internal void CountChanged()
    {
        OnPropertyChanged(nameof(CardCount));
        OnPropertyChanged(nameof(Summary));
    }
}

/// <summary>一版（一对正反图或 PDF 的两页）：行列数、空格、镜像可改。</summary>
public sealed class ImportCardSheetRow : ObservableObject
{
    private readonly ImportCardGroupRow _group;
    private RasterImage? _listedImage;
    private int _rows;
    private int _columns;
    private bool _mirrored;

    public ImportCardSheetRow(SheetProposal proposal, ImportCardGroupRow group)
    {
        Proposal = proposal;
        _group = group;
        var saved = proposal.Saved;
        _rows = saved?.Rows ?? proposal.Detected.Rows;
        _columns = saved?.Columns ?? proposal.Detected.Columns;
        _mirrored = saved?.FaceMirrored ?? proposal.Detected.FaceMirrored;
        var occupied = (saved?.EffectiveSlots() ?? proposal.Detected.Slots).ToHashSet();
        Cells = [.. Grid(_rows, _columns).Select(slot => new ImportCardCell(slot, occupied.Contains(slot), saved?.Recipients.GetValueOrDefault(CardSheet.SlotKey(slot)), this))];
    }

    public SheetProposal Proposal { get; }

    public string Name => Proposal.Name;

    public ImportCardGroupRow Group => _group;

    public ObservableCollection<ImportCardCell> Cells { get; }

    public int CardCount => Cells.Count(c => c.HasCard);

    public string Summary => Proposal.Face is null ? $"{CardCount} 张，单面" : $"{CardCount} 张";

    public bool HasFace => Proposal.Face is not null;

    public int Rows
    {
        get => _rows;
        set
        {
            if (value is >= 1 and <= 8 && SetProperty(ref _rows, value))
            {
                Relayout();
            }
        }
    }

    public int Columns
    {
        get => _columns;
        set
        {
            if (value is >= 1 and <= 8 && SetProperty(ref _columns, value))
            {
                Relayout();
            }
        }
    }

    /// <summary>卡面那一版左右反着排：列表面第 1 列对应卡面最后一列。</summary>
    public bool Mirrored
    {
        get => _mirrored;
        set => SetProperty(ref _mirrored, value);
    }

    /// <summary>改了行列数或翻转后，按新网格重新判哪些格子有卡（领取者清空，格子已经变了）。</summary>
    internal void Relayout()
    {
        var image = ListedImage();
        var occupied = CardSheetDetector.Occupied(image, _rows, _columns).ToHashSet();
        Cells.Clear();
        foreach (var slot in Grid(_rows, _columns))
        {
            Cells.Add(new ImportCardCell(slot, occupied.Contains(slot), null, this));
        }

        Refresh();
    }

    internal void Refresh()
    {
        foreach (var cell in Cells)
        {
            cell.Refresh();
        }

        CellChanged();
    }

    internal void CellChanged()
    {
        OnPropertyChanged(nameof(CardCount));
        OnPropertyChanged(nameof(Summary));
        _group.CountChanged();
    }

    /// <summary>要写进版式文件的条目；1×1、单卡且不按角色领取的不写（照旧一张一个文件）。</summary>
    public (string Key, CardSheet Sheet)? ToSheet()
    {
        if (CardCount == 0 || (CardCount == 1 && _rows * _columns == 1 && !_group.RequiresGrant))
        {
            return null;
        }

        var slots = Cells.Where(c => c.HasCard).Select(c => c.Slot).ToArray();
        var recipients = _group.RequiresGrant
            ? Cells.Where(c => c.HasCard && c.Recipient is not null).ToDictionary(c => CardSheet.SlotKey(c.Slot), c => c.Recipient!)
            : new Dictionary<string, string>();
        return Proposal.ToSheet(_group.Flipped, _rows, _columns, slots, _mirrored, _group.RequiresGrant, recipients);
    }

    internal RasterImage ListedImage() =>
        _listedImage ??= (_group.Flipped && Proposal.Face is not null ? Proposal.Face : Proposal.Listed).Load();

    internal void ForgetImage() => _listedImage = null;

    private static IEnumerable<GridSlot> Grid(int rows, int columns) =>
        Enumerable.Range(0, rows).SelectMany(r => Enumerable.Range(0, columns).Select(c => new GridSlot(r, c)));
}

/// <summary>网格里的一格：有没有卡、归谁；按角色领取时才显示列表面小图。</summary>
public sealed class ImportCardCell : ObservableObject
{
    private readonly ImportCardSheetRow _sheet;
    private bool _hasCard;
    private string? _recipient;
    private ImageSource? _thumbnail;

    public ImportCardCell(GridSlot slot, bool hasCard, string? recipient, ImportCardSheetRow sheet)
    {
        Slot = slot;
        _hasCard = hasCard;
        _recipient = recipient;
        _sheet = sheet;
    }

    public GridSlot Slot { get; }

    public string Label => $"{Slot.Row + 1}-{Slot.Column + 1}";

    public bool HasCard
    {
        get => _hasCard;
        set
        {
            if (SetProperty(ref _hasCard, value))
            {
                _sheet.CellChanged();
                OnPropertyChanged(nameof(ShowRecipient));
            }
        }
    }

    public bool ShowRecipient => _hasCard && _sheet.Group.RequiresGrant;

    public IReadOnlyList<string> RoleOptions => _sheet.Group.RoleOptions;

    /// <summary>下拉的选中项：第一项「（开局时选）」表示留空。</summary>
    public string SelectedRole
    {
        get => _recipient ?? RoleOptions[0];
        set
        {
            var role = value == RoleOptions[0] ? null : value;
            if (SetProperty(ref _recipient, role, nameof(Recipient)))
            {
                OnPropertyChanged();
            }
        }
    }

    public string? Recipient => _recipient;

    public ImageSource? Thumbnail => ShowRecipient ? _thumbnail ??= MakeThumbnail() : null;

    internal void Refresh()
    {
        _thumbnail = null;
        OnPropertyChanged(nameof(ShowRecipient));
        OnPropertyChanged(nameof(Thumbnail));
    }

    private ImageSource? MakeThumbnail()
    {
        var proposal = _sheet.Proposal;
        var flipped = _sheet.Group.Flipped && proposal.Face is not null;
        var region = flipped ? proposal.Detected.FaceRegion : proposal.Detected.BackRegion;
        var layout = new GridLayout { Rows = _sheet.Rows, Columns = _sheet.Columns, Region = region, ValidSlots = [Slot] };
        try
        {
            var cut = GridCardCropper.Crop(_sheet.ListedImage(), layout)[0].Image;
            var step = Math.Max(1, cut.Width / 120);
            var small = new RasterImage(Math.Max(1, cut.Width / step), Math.Max(1, cut.Height / step));
            for (var y = 0; y < small.Height; y++)
            {
                for (var x = 0; x < small.Width; x++)
                {
                    small.Set(x, y, cut.Get(x * step, y * step));
                }
            }

            var bitmap = BitmapSource.Create(small.Width, small.Height, 96, 96, PixelFormats.Rgb24, null, small.Pixels, small.Width * 3);
            bitmap.Freeze();
            return bitmap;
        }
        catch (LocalDm.Core.Domain.DomainRuleException)
        {
            return null;
        }
    }
}
