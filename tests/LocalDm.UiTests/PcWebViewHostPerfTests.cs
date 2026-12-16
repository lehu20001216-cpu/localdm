using System.IO;
using System.Text.Json;
using System.Windows.Media;
using LocalDm.App;
using LocalDm.App.Demo;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.UiTests;

public sealed class PcWebViewHostPerfTests
{
    [Fact]
    public Task P1_10_RealBusyHostRejectsSecondIpcSendWithoutPersistingIt() => CheckFollowupAsync(false);

    [Fact]
    public Task Completed_text_accepts_one_followup_while_audio_is_still_playing() => CheckFollowupAsync(true);

    [Fact]
    public Task Desktop_send_command_also_interrupts_completed_narration() => CheckFollowupAsync(true, legacy: true);

    private static Task CheckFollowupAsync(bool interrupt, bool legacy = false) => WpfRunner.RunAsync(async () =>
    {
        using var root = new TempRoot();
        using var context = await SessionContext.OpenAsync(root.Path, CancellationToken.None);
        await context.Settings.SaveAsync(ToolSettings.Default with
        {
            ModelId = "claude/sonnet-5.5",
            AutoRead = interrupt,
        }, CancellationToken.None);

        var gateway = new GatedGateway();
        var tts = new TimedSilentTts(TimeSpan.FromMilliseconds(10));
        var director = new HostDirector(gateway, tts);
        var setup = new SetupViewModel(context.Settings, gateway, tts, director);
        var host = new HostViewModel(director, () => context.Settings.Load(), new HostIntentRouter(),
            new CommandDispatcher(context.Store), context.Store, tts);
        var library = new LibraryViewModel(Path.Combine(root.Path, "packages"));
        var shell = new ShellViewModel(library, setup, host);
        await shell.InitializeAsync(CancellationToken.None);
        shell.ShowHostCommand.Execute(null);
        await host.LoadDemoAsync();
        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !host.IsBusy, TimeSpan.FromSeconds(10));
        gateway.BlockNext = !interrupt;
        tts.HoldPlayback = interrupt;
        var preview = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        var published = new System.Collections.Concurrent.ConcurrentQueue<string>();
        host.PublicStreamUpdated += (_, update) =>
        {
            if (!update.Done) preview.TrySetResult(update.MessageId);
        };
        host.PublicMessageCommitted += (_, message) =>
        {
            published.Enqueue(message.MessageId);
        };
        Assert.NotNull(host.Session.Session);
        Assert.Equal("claude/sonnet-5.5", setup.ModelId);
        Assert.True(host.CanSendWithModel);

        var repo = new DirectoryInfo(AppContext.BaseDirectory);
        while (repo is not null && !File.Exists(Path.Combine(repo.FullName, "LocalDm.slnx"))) repo = repo.Parent;
        Assert.NotNull(repo);
        var assets = Path.Combine(repo!.FullName, "apps", "pc-ui", "dist");
        Assert.True(File.Exists(Path.Combine(assets, "index.html")), "先构建 PC 前端，再运行真实 WebView2 忙态拒发回归。");
        var pc = new PcWebViewWindow(assets, Path.Combine(root.Path, "webview-profile"),
            () => shell.Library.Packages.ToArray(), () => shell.Host.Session.Revision);
        pc.AttachShell(shell);
        try
        {
            WpfRunner.ShowOffscreen(pc);
            await pc.InitializeBrowserAsync().WaitAsync(TimeSpan.FromSeconds(45));
            await pc.DocumentReady.WaitAsync(TimeSpan.FromSeconds(30));
            var browser = pc.Browser.CoreWebView2!;
            await WaitForProductionHostAsync(browser, TimeSpan.FromSeconds(15));
            await browser.ExecuteScriptAsync("""
                window.__p110BusyRevision=null;
                window.chrome.webview.addEventListener('message',e=>{
                  if(e.data?.kind==='snapshot'&&e.data.data?.host?.isBusy)window.__p110BusyRevision=e.data.revision;
                });
                """);

            const string firstText = "合成首条：保持模型请求忙碌";
            var sent = await browser.ExecuteScriptAsync("""
                (()=>{const input=document.querySelector('textarea[aria-label="主持输入"]');
                if(!input)return 'missing-input';const set=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;
                set.call(input,'合成首条：保持模型请求忙碌');input.dispatchEvent(new Event('input',{bubbles:true}));
                requestAnimationFrame(()=>{const button=document.querySelector('button[aria-label="发送"]');
                window.__p110FirstSend=button&&!button.disabled?'clicked':'send-disabled';if(button&&!button.disabled)button.click();});return 'queued';})()
                """);
            Assert.Contains("queued", sent, StringComparison.Ordinal);
            if (interrupt)
            {
                await tts.Held.Task.WaitAsync(TimeSpan.FromSeconds(8));
                await WaitUntilAsync(() => host.IsSpeaking && host.CanSendWithModel, TimeSpan.FromSeconds(5));
                // The tablet must receive the final message with the same ID before TTS finishes.
                var id = await preview.Task.WaitAsync(TimeSpan.FromSeconds(5));
                await WaitUntilAsync(() => published.Contains(id), TimeSpan.FromSeconds(5));
                gateway.BlockNext = true;
                if (legacy)
                {
                    host.InputText = "朗读中追问";
                    Assert.True(host.SendCommand.CanExecute(null));
                    host.SendCommand.Execute(null);
                }
                else
                {
                    await WaitForSelectorAsync(browser, "button[aria-label='发送']", TimeSpan.FromSeconds(5));
                    await browser.ExecuteScriptAsync("""
                        (()=>{const input=document.querySelector('textarea[aria-label="主持输入"]');
                        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'朗读中追问');
                        input.dispatchEvent(new Event('input',{bubbles:true}));})()
                        """);
                    await WaitForSelectorAsync(browser, "button[aria-label='发送']:enabled", TimeSpan.FromSeconds(5));
                    await browser.ExecuteScriptAsync("""document.querySelector('button[aria-label="发送"]').click()""");
                }
                await gateway.Started.Task.WaitAsync(TimeSpan.FromSeconds(5));
                Assert.True(tts.Stopped);
                tts.Release.TrySetResult();
                await tts.Drained.Task.WaitAsync(TimeSpan.FromSeconds(5));
                Assert.True(host.IsGenerating);
                var rows = await ((IPublicMessageFeed)context.Store).ReadPublicMessagesAsync(
                    host.Session.Session!.SessionId, 0, 100, CancellationToken.None);
                Assert.Single(rows, m => m.Text == "朗读中追问");
                Assert.Single(rows, m => m.MessageId == id && m.Text == "合成主持回复。");
                return;
            }
            await gateway.Started.Task.WaitAsync(TimeSpan.FromSeconds(10));
            await WaitUntilAsync(() => host.IsBusy, TimeSpan.FromSeconds(5));

            string? revisionText = null;
            for (var attempt = 0; attempt < 100 && revisionText is null; attempt++)
            {
                var rawRevision = await browser.ExecuteScriptAsync("window.__p110BusyRevision");
                if (rawRevision != "null") revisionText = rawRevision;
                else await Task.Delay(50);
            }
            Assert.NotNull(revisionText);
            var currentRevision = long.Parse(revisionText!);
            await browser.ExecuteScriptAsync($"window.__p110Revision={currentRevision}");
            var queuedRejection = await browser.ExecuteScriptAsync("""
                (()=>{const id='54b60a4d-bb7f-4b24-bdf1-895268141297';
                const listener=e=>{if(e.data?.requestId!==id)return;window.chrome.webview.removeEventListener('message',listener);window.__p110Rejection=JSON.stringify(e.data);};
                window.chrome.webview.addEventListener('message',listener);const c=window.__paletaleContext;
                window.chrome.webview.postMessage({version:1,requestId:id,epoch:c.epoch,revision:window.__p110Revision,command:'host.send',
                payload:{text:'合成次条：忙态不应入库',modelId:'claude/sonnet-5.5',effort:'default'}});return 'queued';})()
                """);
            Assert.Contains("queued", queuedRejection, StringComparison.Ordinal);
            string? rejection = null;
            for (var attempt = 0; attempt < 100 && rejection is null; attempt++)
            {
                rejection = JsonSerializer.Deserialize<string>(await browser.ExecuteScriptAsync("window.__p110Rejection||null"));
                if (rejection is null) await Task.Delay(50);
            }
            Assert.NotNull(rejection);
            using var rejectionDoc = JsonDocument.Parse(rejection!);
            Assert.True(rejectionDoc.RootElement.TryGetProperty("ok", out _), rejection);
            Assert.False(rejectionDoc.RootElement.GetProperty("ok").GetBoolean());
            Assert.Equal("not-found-or-rejected", rejectionDoc.RootElement.GetProperty("error").GetString());

            var sessionId = host.Session.Session!.SessionId;
            var messages = await ((IPublicMessageFeed)context.Store).ReadPublicMessagesAsync(sessionId, 0, 100, CancellationToken.None);
            Assert.Contains(messages, message => message.Text == firstText);
            Assert.DoesNotContain(messages, message => message.Text == "合成次条：忙态不应入库");
        }
        finally
        {
            tts.Release.TrySetResult();
            gateway.Gate.TrySetResult();
            pc.Close();
            host.Dispose();
        }
    });

    [Fact]
    public Task P1_09_SettingsOpensFromProductionUiAndReturnsToHost() => WpfRunner.RunAsync(async () =>
    {
        using var root = new TempRoot();
        var context = await SessionContext.OpenAsync(root.Path, CancellationToken.None);
        using var composition = await AppComposition.CreateFromContextAsync(context, CancellationToken.None,
            ttsService: new TimedSilentTts(TimeSpan.FromSeconds(1)));
        var shell = await composition.CreateShellAsync(CancellationToken.None);
        shell.ShowHostCommand.Execute(null);

        var repo = new DirectoryInfo(AppContext.BaseDirectory);
        while (repo is not null && !File.Exists(Path.Combine(repo.FullName, "LocalDm.slnx"))) repo = repo.Parent;
        Assert.NotNull(repo);
        var assets = Path.Combine(repo!.FullName, "apps", "pc-ui", "dist");
        Assert.True(File.Exists(Path.Combine(assets, "index.html")), "先构建 PC 前端，再运行真实 WebView2 设置回归。");

        var pc = new PcWebViewWindow(assets, Path.Combine(root.Path, "webview-profile"),
            () => shell.Library.Packages.ToArray(), () => shell.Host.Session.Revision);
        pc.AttachShell(shell);
        try
        {
            WpfRunner.ShowOffscreen(pc);
            await pc.InitializeBrowserAsync().WaitAsync(TimeSpan.FromSeconds(45));
            await pc.DocumentReady.WaitAsync(TimeSpan.FromSeconds(30));
            var browser = pc.Browser.CoreWebView2!;
            await WaitForProductionHostAsync(browser, TimeSpan.FromSeconds(15));

            var opened = await browser.ExecuteScriptAsync("""
                (()=>{const button=[...document.querySelectorAll('button,[role="button"]')].find(x=>x.textContent?.trim()==='设置');
                if(!button)return 'missing-settings-entry';button.click();return 'clicked';})()
                """);
            Assert.Contains("clicked", opened, StringComparison.Ordinal);
            await WaitForSelectorAsync(browser, "[data-testid='settings-title']", TimeSpan.FromSeconds(10));

            var category = await browser.ExecuteScriptAsync("""
                (()=>{const button=document.querySelector('[data-testid="settings-nav-appearance"]');
                if(!button)return 'missing-appearance-category';button.click();return 'clicked';})()
                """);
            Assert.Contains("clicked", category, StringComparison.Ordinal);
            await WaitForSelectorAsync(browser, "[data-testid='settings-nav-appearance'][aria-pressed='true']", TimeSpan.FromSeconds(5));

            var returned = await browser.ExecuteScriptAsync("""
                (()=>{const button=[...document.querySelectorAll('[aria-label="主导航"] button,[aria-label="主导航"] [role="button"]')].find(x=>x.textContent?.trim()==='主持');
                if(!button)return 'missing-host-entry';button.click();return 'clicked';})()
                """);
            Assert.Contains("clicked", returned, StringComparison.Ordinal);
            await WaitForSelectorAsync(browser, "[data-testid='production-app'] [aria-label='主导航'] [aria-current='page']", TimeSpan.FromSeconds(10));
            var currentPage = await browser.ExecuteScriptAsync("document.querySelector('[aria-label=\"主导航\"] [aria-current=\"page\"]')?.textContent?.trim()||''");
            Assert.Contains("主持", currentPage, StringComparison.Ordinal);
        }
        finally
        {
            pc.Close();
        }
    });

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
            await shell.Host.Session.ExecuteAsync(GameCommandType.Start);
            await tts.FirstCompleted.Task.WaitAsync(TimeSpan.FromSeconds(20));
            await WaitUntilAsync(() => shell.Host.CanReplayPhaseScript, TimeSpan.FromSeconds(5));
            await Task.Delay(600);
            await browser.ExecuteScriptAsync("window.__p104.begin('speech')");
            await browser.ExecuteScriptAsync("document.querySelector('[aria-label=\"更多主持操作\"]')?.click()");
            await Task.Delay(100);
            var click = await browser.ExecuteScriptAsync("""
                (()=>{const button=[...document.querySelectorAll('button,[role="menuitem"]')].find(x=>x.textContent?.includes('重播本幕台词'));
                if(!button)return 'missing:'+JSON.stringify({buttons:[...document.querySelectorAll('button,[role="menuitem"]')].map(x=>x.textContent?.trim()).filter(Boolean),body:document.body.innerText.slice(0,1200)});
                if(button.disabled||button.getAttribute('aria-disabled')==='true')return 'disabled';button.click();return 'clicked';})()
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
            Assert.Contains(speech.GetProperty("states").EnumerateArray(), state => state.GetString() == "停止朗读");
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

    private static async Task WaitForSelectorAsync(Microsoft.Web.WebView2.Core.CoreWebView2 browser, string selector, TimeSpan timeout)
    {
        var escaped = System.Text.Json.JsonSerializer.Serialize(selector);
        var deadline = DateTime.UtcNow + timeout;
        while (DateTime.UtcNow < deadline)
        {
            if (await browser.ExecuteScriptAsync($"!!document.querySelector({escaped})") == "true") return;
            await Task.Delay(100);
        }
        Assert.Fail($"等待生产 PC 界面元素超时：{selector}");
    }

    private sealed class TimedSilentTts(TimeSpan duration) : ITtsService
    {
        public bool HoldPlayback { get; set; }
        public bool Stopped { get; private set; }
        public TaskCompletionSource Held { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Drained { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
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
            try
            {
                if (HoldPlayback)
                {
                    Held.TrySetResult();
                    await Release.Task; // Simulate the old audio callback arriving after the next send.
                    Drained.TrySetResult();
                }
                else await Task.Delay(duration, cancellationToken);
            }
            catch (OperationCanceledException) { throw; }
            finally { IsSpeaking = false; }
            FirstCompleted.TrySetResult();
        }

        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => SpeakAsync(item, voiceId, cancellationToken);
        public void Stop() { if (HoldPlayback && IsSpeaking) Stopped = true; }
    }

    private sealed class GatedGateway : IMagpieGateway
    {
        public TaskCompletionSource Started { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Gate { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public bool BlockNext { get; set; }
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["claude/sonnet-5.5"]);

        public async Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            if (!BlockNext) return "合成主持回复。";
            BlockNext = false;
            Started.TrySetResult();
            await Gate.Task.WaitAsync(cancellationToken);
            return "合成主持回复。";
        }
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
