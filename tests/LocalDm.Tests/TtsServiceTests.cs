using System.IO;
using System.Speech.Synthesis;
using LocalDm.Core.Domain;
using LocalDm.Infrastructure.Storage;
using LocalDm.Infrastructure.Voice;

namespace LocalDm.Tests;

/// <summary>
/// T019：真实 System.Speech 声音枚举与失败上报。
/// 只验证本机已安装声音与错误映射；实际扬声器可听性属于 US1 实机证据。
/// </summary>
public sealed class TtsServiceTests
{
    [Fact]
    public async Task Dispose_waits_for_inflight_synthesis_and_queued_stream_before_releasing_resources()
    {
        var ct = TestContext.Current.CancellationToken;
        var synth = new BlockingSynthesizer();
        var tts = new TtsService(new SilentEdge(), synth);
        var first = tts.BeginStream("zh-CN-YunxiNeural");
        var queued = tts.BeginStream("zh-CN-YunxiNeural");
        try
        {
            await first.EnqueueSentenceAsync("合成测试。", ct);
            await synth.Entered.Task.WaitAsync(ct);
            var closing = tts.DisposeAsync().AsTask();
            await synth.Cancelled.Task.WaitAsync(ct);
            Assert.False(closing.IsCompleted);
            Assert.False(synth.Disposed);
            Assert.Throws<ObjectDisposedException>(() => tts.BeginStream(null));
            synth.Release.TrySetResult();
            await closing.WaitAsync(ct);
            Assert.True(synth.Disposed);
            Assert.False(tts.IsSpeaking);
            await tts.DisposeAsync();
        }
        finally
        {
            synth.Release.TrySetResult();
            await first.DisposeAsync();
            await queued.DisposeAsync();
            await tts.DisposeAsync();
        }
    }

    private sealed class SilentEdge : IEdgeTtsEngine
    {
        public bool IsAvailable() => true;
        public Task<bool> TrySpeakAsync(string text, string voice, CancellationToken cancellationToken) => Task.FromResult(true);
        public void Stop() { }
    }

    private sealed class BlockingSynthesizer : IEdgeTtsSynthesizer, IDisposable
    {
        public TaskCompletionSource Entered { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Cancelled { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public bool Disposed { get; private set; }
        public async Task<byte[]?> SynthesizeMp3Async(string text, string voice, CancellationToken cancellationToken)
        {
            using var registration = cancellationToken.Register(() => Cancelled.TrySetResult());
            Entered.TrySetResult();
            await Release.Task;
            Assert.False(Disposed);
            cancellationToken.ThrowIfCancellationRequested();
            return null;
        }
        public void Reset() { }
        public void Dispose() => Disposed = true;
    }

    private sealed class ReturningMp3Synthesizer(byte[] mp3) : IEdgeTtsSynthesizer
    {
        public List<string> Voices { get; } = [];
        public TaskCompletionSource SynthesisStarted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public Task<byte[]?> SynthesizeMp3Async(string text, string voice, CancellationToken cancellationToken)
        {
            Voices.Add(voice);
            SynthesisStarted.TrySetResult();
            return Task.FromResult<byte[]?>(mp3);
        }

        public void Reset() { }
    }

    [Fact]
    public async Task Local_voice_does_not_disable_a_later_explicit_edge_voice()
    {
        var synthesizer = new ReturningMp3Synthesizer([0x00]);
        using var mixer = new AudioMixerHost(openOutputDevice: false);
        var localSpeechCalls = 0;
        var localSpeechStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var tts = new TtsService(
            new SilentEdge(),
            synthesizer,
            mixer,
            (_, _, _, onPlaybackStarted) =>
            {
                localSpeechCalls++;
                onPlaybackStarted?.Invoke();
                localSpeechStarted.TrySetResult();
                return Task.CompletedTask;
            });

        await using var stream = tts.BeginStream("Microsoft Kangkang");
        await stream.EnqueueSentenceAsync("本地音色先播这一句。", "Microsoft Kangkang", TestContext.Current.CancellationToken);
        await stream.EnqueueSentenceAsync("Cue 指定神经音色播这一句。", "zh-CN-XiaoxiaoNeural", TestContext.Current.CancellationToken);
        await Task.WhenAll(localSpeechStarted.Task, synthesizer.SynthesisStarted.Task)
            .WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);
        await stream.CompleteAsync(TestContext.Current.CancellationToken)
            .WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);

        Assert.Equal(1, localSpeechCalls);
        Assert.Equal(["zh-CN-XiaoxiaoNeural"], synthesizer.Voices);
    }

    [Fact]
    public void Enumerates_installed_chinese_voices_on_this_machine()
    {
        using var tts = new TtsService();
        var voices = tts.GetChineseVoices();

        Assert.NotEmpty(voices);
        Assert.All(voices, v => Assert.StartsWith("zh", v.Culture, StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void Enumerable_voices_include_system_speech()
    {
        using var synth = new SpeechSynthesizer();
        var expected = synth.GetInstalledVoices()
            .Where(v => v.Enabled && v.VoiceInfo.Culture.Name.StartsWith("zh", StringComparison.OrdinalIgnoreCase))
            .Select(v => v.VoiceInfo.Name)
            .OrderBy(n => n, StringComparer.Ordinal)
            .ToArray();

        using var tts = new TtsService();
        var actual = tts.GetChineseVoices().Select(v => v.Name).ToArray();

        Assert.All(expected, e => Assert.Contains(e, actual));
    }

    [Fact]
    public void Voice_list_keeps_edge_first_and_prefers_kangkang_over_yaoyao()
    {
        using var tts = new TtsService();
        var names = tts.GetChineseVoices().Select(v => v.Name).ToArray();

        // 神经音色排在最前：它们是默认选择。
        var edgeVoices = names.Where(n => n.StartsWith("zh-CN-", StringComparison.OrdinalIgnoreCase)).ToArray();
        if (edgeVoices.Length > 0)
        {
            Assert.Equal(0, Array.IndexOf(names, edgeVoices[0]));
        }

        // 本地音色里 Kangkang 排在 Yaoyao 之前（沉稳男声优先）。
        var kangkang = Array.FindIndex(names, n => n.Contains("Kangkang", StringComparison.OrdinalIgnoreCase));
        var yaoyao = Array.FindIndex(names, n => n.Contains("Yaoyao", StringComparison.OrdinalIgnoreCase));
        if (kangkang >= 0 && yaoyao >= 0)
        {
            Assert.True(kangkang < yaoyao, "康康应当排在瑶瑶之前。");
        }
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
                VoiceId = "zh-CN-YunxiNeural",
                InputHint = "提示语",
            });

            // 异步路径（设置页保存）读回同一个文件：字段不能因为两套序列化而丢失。
            var loaded = await store.LoadAsync(TestContext.Current.CancellationToken);
            Assert.Equal("zh-CN-YunxiNeural", loaded.VoiceId);
            Assert.Equal("提示语", loaded.InputHint);

            await store.SaveAsync(loaded with { VoiceId = "Microsoft Kangkang" }, TestContext.Current.CancellationToken);
            var reread = store.Load();
            Assert.Equal("Microsoft Kangkang", reread.VoiceId);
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
        using var tts = new TtsService();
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
        using var tts = new TtsService();
        tts.Stop();
        await Task.CompletedTask;
        Assert.False(tts.IsSpeaking);
    }
}
