using System.IO;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.UiTests;

/// <summary>
/// 设置页命令可执行状态通知测试。
/// </summary>
public sealed class SetupViewTests
{
    [Fact]
    public async Task Advanced_section_shows_fixed_prompts_read_only()
    {
        await WpfRunner.RunAsync(() =>
        {
            using var root = new TempRoot();
            var settingsPath = Path.Combine(root.Path, "settings.json");
            var secretsDir = Path.Combine(root.Path, "secrets");
            var store = new SettingsStore(settingsPath, secretsDir);
            var gateway = new StubGateway();
            var tts = new SilentTts();
            var director = new HostDirector(gateway, tts);
            var setup = new SetupViewModel(store, gateway, tts, director);

            Assert.Equal(HostNarration.FixedPromptTemplate, setup.HostPromptText);
            Assert.Contains("你是《{剧本名}》", setup.HostPromptText, StringComparison.Ordinal);
            Assert.Equal(LocalDm.Core.Import.FlowDrafter.Prompt, setup.FlowDraftPromptText);

            var view = new LocalDm.App.Views.SetupView { DataContext = setup };
            foreach (var name in new[] { "HostPromptBox", "FlowPromptBox" })
            {
                var box = Assert.IsType<System.Windows.Controls.TextBox>(view.FindName(name));
                Assert.True(box.IsReadOnly);
            }

            return Task.CompletedTask;
        });
    }

    [Fact]
    public async Task Editable_model_selector_displays_text_without_clipping()
    {
        await WpfRunner.RunAsync(() =>
        {
            using var root = new TempRoot();
            var store = new SettingsStore(
                Path.Combine(root.Path, "settings.json"),
                Path.Combine(root.Path, "secrets"));
            var gateway = new StubGateway();
            var tts = new SilentTts();
            var director = new HostDirector(gateway, tts);
            var setup = new SetupViewModel(store, gateway, tts, director);
            setup.AvailableModels.Add("test-model");
            setup.ModelId = "test-model";

            var view = new LocalDm.App.Views.SetupView { DataContext = setup };
            var window = new System.Windows.Window
            {
                Content = view,
                Width = 900,
                Height = 700,
                ShowInTaskbar = false,
                WindowStyle = System.Windows.WindowStyle.None,
                Left = -20000,
                Top = -20000
            };
            window.Show();
            try
            {
                view.UpdateLayout();
                var selector = Assert.IsType<System.Windows.Controls.ComboBox>(view.FindName("ModelSelector"));
                selector.ApplyTemplate();
                selector.UpdateLayout();
                var editBox = Assert.IsType<System.Windows.Controls.TextBox>(
                    selector.Template.FindName("PART_EditableTextBox", selector));
                Assert.Equal(System.Windows.Visibility.Visible, editBox.Visibility);
                Assert.Equal("test-model", editBox.Text);
                Assert.True(editBox.ActualHeight >= 18, $"PART_EditableTextBox 高度过小: {editBox.ActualHeight}");
                var host = Assert.IsAssignableFrom<System.Windows.FrameworkElement>(
                    editBox.Template.FindName("PART_ContentHost", editBox));
                Assert.True(host.ActualHeight >= 16, $"PART_ContentHost 高度过小: {host.ActualHeight}");
            }
            finally
            {
                window.Close();
            }

            return Task.CompletedTask;
        });
    }

    [Fact]
    public async Task Dictation_settings_bind_and_save_microphone_and_vad_options()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var store = new SettingsStore(
                Path.Combine(root.Path, "settings.json"),
                Path.Combine(root.Path, "secrets"));
            var gateway = new StubGateway();
            var tts = new SilentTts();
            var director = new HostDirector(gateway, tts);
            var dictation = new FakeSetupDictation(["桌麦 A", "桌麦 B"]);
            var setup = new SetupViewModel(store, gateway, tts, director, dictation);
            await setup.LoadAsync(CancellationToken.None);

            Assert.Contains("桌麦 A", setup.AvailableMicrophones);
            Assert.Contains("桌麦 B", setup.AvailableMicrophones);

            setup.SelectedMicrophone = "桌麦 B";
            setup.IsDictationPushToTalkMode = true;
            setup.DictationVadSilenceMs = 900;

            var savedTcs = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            setup.SettingsSaved += (_, _) => savedTcs.TrySetResult();
            setup.SaveCommand.Execute(null);
            await savedTcs.Task;

            var loaded = store.Load();
            Assert.Equal("桌麦 B", loaded.DictationDeviceName);
            Assert.Equal(DictationMode.PushToTalk, loaded.DictationMode);
            Assert.Equal(900, loaded.DictationVadSilenceMs);
        });
    }

    private sealed class FakeSetupDictation(IReadOnlyList<string> devices) : IDictationService
    {
        public DictationState State => DictationState.Idle;
#pragma warning disable CS0067
        public event Action<DictationState>? StateChanged;
        public event Action<string>? Progress;
        public event Action<string>? PartialResult;
        public event Action<double>? InputLevelChanged;
#pragma warning restore CS0067
        public void Configure(DictationOptions options) { }
        public void SetHotwords(IReadOnlyList<string> hotwords) { }
        public IReadOnlyList<string> ListInputDevices() => devices;
        public IDisposable? StartInputMonitor(string? deviceName, Action<double> onLevel) => null;
        public Task<string?> StartAsync(CancellationToken cancellationToken) => Task.FromResult<string?>(null);
        public Task<DictationResult> StopAsync(CancellationToken cancellationToken) => Task.FromResult(new DictationResult("", null));
        public void Cancel() { }
        public void Dispose() { }
    }

    private sealed class StubGateway : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["test-model"]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult("ok");

        public Task<MagpieCompletion> CompleteWithUsageAsync(
            MagpieCompletionRequest request,
            CancellationToken cancellationToken) =>
            Task.FromResult(new MagpieCompletion("ok", new MagpieUsage(100, 10, null)));
    }

    private sealed class SilentTts : ITtsService
    {
        private readonly IReadOnlyList<TtsVoice> _voices;

        public SilentTts(params TtsVoice[] voices) => _voices = voices.Length == 0
            ? [new TtsVoice { Name = "测试音色", Culture = "zh-CN" }]
            : voices;

        public bool IsSpeaking => false;

        public IReadOnlyList<TtsVoice> GetChineseVoices() => _voices;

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
            Path = System.IO.Path.Combine(
                System.IO.Path.GetTempPath(),
                "localdm-setup-test-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(Path);
        }

        public string Path { get; }

        public void Dispose()
        {
            try
            {
                Directory.Delete(Path, recursive: true);
            }
            catch (IOException) { }
        }
    }
}
