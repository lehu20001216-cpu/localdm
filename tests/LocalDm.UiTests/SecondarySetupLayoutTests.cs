using System;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Threading.Tasks;
using LocalDm.App.Controls;
using LocalDm.App.Views;
using Xunit;
using static LocalDm.UiTests.PolishSource;

namespace LocalDm.UiTests;

public sealed class SecondarySetupLayoutTests
{
    [Fact]
    public void Setup_AllActiveBusinessInputControlsReuseSettingRowsWithLabelsAndDescriptions()
    {
        var setup = View("Setup");
        var inputs = setup.Descendants().Where(e => e.Name.LocalName is "ComboBox" or "TextBox" or "PasswordBox").ToArray();
        Assert.NotEmpty(inputs);
        Assert.All(inputs, input =>
        {
            var row = Assert.Single(input.Ancestors(), e => e.Name.LocalName == "SettingRowGrid");
            Assert.Contains(row.Elements(), e => Attr(e, "Grid.Column") == "0" &&
                e.Descendants().Count(t => t.Name.LocalName == "TextBlock") >= 2);
            Assert.Contains(input.AncestorsAndSelf(), e => e.Parent == row && Attr(e, "Grid.Column") == "1");
        });
    }

    [Fact]
    public async Task Setup_AllSettingRowsShareControlColumnWidthAlignmentAndResponsiveBounds()
    {
        await WpfRunner.RunAsync(async () =>
        {
            var view = new SetupView();
            var model = Assert.IsType<ComboBox>(view.FindName("NativeModelSelector"));
            var context = Assert.IsType<TextBox>(view.FindName("ContextWindowBox"));
            var voice = Assert.IsType<ComboBox>(view.FindName("VoiceSelector"));
            var window = new Window { Content = view, Width = 1280, Height = 720, ShowActivated = false };
            WpfRunner.ShowOffscreen(window);
            try
            {
                window.UpdateLayout();
                Assert.Equal(220d, model.ActualWidth, 0);
                Assert.Equal(220d, context.ActualWidth, 0);
                Assert.Equal(220d, voice.ActualWidth, 0);
                Assert.Equal(36d, model.ActualHeight, 0);
                Assert.Equal(36d, context.ActualHeight, 0);
                var x = model.TransformToAncestor(view).Transform(new Point()).X;
                var tolerance = 1 / VisualTreeHelper.GetDpi(view).DpiScaleX;
                Assert.InRange(Math.Abs(context.TransformToAncestor(view).Transform(new Point()).X - x), 0, tolerance);
                Assert.InRange(Math.Abs(voice.TransformToAncestor(view).Transform(new Point()).X - x), 0, tolerance);
                window.Width = 640;
                await Task.Delay(100);
                window.UpdateLayout();
                Assert.True(model.ActualWidth > 0 && model.ActualWidth < 220);
                foreach (var field in new FrameworkElement[] { model, context, voice })
                {
                    var rect = field.TransformToAncestor(view).TransformBounds(new Rect(0, 0, field.ActualWidth, field.ActualHeight));
                    Assert.True(rect.Left >= -tolerance && rect.Right <= view.ActualWidth + tolerance);
                }
            }
            finally { window.Close(); }
        });
    }

