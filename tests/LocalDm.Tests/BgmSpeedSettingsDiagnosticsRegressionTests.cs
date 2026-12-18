using System.Collections.Concurrent;
using System.IO;
using System.Runtime.CompilerServices;
using System.Text.Json;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Storage;
using LocalDm.Infrastructure.Voice;

namespace LocalDm.Tests;

public sealed class BgmSpeedSettingsDiagnosticsRegressionTests : IDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(),
        "localdm-reg-" + Guid.NewGuid().ToString("N"));

    public BgmSpeedSettingsDiagnosticsRegressionTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try { Directory.Delete(_root, recursive: true); } catch (IOException) { }
    }

    // ── Issue 1: BGM lifecycle on session transitions ────────────

    [Fact]
    public async Task TtsService_explicit_bgm_stop_is_idempotent_clears_pause_and_preserves_mute_and_volume()
    {
        using var mixer = new AudioMixerHost(openOutputDevice: false);
        await using var tts = new TtsService(null, mixer);
        IBackgroundMusicControl bgm = tts;

        bgm.SetMuted(true);
        bgm.SetVolume(42);
        bgm.SetPaused(true);
        Assert.True(bgm.IsMuted);
        Assert.Equal(42, bgm.Volume);
        Assert.True(bgm.IsPaused);

        bgm.Stop();
        bgm.Stop();

        Assert.False(bgm.IsPaused);
        Assert.True(bgm.IsMuted);
        Assert.Equal(42, bgm.Volume);
    }

    [Fact]
    public async Task HostViewModel_stops_bgm_and_notifies_state_on_end_and_restart_session()
    {
        var ct = TestContext.Current.CancellationToken;
        var context = await SessionContext.OpenAsync(_root, ct);
        var store = (SessionStore)context.Store;
        var gateway = new StubGateway();
        var tts = new TrackingBgmTts();
        var director = new HostDirector(gateway, tts);
        var bgmPackage = CreatePackageWithBgm();

        using var host = new HostViewModel(
            director,
            () => context.Settings.Load(),
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts,
            showControlBus: new NoopBus());

        var changedProps = new ConcurrentQueue<string>();
        host.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName is not null) changedProps.Enqueue(e.PropertyName);
        };

        // Load initial package: resets any stale BGM
        await host.LoadPackageAsync(bgmPackage);
        Assert.True(tts.BgmStopCount >= 1);
        Assert.Null(host.CurrentBgmName);

        // Start session so BGM track can be selected
        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.True(host.SelectBgmTrack("bgm-1"));
        Assert.NotNull(host.CurrentBgmName);

        // End session: must stop BGM, clear CurrentBgmName, and notify BGM properties
        var stopsBeforeEnd = tts.BgmStopCount;
        while (changedProps.TryDequeue(out _)) { }
        await host.EndSessionAsync();
        Assert.Equal(stopsBeforeEnd + 1, tts.BgmStopCount);
        Assert.Null(host.CurrentBgmName);
        Assert.Contains(nameof(HostViewModel.BgmTracks), changedProps);
        Assert.Contains(nameof(HostViewModel.CanToggleBgmMute), changedProps);
        Assert.Contains(nameof(HostViewModel.IsBgmPaused), changedProps);

        // Reload and restart package: must stop BGM again
        await host.LoadPackageAsync(bgmPackage);
        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !host.IsBusy);
        Assert.True(host.SelectBgmTrack("bgm-1"));
        var stopsBeforeRestart = tts.BgmStopCount;
        await host.RestartPackageAsync(bgmPackage);
        Assert.True(tts.BgmStopCount > stopsBeforeRestart);
        Assert.Null(host.CurrentBgmName);
    }

    // ── Issue 2: Speech speed no-op short-circuit ────────────────

    [Fact]
    public async Task SetupViewModel_SetSpeechSpeed_short_circuits_when_rounded_speed_is_unchanged()
    {
        var ct = TestContext.Current.CancellationToken;
        var settingsPath = Path.Combine(_root, "settings.json");
        var store = new SettingsStore(settingsPath, Path.Combine(_root, "secrets"));
        var gateway = new StubGateway();
        var tts = new TrackingBgmTts();
        var setup = new SetupViewModel(store, gateway, tts, new HostDirector(gateway, tts));
        await setup.LoadAsync(ct);

        Assert.True(setup.SetSpeechSpeed(1.2f));
        Assert.Equal(1.2f, setup.SpeechSpeed);
        var firstWrite = File.GetLastWriteTimeUtc(settingsPath);
        await Task.Delay(30, ct);

        // 1.201 rounds to 1.2 -> should return true without rewriting settings.json
        Assert.True(setup.SetSpeechSpeed(1.201f));
        Assert.Equal(1.2f, setup.SpeechSpeed);
        Assert.Equal(firstWrite, File.GetLastWriteTimeUtc(settingsPath));

        // Out of range rejected
        Assert.False(setup.SetSpeechSpeed(float.NaN));
        Assert.False(setup.SetSpeechSpeed(3.0f));
    }

    // ── Issue 4: Partial general preference persistence ──────────

    [Fact]
    public void PcIpcGuard_validates_settings_save_preferences_and_rejects_invalid_values()
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);
        bool Check(string command, object payload, out PcRequest? request) =>
            guard.TryAccept(
                PcIpcGuard.DocumentUri,
                PcIpcGuard.DocumentUri,
                2,
                JsonSerializer.Serialize(new { version = 1, requestId = Guid.NewGuid(), epoch, revision = 2, command, payload }),
                out request,
                out _);

        Assert.True(Check("settings.save-preferences", new
        {
            autoRead = false,
            lightTheme = true,
            zoom = 1.15,
            contextTokens = 32768,
            chatWidth = "Wide",
            dictationMode = "PushToTalk",
            dictationVadSilenceMs = 1200,
            dictationDevice = "USB Mic",
            motion = false
        }, out var valid));
        Assert.Equal(PcCommand.SettingsSavePreferences, valid!.Command);
        Assert.NotNull(valid.Settings);
        Assert.True(valid.Settings!.LightTheme);
        Assert.Equal("Wide", valid.Settings.ChatWidth);
        Assert.False(valid.Settings.Motion);

        // Rejects extra fields (e.g. modelId is not allowed on save-preferences)
        Assert.False(Check("settings.save-preferences", new
        {
            autoRead = true,
            lightTheme = false,
            zoom = 1.0,
            contextTokens = 32768,
            modelId = "should-not-be-here"
        }, out _));

        // Rejects out-of-range zoom / contextTokens / dictationVadSilenceMs / invalid enums
        Assert.False(Check("settings.save-preferences", new { autoRead = true, lightTheme = false, zoom = 5.0, contextTokens = 32768 }, out _));
        Assert.False(Check("settings.save-preferences", new { autoRead = true, lightTheme = false, zoom = 1.0, contextTokens = 100 }, out _));
        Assert.False(Check("settings.save-preferences", new { autoRead = true, lightTheme = false, zoom = 1.0, contextTokens = 32768, chatWidth = "Huge" }, out _));
        Assert.False(Check("settings.save-preferences", new { autoRead = true, lightTheme = false, zoom = 1.0, contextTokens = 32768, dictationMode = "Invalid" }, out _));
        Assert.False(Check("settings.save-preferences", new { autoRead = true, lightTheme = false, zoom = 1.0, contextTokens = 32768, dictationVadSilenceMs = 100 }, out _));
        Assert.False(Check("settings.save-preferences", new { autoRead = true, lightTheme = false, zoom = 1.0, contextTokens = 32768, motion = "hyper" }, out _));
    }

    [Fact]
    public async Task PcShellCommandRouter_persists_general_preferences_when_model_and_voice_are_unset()
    {
        var ct = TestContext.Current.CancellationToken;
        var context = await SessionContext.OpenAsync(_root, ct);
        var store = (SessionStore)context.Store;
        var gateway = new StubGateway();
        var tts = new TrackingBgmTts();
        var director = new HostDirector(gateway, tts);
        using var host = new HostViewModel(
            director,
            () => context.Settings.Load(),
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts);
        var library = new LibraryViewModel(Path.Combine(_root, "packages"));
        var setup = new SetupViewModel(context.Settings, gateway, tts, director);
        await setup.LoadAsync(ct);
        setup.ModelId = "";
        setup.VoiceId = "";
        var shell = new ShellViewModel(library, setup, host);
        var router = new PcShellCommandRouter(shell);

        var prefs = new PcSettingsInput(
            ModelId: "",
            VoiceId: "",
            AutoRead: false,
            LightTheme: true,
            Zoom: 1.1,
            ContextTokens: 65536,
            ChatWidth: "Wide",
            DictationMode: "PushToTalk",
            DictationVadSilenceMs: 1400,
            DictationDevice: "USB Mic",
            Motion: false);

        var receipt = router.Dispatch(new PcRequest(
            Guid.NewGuid(),
            Guid.NewGuid(),
            1,
            PcCommand.SettingsSavePreferences,
            Package: null,
            Settings: prefs));
        Assert.NotNull(receipt);
        await WaitUntilAsync(() => !setup.Busy);

        var persisted = context.Settings.Load();
        Assert.False(persisted.AutoRead);
        Assert.True(persisted.LightTheme);
        Assert.Equal(65536, persisted.ContextWindowTokens);
        Assert.Equal(ChatWidthMode.Wide, persisted.ChatWidthMode);
        Assert.Equal(DictationMode.PushToTalk, persisted.DictationMode);
        Assert.Equal(1400, persisted.DictationVadSilenceMs);
        Assert.False(persisted.Motion);
        Assert.Equal("", persisted.ModelId);
        Assert.Equal("", persisted.VoiceId);

        // Backward-compatible settings.theme still works
        var themeReceipt = router.Dispatch(new PcRequest(
            Guid.NewGuid(),
            Guid.NewGuid(),
            1,
            PcCommand.SettingsTheme,
            Package: null,
            LightTheme: false));
        Assert.NotNull(themeReceipt);
        Assert.False(setup.LightTheme);
    }

    // ── Issue 5: Unified host diagnostics pipeline ───────────────

    [Fact]
    public async Task PcShellCommandRouter_unified_diagnostics_populates_all_five_checks_without_busy_collision()
    {
        var ct = TestContext.Current.CancellationToken;
        var context = await SessionContext.OpenAsync(_root, ct);
        var store = (SessionStore)context.Store;
        var gateway = new StubGateway();
        var tts = new TrackingBgmTts();
        var director = new HostDirector(gateway, tts);
        using var host = new HostViewModel(
            director,
            () => context.Settings.Load(),
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts);
        var library = new LibraryViewModel(Path.Combine(_root, "packages"));
        var setup = new SetupViewModel(context.Settings, gateway, tts, director);
        await setup.LoadAsync(ct);
        var shell = new ShellViewModel(library, setup, host);
        var router = new PcShellCommandRouter(shell);

        var stateChanges = 0;
        router.StateChanged += _ => Interlocked.Increment(ref stateChanges);

        var receipt = router.Dispatch(new PcRequest(Guid.NewGuid(), Guid.NewGuid(), 1, PcCommand.SettingsCheckDiagnostics, Package: null));
        Assert.NotNull(receipt);

        await WaitUntilAsync(() =>
        {
            var d = router.Snapshot().Setup.Diagnostics;
            return d is not null && !d.Checking && d.CheckedAt is not null;
        }, timeoutMs: 8000);

        var diag = router.Snapshot().Setup.Diagnostics;
        Assert.NotNull(diag);
        Assert.False(diag!.Checking);
        Assert.False(string.IsNullOrWhiteSpace(diag.CheckedAt));
        Assert.NotNull(diag.Ocr);
        Assert.NotNull(diag.Mineru);
        Assert.NotNull(diag.Voices);
        Assert.NotNull(diag.Dictation);
        Assert.NotNull(diag.Models);
        Assert.Equal("ok", diag.Voices!.Status);
        Assert.Equal("ok", diag.Models!.Status);
        Assert.True(stateChanges >= 2);
        Assert.False(setup.Busy);

        // Standalone settings refresh commands continue to work
        Assert.NotNull(router.Dispatch(new PcRequest(Guid.NewGuid(), Guid.NewGuid(), 1, PcCommand.SettingsCheckVoices, Package: null)));
        Assert.NotNull(router.Dispatch(new PcRequest(Guid.NewGuid(), Guid.NewGuid(), 1, PcCommand.SettingsRefreshMicrophones, Package: null)));
        Assert.NotNull(router.Dispatch(new PcRequest(Guid.NewGuid(), Guid.NewGuid(), 1, PcCommand.SettingsRefreshModels, Package: null)));
    }

    // ── Helpers ──────────────────────────────────────────────────

    private static ScriptPackage CreatePackageWithBgm()
    {
        var basePkg = SyntheticPackage.Create();
        var phaseWithBgm = basePkg.Phases[0] with
        {
            AudioCues = [new PhaseAudioCue("bgm-1", "bgm", "audio/bgm-01-暗流涌动.mp3")],
        };
        return basePkg with { Phases = [phaseWithBgm, .. basePkg.Phases.Skip(1)] };
    }

    private static async Task WaitUntilAsync(Func<bool> predicate, int timeoutMs = 4000)
    {
        var deadline = Environment.TickCount64 + timeoutMs;
        while (!predicate())
        {
            if (Environment.TickCount64 > deadline)
                throw new TimeoutException("Condition was not satisfied within timeout.");
            await Task.Delay(20);
        }
    }

    private sealed class NoopBus : IShowControlBus
    {
        public bool TryPublish(ShowControlCue cue) => true;
        public IDisposable Subscribe(Action<ShowControlCue> subscriber) => new Noop();
        private sealed class Noop : IDisposable { public void Dispose() { } }
    }

    private sealed class StubGateway : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["claude/sonnet-5.5"]);

        public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
            MagpieCompletionRequest request,
            [EnumeratorCancellation] CancellationToken cancellationToken)
        {
            await Task.Yield();
            yield return new MagpieStreamChunk("测试播报。");
        }

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult("测试播报。");
    }

    private sealed class TrackingBgmTts : ITtsService, IShowControlCuePlayer, IBackgroundMusicControl
    {
        public bool IsSpeaking => false;
        public bool IsMuted { get; private set; }
        public bool IsPaused { get; private set; }
        public int Volume { get; private set; } = 100;
        public int BgmStopCount { get; private set; }

        public IReadOnlyList<TtsVoice> GetChineseVoices() => [new TtsVoice { Name = "测试音色", Culture = "zh-CN" }];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public void Stop() { }
        public Task PlayCueAsync(PhaseAudioCue cue, CancellationToken cancellationToken) => Task.CompletedTask;

        public void SetMuted(bool muted) => IsMuted = muted;
        public void SetPaused(bool paused) => IsPaused = paused;
        public void SetVolume(int volume) => Volume = volume;
        void IBackgroundMusicControl.Stop()
        {
            BgmStopCount++;
            IsPaused = false;
        }
    }
}
