using LocalDm.Core.Tablet;

namespace LocalDm.Infrastructure.Import;

/// <summary>自动检测出的整版版式：给导入向导当默认值，人确认或微调后才写进版式文件。</summary>
public sealed record DetectedSheet(
    int Rows,
    int Columns,
    PixelRegion BackRegion,
    PixelRegion FaceRegion,
    IReadOnlyList<GridSlot> Slots,
    bool FaceMirrored)
{
    public int CardCount => Slots.Count;
}

/// <summary>
/// 整版网格检测：不认任何剧本的尺寸，只假设「卡排成等大的网格、卡与卡之间有底色空隙」。
///
/// 做法：缩到 600 像素以内，用四边的中位色当底色，和底色差得多的像素算「有东西」；
/// 有东西的外接框是有效区域；行列数取「每条内部分界线附近都有一道空隙」里格子最多的那个，
/// 正反两面要同时成立（卡面里的行距空白在卡背上对不上，不会被当成分界）；
/// 每格中间 70% 有东西才算有卡；卡面占格图案左右翻过来才和列表面一致时标镜像。
/// shortcut: 卡与卡紧贴、没有底色空隙的版式认不出来，会退成 1×1，要人在向导里改行列数。
/// </summary>
public static class CardSheetDetector
{
    private const int MaxSide = 600;
    private const int ForegroundDelta = 32;
    private const double GapFraction = 0.015;

    public static DetectedSheet Detect(RasterImage listed, RasterImage? face)
    {
        ArgumentNullException.ThrowIfNull(listed);
        var back = new Mask(listed);
        var front = face is null ? null : new Mask(face);

        var (rows, columns) = (1, 1);
        for (var r = 1; r <= 6; r++)
        {
            for (var c = 1; c <= 6; c++)
            {
                if (r * c > rows * columns && back.Fits(r, c) && (front?.Fits(r, c) ?? true))
                {
                    (rows, columns) = (r, c);
                }
            }
        }

        // 认不出网格时整张图就是一张卡（一卡一文件、或待人改行列数）。
        var slots = rows * columns == 1 ? [new GridSlot(0, 0)] : back.Occupied(rows, columns);
        var faceSlots = front?.Occupied(rows, columns) ?? slots;
        var mirrored = !SameSlots(slots, faceSlots)
            && SameSlots(slots.Select(s => s with { Column = columns - 1 - s.Column }).ToArray(), faceSlots);
        return new DetectedSheet(rows, columns, back.Region, front?.Region ?? back.Region, slots, mirrored);
    }

    /// <summary>人在向导里改了行列数：按新网格重新判哪些格子有卡。</summary>
    public static IReadOnlyList<GridSlot> Occupied(RasterImage image, int rows, int columns) =>
        new Mask(image).Occupied(rows, columns);

    private static bool SameSlots(IReadOnlyList<GridSlot> a, IReadOnlyList<GridSlot> b) =>
        a.Count == b.Count && a.ToHashSet().SetEquals(b);

    /// <summary>缩小后的「有东西」掩码，以及它在原图上的有效区域。</summary>
    private sealed class Mask
    {
        private readonly bool[] _fg;
        private readonly int _w;
        private readonly int _x0, _y0, _x1, _y1;

        public Mask(RasterImage image)
        {
            var f = Math.Max(1, (int)Math.Ceiling(Math.Max(image.Width, image.Height) / (double)MaxSide));
            _w = image.Width / f;
            var h = image.Height / f;
            if (_w == 0 || h == 0)
            {
                (_w, h, f) = (image.Width, image.Height, 1);
            }

            var gray = new int[_w * h];
            for (var y = 0; y < h; y++)
            {
                for (var x = 0; x < _w; x++)
                {
                    var sum = 0;
                    for (var dy = 0; dy < f; dy++)
                    {
                        for (var dx = 0; dx < f; dx++)
                        {
                            var (r, g, b) = image.Get(x * f + dx, y * f + dy);
                            sum += (r * 299 + g * 587 + b * 114) / 1000;
                        }
                    }

                    gray[y * _w + x] = sum / (f * f);
                }
            }

            var ring = Math.Max(1, Math.Min(_w, h) / 50);
            var border = new List<int>();
            for (var y = 0; y < h; y++)
            {
                for (var x = 0; x < _w; x++)
                {
                    if (x < ring || y < ring || x >= _w - ring || y >= h - ring)
                    {
                        border.Add(gray[y * _w + x]);
                    }
                }
            }

            border.Sort();
            var background = border[border.Count / 2];
            _fg = gray.Select(v => Math.Abs(v - background) > ForegroundDelta).ToArray();

            // 有效区域：去掉几乎没东西的行列（扫描边上的零星噪点不算）。
            var rowFrac = Enumerable.Range(0, h).Select(y => Count(0, _w, y, y + 1) / (double)_w).ToArray();
            var colFrac = Enumerable.Range(0, _w).Select(x => Count(x, x + 1, 0, h) / (double)h).ToArray();
            (_y0, _y1) = Span(rowFrac, h);
            (_x0, _x1) = Span(colFrac, _w);
            var right = Math.Min(image.Width, _x1 * f);
            var bottom = Math.Min(image.Height, _y1 * f);
            Region = new PixelRegion(_x0 * f, _y0 * f, right - _x0 * f, bottom - _y0 * f);
        }

