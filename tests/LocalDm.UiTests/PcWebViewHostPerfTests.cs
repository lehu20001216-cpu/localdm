using System.IO;
using System.Text.Json;
using System.Windows.Media;
using LocalDm.App;
using LocalDm.App.Demo;
using LocalDm.App.PcUi;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.UiTests;

public sealed class PcWebViewHostPerfTests
{
    [Fact]
    public Task P1_04_ProductionHostReplayUsesRealIpcAndUpdatesSubtitle() => WpfRunner.RunAsync(async () =>
    {
        using var root = new TempRoot();
        var context = await SessionContext.OpenAsync(root.Path, CancellationToken.None);
        var tts = new TimedSilentTts(TimeSpan.FromSeconds(12));
        using var composition = await AppComposition.CreateFromContextAsync(context, CancellationToken.None, ttsService: tts);
        var shell = await composition.CreateShellAsync(CancellationToken.None);
        await shell.Host.LoadPackageAsync(CreateSyntheticPackage());
        shell.ShowHostCommand.Execute(null);

        var repo = new DirectoryInfo(AppContext.BaseDirectory);
        while (repo is not null && !File.Exists(Path.Combine(repo.FullName, "LocalDm.slnx"))) repo = repo.Parent;
        Assert.NotNull(repo);
        var assets = Path.Combine(repo!.FullName, "apps", "pc-ui", "dist");
        Assert.True(File.Exists(Path.Combine(assets, "index.html")), "先构建 PC 前端，再运行真实 WebView2 回归采样。");

        var profile = Path.Combine(root.Path, "webview-profile");
        var pc = new PcWebViewWindow(assets, profile, () => shell.Library.Packages.ToArray(), () => shell.Host.Session.Revision);
        pc.AttachShell(shell);
        try
        {
            var dpi = VisualTreeHelper.GetDpi(pc);
            pc.Width = 1000 / dpi.DpiScaleX;
            pc.Height = 667 / dpi.DpiScaleY;
            WpfRunner.ShowOffscreen(pc);
            await pc.InitializeBrowserAsync().WaitAsync(TimeSpan.FromSeconds(45));
            await pc.DocumentReady.WaitAsync(TimeSpan.FromSeconds(30));
            var browser = pc.Browser.CoreWebView2!;

            await WaitForProductionHostAsync(browser, TimeSpan.FromSeconds(15));
            await Task.Delay(TimeSpan.FromSeconds(2));
            await browser.ExecuteScriptAsync(MeasurementScript);
            await Task.Delay(TimeSpan.FromSeconds(5));
            await browser.ExecuteScriptAsync("window.__p104.stop()");
            await shell.Host.Session.ExecuteAsync(GameCommandType.Start, null, null);
            await tts.FirstCompleted.Task.WaitAsync(TimeSpan.FromSeconds(20));
            await WaitUntilAsync(() => shell.Host.CanReplayPhaseScript, TimeSpan.FromSeconds(5));
            await Task.Delay(600);
            await browser.ExecuteScriptAsync("window.__p104.begin('speech')");
            await browser.ExecuteScriptAsync("document.querySelector('[aria-label=\"更多主持操作\"]')?.click()");
            await Task.Delay(100);
            var click = await browser.ExecuteScriptAsync("""
                (()=>{const button=[...document.querySelectorAll('button')].find(x=>x.textContent?.includes('重播本幕台词'));
                if(!button)return 'missing:'+JSON.stringify({buttons:[...document.querySelectorAll('button')].map(x=>x.textContent?.trim()).filter(Boolean),body:document.body.innerText.slice(0,1200)});
                if(button.disabled)return 'disabled';button.click();return 'clicked';})()
                """);
            Assert.Contains("clicked", click, StringComparison.Ordinal);
            await tts.ReplayStarted.Task.WaitAsync(TimeSpan.FromSeconds(5));
            await Task.Delay(TimeSpan.FromSeconds(8));

            var sample = await ReadSampleAsync(browser);
            var speech = sample.GetProperty("speech");
            Assert.True(sample.GetProperty("longTaskObserverSupported").GetBoolean());
            Assert.True(sample.GetProperty("idle").GetProperty("durationMs").GetDouble() >= 4900);
            Assert.True(speech.GetProperty("durationMs").GetDouble() >= 8000);
            Assert.True(speech.GetProperty("frames").GetInt32() > 0);
            Assert.Contains(speech.GetProperty("states").EnumerateArray(), state => state.GetString() == "主持人正在朗读");
            Assert.Contains(speech.GetProperty("subtitles").EnumerateArray(), text => text.GetString() == SyntheticLine);
            Assert.Equal(2, tts.SpeakCount);

            var outputPath = Environment.GetEnvironmentVariable("LOCALDM_P1_04_EVIDENCE_PATH");
            if (!string.IsNullOrWhiteSpace(outputPath))
            {
                var evidence = new
                {
                    sampledAt = DateTimeOffset.Now,
                    target = "production React Host in PcWebViewWindow",
                    viewport = sample.GetProperty("viewport"),
                    devicePixelRatio = sample.GetProperty("devicePixelRatio").GetDouble(),
                    commandPath = "React replay button -> WebMessageReceived -> PcShellCommandRouter host.replay-script -> HostViewModel -> injected silent TTS",
                    syntheticSubtitle = SyntheticLine,
                    ttsSpeakCount = tts.SpeakCount,
                    idle = sample.GetProperty("idle"),
                    speech = sample.GetProperty("speech"),
                    longTaskObserverSupported = sample.GetProperty("longTaskObserverSupported").GetBoolean(),
                };
                Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(outputPath))!);
                await File.WriteAllTextAsync(outputPath, JsonSerializer.Serialize(evidence, new JsonSerializerOptions { WriteIndented = true }));
            }
        }
        finally
        {
            pc.Close();
        }
    });

    private const string SyntheticLine = "合成台词：请检查这句字幕与静音朗读状态。";

    private static ScriptPackage CreateSyntheticPackage()
    {
        var demo = DemoPackage.Create();
        var phases = demo.Phases.ToArray();
        phases[0] = phases[0] with { VerbatimSpeech = SyntheticLine, ScriptedSequence = [] };
        return demo with
        {
            PackageId = "p1-04-synthetic-" + Guid.NewGuid().ToString("N"),
            Version = "1",
            ManifestHash = new string('a', 64),
            Title = "P1-04 合成采样剧本",
            Phases = phases,
        };
    }

    private const string MeasurementScript = """
        (()=>{
          const m=window.__p104={phase:'idle',phaseStarted:performance.now(),last:null,idle:{gaps:[],states:[],subtitles:[]},speech:{gaps:[],states:[],subtitles:[]},longTaskObserverSupported:PerformanceObserver.supportedEntryTypes.includes('longtask')};
          m.begin=name=>{m.phase=name;m.phaseStarted=performance.now();m.last=null};m.stop=()=>{m[m.phase].durationMs=performance.now()-m.phaseStarted;m.phase='transition';m.last=null};
          const frame=now=>{const b=m[m.phase];if(b){if(m.last!==null)b.gaps.push(now-m.last);b.durationMs=now-m.phaseStarted;const wave=document.querySelector('[data-testid="host-speech-wave"]');const state=wave?.getAttribute('aria-label')||'idle';const subtitle=document.querySelector('[data-testid="current-speech-sentence"]')?.textContent?.trim()||'';if(b.states.at(-1)!==state)b.states.push(state);if(subtitle&&b.subtitles.at(-1)!==subtitle)b.subtitles.push(subtitle);}m.last=now;requestAnimationFrame(frame)};
          if(m.longTaskObserverSupported)new PerformanceObserver(list=>{const b=m[m.phase];if(b)for(const entry of list.getEntries())b.longTasks=(b.longTasks||[]).concat(entry.duration)}).observe({type:'longtask'});
          requestAnimationFrame(frame);
          window.__p104Read=()=>{const out={longTaskObserverSupported:m.longTaskObserverSupported,viewport:[innerWidth,innerHeight],devicePixelRatio};for(const key of ['idle','speech']){const gaps=m[key].gaps.slice().sort((a,b)=>a-b);const percentile=p=>gaps.length?gaps[Math.min(gaps.length-1,Math.floor((gaps.length-1)*p))]:null;out[key]={durationMs:m[key].durationMs,frames:gaps.length,frameGapMs:{p50:percentile(.5),p95:percentile(.95),p99:percentile(.99),max:gaps.length?gaps[gaps.length-1]:null},longTasks:(m[key].longTasks||[]).length,longTaskMs:(m[key].longTasks||[]).reduce((a,b)=>a+b,0),states:m[key].states,subtitles:m[key].subtitles};}return out};
        })()
        """;

    private static async Task<JsonElement> ReadSampleAsync(Microsoft.Web.WebView2.Core.CoreWebView2 browser)
    {
        using var doc = JsonDocument.Parse(await browser.ExecuteScriptAsync("window.__p104Read()"));
        return doc.RootElement.Clone();
    }

    private static async Task WaitUntilAsync(Func<bool> condition, TimeSpan timeout)
    {
        var deadline = DateTime.UtcNow + timeout;
        while (!condition() && DateTime.UtcNow < deadline) await Task.Delay(30);
        Assert.True(condition(), "等待宿主固定台词朗读结束、重播操作恢复可用超时。");
    }

    private static async Task WaitForProductionHostAsync(Microsoft.Web.WebView2.Core.CoreWebView2 browser, TimeSpan timeout)
    {
        var deadline = DateTime.UtcNow + timeout;
        while (DateTime.UtcNow < deadline)
        {
            if (await browser.ExecuteScriptAsync("!!document.querySelector('[data-testid=production-app]')&&!!document.querySelector('[data-testid=topbar]')") == "true") return;
            await Task.Delay(100);
        }
        Assert.Fail("生产 React 主持树未在 WebView2 中就绪。");
    }

    private sealed class TimedSilentTts(TimeSpan duration) : ITtsService
    {
        private int _speakCount;
        public int SpeakCount => Volatile.Read(ref _speakCount);
        public bool IsSpeaking { get; private set; }
        public TaskCompletionSource FirstCompleted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource ReplayStarted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [new TtsVoice { Name = "p1-04-silent", Culture = "zh-CN" }];

        public async Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken)
        {
            Interlocked.Increment(ref _speakCount);
            IsSpeaking = true;
            if (SpeakCount == 2) ReplayStarted.TrySetResult();
            try { await Task.Delay(duration, cancellationToken); }
            catch (OperationCanceledException) { throw; }
            finally { IsSpeaking = false; }
            FirstCompleted.TrySetResult();
        }

        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => SpeakAsync(item, voiceId, cancellationToken);
        public void Stop() { }
    }

    private sealed class TempRoot : IDisposable
    {
        public TempRoot()
        {
            Path = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "localdm-p1-04-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(Path);
        }
        public string Path { get; }
        public void Dispose()
        {
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            try { Directory.Delete(Path, true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }
    }
}
