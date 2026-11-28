using System.Linq;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;

namespace LocalDm.App.Views;

/// <summary>
/// 设置页。游玩界面不再出现 caller key 输入与文档工具路径：
/// 语音、模型与可用性检查收在这里，日常只需要选一次。
/// </summary>
public partial class SetupView : UserControl
{
    public SetupView()
    {
        InitializeComponent();
        Unloaded += (_, _) => (DataContext as ViewModels.SetupViewModel)?.StopMicTest();
    }

    /// <summary>左侧分类锚点仅滚动页面，不更改设置的保存语义。</summary>
    private void OnSettingsCategoryClick(object sender, RoutedEventArgs e)
    {
        if (sender is Button { Tag: string targetName } selected && FindName(targetName) is FrameworkElement section)
        {
            foreach (var button in SettingsCategoryRail.Children.OfType<Button>())
            {
                if (ReferenceEquals(button, selected))
                    button.SetResourceReference(Control.BackgroundProperty, "Bubble");
                else
                    button.ClearValue(Control.BackgroundProperty);
                AutomationProperties.SetItemStatus(button, ReferenceEquals(button, selected) ? "当前分类" : string.Empty);
            }
            section.BringIntoView();
        }
    }
}
