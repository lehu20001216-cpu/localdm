using LocalDm.Core.Windowing;

namespace LocalDm.Tests;

public sealed class WindowBoundsClampTests
{
    [Fact]
    public void ClampToWorkArea_NormalDesktop_PreservesDesiredSizeAndCentersWhenNaN()
    {
        var workArea = new WorkAreaRect(0, 0, 1920, 1040);

        var pc = WindowBoundsClamp.ClampToWorkArea(1200, 800, 320, 220, double.NaN, double.NaN, workArea);
        Assert.Equal(1200, pc.Width);
        Assert.Equal(800, pc.Height);
        Assert.Equal(360, pc.Left);
        Assert.Equal(120, pc.Top);
        Assert.Equal(320, pc.MinWidth);
        Assert.Equal(220, pc.MinHeight);

        var legacy = WindowBoundsClamp.ClampToWorkArea(1360, 860, 640, 360, double.NaN, double.NaN, workArea);
        Assert.Equal(1360, legacy.Width);
        Assert.Equal(860, legacy.Height);
        Assert.Equal(280, legacy.Left);
        Assert.Equal(90, legacy.Top);
    }

    [Theory]
    [InlineData(1200, 800, 320, 220, 1024, 720)]
    [InlineData(1360, 860, 640, 360, 1024, 720)]
    [InlineData(1360, 860, 640, 360, 800, 600)]
    public void ClampToWorkArea_SmallerThanDesired_NeverExceedsWorkArea(
        double desiredW, double desiredH, double minW, double minH, double workW, double workH)
    {
        var workArea = new WorkAreaRect(0, 0, workW, workH);
        var clamped = WindowBoundsClamp.ClampToWorkArea(desiredW, desiredH, minW, minH, double.NaN, double.NaN, workArea);

        Assert.Equal(workW, clamped.Width);
        Assert.Equal(workH, clamped.Height);
        Assert.Equal(0, clamped.Left);
        Assert.Equal(0, clamped.Top);
        Assert.True(clamped.Left >= workArea.Left);
        Assert.True(clamped.Top >= workArea.Top);
        Assert.True(clamped.Left + clamped.Width <= workArea.Left + workArea.Width);
        Assert.True(clamped.Top + clamped.Height <= workArea.Top + workArea.Height);
    }

    [Fact]
    public void ClampToWorkArea_OffscreenCoordinates_ClampsInsideOffsetWorkArea()
    {
        var workArea = new WorkAreaRect(60, 40, 1100, 700);
        var clampedFarRight = WindowBoundsClamp.ClampToWorkArea(900, 600, 320, 220, 5000, 3000, workArea);
        Assert.Equal(260, clampedFarRight.Left); // 60 + (1100 - 900)
        Assert.Equal(140, clampedFarRight.Top);  // 40 + (700 - 600)

        var clampedFarLeft = WindowBoundsClamp.ClampToWorkArea(900, 600, 320, 220, -500, -200, workArea);
        Assert.Equal(60, clampedFarLeft.Left);
        Assert.Equal(40, clampedFarLeft.Top);
    }

    [Fact]
    public void ClampToWorkArea_TinyWorkAreaSmallerThanMinSize_ClampsMinSizeToWorkArea()
    {
        var tiny = new WorkAreaRect(0, 0, 280, 200);
        var clamped = WindowBoundsClamp.ClampToWorkArea(1200, 800, 320, 220, double.NaN, double.NaN, tiny);

        Assert.Equal(280, clamped.Width);
        Assert.Equal(200, clamped.Height);
        Assert.Equal(280, clamped.MinWidth);
        Assert.Equal(200, clamped.MinHeight);
        Assert.Equal(0, clamped.Left);
        Assert.Equal(0, clamped.Top);
    }

    [Theory]
    [InlineData(320, 220, 1.0, 1.0, 1920, 1040, 320, 220)]
    [InlineData(320, 220, 1.25, 1.25, 1920, 1040, 400, 275)]
    [InlineData(320, 220, 1.5, 1.5, 1920, 1040, 480, 330)]
    [InlineData(320, 220, 2.0, 2.0, 3840, 2080, 640, 440)]
    [InlineData(320, 220, 2.0, 2.0, 500, 400, 500, 400)]
    public void ComputeMinTrackSize_ScalesByDpiAndClampsToWorkArea(
        double minW, double minH, double dpiX, double dpiY, int maxW, int maxH, int expectedW, int expectedH)
    {
        var track = WindowBoundsClamp.ComputeMinTrackSize(minW, minH, dpiX, dpiY, maxW, maxH);
        Assert.Equal(expectedW, track.WidthPx);
        Assert.Equal(expectedH, track.HeightPx);
    }

    [Theory]
    [InlineData(double.NaN, double.NaN, 1.5, 1.5, 1920, 1040, 0, 0)]
    [InlineData(0, 0, 1.5, 1.5, 1920, 1040, 0, 0)]
    [InlineData(-320, -220, 1.5, 1.5, 1920, 1040, 0, 0)]
    [InlineData(double.PositiveInfinity, double.NegativeInfinity, 1.5, 1.5, 1920, 1040, 0, 0)]
    [InlineData(1e12, 1e12, 1.5, 1.5, 1920, 1040, 1920, 1040)]
    [InlineData(double.MaxValue, double.MaxValue, 2.0, 2.0, 1920, 1040, 1920, 1040)]
    [InlineData(1e12, double.MaxValue, 2.0, 2.0, 0, 0, int.MaxValue, int.MaxValue)]
    public void ComputeMinTrackSize_HandlesNonFiniteZeroNegativeAndHugeValuesWithoutOverflow(
        double minW, double minH, double dpiX, double dpiY, int maxW, int maxH, int expectedW, int expectedH)
    {
        var track = WindowBoundsClamp.ComputeMinTrackSize(minW, minH, dpiX, dpiY, maxW, maxH);
        Assert.Equal(expectedW, track.WidthPx);
        Assert.Equal(expectedH, track.HeightPx);
    }
}
