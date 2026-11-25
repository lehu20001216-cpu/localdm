using System;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Threading.Tasks;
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
