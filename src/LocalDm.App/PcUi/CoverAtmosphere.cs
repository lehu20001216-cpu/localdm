using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.App.PcUi;

/// <summary>从公开缩略图提取主色相，只改表面层；正文、按钮、纸页与全局形状不由像素决定。</summary>
internal static class CoverAtmosphere
{
    internal static TabletPalettePair? Sample(ReadOnlySpan<byte> bgra)
    {
        // 色轮分区按色度加权，避免大块白底或少数噪点决定整场颜色。
        var bins = new (double Weight, double R, double G, double B)[24];
        int active = 0;
        for (var i = 0; i + 3 < bgra.Length; i += 4)
        {
            int b = bgra[i], g = bgra[i + 1], r = bgra[i + 2];
            int hi = Math.Max(r, Math.Max(g, b)), lo = Math.Min(r, Math.Min(g, b));
            double d = hi - lo;
            if (d < 255 * AtmosphereTokens.MinimumChroma) continue;
            var sector = hi == r ? (g - b) / d : hi == g ? 2 + (b - r) / d : 4 + (r - g) / d;
            ref var bin = ref bins[(int)Math.Round((sector + 6) * 4) % bins.Length];
            bin.Weight += d;
            bin.R += r - lo;
            bin.G += g - lo;
            bin.B += b - lo;
            active++;
        }
        if (active == 0 || active < bgra.Length / 4 * AtmosphereTokens.MinimumCoverage) return null;
        var main = bins.MaxBy(x => x.Weight);
        var hue = new Rgb(main.R / main.Weight, main.G / main.Weight, main.B / main.Weight);
        var dark = Tint(AtmosphereTokens.Dark, hue, false);
        var light = Tint(AtmosphereTokens.Light, hue, true);
        return dark.Accessible() && light.Accessible() ? new TabletPalettePair(dark, light) : null;
    }

    private static RuntimePalette Tint(RuntimePalette source, Rgb hue, bool day)
    {
        var chroma = day ? AtmosphereTokens.DayChroma : AtmosphereTokens.NightChroma;
        string Surface(string hex)
        {
            // 单调求最接近基线亮度的可用色。两种亮度模型都只能往提高对比度的一侧走。
            var basis = Rgb.Read(hex);
            var ceiling = basis.Y;
            var apca = basis.ApcaY;
            var low = 0;
            var high = 255;
            while (low < high)
            {
                var mid = (low + high + (day ? 0 : 1)) / 2;
                var c = hue.At(mid, chroma);
                if (day ? c.Y >= ceiling && c.ApcaY >= apca : c.Y > ceiling || c.ApcaY > apca)
                    high = day ? mid : mid - 1;
                else low = day ? mid + 1 : mid;
            }
            return hue.At(low, chroma).Hex;
        }

        var result = source with
        {
            Deep = Surface(source.Deep), Bg = Surface(source.Bg), Panel = Surface(source.Panel),
            High = Surface(source.High), Line = Surface(source.Line),
        };
        // 静态辅助字用 APCA 门槛；可传输主题还要满足严格的四表面 WCAG 门槛。
        var faint = Rgb.Read(source.Ink3);
        var worst = Rgb.Read(day ? result.Deep : result.High);
        while (faint.Contrast(worst) < AtmosphereTokens.TextFloor)
        {
            var next = faint.Step(day ? -1 : 1);
            if (next == faint) break;
            faint = next;
        }
        return result with { Ink3 = faint.Hex };
    }

    private readonly record struct Rgb(double R, double G, double B)
    {
        internal static Rgb Read(string hex)
        {
            var value = Convert.ToInt32(hex[1..], 16);
            return new(value >> 16, (value >> 8) & 255, value & 255);
        }

        private static double Linear(double v) => v <= .04045 ? v / 12.92 : Math.Pow((v + .055) / 1.055, 2.4);
        internal double Y => .2126 * Linear(R / 255) + .7152 * Linear(G / 255) + .0722 * Linear(B / 255);
        internal double ApcaY => .2126729 * Math.Pow(R / 255, 2.4)
            + .7151522 * Math.Pow(G / 255, 2.4) + .072175 * Math.Pow(B / 255, 2.4);
        internal double Contrast(Rgb other) => (Math.Max(Y, other.Y) + .05) / (Math.Min(Y, other.Y) + .05);
        internal string Hex => $"#{(int)R:X2}{(int)G:X2}{(int)B:X2}";
        internal Rgb Step(int d) => new(Math.Clamp(R + d, 0, 255), Math.Clamp(G + d, 0, 255), Math.Clamp(B + d, 0, 255));
        internal Rgb At(int level, double chroma)
        {
            var spread = Math.Min(level, 255 - level) * chroma;
            var mean = .2126 * R + .7152 * G + .0722 * B;
            double Channel(double v) => Math.Round(level + spread * (v - mean));
            return new(Channel(R), Channel(G), Channel(B));
        }
    }
}
