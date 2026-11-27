using System;
using System.Windows;
using System.Windows.Controls;

namespace LocalDm.App.Controls;

/// <summary>统一设置行：标准 400 DIP 说明列、220 DIP 控件列，窄屏按同一比例收缩。</summary>
public sealed class SettingRowGrid : Grid
{
    private static readonly DependencyPropertyKey ControlWidthPropertyKey =
        DependencyProperty.RegisterReadOnly(nameof(ControlWidth), typeof(double), typeof(SettingRowGrid),
            new FrameworkPropertyMetadata(220d));
    public static readonly DependencyProperty ControlWidthProperty = ControlWidthPropertyKey.DependencyProperty;
    public double ControlWidth => (double)GetValue(ControlWidthProperty);

    private const double LabelColumnWidth = 400d;
    private const double FieldColumnWidth = 220d;

    public SettingRowGrid()
    {
        ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(LabelColumnWidth) });
        ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(FieldColumnWidth) });
    }

    protected override Size MeasureOverride(Size constraint)
    {
        const double standardWidth = LabelColumnWidth + FieldColumnWidth;
        var width = double.IsInfinity(constraint.Width) ? standardWidth : Math.Max(0d, Math.Min(standardWidth, constraint.Width));
        var labelWidth = Math.Floor(width * LabelColumnWidth / standardWidth);
        var fieldWidth = Math.Min(FieldColumnWidth, Math.Max(0d, width - labelWidth));
        var label = new GridLength(labelWidth);
        var field = new GridLength(fieldWidth);
        if (ColumnDefinitions[0].Width != label)
            ColumnDefinitions[0].Width = label;
        if (ColumnDefinitions[1].Width != field)
            ColumnDefinitions[1].Width = field;
        if (ControlWidth != fieldWidth)
            SetValue(ControlWidthPropertyKey, fieldWidth);
        return base.MeasureOverride(constraint);
    }
}
