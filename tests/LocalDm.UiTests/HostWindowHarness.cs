using System.IO;
using System.Windows;
using System.Windows.Media;
using LocalDm.App;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.UiTests;

/// <summary>
/// 供 v2 壳层运行时测试复用的真实组合根宿主窗口（只替换模型与扬声器）。
/// </summary>
internal static class HostWindowHarness
{
    internal static Task WithHostWindowAsync(Func<MainWindow, ShellViewModel, Task> check, bool physical200 = false) =>
        WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            using var shell = await TestShell.OpenAsync(root.Path);
            var window = new MainWindow { DataContext = shell.Shell, Width = 1280, Height = 720, ShowActivated = false };
            WpfRunner.ShowOffscreen(window);
            try
            {
                if (physical200)
                {
                    var dpi = VisualTreeHelper.GetDpi(window);
                    window.Width = 1280 / dpi.DpiScaleX;
                    window.Height = 720 / dpi.DpiScaleY;
                    var store = new SettingsStore(Path.Combine(root.Path, "settings.json"), Path.Combine(root.Path, "secrets"));
                    window.ApplyUiSettings(store, store.Load() with { UiScale = 2.0 / dpi.DpiScaleX });
                }
                await shell.WalkToChatAsync();
                await WaitForRenderAsync();
                window.UpdateLayout();
                await check(window, shell.Shell);
            }
            finally { window.Close(); }
        });

    private static async Task WaitForRenderAsync()
    {
        await Task.Delay(150);
        await System.Windows.Threading.Dispatcher.CurrentDispatcher.InvokeAsync(
            () => { }, System.Windows.Threading.DispatcherPriority.ContextIdle);
        await Task.Delay(80);
    }

    private sealed class TestShell : IDisposable
    {
        private readonly SessionContext _context;

        private TestShell(SessionContext context, ShellViewModel shell)
        {
            _context = context;
            Shell = shell;
        }

        public ShellViewModel Shell { get; }

        public static async Task<TestShell> OpenAsync(string root)
        {
            var context = await SessionContext.OpenAsync(root, CancellationToken.None);
            await context.Settings.SaveAsync(
                ToolSettings.Default with { ModelId = "ui-test-model", AutoRead = false, UiScale = 1.0 },
                CancellationToken.None);

            var tts = new SilentTts();
            var gateway = new EchoGateway();
            var director = new HostDirector(gateway, tts);
            var setup = new SetupViewModel(context.Settings, gateway, tts, director);
            var dispatcher = new CommandDispatcher(context.Store);
            var host = new HostViewModel(
                director,
                () => context.Settings.Load(),
                new HostIntentRouter(),
                dispatcher,
                context.Store,
                tts);
            var library = new LibraryViewModel(Path.Combine(root, "packages"));
            var shell = new ShellViewModel(library, setup, host);
            await shell.InitializeAsync(CancellationToken.None);
            return new TestShell(context, shell);
        }

        public async Task WalkToChatAsync()
        {
            Shell.ShowHostCommand.Execute(null);
            await Shell.Host.LoadDemoAsync();
            await Shell.Host.Session.ExecuteAsync(GameCommandType.Start);
            await WaitUntilAsync(() => !Shell.Host.IsBusy);

            Shell.Host.InputText = "大家都拿到角色本了，接下来做什么？";
            await Shell.Host.SendAsync();
            await WaitUntilAsync(() => !Shell.Host.IsBusy);
        }

        public void Dispose()
        {
            Shell.Host.Dispose();
            _context.Dispose();
        }
    }

    private static async Task WaitUntilAsync(Func<bool> condition)
    {
        for (var i = 0; i < 120 && !condition(); i++)
        {
            await Task.Delay(20);
        }
    }

    private sealed class EchoGateway : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["ui-test-model"]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult("这是界面验收用的合成主持文字，不含任何真实剧情。");
    }

    private sealed class TempRoot : IDisposable
    {
        public TempRoot()
        {
            Path = System.IO.Path.Combine(
                System.IO.Path.GetTempPath(),
                "localdm-shell-harness-" + Guid.NewGuid().ToString("N"));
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
