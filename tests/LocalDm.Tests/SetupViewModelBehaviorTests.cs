using System.IO;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.Tests;

public sealed class SetupViewModelBehaviorTests
{
    [Fact]
    public async Task Load_replaces_unavailable_saved_voice_with_first_available_voice()
    {
        using var root = new TempRoot();
        var store = NewStore(root.Path);
        await store.SaveAsync(ToolSettings.Default with { VoiceId = "retired-voice-id" }, CancellationToken.None);
        var gateway = new StubGateway();
        var tts = new SilentTts();
        var setup = new SetupViewModel(store, gateway, tts, new HostDirector(gateway, tts));

        await setup.LoadAsync(CancellationToken.None);

        Assert.Equal("测试音色", setup.VoiceId);
    }

    [Fact]
    public async Task Saving_settings_keeps_switches_changed_on_the_host_page()
    {
        using var root = new TempRoot();
        var store = NewStore(root.Path);
        var gateway = new StubGateway();
        var tts = new SilentTts();
        var setup = new SetupViewModel(store, gateway, tts, new HostDirector(gateway, tts));
        await setup.LoadAsync(CancellationToken.None);

        store.Save(store.Load() with { ProactiveSpeechEnabled = true, HostAutonomyMode = LocalDm.Core.Game.HostAutonomyMode.Manual });
        await SaveAsync(setup);

        Assert.True(store.Load().ProactiveSpeechEnabled);
        Assert.Equal(LocalDm.Core.Game.HostAutonomyMode.Manual, store.Load().HostAutonomyMode);
    }

    [Fact]
    public async Task Setup_uses_the_cloud_catalog_and_only_persists_an_explicit_local_choice()
    {
        using var root = new TempRoot();
        var store = NewStore(root.Path);
        var gateway = new StubGateway();
        const string localVoice = "local-kokoro";
        var director = new HostDirector(gateway, new SilentTts());
        var offline = new SilentTts(new TtsVoice { Name = localVoice, Culture = "zh-CN" });
        var firstSetup = new SetupViewModel(store, gateway, offline, director);
        await firstSetup.LoadAsync(CancellationToken.None);
        Assert.Equal(localVoice, firstSetup.VoiceId);

        var firstSaved = SaveAsync(firstSetup);
        await firstSaved;
        Assert.Null(store.Load().VoiceId);

        var withCloud = new SilentTts(
            new TtsVoice { Name = "dashscope:longanyang", Culture = "zh-CN" },
            new TtsVoice { Name = localVoice, Culture = "zh-CN" });
        var secondSetup = new SetupViewModel(store, gateway, withCloud, director);
        await secondSetup.LoadAsync(CancellationToken.None);
        Assert.Equal("dashscope:longanyang", secondSetup.VoiceId);

        secondSetup.VoiceId = localVoice;
        await SaveAsync(secondSetup);
        Assert.Equal(localVoice, store.Load().VoiceId);

        var thirdSetup = new SetupViewModel(store, gateway, withCloud, director);
        await thirdSetup.LoadAsync(CancellationToken.None);
        Assert.Equal(localVoice, thirdSetup.VoiceId);
    }

    [Fact]
    public async Task Setup_prefers_registered_cloud_default_when_available_without_replacing_saved_voice()
    {
        using var root = new TempRoot();
        var store = NewStore(root.Path);
        const string preferredVoice = "dashscope:cosyvoice-v3.5-plus-realdm2-8cf5e5fbe538450a9992486e4b5bea69";
        const string explicitVoice = "dashscope:longanyang";
        var gateway = new StubGateway();
        var tts = new SilentTts(
            new TtsVoice { Name = "local-kokoro", Culture = "zh-CN" },
            new TtsVoice { Name = preferredVoice, Culture = "zh-CN" },
            new TtsVoice { Name = explicitVoice, Culture = "zh-CN" });

        var freshSetup = new SetupViewModel(store, gateway, tts, new HostDirector(gateway, tts));
        await freshSetup.LoadAsync(CancellationToken.None);
        Assert.Equal(preferredVoice, freshSetup.VoiceId);
        Assert.Null(store.Load().VoiceId);

        await store.SaveAsync(ToolSettings.Default with { VoiceId = explicitVoice }, CancellationToken.None);
        var configuredSetup = new SetupViewModel(store, gateway, tts, new HostDirector(gateway, tts));
        await configuredSetup.LoadAsync(CancellationToken.None);
        Assert.Equal(explicitVoice, configuredSetup.VoiceId);
        Assert.Equal(explicitVoice, store.Load().VoiceId);
    }

