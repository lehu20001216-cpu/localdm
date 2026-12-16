using System.IO;
using LocalDm.App;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.UiTests;

/// <summary>
/// 组合根（AppComposition）与重启续玩回归测试：不依赖已退役的 v1 WPF 视觉窗口。
/// </summary>
public sealed class AppCompositionTests
{
    [Fact]
    public async Task App_composition_routes_show_control_cues_to_the_tts_consumer()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var tts = new CueRecordingTts();
            using var composition = await AppComposition.CreateFromContextAsync(
                await SessionContext.OpenAsync(root.Path, CancellationToken.None),
                CancellationToken.None, ttsService: tts);
            await composition.CreateShellAsync(CancellationToken.None);

            var expected = new ShowControlCue(ShowControlCueKind.Sfx, "missing.wav");
            Assert.True(composition.ShowControlBus.TryPublish(expected));
            Assert.Equal(expected, await tts.CueReceived.Task.WaitAsync(TimeSpan.FromSeconds(2)));
        });
    }

    /// <summary>
    /// 重启后再翻开同一本就接着上次的进度；剧本库不挂「继续上一局」之类的提示（用户 11-21 要求）。
    /// </summary>
    [Fact]
    public async Task Reopening_the_same_script_after_restart_resumes_its_progress()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var dataRoot = root.Path;

            // 第一局：走到搜证就停下来
            using (var composition = await AppComposition.CreateFromContextAsync(
                await SessionContext.OpenAsync(dataRoot, CancellationToken.None),
                CancellationToken.None, ttsService: new SilentTts()))
            {
                var shell = await composition.CreateShellAsync(CancellationToken.None);
                var host = shell.Host;
                await host.LoadDemoAsync();
                await host.Session.ExecuteAsync(GameCommandType.Start);
                await host.Session.ExecuteAsync(GameCommandType.Advance);
            }

            // 重启：同一份数据根目录
            using (var composition = await AppComposition.CreateFromContextAsync(
                await SessionContext.OpenAsync(dataRoot, CancellationToken.None),
                CancellationToken.None, ttsService: new SilentTts()))
            {
                var shell = await composition.CreateShellAsync(CancellationToken.None);

                await shell.Host.LoadDemoAsync();
                await WaitForRenderAsync();

                Assert.Equal("搜证", shell.Host.Session.PhaseTitle);
                Assert.Equal(2, shell.Host.Session.Revision);
            }
        });
    }

    private static async Task WaitForRenderAsync()
    {
        await Task.Delay(120);
        await System.Windows.Threading.Dispatcher.CurrentDispatcher.InvokeAsync(
            () => { }, System.Windows.Threading.DispatcherPriority.ContextIdle);
        await Task.Delay(60);
    }

    private sealed class CueRecordingTts : ITtsService, IShowControlCueConsumer
    {
        public TaskCompletionSource<ShowControlCue> CueReceived { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public bool IsSpeaking => false;

        public IReadOnlyList<TtsVoice> GetChineseVoices() => [];

        public void HandleShowControlCue(ShowControlCue cue) => CueReceived.TrySetResult(cue);

        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;

        public void Stop() { }

        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
    }

    private sealed class TempRoot : IDisposable
    {
        public TempRoot()
        {
            Path = System.IO.Path.Combine(
                System.IO.Path.GetTempPath(),
                "localdm-composition-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(Path);
        }

        public string Path { get; }

        public void Dispose()
        {
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            try
            {
                Directory.Delete(Path, recursive: true);
            }
            catch (IOException)
            {
            }
        }
    }
}
