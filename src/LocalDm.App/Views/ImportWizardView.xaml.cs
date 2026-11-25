using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Data;
using LocalDm.App.ViewModels;

namespace LocalDm.App.Views;

public partial class ImportWizardView : UserControl
{
    public ImportWizardView() => InitializeComponent();

    private ImportWizardViewModel? Wizard => DataContext as ImportWizardViewModel;

    private void OnWizardWorkspaceSizeChanged(object sender, SizeChangedEventArgs e)
    {
        // 窄屏保留同一个校验面板：移入滚动区的可展开入口，不复制状态或校验逻辑。
        var compact = e.NewSize.Width < 900;
        WizardWorkspace.ColumnDefinitions[0].Width = new GridLength(compact ? 0 : 184);
        WizardWorkspace.ColumnDefinitions[2].Width = new GridLength(compact ? 0 : 296);
        if (compact && !ReferenceEquals(CompactValidationExpander.Content, WizardValidationPanel))
        {
            WizardWorkspace.Children.Remove(WizardValidationPanel);
            CompactValidationExpander.Content = WizardValidationPanel;
            CompactValidationExpander.Visibility = Visibility.Visible;
        }
        else if (!compact && ReferenceEquals(CompactValidationExpander.Content, WizardValidationPanel))
        {
            CompactValidationExpander.Content = null;
            WizardWorkspace.Children.Add(WizardValidationPanel);
            CompactValidationExpander.Visibility = Visibility.Collapsed;
        }
    }

    /// <summary>选剧本文件夹。用系统的文件夹选择框，不自己造一个。</summary>
    private void OnChooseFolder(object sender, RoutedEventArgs e)
    {
        var dialog = new Microsoft.Win32.OpenFolderDialog { Title = "选择剧本文件夹" };
        if (dialog.ShowDialog() == true)
        {
            Wizard?.SetFolder(dialog.FolderName);
        }
    }

    private void OnClose(object sender, RoutedEventArgs e) => Wizard?.Close();

    private void OnMoveUp(object sender, RoutedEventArgs e) => Move(sender, -1);

    private void OnMoveDown(object sender, RoutedEventArgs e) => Move(sender, 1);

    private void Move(object sender, int offset)
    {
        if (sender is FrameworkElement { DataContext: ImportFlowStepRow row })
        {
            Wizard?.MoveStep(row, offset);
        }
    }

    private void OnDeleteStep(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { DataContext: ImportFlowStepRow row })
        {
            Wizard?.DeleteStep(row);
        }
    }
}

/// <summary>将建包结果中的英文技术状态码映射为中文可读提示。</summary>
public sealed class ReadinessTextConverter : IValueConverter
{
    private static readonly (string Code, string Label)[] ExactMappings =
    [
        ("FLOW_STEP_NEEDS_REVIEW", "部分流程环节需要人工复核"),
        ("FLOW_NOT_DECLARED", "尚未声明游戏流程"),
        ("PLAYER_COUNT_UNSUPPORTED", "玩家人数不支持（仅支持 4–6 人）"),
        ("PAGE_COVERAGE_INCOMPLETE", "部分页面尚未覆盖"),
        ("SOURCE_FILE_INCOMPLETE", "部分源文件解析不完整"),
        ("TOOL_NOT_COMPLETE", "识别流程未完整结束"),
        ("CONTINUATION_PENDING", "仍有未完成的续读任务"),
        ("MISSING_SOURCE", "部分内容缺少来源页码"),
        ("KEYFACT_NEEDS_REVIEW", "部分关键事实需要人工复核"),
    ];

    public object Convert(object? value, Type targetType, object? parameter, CultureInfo culture)
    {
        if (value is not string text || string.IsNullOrEmpty(text))
        {
            return value ?? string.Empty;
        }

        var result = text;
        foreach (var (code, label) in ExactMappings)
        {
            result = result.Replace(code, label, StringComparison.Ordinal);
        }

        const string prefix = "这本还不能开局，需要复核：";
        if (result.StartsWith(prefix, StringComparison.Ordinal))
        {
            var body = result[prefix.Length..];
            var parts = body.Split('、', StringSplitOptions.RemoveEmptyEntries);
            for (var i = 0; i < parts.Length; i++)
            {
                parts[i] = MapDynamicIssue(parts[i]);
            }
            result = prefix + string.Join("、", parts);
        }

        return result;
    }

    public object ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture)
        => throw new NotSupportedException();

    private static string MapDynamicIssue(string issue)
    {
        if (issue.StartsWith("LAYERING_ORGANIZER_GROUP_MISSING:", StringComparison.Ordinal))
        {
            var group = issue["LAYERING_ORGANIZER_GROUP_MISSING:".Length..];
            return $"缺少主持人分组（{group}）";
        }
        if (issue.StartsWith("UNKNOWN_MATERIAL_REFERENCE:", StringComparison.Ordinal))
        {
            return "环节引用了未知材料";
        }
        if (issue.StartsWith("UNKNOWN_SEGMENT_REFERENCE:", StringComparison.Ordinal))
        {
            return "环节引用了未知段落";
        }
        if (issue.StartsWith("UNKNOWN_PUBLIC_GROUP:", StringComparison.Ordinal))
        {
            return "环节引用了未知公开分组";
        }
        return issue;
    }
}