        public PixelRegion Region { get; }

        public bool Fits(int rows, int columns)
        {
            var width = _x1 - _x0;
            var height = _y1 - _y0;
            var aspect = Region.Width / (double)columns / (Region.Height / (double)rows);
            if (aspect is < 0.4 or > 2.5 || width < columns * 4 || height < rows * 4)
            {
                return false;
            }

            var colP = Enumerable.Range(_x0, width).Select(x => Count(x, x + 1, _y0, _y1) / (double)height).ToArray();
            var rowP = Enumerable.Range(_y0, height).Select(y => Count(_x0, _x1, y, y + 1) / (double)width).ToArray();
            return Splits(colP, columns) && Splits(rowP, rows);
        }

        public IReadOnlyList<GridSlot> Occupied(int rows, int columns)
        {
            var slots = new List<GridSlot>();
            var width = _x1 - _x0;
            var height = _y1 - _y0;
            for (var r = 0; r < rows; r++)
            {
                for (var c = 0; c < columns; c++)
                {
                    int Edge(int start, int size, int index, int parts, double inset) =>
                        start + (int)Math.Round(size * (index + inset) / parts);
                    var x0 = Edge(_x0, width, c, columns, 0.15);
                    var x1 = Math.Max(x0 + 1, Edge(_x0, width, c, columns, 0.85));
                    var y0 = Edge(_y0, height, r, rows, 0.15);
                    var y1 = Math.Max(y0 + 1, Edge(_y0, height, r, rows, 0.85));
                    if (Count(x0, x1, y0, y1) > 0.02 * (x1 - x0) * (y1 - y0))
                    {
                        slots.Add(new GridSlot(r, c));
                    }
                }
            }

            return slots;
        }

        /// <summary>每条内部分界线（等分点 ±2%）附近都有一道几乎空白的线，且每一段都有东西。</summary>
        private static bool Splits(double[] profile, int parts)
        {
            var window = Math.Max(1, (int)Math.Round(profile.Length * 0.02));
            for (var k = 1; k < parts; k++)
            {
                var at = (int)Math.Round(profile.Length * k / (double)parts);
                var low = profile[Math.Max(0, at - window)..Math.Min(profile.Length, at + window + 1)].Min();
                if (low > GapFraction)
                {
                    return false;
                }
            }

            for (var k = 0; k < parts; k++)
            {
                var band = profile[(profile.Length * k / parts)..(profile.Length * (k + 1) / parts)];
                if (band.Length == 0 || band.Max() < 0.05)
                {
                    return false;
                }
            }

            return true;
        }

        /// <summary>
        /// 有东西的范围。两端和主体隔着空白、又不到全长 6% 的小块（扫描 App 水印、页码）不算：
        /// 它们会把范围撑大，等分线就对不上卡缝了。
        /// </summary>
        private static (int Start, int End) Span(double[] fractions, int length)
        {
            var runs = new List<(int Start, int End)>();
            for (var i = 0; i < length; i++)
            {
                if (fractions[i] <= 0.01)
                {
                    continue;
                }

                var end = i;
                while (end < length && fractions[end] > 0.01)
                {
                    end++;
                }

                runs.Add((i, end));
                i = end;
            }

            if (runs.Count == 0)
            {
                return (0, length);
            }

            var small = length * 0.06;
            while (runs.Count > 1 && runs[^1].End - runs[^1].Start < small)
            {
                runs.RemoveAt(runs.Count - 1);
            }

            while (runs.Count > 1 && runs[0].End - runs[0].Start < small)
            {
                runs.RemoveAt(0);
            }

            return (runs[0].Start, runs[^1].End);
        }

        private int Count(int x0, int x1, int y0, int y1)
        {
            var n = 0;
            for (var y = y0; y < y1; y++)
            {
                for (var x = x0; x < x1; x++)
                {
                    if (_fg[y * _w + x])
                    {
                        n++;
                    }
                }
            }

            return n;
        }
    }
}
