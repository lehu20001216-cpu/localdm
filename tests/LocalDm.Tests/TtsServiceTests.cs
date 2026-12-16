using System.IO;
using LocalDm.Core.Domain;
using LocalDm.Infrastructure.Storage;
using LocalDm.Infrastructure.Voice;

namespace LocalDm.Tests;

public sealed class TtsServiceTests
{
    [Fact]
    public async Task Dispose_waits_for_inflight_synthesis_and_queued_stream_before_releasing_resources()
    {
        var ct = TestContext.Current.CancellationToken;
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var cancelled = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var mixer = new AudioMixerHost(false);
        var tts = new TtsService(null, mixer, async (_, _, token, _) =>
        {
            using var registration = token.Register(() => cancelled.TrySetResult());
            entered.TrySetResult();
            await release.Task;
        });
        var first = tts.BeginStream(null);
        var queued = tts.BeginStream(null);
        try
        {
            await first.EnqueueSentenceAsync("合成测试。", ct);
            await entered.Task.WaitAsync(TimeSpan.FromSeconds(4), ct);
            var closing = tts.DisposeAsync().AsTask();
            await cancelled.Task.WaitAsync(TimeSpan.FromSeconds(4), ct);
            Assert.False(closing.IsCompleted);
            Assert.Throws<ObjectDisposedException>(() => tts.BeginStream(null));
            release.TrySetResult();
            await closing.WaitAsync(ct);
            Assert.False(tts.IsSpeaking);
            await tts.DisposeAsync();
        }
        finally
        {
            release.TrySetResult();
            await first.DisposeAsync();
            await queued.DisposeAsync();
            await tts.DisposeAsync();
        }
    }

    [Fact]
    public async Task No_weights_or_credentials_preserves_text_and_never_plays_a_cue()
    {
        using var mixer = new AudioMixerHost(false);
        await using var service = new TtsService(null, mixer);
        await using var turn = service.BeginStream(null);
        var token = TestContext.Current.CancellationToken;
        await turn.EnqueueSentenceAsync("本地离线测试。", token);
        await turn.CompleteAsync(token);
        Assert.True(turn.Silent);
        Assert.Empty(service.GetChineseVoices());
        Assert.False(service.IsSpeaking);
    }

    [Fact]
    public async Task Settings_store_round_trips_voice_and_hint_through_both_save_paths()
    {
        var root = Path.Combine(Path.GetTempPath(), "localdm-settings-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var settingsPath = Path.Combine(root, "settings.json");
            var store = new SettingsStore(settingsPath, Path.Combine(root, "secrets"));

            // 同步路径（主持台切音色）
            store.Save(new LocalDm.Core.Domain.ToolSettings
            {
                MagpieBaseUri = LocalDm.Core.Domain.ToolSettings.DefaultMagpieUri,
                VoiceId = "local-kokoro",
                InputHint = "提示语",
            });

            // 异步路径（设置页保存）读回同一个文件：字段不能因为两套序列化而丢失。
            var loaded = await store.LoadAsync(TestContext.Current.CancellationToken);
            Assert.Equal("local-kokoro", loaded.VoiceId);
            Assert.Equal("提示语", loaded.InputHint);

            await store.SaveAsync(loaded with { VoiceId = "local-captions" }, TestContext.Current.CancellationToken);
            var reread = store.Load();
            Assert.Equal("local-captions", reread.VoiceId);
            Assert.Equal("提示语", reread.InputHint);
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Corrupted_settings_file_falls_back_to_defaults_instead_of_crashing()
    {
        var root = Path.Combine(Path.GetTempPath(), "localdm-settings-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var settingsPath = Path.Combine(root, "settings.json");
            File.WriteAllText(settingsPath, "{ this is not json ");
            var store = new SettingsStore(settingsPath, Path.Combine(root, "secrets"));

            var loaded = store.Load();

            Assert.Equal(LocalDm.Core.Domain.ToolSettings.Default.MagpieBaseUri, loaded.MagpieBaseUri);
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Empty_text_is_rejected_before_playback()
    {
        using var mixer = new AudioMixerHost(openOutputDevice: false);
        using var tts = new TtsService(null, mixer);
        var item = new SpeechItem
        {
            SpeechId = "s1",
            RequestId = "r1",
            GenerationId = "g1",
            SafeText = " ",
        };

        Assert.Throws<DomainRuleException>(() => item.Validate());
    }

    [Fact]
    public async Task Stop_before_speak_does_not_throw()
    {
        using var mixer = new AudioMixerHost(openOutputDevice: false);
        await using var tts = new TtsService(null, mixer);
        tts.Stop();
        await Task.CompletedTask;
        Assert.False(tts.IsSpeaking);
    }
}
