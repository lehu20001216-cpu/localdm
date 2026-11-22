using System.Windows;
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
    }

    /// <summary>左侧分类锚点仅滚动页面，不更改设置的保存语义。</summary>
    private void OnSettingsCategoryClick(object sender, RoutedEventArgs e)
    {
        if (sender is Button { Tag: string targetName } && FindName(targetName) is FrameworkElement section)
            section.BringIntoView();
    }
}
