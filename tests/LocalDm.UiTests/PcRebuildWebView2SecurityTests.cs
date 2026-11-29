using System.IO;
using System.Text.Json;
using System.Windows;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;

namespace LocalDm.UiTests;

public sealed class PcRebuildWebView2SecurityTests
{
    [Fact]
    public Task I16_RealWebView2RejectsUnauthorizedNavigationAndCommands() => WpfRunner.RunAsync(async () =>
    {
        var root = Path.Combine(Path.GetTempPath(), "Paletale-WebView-Test-" + Guid.NewGuid().ToString("N"));
        var assets = Path.Combine(root, "assets");
        Directory.CreateDirectory(assets);
        File.WriteAllText(Path.Combine(assets, "index.html"), "<!doctype html><html><body>synthetic</body></html>");
        var calls = 0;
        var window = new PcWebViewWindow(assets, Path.Combine(root, "profile"),
            () => { calls++; return Array.Empty<LibraryPackageRow>(); }, () => 0);
        try
        {
            WpfRunner.ShowOffscreen(window);
            await window.InitializeBrowserAsync().WaitAsync(TimeSpan.FromSeconds(45));
            await window.DocumentReady.WaitAsync(TimeSpan.FromSeconds(30));
            var browser = window.Browser.CoreWebView2!;
            Assert.Equal(PcIpcGuard.DocumentUri, browser.Source);
            Assert.False(browser.Settings.AreHostObjectsAllowed);
            Assert.False(browser.Settings.AreDevToolsEnabled);
            Assert.False(browser.Settings.AreDefaultContextMenusEnabled);
            Assert.True(browser.Settings.IsNonClientRegionSupportEnabled);
            await browser.ExecuteScriptAsync("""
                window.responses=[];
                chrome.webview.addEventListener('message', e=>window.responses.push(e.data));
                const c=window.__paletaleContext;
                window.sendSynthetic=(command)=>chrome.webview.postMessage({version:1,requestId:crypto.randomUUID(),epoch:c.epoch,revision:c.revision,command,payload:{}});
                window.sendSynthetic('shell.exec');
                window.sendSynthetic('library.list');
                """);
            var until = DateTime.UtcNow.AddSeconds(5);
            while (calls == 0 && DateTime.UtcNow < until) await Task.Delay(30);
            Assert.Equal(1, calls);
            var replies = await browser.ExecuteScriptAsync("window.responses.length");
            while (replies == "0" && DateTime.UtcNow < until) { await Task.Delay(30); replies = await browser.ExecuteScriptAsync("window.responses.length"); }
            Assert.Equal("1", replies);
            await browser.ExecuteScriptAsync("location.href='https://invalid.example/'");
            await Task.Delay(250);
            Assert.Equal(PcIpcGuard.DocumentUri, browser.Source);
            await browser.ExecuteScriptAsync("window.open('https://invalid.example/')");
            await Task.Delay(100);
            Assert.Equal(PcIpcGuard.DocumentUri, browser.Source);
        }
        finally
        {
            window.Close();
            // Chromium releases the profile asynchronously. A busy temporary profile is not application data.
            try { Directory.Delete(root, true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }
    });
}
