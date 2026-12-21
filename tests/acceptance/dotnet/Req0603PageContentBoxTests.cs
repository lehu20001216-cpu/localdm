using System.Reflection;
using LocalDm.Core.Tablet;
using Xunit;

namespace LocalDm.Acceptance.Tests;

// REQ-0603：从灰度像素算出正文框，用来裁掉白边。用反射取，缺实现时报失败而不是编译不过。
public sealed class Req0603PageContentBoxTests
{
    private const int W = 400;
    private const int H = 600;

    private static (double X, double Y, double Width, double Height) Detect(byte[] pixels)
    {
        var method = typeof(TabletManifest).Assembly.GetType("LocalDm.Core.Tablet.PageContentBox")
            ?.GetMethod("Detect", BindingFlags.Public | BindingFlags.Static, [typeof(byte[]), typeof(int), typeof(int)]);
        Assert.NotNull(method);
        var box = method.Invoke(null, [pixels, W, H])!;
        double Get(string name) => Convert.ToDouble(box.GetType().GetProperty(name)!.GetValue(box));
        return (Get("X"), Get("Y"), Get("Width"), Get("Height"));
    }

    private static byte[] Page(byte paper = 255)
    {
        var p = new byte[W * H];
        Array.Fill(p, paper);
        return p;
    }

    // 一行行的字：实心的小块加间隔。
    private static void Text(byte[] p, int x0, int y0, int x1, int y1)
    {
        for (var y = y0; y < y1; y++)
            for (var x = x0; x < x1; x++)
                if ((y - y0) % 16 < 9 && (x - x0) % 10 < 7) p[y * W + x] = 30;
    }

    private static void IsFullPage((double X, double Y, double Width, double Height) b)
    {
        Assert.Equal(0, b.X, 3);
        Assert.Equal(0, b.Y, 3);
        Assert.Equal(1, b.Width, 3);
        Assert.Equal(1, b.Height, 3);
    }

    [Fact]
    public void REQ0603_BlankPage_IsNotCropped() => IsFullPage(Detect(Page()));

    [Fact]
    public void REQ0603_ArtToTheEdge_IsNotCropped()
    {
        var p = Page();
        for (var i = 0; i < p.Length; i++) p[i] = (byte)(40 + i % 120);
        IsFullPage(Detect(p));
    }

    [Theory]
    [InlineData(255)]
    [InlineData(232)]
    public void REQ0603_TextPage_KeepsAllTextAndDropsMargins(byte paper)
    {
        var p = Page(paper);
        Text(p, 80, 90, 320, 510);
        var b = Detect(p);
        Assert.InRange(b.X, 0.10, 0.20);
        Assert.InRange(b.Y, 0.08, 0.15);
        Assert.InRange(b.X + b.Width, 0.79, 0.90);
        Assert.InRange(b.Y + b.Height, 0.84, 0.92);
    }

    [Fact]
    public void REQ0603_ShortLastLine_IsKept()
    {
        var p = Page();
        Text(p, 80, 90, 320, 300);
        Text(p, 80, 500, 140, 509);
        var b = Detect(p);
        Assert.True(b.Y + b.Height >= 509.0 / H);
    }

    [Fact]
    public void REQ0603_SingleSpeck_DoesNotStretchTheBox()
    {
        var p = Page();
        Text(p, 80, 90, 320, 510);
        var clean = Detect(p);
        p[5 * W + 5] = 0;
        p[5 * W + 6] = 0;
        Assert.Equal(clean, Detect(p));
    }
}
