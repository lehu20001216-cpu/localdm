using System;
using System.Windows;
using System.Windows.Controls;

namespace LocalDm.App.Controls;

/// <summary>统一设置行：同一可用宽度下，右列与单框宽度相同，窄屏按比例收缩。</summary>
public sealed class SettingRowGrid : Grid
{
    private static readonly DependencyPropertyKey ControlWidthPropertyKey =
        DependencyProperty.RegisterReadOnly(nameof(ControlWidth), typeof(double), typeof(SettingRowGrid),
            new FrameworkPropertyMetadata(220d));
    public static readonly DependencyProperty ControlWidthProperty = ControlWidthPropertyKey.DependencyProperty;
    public double ControlWidth => (double)GetValue(ControlWidthProperty);

    public SettingRowGrid()
    {
        ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(400) });
    }

    protected override Size MeasureOverride(Size constraint)
    {
        var width = double.IsInfinity(constraint.Width) ? 400d : Math.Min(400d, Math.Floor(constraint.Width * 0.55));
        var column = new GridLength(Math.Max(0, width));
        if (ColumnDefinitions[1].Width != column)
            ColumnDefinitions[1].Width = column;
        var fieldWidth = Math.Min(220d, column.Value);
        if (ControlWidth != fieldWidth)
            SetValue(ControlWidthPropertyKey, fieldWidth);
        return base.MeasureOverride(constraint);
    }
}
