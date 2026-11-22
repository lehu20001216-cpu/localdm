using System;
using Xunit;

namespace LocalDm.UiTests;

/// <summary>最终定稿视觉契约；先对旧界面验证 RED，再实施布局重构。</summary>
public sealed class ModernLibraryGridTests
{
    [Fact]
    public void I08_Wide_cover_library_grid_selection_and_responsive_columns_match_design()
    {
        var source0 = ModernSource.Read("src/LocalDm.App/Views/LibraryView.xaml");
        Assert.Contains("PackageList", source0, StringComparison.Ordinal);
        Assert.Contains("UniformGrid", source0, StringComparison.Ordinal);
        Assert.Contains("Columns=\"3\"", source0, StringComparison.Ordinal);
        Assert.Contains("CoverThumbnail", source0, StringComparison.Ordinal);
        Assert.Contains("Selected, Mode=TwoWay", source0, StringComparison.Ordinal);
    }
}
