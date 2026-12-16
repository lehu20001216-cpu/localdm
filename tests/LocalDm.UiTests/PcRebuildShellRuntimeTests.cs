using System.IO;
using System.Text.Json;
using System.Windows.Media;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;

namespace LocalDm.UiTests;

public sealed class PcRebuildShellRuntimeTests
{
    [Fact]
    public Task SessionActionsUseExistingViewModelAndAuthoritativeRevision() =>
        UiScaleVisualTests.WithHostWindowAsync(async (_, shell) =>
        {
            var router = new PcShellCommandRouter(shell);
            var before = router.Snapshot();
            Assert.True(before.Session.HasSession);
            Assert.Equal(shell.Host.Session.Revision, before.Session.Revision);
            Assert.Equal(shell.Host.Session.Hint, before.Session.Guidance);
            Assert.True(shell.Host.Session.CanPauseResume);
            var request = new PcRequest(Guid.NewGuid(), Guid.NewGuid(), 0, PcCommand.SessionPauseResume, null);
            Assert.IsType<PcCommandReceipt>(router.Dispatch(request));
            var deadline = DateTime.UtcNow.AddSeconds(10);
            while (shell.Host.Session.Revision == before.Session.Revision && DateTime.UtcNow < deadline) await Task.Delay(30);
            Assert.True(shell.Host.Session.Revision > before.Session.Revision);
            var after = router.Snapshot();
            Assert.Equal(shell.Host.Session.SessionStateText, after.Session.State);
            Assert.Equal(shell.Host.Session.Revision, after.Session.Revision);
            Assert.Null(router.Dispatch(request with { Command = PcCommand.SessionStart }));
        });

    [Fact]
    public Task HostSnapshotProjectsCountdownStatus() =>
        UiScaleVisualTests.WithHostWindowAsync((_, shell) =>
        {
            var hostProperty = typeof(HostViewModel).GetProperty(nameof(HostViewModel.CountdownStatus));
            Assert.NotNull(hostProperty);
            hostProperty!.GetSetMethod(nonPublic: true)!.Invoke(shell.Host, ["倒计时 04:59"]);

            var snapshot = new PcShellCommandRouter(shell).Snapshot();
            var countdownProperty = snapshot.Host.GetType().GetProperty("CountdownStatus");
            Assert.NotNull(countdownProperty);
            Assert.Equal("倒计时 04:59", countdownProperty!.GetValue(snapshot.Host));
            return Task.CompletedTask;
        });

