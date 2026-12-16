using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using LocalDm.App;
using Xunit;

namespace LocalDm.UiTests;

public sealed class SecondaryHostDetailRailTests
{
    [Fact]
    public async Task Host_TabletStatusCardReusesBoundedDetailKeyValueRowsWithoutTextOverlap()
    {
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
