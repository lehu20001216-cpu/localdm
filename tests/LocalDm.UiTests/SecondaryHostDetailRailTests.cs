using System;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using LocalDm.App;
using Xunit;
using static LocalDm.UiTests.PolishSource;

namespace LocalDm.UiTests;

public sealed class SecondaryHostDetailRailTests
{
    [Fact]
    public void Host_AllCommandSurfacesExposeOneReachableEntryPerActionAndPreserveStateGates()
    {
        var shell = Read("MainWindow.xaml");
        var stop = Named(shell, "RailStopButton");
        Assert.True(Has(stop, "Condition", "Binding", "{Binding Host.ShowStop}"));
        Assert.True(Has(stop, "Condition", "Binding", "{Binding IsHostActive}"));
        Assert.True(Has(stop, "Condition", "Binding", "{Binding Host.ShowConversation}"));
        Assert.Equal("{Binding StopCommand}", Attr(Named(View("Host"), "StopButton"), "Command"));
        foreach (var name in new[] { "ReleaseButton", "AdvanceButton" })
            Assert.True(Has(Named(shell, name), "Condition", "Binding", "{Binding ShowConversation}"));
        Assert.Equal("{Binding Session.SubmitVoteCommand}", Attr(Named(shell, "VoteButton"), "Command"));
        Assert.Equal("{Binding Session.RestartCommand}", Attr(Named(shell, "RestartButton"), "Command"));
    }

    [Fact]
    public async Task Host_TabletStatusCardReusesBoundedDetailKeyValueRowsWithoutTextOverlap()
    {
        var source = Named(Read("MainWindow.xaml"), "TabletStatusCard");
        var rows = source.Descendants().Where(e => Attr(e, "Style") == "{StaticResource DetailKeyValueRow}").ToArray();
        Assert.Equal(2, rows.Length);
        Assert.Same(rows[0].Parent, rows[1].Parent);
        Assert.Contains(rows, e => Attr(e, "Header") == "接入情况");
        Assert.Contains(rows, e => Attr(e, "Header") == "服务状态");
        await WpfRunner.RunAsync(() =>
        {
            var main = new MainWindow();
            try
            {
                var row = new HeaderedContentControl
                {
                    Header = "接入情况",
                    Content = "已连接 12345678901234567890 台设备，状态为Connected，连接信息需要完整换行显示。",
                    Style = Assert.IsType<Style>(main.FindResource("DetailKeyValueRow"))
                };
                row.Measure(new Size(248, double.PositiveInfinity));
                row.Arrange(new Rect(0, 0, 248, row.DesiredSize.Height));
                row.ApplyTemplate();
                row.UpdateLayout();
                var key = Assert.IsType<TextBlock>(row.Template.FindName("DetailKey", row));
                var value = Assert.IsType<TextBlock>(row.Template.FindName("DetailValue", row));
                var a = key.TransformToAncestor(row).TransformBounds(new Rect(0, 0, key.ActualWidth, key.ActualHeight));
                var b = value.TransformToAncestor(row).TransformBounds(new Rect(0, 0, value.ActualWidth, value.ActualHeight));
                Assert.False(a.IntersectsWith(b));
                Assert.True(b.Right <= 248.5 && b.Bottom <= row.ActualHeight + 0.5);
                Assert.Equal(TextWrapping.Wrap, value.TextWrapping);
                Assert.True(value.ActualHeight > 24);
            }
            finally { main.Close(); }
            return Task.CompletedTask;
        });
    }
}
