using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Media;
using System.Windows.Threading;
using LocalDm.App.ViewModels;
using LocalDm.App.Views;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.UiTests;

public sealed class MarkdownRenderingTests
{
    [Fact]
    public async Task Host_message_renders_markdown_bold_without_literal_asterisks_while_keeping_raw_text()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var dbPath = Path.Combine(root.Path, "sessions.db");
            using var store = new SessionStore(dbPath);
            await store.InitializeAsync(CancellationToken.None);

            const string replyMarkdown = "请重点关注**保险箱密码**，计算 2 * 3 = 6，标识 my_clue_id。";
            var tts = new SilentTts();
            var settings = ToolSettings.Default with { ModelId = "ui-test-model", AutoRead = false };
            var host = new HostViewModel(
                new HostDirector(new FixedGateway(replyMarkdown), tts),
                () => settings,
                new HostIntentRouter(),
                new CommandDispatcher(store),
                store,
                tts);
            await host.LoadDemoAsync();

            var view = new HostView { DataContext = host };
            var window = new Window { Content = view, Width = 1200, Height = 800 };
            WpfRunner.ShowOffscreen(window);
            try
            {
                await WaitForRenderAsync();

                host.InputText = "有什么线索？";
                await host.SendAsync();
                await WaitUntilAsync(() => host.Messages.Any(m => m.IsHost && m.Text == replyMarkdown));
                await WaitForRenderAsync();

                var hostMessage = host.Messages.Last(m => m.IsHost);
                Assert.Equal(replyMarkdown, hostMessage.Text);

                var hostProseBlocks = FindVisualChildren<TextBlock>(view)
                    .Where(tb => tb.Name == "HostProse" && tb.IsVisible)
                    .ToList();
                Assert.NotEmpty(hostProseBlocks);

                var prose = hostProseBlocks[^1];
                var runs = prose.Inlines.OfType<Run>().ToList();
                var rendered = string.Concat(runs.Select(r => r.Text));

                Assert.DoesNotContain("**", rendered, StringComparison.Ordinal);
                Assert.Contains("2 * 3 = 6", rendered, StringComparison.Ordinal);
                Assert.Contains("my_clue_id", rendered, StringComparison.Ordinal);
                Assert.Contains(runs, r => r.Text == "保险箱密码" && r.FontWeight == FontWeights.Bold);
            }
            finally
            {
                window.Close();
            }
        });
    }

    private static IEnumerable<T> FindVisualChildren<T>(DependencyObject root) where T : DependencyObject
    {
        var count = VisualTreeHelper.GetChildrenCount(root);
        for (var i = 0; i < count; i++)
        {
            var child = VisualTreeHelper.GetChild(root, i);
            if (child is T match)
            {
                yield return match;
            }

            foreach (var nested in FindVisualChildren<T>(child))
            {
                yield return nested;
            }
        }
    }

    private static async Task WaitUntilAsync(Func<bool> condition)
    {
        for (var i = 0; i < 100 && !condition(); i++)
        {
            await Task.Delay(30);
        }

        Assert.True(condition(), "等待条件超时。");
    }

    private static async Task WaitForRenderAsync()
    {
        await Dispatcher.Yield(DispatcherPriority.Loaded);
        await Dispatcher.Yield(DispatcherPriority.ContextIdle);
    }

    private sealed class FixedGateway(string reply) : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["ui-test-model"]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult(reply);
    }

    private sealed class SilentTts : ITtsService
    {
        public bool IsSpeaking => false;

        public IReadOnlyList<TtsVoice> GetChineseVoices() =>
            [new TtsVoice { Name = "ui-test-voice", Culture = "zh-CN" }];

        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) =>
            Task.CompletedTask;

        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) =>
            Task.CompletedTask;

        public void Stop() { }
    }

    private sealed class TempRoot : IDisposable
    {
        public TempRoot()
        {
            Path = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "localdm-md-ui-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(Path);
        }

        public string Path { get; }

        public void Dispose()
        {
            if (Directory.Exists(Path))
            {
                Directory.Delete(Path, recursive: true);
            }
        }
    }
}
