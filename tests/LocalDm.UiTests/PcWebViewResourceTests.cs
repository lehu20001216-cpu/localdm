using System.IO;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;

namespace LocalDm.UiTests;

public sealed class PcWebViewResourceTests
{
    /// <summary>必须用真 WebView2：域名一旦被文件夹映射接管，头像和录音的请求到不了程序，只有真浏览器会暴露。</summary>
    [Fact]
    public Task Seat_images_and_audio_reach_the_host() => WpfRunner.RunAsync(async () =>
    {
        var root = Directory.CreateTempSubdirectory("Paletale-WebView-Test-").FullName;
        var assets = Path.Combine(root, "pc-ui");
        Directory.CreateDirectory(assets);
        File.WriteAllText(Path.Combine(assets, "index.html"), "<!doctype html><html><body>synthetic</body></html>");
        var window = new PcWebViewWindow(assets, Path.Combine(root, "profile"),
            () => Array.Empty<LibraryPackageRow>(), () => 0,
            audio: path => path == "/audio/recording/known" ? new PcAudioPayload("audio/wav", [1, 2, 3]) : null);
        try
        {
            WpfRunner.ShowOffscreen(window);
            await window.InitializeBrowserAsync().WaitAsync(TimeSpan.FromSeconds(45));
            await window.DocumentReady.WaitAsync(TimeSpan.FromSeconds(30));
            var browser = window.Browser.CoreWebView2!;
            await browser.ExecuteScriptAsync("""
                window.result='';
                Promise.all(['/audio/recording/known','/seat-image/unknown','/other.txt']
                    .map(path=>fetch(path).then(r=>r.status,()=>'unreachable')))
                    .then(all=>window.result=all.join());
                """);
            var until = DateTime.UtcNow.AddSeconds(10);
            string result;
            do
            {
                await Task.Delay(30);
                result = await browser.ExecuteScriptAsync("window.result");
            } while (result == "\"\"" && DateTime.UtcNow < until);

            Assert.Equal("\"200,404,403\"", result);
        }
        finally
        {
            window.Close();
            // Chromium 异步释放临时配置目录，删不掉不影响结果。
            try { Directory.Delete(root, true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }
    });
}