    [Fact]
    public Task SettingsDictationProjectionAndSaveUpdateSetupViewModel() =>
        UiScaleVisualTests.WithHostWindowAsync(async (_, shell) =>
        {
            var router = new PcShellCommandRouter(shell);
            if (shell.Setup.AvailableVoices.Count == 0)
            {
                shell.Setup.AvailableVoices.Add(new VoiceOption(new LocalDm.Core.Ports.TtsVoice { Name = "zh-CN-XiaoxiaoNeural", Culture = "zh-CN" }));
            }
            var initial = router.Snapshot();
            Assert.Equal(shell.Setup.HasDictation, initial.Setup.DictationAvailable);
            Assert.Equal(shell.Setup.DictationMode.ToString(), initial.Setup.DictationMode);
            Assert.Equal(shell.Setup.DictationVadSilenceMs, initial.Setup.DictationVadSilenceMs);
            Assert.Equal(shell.Setup.SelectedMicrophone, initial.Setup.DictationDevice);
            Assert.Contains(SetupViewModel.DefaultMicrophoneOption, initial.Setup.Microphones!);

            var refreshReq = new PcRequest(Guid.NewGuid(), Guid.NewGuid(), 0, PcCommand.SettingsRefreshMicrophones, null);
            Assert.IsType<PcCommandReceipt>(router.Dispatch(refreshReq));

            var modelId = LocalDm.Infrastructure.NativeCli.ModelCatalog.TryResolveSelection(shell.Setup.ModelId, null, out var _)
                ? shell.Setup.ModelId : "claude/sonnet-5.5";
            var voiceId = shell.Setup.AvailableVoices[0].Name;
            var saveReq = new PcRequest(Guid.NewGuid(), Guid.NewGuid(), 0, PcCommand.SettingsSave, null,
                Settings: new PcSettingsInput(modelId, voiceId, shell.Setup.AutoRead, shell.Setup.LightTheme,
                    shell.Setup.UiScale, shell.Setup.ContextWindowTokens, shell.Setup.ChatWidthMode.ToString(),
                    "PushToTalk", 1450, SetupViewModel.DefaultMicrophoneOption));
            Assert.IsType<PcCommandReceipt>(router.Dispatch(saveReq));

            var deadline = DateTime.UtcNow.AddSeconds(5);
            while (shell.Setup.Busy && DateTime.UtcNow < deadline) await Task.Delay(30);
            var after = router.Snapshot();
            Assert.Equal("PushToTalk", after.Setup.DictationMode);
            Assert.Equal(1450, after.Setup.DictationVadSilenceMs);
            Assert.Equal(SetupViewModel.DefaultMicrophoneOption, after.Setup.DictationDevice);
        });
    [Fact]
    public Task I17_RealWebView2HostRendersAuthoritativeStateAndPhysical200PercentChat() =>
        UiScaleVisualTests.WithHostWindowAsync(async (_, shell) =>
        {
            var assets = Path.Combine(WpfRunner.FindRepositoryRoot(), "apps", "pc-ui", "dist");
            Assert.True(File.Exists(Path.Combine(assets, "index.html")), "先运行 PC 前端构建，运行时测试不得跳过。");
            var profile = Path.Combine(Path.GetTempPath(), "Paletale-Dom-" + Guid.NewGuid().ToString("N"));
            var pc = new PcWebViewWindow(assets, profile, () => shell.Library.Packages.ToArray(), () => shell.Host.Session.Revision);
            pc.AttachShell(shell);
            try
            {
                WpfRunner.ShowOffscreen(pc);
                var dpi = VisualTreeHelper.GetDpi(pc);
                pc.Width = 1280 / dpi.DpiScaleX;
                pc.Height = 720 / dpi.DpiScaleY;
                pc.ApplyZoom(2 / dpi.DpiScaleX);
                await pc.InitializeBrowserAsync().WaitAsync(TimeSpan.FromSeconds(45));
                await pc.DocumentReady.WaitAsync(TimeSpan.FromSeconds(30));
                var browser = pc.Browser.CoreWebView2!;
                var deadline = DateTime.UtcNow.AddSeconds(15);
                string raw;
                do
                {
                    raw = await browser.ExecuteScriptAsync("""
                        (()=>{const chat=document.querySelector('[data-testid="chat-scroll"]');if(!chat)return null;
                        const r=chat.getBoundingClientRect();
                        const subtitle=document.querySelector('[data-testid="current-subtitle"]');
                        const composerEl=document.querySelector('[data-testid="composer"]');
                        const stage=document.getElementById('dm-v2');
                        let top=r.top,bottom=r.bottom;
                        if(stage&&subtitle&&composerEl){
                          const sr=subtitle.getBoundingClientRect();
                          const cr=composerEl.getBoundingClientRect();
                          if(r.height>0&&sr.height>0&&cr.top>sr.top){top=Math.min(r.top,sr.top);bottom=Math.max(r.bottom,sr.bottom,cr.top);}
                        }
                        return {visible:Math.max(0,Math.min(innerHeight,bottom)-Math.max(0,top)),
                        width:innerWidth,documentWidth:document.documentElement.scrollWidth,
                        composer:!!composerEl,
                        production:!!document.querySelector('[data-testid="production-app"]')};})()
                        """);
                    if (raw != "null") break;
                    await Task.Delay(100);
                } while (DateTime.UtcNow < deadline);
                Assert.NotEqual("null", raw);
                using var dom = JsonDocument.Parse(raw);
                var root = dom.RootElement;
                Assert.True(root.GetProperty("production").GetBoolean());
                Assert.True(root.GetProperty("composer").GetBoolean());
                Assert.True(root.GetProperty("visible").GetDouble() >= 140);
                Assert.True(root.GetProperty("documentWidth").GetDouble() <= root.GetProperty("width").GetDouble() + 1);
            }
            finally
            {
                pc.Close();
                try { Directory.Delete(profile, true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
            }
        });

    [Fact]
    public Task WindowDragCommandIsForwardedToHostWindowHandler() =>
        UiScaleVisualTests.WithHostWindowAsync((_, shell) =>
        {
            PcRequest? forwarded = null;
            var router = new PcShellCommandRouter(shell, windowCommands: req =>
            {
                forwarded = req;
                return req.Command == PcCommand.WindowDrag;
            });
            var receipt = Assert.IsType<PcCommandReceipt>(router.Dispatch(new PcRequest(Guid.NewGuid(), Guid.NewGuid(), 0, PcCommand.WindowDrag, null)));
            Assert.True(receipt.Accepted);
            Assert.Equal("WindowDrag", receipt.Command);
            Assert.NotNull(forwarded);
            Assert.Equal(PcCommand.WindowDrag, forwarded!.Command);
            return Task.CompletedTask;
        });
}