    [Fact]
    public async Task I05_Setup_AllSettingRowsMeetRuntime400_220_36DipContractAcrossConfigurationStates()
    {
        await WpfRunner.RunAsync(async () =>
        {
            var view = new SetupView();
            var window = new Window { Content = view, Width = 1500, Height = 900, ShowActivated = false };
            WpfRunner.ShowOffscreen(window);
            try
            {
                // 展开全部高级设置并模拟服务已开启，不启动真实平板服务。
                var tablet = Assert.IsType<Border>(view.FindName("TabletConnectionSection"));
                tablet.DataContext = new { IsRunning = true, Status = "合成状态", Addresses = new[] { "http://localhost:5188/" } };
                foreach (var expander in VisualDescendants(view).OfType<Expander>().ToArray())
                    expander.IsExpanded = true;
                await Task.Delay(100);
                window.UpdateLayout();
                var rows = VisualDescendants(view).OfType<SettingRowGrid>()
                    .Where(row => row.IsVisible).ToArray();
                Assert.Equal(23, rows.Length);
                var tolerance = 1 / VisualTreeHelper.GetDpi(view).DpiScaleX;
                foreach (var row in rows)
                {
                    Assert.Equal(2, row.ColumnDefinitions.Count);
                    Assert.InRange(row.ColumnDefinitions[0].ActualWidth, 400 - tolerance, 400 + tolerance);
                    Assert.InRange(row.ColumnDefinitions[1].ActualWidth, 220 - tolerance, 220 + tolerance);
                    Assert.InRange(row.ControlWidth, 220 - tolerance, 220 + tolerance);
                }

                foreach (var name in new[] { "ModelSelector", "NativeModelSelector", "ContextWindowBox",
                    "VoiceSelector", "CloudVoiceModelSelector", "CloudVoiceIdBox", "CloudVoiceKeyBox",
                    "VadSilenceBox", "MicDeviceSelector", "UiScaleSlider", "TabletAddressSelector", "MineruBox", "OcrPythonBox" })
                {
                    var input = Assert.IsAssignableFrom<FrameworkElement>(view.FindName(name));
                    Assert.True(input.IsVisible, name);
                    Assert.InRange(input.ActualWidth, 220 - tolerance, 220 + tolerance);
                    Assert.InRange(input.ActualHeight, 36 - tolerance, 36 + tolerance);
                }
                window.Width = 640;
                await Task.Delay(100);
                window.UpdateLayout();
                foreach (var row in rows)
                {
                    Assert.True(row.ControlWidth > 0 && row.ControlWidth < 220);
                    Assert.True(row.ColumnDefinitions[0].ActualWidth + row.ColumnDefinitions[1].ActualWidth
                        <= row.ActualWidth + tolerance);
                }
            }
            finally { window.Close(); }
        });
    }

    [Fact]
    public Task I06_Setup_SectionHeadersRowsAndTabletStatusCardNeverOverlapAcrossResponsiveStates() =>
        WpfRunner.RunAsync(async () =>
        {
            var view = new SetupView();
            var window = new Window { Content = view, Width = 1280, Height = 720, ShowActivated = false };
            WpfRunner.ShowOffscreen(window);
            try
            {
                var tablet = Assert.IsType<Border>(view.FindName("TabletConnectionSection"));
                tablet.DataContext = new { IsRunning = true, Status = "合成状态", Addresses = new[] { "http://localhost:5188/" } };
                foreach (var expander in VisualDescendants(view).OfType<Expander>().ToArray()) expander.IsExpanded = true;
                foreach (var width in new[] { 1280d, 640d })
                {
                    window.Width = width;
                    await Task.Delay(100);
                    window.UpdateLayout();
                    foreach (var row in VisualDescendants(view).OfType<SettingRowGrid>().Where(r => r.IsVisible))
                    {
                        var left = Assert.Single(row.Children.OfType<FrameworkElement>(), e => Grid.GetColumn(e) == 0);
                        var right = Assert.Single(row.Children.OfType<FrameworkElement>(), e => Grid.GetColumn(e) == 1);
                        var a = left.TransformToAncestor(row).TransformBounds(new Rect(left.RenderSize));
                        var b = right.TransformToAncestor(row).TransformBounds(new Rect(right.RenderSize));
                        var overlap = Rect.Intersect(a, b);
                        Assert.True(overlap.IsEmpty || overlap.Width <= 1 / VisualTreeHelper.GetDpi(row).DpiScaleX);
                    }
                }
            }
            finally { window.Close(); }
        });

    private static System.Collections.Generic.IEnumerable<DependencyObject> VisualDescendants(DependencyObject root)
    {
        for (var i = 0; i < VisualTreeHelper.GetChildrenCount(root); i++)
        {
            var child = VisualTreeHelper.GetChild(root, i);
            yield return child;
            foreach (var descendant in VisualDescendants(child)) yield return descendant;
        }
    }

    [Fact]
    public void Setup_AllGroupsAndAdvancedSubgroupsReuseFlatSectionHeaders()
    {
        var setup = View("Setup");
        var headers = setup.Descendants().Where(e => Attr(e, "Style") == "{StaticResource FlatSectionHeader}").ToArray();
        Assert.Equal(9, headers.Length);
        Assert.All(headers, h =>
        {
            Assert.Equal("HeaderedContentControl", h.Name.LocalName);
            Assert.False(string.IsNullOrWhiteSpace(Attr(h, "Header")));
            Assert.True(Has(h, "Path", "Style", "{StaticResource LinearIcon}"));
        });
        Assert.DoesNotContain(setup.Descendants(), e => Attr(e, "Style") == "{StaticResource Eyebrow}");
    }
}
