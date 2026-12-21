namespace LocalDm.Core.Tablet;

/// <summary>
/// 书页正文区域在整页中的归一化外接框（各项均为 [0, 1] 比例），供平板端裁掉四周白边。
/// </summary>
public readonly record struct PageContentBox(double X, double Y, double Width, double Height)
{
    private const double MarginRatio = 0.02;
    private const int MinNeighborInkPixels = 3;

    /// <summary>整页不裁切。</summary>
    public static PageContentBox Full => new(0, 0, 1, 1);

    /// <summary>各项均为有限数且框在整页 [0, 1] 范围内、宽高为正。</summary>
    public bool IsValid =>
        double.IsFinite(X) && double.IsFinite(Y) && double.IsFinite(Width) && double.IsFinite(Height)
        && X >= 0 && Y >= 0 && Width > 0 && Height > 0
        && X + Width <= 1.0 && Y + Height <= 1.0;

    /// <summary>
    /// 从 8 位灰度像素算出正文外接框。
    /// 空白页、满版图或无效输入返回整页 (0, 0, 1, 1)；孤立噪点不撑大外接框；末行短句保留。
    /// </summary>
    public static PageContentBox Detect(byte[] luminance, int width, int height)
    {
        if (luminance is null || width <= 0 || height <= 0 || (long)width * height > luminance.Length)
        {
            return Full;
        }

        var paper = EstimatePaperLuminance(luminance, width, height);
        var thresholdDelta = Math.Max(24, paper / 8);
        var inkThreshold = paper - thresholdDelta;
        if (inkThreshold <= 0)
        {
            return Full;
        }

        var minX = width;
        var minY = height;
        var maxX = -1;
        var maxY = -1;

        for (var y = 0; y < height; y++)
        {
            var rowOffset = y * width;
            for (var x = 0; x < width; x++)
            {
                if (luminance[rowOffset + x] >= inkThreshold)
                {
                    continue;
                }

                if (!HasEnoughInkNeighbors(luminance, width, height, x, y, inkThreshold))
                {
                    continue;
                }

                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
        }

        if (maxX < minX || maxY < minY)
        {
            return Full;
        }

        var left = (double)minX / width;
        var top = (double)minY / height;
        var right = (double)(maxX + 1) / width;
        var bottom = (double)(maxY + 1) / height;

        var x0 = Math.Round(Math.Clamp(left - MarginRatio, 0.0, 1.0), 4);
        var y0 = Math.Round(Math.Clamp(top - MarginRatio, 0.0, 1.0), 4);
        var x1 = Math.Round(Math.Clamp(right + MarginRatio, 0.0, 1.0), 4);
        var y1 = Math.Round(Math.Clamp(bottom + MarginRatio, 0.0, 1.0), 4);

        var w = Math.Round(x1 - x0, 4);
        var h = Math.Round(y1 - y0, 4);
        if (x0 + w > 1.0) w = Math.Max(0.0, 1.0 - x0);
        if (y0 + h > 1.0) h = Math.Max(0.0, 1.0 - y0);
        if (w <= 0 || h <= 0)
        {
            return Full;
        }

        return new PageContentBox(x0, y0, w, h);
    }

    private static int EstimatePaperLuminance(byte[] luminance, int width, int height)
    {
        Span<int> hist = stackalloc int[256];
        var bandX = Math.Max(1, width / 50);
        var bandY = Math.Max(1, height / 50);
        var total = 0;

        for (var y = 0; y < height; y++)
        {
            var isBorderRow = y < bandY || y >= height - bandY;
            var rowOffset = y * width;
            if (isBorderRow)
            {
                for (var x = 0; x < width; x++)
                {
                    hist[luminance[rowOffset + x]]++;
                    total++;
                }
            }
            else
            {
                var leftEnd = Math.Min(bandX, width);
                for (var x = 0; x < leftEnd; x++)
                {
                    hist[luminance[rowOffset + x]]++;
                    total++;
                }

                var rightStart = Math.Max(leftEnd, width - bandX);
                for (var x = rightStart; x < width; x++)
                {
                    hist[luminance[rowOffset + x]]++;
                    total++;
                }
            }
        }

        if (total == 0)
        {
            return 255;
        }

        // 取边缘 75 分位亮度估算纸底，兼顾纯白纸面、泛黄扫描页与单侧轻微阴影。
        var target = (total * 3) / 4;
        var seen = 0;
        for (var v = 0; v < 256; v++)
        {
            seen += hist[v];
            if (seen >= target)
            {
                return v;
            }
        }

        return 255;
    }

    private static bool HasEnoughInkNeighbors(
        byte[] luminance,
        int width,
        int height,
        int cx,
        int cy,
        int inkThreshold)
    {
        var yStart = Math.Max(0, cy - 1);
        var yEnd = Math.Min(height - 1, cy + 1);
        var xStart = Math.Max(0, cx - 1);
        var xEnd = Math.Min(width - 1, cx + 1);
        var count = 0;

        for (var y = yStart; y <= yEnd; y++)
        {
            var rowOffset = y * width;
            for (var x = xStart; x <= xEnd; x++)
            {
                if (luminance[rowOffset + x] < inkThreshold)
                {
                    count++;
                    if (count >= MinNeighborInkPixels)
                    {
                        return true;
                    }
                }
            }
        }

        return false;
    }
}
