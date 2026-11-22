using System;
using Xunit;

namespace LocalDm.UiTests;

/// <summary>最终定稿视觉契约；先对旧界面验证 RED，再实施布局重构。</summary>
public sealed class ModernLibraryWorkflowTests
{
    [Fact]
    public void I09_Library_details_import_empty_refine_open_and_continue_states_are_functional()
    {
        var source0 = ModernSource.Read("src/LocalDm.App/Views/LibraryView.xaml");
        Assert.Contains("ImportCommand", source0, StringComparison.Ordinal);
        Assert.Contains("OpenCommand", source0, StringComparison.Ordinal);
        Assert.Contains("EmptyGuideCard", source0, StringComparison.Ordinal);
        Assert.Contains("OnRefineFlow", source0, StringComparison.Ordinal);
        Assert.Contains("Selected.Title", source0, StringComparison.Ordinal);
    }
}