    [Fact]
    public async Task Busy_transition_raises_save_and_check_voices_can_execute_changed()
    {
        using var root = new TempRoot();
        var store = NewStore(root.Path);
        await store.SaveAsync(ToolSettings.Default, CancellationToken.None);
        var gateway = new StubGateway();
        var tts = new SilentTts();
        var setup = new SetupViewModel(store, gateway, tts, new HostDirector(gateway, tts));
        await setup.LoadAsync(CancellationToken.None);

        var saveRaised = 0;
        var voicesRaised = 0;
        setup.SaveCommand.CanExecuteChanged += (_, _) => saveRaised++;
        setup.CheckVoicesCommand.CanExecuteChanged += (_, _) => voicesRaised++;
        var busyReset = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        setup.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(SetupViewModel.Busy) && !setup.Busy) busyReset.TrySetResult();
        };

        setup.CheckConnectionCommand.Execute(null);
        await busyReset.Task.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);

        Assert.False(setup.Busy);
        Assert.True(saveRaised >= 2);
        Assert.True(voicesRaised >= 2);
        Assert.True(setup.SaveCommand.CanExecute(null));
        Assert.True(setup.CheckVoicesCommand.CanExecute(null));
    }

    [Fact]
    public async Task Pack_changes_persist_across_normal_settings_and_rejection_restores_prior_rules()
    {
        using var root = new TempRoot();
        var store = NewStore(root.Path);
        var gateway = new StubGateway();
        var tts = new SilentTts();
        var setup = new SetupViewModel(store, gateway, tts, new HostDirector(gateway, tts));
        var pack = ExperiencePack.Presets[1];
        var original = ToolSettings.Default with
        {
            ListeningFeedback = !pack.Soundscapes.Feedback,
            TabletMentionOnly = !pack.Soundscapes.MentionOnly,
        };
        store.Save(original);
        await setup.LoadAsync(TestContext.Current.CancellationToken);
        Assert.True(setup.ApplyExperience(pack.Export()));
        Assert.Equal(pack, store.Load().Experience);
        Assert.Equal(pack.Soundscapes.Feedback, setup.FeedbackEnabled);
        Assert.Equal(pack.Soundscapes.MentionOnly, store.Load().TabletMentionOnly);
        await SaveAsync(setup);
        Assert.Equal(pack, store.Load().Experience);
        Assert.True(setup.ToggleFeedback());
        Assert.Equal(!pack.Soundscapes.Feedback, store.Load().Experience!.Soundscapes.Feedback);
        Assert.True(setup.ApplyExperience(ExperiencePack.Presets[0].Export()));
        Assert.True(setup.ApplyExperience("{"));
        var restored = store.Load();
        Assert.Null(restored.Experience);
        Assert.Null(restored.BeforeExperience);
        Assert.Equal(original.TabletMentionOnly, restored.TabletMentionOnly);
        Assert.Equal(original.ListeningFeedback, restored.ListeningFeedback);
    }

    private static SettingsStore NewStore(string root) => new(
        Path.Combine(root, "settings.json"),
        Path.Combine(root, "secrets"));

    private static Task SaveAsync(SetupViewModel setup)
    {
        var saved = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        setup.SettingsSaved += (_, _) => saved.TrySetResult();
        setup.SaveCommand.Execute(null);
        return saved.Task.WaitAsync(TimeSpan.FromSeconds(5));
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

    private sealed class SilentTts(params TtsVoice[] voices) : ITtsService
    {
        private readonly IReadOnlyList<TtsVoice> _voices = voices.Length == 0
            ? [new TtsVoice { Name = "测试音色", Culture = "zh-CN" }]
            : voices;

        public bool IsSpeaking => false;
        public IReadOnlyList<TtsVoice> GetChineseVoices() => _voices;
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public void Stop() { }
    }

    private sealed class TempRoot : IDisposable
    {
        public TempRoot()
        {
            Path = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "localdm-setup-vm-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(Path);
        }

        public string Path { get; }
        public void Dispose()
        {
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            try { Directory.Delete(Path, recursive: true); } catch (IOException) { }
        }
    }
}
