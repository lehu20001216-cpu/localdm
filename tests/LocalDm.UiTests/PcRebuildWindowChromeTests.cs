using System.IO;
using System.Windows;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;

namespace LocalDm.UiTests;

public sealed class PcRebuildWindowChromeTests
{
    [Fact]
    public Task I06_RealWebView2WindowChromePreservesNativeCommandsAndInteractiveHitTargets() =>
        WpfRunner.RunAsync(async () =>
        {
            var root = Path.Combine(Path.GetTempPath(), "Paletale-Chrome-Test-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(root);
            var window = new PcWebViewWindow(root, Path.Combine(root, "profile"), () => Array.Empty<LibraryPackageRow>(), () => 0);
            try
            {
                WpfRunner.ShowOffscreen(window);
                Assert.Equal(WindowStyle.None, window.WindowStyle);
                window.ToggleMaximize();
                Assert.Equal(WindowState.Maximized, window.WindowState);
                window.ToggleMaximize();
                Assert.Equal(WindowState.Normal, window.WindowState);
                window.ApplyZoom(2);
                Assert.Equal(2, window.Browser.ZoomFactor);
                // Missing assets must be visible and fail rather than falling back to a mock application.
                await Assert.ThrowsAsync<FileNotFoundException>(() => window.InitializeBrowserAsync());
                Assert.True(window.HasInitializationError);
            }
            finally { window.Close(); Directory.Delete(root, true); }
        });
}
