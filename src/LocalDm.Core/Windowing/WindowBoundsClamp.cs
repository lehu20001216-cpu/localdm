using System;

namespace LocalDm.Core.Windowing;

/// <summary>桌面工作区矩形（WPF DIP 单位）。</summary>
public readonly record struct WorkAreaRect(double Left, double Top, double Width, double Height);

/// <summary>裁剪后的窗口位置、尺寸与最小尺寸（WPF DIP 单位）。</summary>
public readonly record struct ClampedWindowBounds(
    double Left,
    double Top,
    double Width,
    double Height,
    double MinWidth,
    double MinHeight);

/// <summary>WM_GETMINMAXINFO 使用的物理像素最小拖拽尺寸。</summary>
public readonly record struct PhysicalTrackSize(int WidthPx, int HeightPx);

/// <summary>
/// 窗口工作区裁剪与 DPI 缩放最小跟踪尺寸纯计算工具。
/// 独立于 WPF 类型，确保 Linux CI 与 Windows CI 均可直接单测。
/// </summary>
public static class WindowBoundsClamp
{
    public static ClampedWindowBounds ClampToWorkArea(
        double desiredWidth,
        double desiredHeight,
        double minWidth,
        double minHeight,
        double left,
        double top,
        WorkAreaRect workArea)
    {
        var safeMinWidth = double.IsFinite(minWidth) && minWidth > 0 ? minWidth : 0;
        var safeMinHeight = double.IsFinite(minHeight) && minHeight > 0 ? minHeight : 0;

        if (!double.IsFinite(workArea.Left) || !double.IsFinite(workArea.Top)
            || !double.IsFinite(workArea.Width) || !double.IsFinite(workArea.Height)
            || workArea.Width <= 0 || workArea.Height <= 0)
        {
            var fallbackWidth = double.IsFinite(desiredWidth) && desiredWidth > 0 ? Math.Max(desiredWidth, safeMinWidth) : safeMinWidth;
            var fallbackHeight = double.IsFinite(desiredHeight) && desiredHeight > 0 ? Math.Max(desiredHeight, safeMinHeight) : safeMinHeight;
            var fallbackLeft = double.IsFinite(left) ? left : 0;
            var fallbackTop = double.IsFinite(top) ? top : 0;
            return new ClampedWindowBounds(fallbackLeft, fallbackTop, fallbackWidth, fallbackHeight, safeMinWidth, safeMinHeight);
        }

        var clampedMinWidth = Math.Min(safeMinWidth, workArea.Width);
        var clampedMinHeight = Math.Min(safeMinHeight, workArea.Height);

        var clampedWidth = double.IsFinite(desiredWidth) && desiredWidth > 0
            ? Math.Clamp(desiredWidth, clampedMinWidth, workArea.Width)
            : workArea.Width;
        var clampedHeight = double.IsFinite(desiredHeight) && desiredHeight > 0
            ? Math.Clamp(desiredHeight, clampedMinHeight, workArea.Height)
            : workArea.Height;

        var maxLeft = workArea.Left + Math.Max(0, workArea.Width - clampedWidth);
        var maxTop = workArea.Top + Math.Max(0, workArea.Height - clampedHeight);

        var clampedLeft = double.IsFinite(left)
            ? Math.Clamp(left, workArea.Left, maxLeft)
            : workArea.Left + (workArea.Width - clampedWidth) / 2.0;
        var clampedTop = double.IsFinite(top)
            ? Math.Clamp(top, workArea.Top, maxTop)
            : workArea.Top + (workArea.Height - clampedHeight) / 2.0;

        return new ClampedWindowBounds(
            clampedLeft,
            clampedTop,
            clampedWidth,
            clampedHeight,
            clampedMinWidth,
            clampedMinHeight);
    }

    public static PhysicalTrackSize ComputeMinTrackSize(
        double minWidthDip,
        double minHeightDip,
        double dpiScaleX,
        double dpiScaleY,
        int maxWorkWidthPx,
        int maxWorkHeightPx)
    {
        var scaleX = double.IsFinite(dpiScaleX) && dpiScaleX > 0 ? dpiScaleX : 1.0;
        var scaleY = double.IsFinite(dpiScaleY) && dpiScaleY > 0 ? dpiScaleY : 1.0;
        var maxW = Math.Max(0, maxWorkWidthPx);
        var maxH = Math.Max(0, maxWorkHeightPx);
        double capW = maxW > 0 ? maxW : int.MaxValue;
        double capH = maxH > 0 ? maxH : int.MaxValue;

        var widthPx = double.IsFinite(minWidthDip) && minWidthDip > 0
            ? (int)Math.Min(Math.Ceiling(minWidthDip * scaleX), capW)
            : 0;
        var heightPx = double.IsFinite(minHeightDip) && minHeightDip > 0
            ? (int)Math.Min(Math.Ceiling(minHeightDip * scaleY), capH)
            : 0;

        return new PhysicalTrackSize(Math.Max(0, widthPx), Math.Max(0, heightPx));
    }
}
