using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using LocalDm.App.ViewModels;

namespace LocalDm.App.Views;

public partial class LibraryView : UserControl
{
    public LibraryView()
    {
        InitializeComponent();
        Loaded += (_, _) => ApplyResponsiveLayout();
    }

    private void OnLibraryWorkspaceSizeChanged(object sender, SizeChangedEventArgs e) => ApplyResponsiveLayout();

    private void OnPackageListSizeChanged(object sender, SizeChangedEventArgs e) => ApplyResponsiveLayout();

    /// <summary>根据真实可用逻辑宽度调整卡片列数；高 UI Scale 时保留底部打开入口。</summary>
    private void ApplyResponsiveLayout()
    {
        if (!IsLoaded || LibraryWorkspace is null || PackageList is null)
            return;

        var compact = LibraryWorkspace.ActualWidth < 920;
        var hasPackages = DataContext is LibraryViewModel { HasPackages: true };
        LibraryDetailsPanel.Visibility = !compact && hasPackages ? Visibility.Visible : Visibility.Collapsed;
        OpenButton.Visibility = compact && hasPackages ? Visibility.Visible : Visibility.Collapsed;

        var width = LibraryWorkspace.ActualWidth - (compact ? 48 : 368);
        var columns = width >= 830 ? 3 : width >= 550 ? 2 : 1;
        if (FindGrid(PackageList) is { } grid && grid.Columns != columns)
            grid.Columns = columns;
    }

    private static UniformGrid? FindGrid(DependencyObject root)
    {
        if (root is UniformGrid grid)
            return grid;
        for (var i = 0; i < VisualTreeHelper.GetChildrenCount(root); i++)
        {
            var candidate = FindGrid(VisualTreeHelper.GetChild(root, i));
            if (candidate is not null)
                return candidate;
        }
        return null;
    }

    private void OnRefineSelectedFlow(object sender, RoutedEventArgs e)
    {
        if (DataContext is LibraryViewModel { Selected: { } row } library)
            library.RequestFlowRefine(row);
    }

    /// <summary>选中行中的重新整理流程，沿用原有事件和业务处理。</summary>
    private void OnRefineFlow(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { DataContext: LibraryPackageRow row }
            && DataContext is LibraryViewModel library)
            library.RequestFlowRefine(row);
    }
}
