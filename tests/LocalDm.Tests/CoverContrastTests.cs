using LocalDm.App.PcUi;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.Tests;

public sealed class CoverContrastTests
{
    [Fact]
    public void Thirty_six_hues_preserve_body_secondary_and_button_legibility_in_both_modes()
    {
        for (var index = 0; index < 36; index++)
        {
            byte Channel(double shift) => (byte)Math.Round(127.5 + 127.5 * Math.Cos(Math.Tau * (index / 36d + shift)));
            var colors = Assert.IsType<TabletPalettePair>(CoverAtmosphere.Sample([Channel(1d / 3), Channel(-1d / 3), Channel(0), 255]));
            Check(AtmosphereTokens.Dark, colors.Dark);
            Check(AtmosphereTokens.Light, colors.Light);
        }
    }

    [Fact]
    public void Subtle_dark_ink_green_and_diverse_covers_produce_distinct_legible_palettes()
    {
        static byte[] MakeBgra(params (byte R, byte G, byte B, int Count)[] runs)
        {
            var total = runs.Sum(x => x.Count);
            var buf = new byte[total * 4];
            var offset = 0;
            foreach (var (r, g, b, count) in runs)
            {
                for (var i = 0; i < count; i++)
                {
                    buf[offset++] = b;
                    buf[offset++] = g;
                    buf[offset++] = r;
                    buf[offset++] = 255;
                }
            }
            return buf;
        }

        // 模拟《请将我深埋》低彩度深墨绿封面分布
        var shenmai = Assert.IsType<TabletPalettePair>(CoverAtmosphere.Sample(MakeBgra(
            (59, 68, 65, 240), (36, 46, 42, 160), (12, 16, 15, 120), (236, 234, 228, 40))));
        var crimson = Assert.IsType<TabletPalettePair>(CoverAtmosphere.Sample(MakeBgra((148, 42, 46, 400))));
        var amber = Assert.IsType<TabletPalettePair>(CoverAtmosphere.Sample(MakeBgra((210, 155, 92, 400))));
        var ocean = Assert.IsType<TabletPalettePair>(CoverAtmosphere.Sample(MakeBgra((28, 92, 156, 400))));
        var violet = Assert.IsType<TabletPalettePair>(CoverAtmosphere.Sample(MakeBgra((112, 68, 164, 400))));

        var all = new[] { shenmai, crimson, amber, ocean, violet };
        foreach (var pair in all)
        {
            Check(AtmosphereTokens.Dark, pair.Dark);
            Check(AtmosphereTokens.Light, pair.Light);
        }

        Assert.Equal(all.Length, all.Select(p => p.Dark.Bg).Distinct().Count());
        Assert.Equal(all.Length, all.Select(p => p.Light.Bg).Distinct().Count());
        Assert.Equal(all.Length, all.Select(p => p.Dark.High).Distinct().Count());

        // 纯灰、空输入与无主导色相杂色仍安全回退为 null
        Assert.Null(CoverAtmosphere.Sample([]));
        Assert.Null(CoverAtmosphere.Sample(MakeBgra((0, 0, 0, 400))));
        Assert.Null(CoverAtmosphere.Sample(MakeBgra((128, 128, 128, 400))));
        Assert.Null(CoverAtmosphere.Sample(MakeBgra((255, 255, 255, 400))));
        Assert.Null(CoverAtmosphere.Sample(MakeBgra(
            (68, 60, 60, 100), (60, 68, 60, 100), (60, 60, 68, 100), (68, 68, 60, 100))));
    }

    private static void Check(RuntimePalette source, RuntimePalette output)
    {
        Assert.True(output.Accessible());
        static (string[] Surfaces, string[] Foregrounds) Roles(RuntimePalette p) =>
            ([p.Deep, p.Bg, p.Panel, p.High], [p.Ink, p.Ink2, p.Ink3, p.Title, p.Brass]);
        var baseline = Roles(source);
        var actual = Roles(output);
        for (var i = 0; i < actual.Surfaces.Length; i++)
        {
            if (i > 0) Assert.True(Luminance(actual.Surfaces[i]) > Luminance(actual.Surfaces[i - 1]));
            for (var j = 0; j < actual.Foregrounds.Length; j++)
            {
                var old = Contrast(baseline.Foregrounds[j], baseline.Surfaces[i]);
                var now = Contrast(actual.Foregrounds[j], actual.Surfaces[i]);
                Assert.True(now.Wcag >= old.Wcag && now.Lc >= old.Lc);
            }
        }
        var previous = Contrast(source.OnBrass, source.Brass);
        var button = Contrast(output.OnBrass, output.Brass);
        Assert.True(button.Wcag >= previous.Wcag && button.Lc >= previous.Lc);
    }

    private static double Luminance(string color, bool apca = false)
    {
        double Component(int offset)
        {
            var c = Convert.ToInt32(color.Substring(offset, 2), 16) / 255d;
            if (apca) return Math.Pow(c, 2.4);
            return c <= .04045 ? c / 12.92 : Math.Pow((c + .055) / 1.055, 2.4);
        }
        if (!apca) return .2126 * Component(1) + .7152 * Component(3) + .0722 * Component(5);
        var y = .2126729 * Component(1) + .7151522 * Component(3) + .072175 * Component(5);
        return y + Math.Pow(Math.Max(0, .022 - y), 1.414);
    }

    // 与仓库 check-contrast.mjs 相同的 SAPC 0.0.98G-4g W3 口径。
    private static (double Wcag, double Lc) Contrast(string fg, string bg)
    {
        var a = Luminance(fg);
        var b = Luminance(bg);
        var ink = Luminance(fg, true);
        var surface = Luminance(bg, true);
        var gap = 1.14 * Math.Abs(surface > ink
            ? Math.Pow(surface, .56) - Math.Pow(ink, .57)
            : Math.Pow(surface, .65) - Math.Pow(ink, .62));
        return ((Math.Max(a, b) + .05) / (Math.Min(a, b) + .05), gap < .1 ? 0 : (gap - .027) * 100);
    }
}
