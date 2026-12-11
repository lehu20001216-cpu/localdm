using System.Buffers.Binary;
using System.IO;
using LocalDm.Core.Domain;
using LocalDm.Infrastructure.Voice;

namespace LocalDm.Tests;

/// <summary>
/// 百炼 CosyVoice 流式语音：事件状态机、PCM 转换、取消中断与降级路径。
/// 全部用替身传输层驱动，不联网、不出声，也不需要真实密钥。
/// </summary>
public sealed class DashScopeCosyVoiceTests
{
    private static byte[] Pcm(params short[] samples)
    {
        var bytes = new byte[samples.Length * 2];
        for (var i = 0; i < samples.Length; i++)
        {
            BinaryPrimitives.WriteInt16LittleEndian(bytes.AsSpan(i * 2), samples[i]);
        }

        return bytes;
    }

    private static ScriptedTransport Transport(params DashScopeFrame[] frames) => new(frames);

    private static DashScopeFrame Started() => Text("{\"header\":{\"event\":\"task-started\"}}");

    private static DashScopeFrame Finished() => Text("{\"header\":{\"event\":\"task-finished\"}}");

    private static DashScopeFrame Text(string json) => new(DashScopeFrameKind.Text, json, null);

    /// <summary>发出去的 JSON 默认把中文转义成 \uXXXX，断言要按结构取字段而不是搜字符串。</summary>
    private static string? JsonField(string json, params string[] path)
    {
        using var document = System.Text.Json.JsonDocument.Parse(json);
        var element = document.RootElement;
        foreach (var name in path)
        {
            if (!element.TryGetProperty(name, out element))
            {
                return null;
            }
        }

        return element.ValueKind == System.Text.Json.JsonValueKind.String ? element.GetString() : element.ToString();
    }

    private static DashScopeFrame Audio(params short[] samples) =>
        new(DashScopeFrameKind.Binary, null, Pcm(samples));

    private static DashScopeCosyVoiceOptions Options(
        string model = DashScopeCosyVoiceOptions.DefaultModel,
        string voice = DashScopeCosyVoiceOptions.DefaultVoice) => new()
    {
        Model = model,
        Voice = voice,
    };

    [Fact]
    public async Task Synthesizer_runs_task_events_in_order_and_delivers_pcm_as_float_samples()
    {
        var transport = Transport(Started(), Audio(16384, -16384, 0), Finished());
        using var synth = new DashScopeCosyVoiceSynthesizer("sk-test", Options(), () => transport);
        var chunks = new List<float[]>();

        await synth.SynthesizeAsync("合成一句话。", 1f, chunks.Add, TestContext.Current.CancellationToken);

        Assert.Equal("sk-test", transport.ApiKey);
        Assert.Equal(3, transport.Sent.Count);
        Assert.Equal("run-task", JsonField(transport.Sent[0], "header", "action"));
        Assert.Equal("cosyvoice-v3.5-plus", JsonField(transport.Sent[0], "payload", "model"));
        Assert.Equal(DashScopeCosyVoiceOptions.DefaultVoice, JsonField(transport.Sent[0], "payload", "parameters", "voice"));
        Assert.Equal("pcm", JsonField(transport.Sent[0], "payload", "parameters", "format"));
        Assert.Equal("22050", JsonField(transport.Sent[0], "payload", "parameters", "sample_rate"));
        Assert.Equal("continue-task", JsonField(transport.Sent[1], "header", "action"));
        Assert.Equal("合成一句话。", JsonField(transport.Sent[1], "payload", "input", "text"));
        Assert.Equal("finish-task", JsonField(transport.Sent[2], "header", "action"));
        Assert.True(transport.Disposed);

        var samples = Assert.Single(chunks);
        Assert.Equal(3, samples.Length);
        Assert.Equal(0.5f, samples[0], 3);
        Assert.Equal(-0.5f, samples[1], 3);
        Assert.Equal(0f, samples[2], 3);
    }

    [Fact]
    public async Task Instruction_from_bracket_hint_becomes_official_template_on_v3_instruct_voice()
    {
        var transport = Transport(Started(), Audio(1), Finished());
        using var synth = new DashScopeCosyVoiceSynthesizer("sk-test", Options("cosyvoice-v3-flash", "longanyang"), () => transport);

        var script = TtsSpokenText.Split("（恐惧）你终于来了。");
        await synth.SynthesizeAsync(
            script.Spoken,
            1.35f,
            script.Instruction,
            _ => { },
            TestContext.Current.CancellationToken);

        // v3 只吃官方固定模板，自由描述一律不发，而且必须中文句号结尾。
        Assert.Equal("你说话的情感是fearful。", JsonField(transport.Sent[0], "payload", "parameters", "instruction"));
        Assert.Equal("1.35", JsonField(transport.Sent[0], "payload", "parameters", "rate"));
        Assert.Equal("你终于来了。", JsonField(transport.Sent[1], "payload", "input", "text"));
    }

    [Fact]
    public async Task V3_voice_without_instruct_support_omits_the_instruction_field_entirely()
    {
        var transport = Transport(Started(), Audio(1), Finished());
        using var synth = new DashScopeCosyVoiceSynthesizer(
            "sk-test",
            Options("cosyvoice-v3-flash", "longyue_v3"),
            () => transport);

        await synth.SynthesizeAsync(
            "你终于来了。",
            1f,
            "用低沉、急促的语气",
            _ => { },
            TestContext.Current.CancellationToken);

        // 428 InvalidParameter 的根源：不支持 Instruct 的 v3 音色带了 instruction。
        // 这里必须是「字段不存在」，而不是空字符串。
        using var runTask = System.Text.Json.JsonDocument.Parse(transport.Sent[0]);
        var parameters = runTask.RootElement.GetProperty("payload").GetProperty("parameters");
        Assert.False(parameters.TryGetProperty("instruction", out _));
        Assert.Equal("longyue_v3", JsonField(transport.Sent[0], "payload", "parameters", "voice"));
    }

    [Fact]
    public async Task V35_voice_passes_free_natural_language_instruction_through()
    {
        const string voice = "cosyvoice-v3.5-plus-kamiya-f47f9b51f5b2404ab9cc459872001375";
        var transport = Transport(Started(), Audio(1), Finished());
        using var synth = new DashScopeCosyVoiceSynthesizer("sk-test", Options(voice: voice), () => transport);

        await synth.SynthesizeAsync(
            "你终于来了。",
            1f,
            "用低沉、神秘的语气",
            _ => { },
            TestContext.Current.CancellationToken);

        Assert.Equal("用低沉、神秘的语气", JsonField(transport.Sent[0], "payload", "parameters", "instruction"));
        Assert.Equal("cosyvoice-v3.5-plus", JsonField(transport.Sent[0], "payload", "model"));
    }

    [Fact]
    public void Emotion_instruction_maps_to_the_seven_official_templates()
    {
        Assert.Equal("fearful", DashScopeCosyVoiceSynthesizer.MapEmotion("用恐惧的语气"));
        Assert.Equal("angry", DashScopeCosyVoiceSynthesizer.MapEmotion("愤怒地吼"));
        Assert.Equal("sad", DashScopeCosyVoiceSynthesizer.MapEmotion("低沉、神秘的语气"));
        Assert.Equal("surprised", DashScopeCosyVoiceSynthesizer.MapEmotion("惊讶"));
        Assert.Equal("happy", DashScopeCosyVoiceSynthesizer.MapEmotion("兴奋"));
        Assert.Equal("disgusted", DashScopeCosyVoiceSynthesizer.MapEmotion("讥讽"));
        Assert.Equal("neutral", DashScopeCosyVoiceSynthesizer.MapEmotion("平静地"));
    }

    [Fact]
    public async Task Built_in_voices_route_to_their_own_models()
    {
        var expected = new (string Voice, string Model)[]
        {
            ("cosyvoice-v3.5-plus-userdm2-334d499abdd74356bdddd2797a0ce8a7", "cosyvoice-v3.5-plus"),
            ("cosyvoice-v3.5-plus-realdm2-8cf5e5fbe538450a9992486e4b5bea69", "cosyvoice-v3.5-plus"),
            ("cosyvoice-v3.5-plus-kamiya-f47f9b51f5b2404ab9cc459872001375", "cosyvoice-v3.5-plus"),
            ("longyue_v3", "cosyvoice-v3-flash"),
            ("cosyvoice-v3.5-plus-yanzi-7657ae1614194dc5a7e929e15d4545c7", "cosyvoice-v3.5-plus"),
            ("cosyvoice-v3.5-plus-xufei-0387fdb5969d471f89e6aa3fac5051f7", "cosyvoice-v3.5-plus"),
        };

        Assert.Equal(6, DashScopeCosyVoiceOptions.BuiltInVoices.Count);
        foreach (var (voice, model) in expected)
        {
            // 设置里模型写成 v3-flash 也不影响：音色自带的模型优先。
            var transport = Transport(Started(), Audio(1), Finished());
            using var synth = new DashScopeCosyVoiceSynthesizer("sk-test", Options(voice: voice), () => transport);
            await synth.SynthesizeAsync("一句话。", 1f, _ => { }, TestContext.Current.CancellationToken);

            Assert.Equal(model, JsonField(transport.Sent[0], "payload", "model"));
            Assert.Equal(voice, JsonField(transport.Sent[0], "payload", "parameters", "voice"));
            Assert.Equal("45", JsonField(transport.Sent[0], "payload", "parameters", "volume"));
        }
    }

    [Fact]
    public void Built_in_voices_are_offered_and_never_rejected_by_validation()
    {
        foreach (var builtIn in DashScopeCosyVoiceOptions.BuiltInVoices)
        {
            Assert.Null(Options(voice: builtIn.Voice).DescribeInvalid());
            Assert.Equal(builtIn.Model, DashScopeCosyVoiceOptions.BoundModelFor(builtIn.Voice));
            Assert.False(string.IsNullOrWhiteSpace(DashScopeCosyVoiceOptions.DisplayNameFor(builtIn.Voice)));
        }

        using var mixer = new AudioMixerHost(openOutputDevice: false);
        var edge = new RecordingEdge();
        using var tts = new TtsService(edge, edge, mixer, (_, _, _, _) => Task.CompletedTask);
        tts.ConfigureCloudVoice(Options(), "sk-test");

        var voices = tts.GetChineseVoices();
        foreach (var builtIn in DashScopeCosyVoiceOptions.BuiltInVoices)
        {
            Assert.Contains(voices, v => v.Name == DashScopeVoiceCatalog.ForVoice(builtIn.Voice));
        }
    }

    [Fact]
    public async Task Split_keeps_parentheses_that_are_not_tone_hints()
    {
        var script = TtsSpokenText.Split("甲（普通注记）乙。");
        Assert.Equal("甲（普通注记）乙。", script.Spoken);
        Assert.Null(script.Instruction);

        var hinted = TtsSpokenText.Split("（急促紧张）快走！");
        Assert.Equal("快走！", hinted.Spoken);
        Assert.Equal("用急促、紧张的语气", hinted.Instruction);
    }

    [Fact]
    public void Pcm_converter_keeps_sample_split_across_frames()
    {
        var converter = new Pcm16MonoConverter();
        var bytes = Pcm(16384, 8192);

        // 逐字节喂：每一帧都可能切断一个 16-bit 采样。
        var collected = new List<float>();
        foreach (var b in bytes)
        {
            collected.AddRange(converter.Convert([b]));
        }

        Assert.False(converter.HasPendingByte);
        Assert.Equal(2, collected.Count);
        Assert.Equal(0.5f, collected[0], 3);
        Assert.Equal(0.25f, collected[1], 3);
    }

    [Fact]
    public async Task Task_failed_event_surfaces_public_reason_without_text_leak()
    {
        var transport = Transport(
            Started(),
            Text("{\"header\":{\"event\":\"task-failed\",\"error_code\":\"InvalidApiKey\",\"error_message\":\"云端语音鉴权失败\"}}"));
        using var synth = new DashScopeCosyVoiceSynthesizer("sk-bad", Options(), () => transport);

        var error = await Assert.ThrowsAsync<DashScopeTtsException>(() =>
            synth.SynthesizeAsync("合成一句话。", 1f, _ => { }, TestContext.Current.CancellationToken));

        Assert.Equal("云端语音鉴权失败", error.PublicReason);
        Assert.DoesNotContain("sk-bad", error.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Cancellation_stops_receiving_within_200ms_and_disposes_transport()
    {
        var transport = new BlockingTransport();
        using var synth = new DashScopeCosyVoiceSynthesizer("sk-test", Options(), () => transport);
        using var cts = new CancellationTokenSource();

        var running = synth.SynthesizeAsync("合成一句话。", 1f, _ => { }, cts.Token);
        await transport.AudioDelivered.Task.WaitAsync(TimeSpan.FromSeconds(3), TestContext.Current.CancellationToken);

        var stopwatch = System.Diagnostics.Stopwatch.StartNew();
        await cts.CancelAsync();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => running);
        stopwatch.Stop();

        Assert.True(stopwatch.Elapsed < TimeSpan.FromMilliseconds(200), $"取消耗时 {stopwatch.ElapsedMilliseconds}ms");
        Assert.True(transport.Disposed);
    }

    [Fact]
    public async Task Missing_api_key_never_opens_a_connection()
    {
        var created = 0;
        using var synth = new DashScopeCosyVoiceSynthesizer(
            apiKey: "  ",
            Options(),
            () =>
            {
                created++;
                return Transport(Started(), Finished());
            });

        var error = await Assert.ThrowsAsync<DashScopeTtsException>(() =>
            synth.SynthesizeAsync("合成一句话。", 1f, _ => { }, TestContext.Current.CancellationToken));

        Assert.Equal("未配置阿里云百炼密钥", error.PublicReason);
        Assert.Equal(0, created);
    }

    [Fact]
    public void Voice_catalog_round_trips_cloud_voice_ids()
    {
        var id = DashScopeVoiceCatalog.ForVoice("longanhuan_v3");
        Assert.True(DashScopeVoiceCatalog.TryGetVoiceName(id, out var voice));
        Assert.Equal("longanhuan_v3", voice);
        Assert.False(DashScopeVoiceCatalog.TryGetVoiceName("zh-CN-YunxiNeural", out _));
        Assert.True(DashScopeVoiceCatalog.IsCloudVoice(id));
    }

    [Fact]
    public void V35_models_reject_preset_voices()
    {
        Assert.NotNull(Options("cosyvoice-v3.5-flash", "longanyang").DescribeInvalid());
        Assert.Null(Options("cosyvoice-v3.5-flash", "my-cloned-voice").DescribeInvalid());
        Assert.Null(Options().DescribeInvalid());
    }

    [Fact]
    public async Task Tts_service_falls_back_to_local_voice_and_reports_degradation()
    {
        var ct = TestContext.Current.CancellationToken;
        var edge = new RecordingEdge();
        var local = new List<string>();
        using var mixer = new AudioMixerHost(openOutputDevice: false);
        using var tts = new TtsService(
            edge,
            edge,
            mixer,
            (text, _, _, onPlaybackStarted) =>
            {
                local.Add(text);
                onPlaybackStarted?.Invoke();
                return Task.CompletedTask;
            });

        tts.ConfigureCloudVoice(Options(), "sk-test", () => new FailingTransport());
        Assert.Contains(tts.GetChineseVoices(), v => v.Name == DashScopeVoiceCatalog.ForVoice(DashScopeCosyVoiceOptions.DefaultVoice));

        await using var stream = tts.BeginStream(DashScopeVoiceCatalog.ForVoice(DashScopeCosyVoiceOptions.DefaultVoice));
        await stream.EnqueueSentenceAsync("（低沉）测试一句。", ct);
        await stream.CompleteAsync(ct);

        Assert.Single(local);
        Assert.DoesNotContain("低沉", local[0], StringComparison.Ordinal);
        Assert.Contains("云端音色暂不可用", tts.CloudVoiceNote, StringComparison.Ordinal);
        Assert.DoesNotContain(tts.GetChineseVoices(), v => DashScopeVoiceCatalog.IsCloudVoice(v.Name));
    }

    [Fact]
    public void Missing_key_keeps_cloud_voices_out_of_the_picker()
    {
        using var mixer = new AudioMixerHost(openOutputDevice: false);
        var edge = new RecordingEdge();
        using var tts = new TtsService(edge, edge, mixer, (_, _, _, _) => Task.CompletedTask);

        tts.ConfigureCloudVoice(Options(), apiKey: null);

        Assert.DoesNotContain(tts.GetChineseVoices(), v => DashScopeVoiceCatalog.IsCloudVoice(v.Name));
        Assert.Contains("未配置阿里云百炼密钥", tts.CloudVoiceNote, StringComparison.Ordinal);
    }

    [Fact]
    public void Api_key_is_stored_encrypted_and_removable()
    {
        var root = Path.Combine(Path.GetTempPath(), "localdm-dashscope-" + Guid.NewGuid().ToString("N"));
        try
        {
            DashScopeApiKeyStore.Save(root, "sk-secret-value");
            var file = DashScopeApiKeyStore.KeyPath(root);
            Assert.True(File.Exists(file));
            // 密文里不该出现明文；密钥也不进设置文件。
            Assert.DoesNotContain("sk-secret-value", File.ReadAllText(file), StringComparison.Ordinal);
            Assert.Equal("sk-secret-value", DashScopeApiKeyStore.Load(root));

            DashScopeApiKeyStore.Save(root, null);
            Assert.False(File.Exists(file));
            Assert.Null(DashScopeApiKeyStore.Load(root));
        }
        finally
        {
            if (Directory.Exists(root))
            {
                Directory.Delete(root, recursive: true);
            }
        }
    }

    private sealed class ScriptedTransport(params DashScopeFrame[] frames) : IDashScopeTransport
    {
        private readonly Queue<DashScopeFrame> _frames = new(frames);

        public List<string> Sent { get; } = [];

        public string? ApiKey { get; private set; }

        public bool Disposed { get; private set; }

        public Task ConnectAsync(Uri endpoint, string apiKey, CancellationToken token)
        {
            ApiKey = apiKey;
            return Task.CompletedTask;
        }

        public Task SendTextAsync(string message, CancellationToken token)
        {
            Sent.Add(message);
            return Task.CompletedTask;
        }

        public async Task<DashScopeFrame> ReceiveAsync(CancellationToken token)
        {
            if (_frames.Count == 0)
            {
                await Task.Delay(Timeout.Infinite, token);
            }

            return _frames.Dequeue();
        }

        public ValueTask DisposeAsync()
        {
            Disposed = true;
            return ValueTask.CompletedTask;
        }
    }

    /// <summary>启动后先给一帧音频，然后一直收流到取消为止。</summary>
    private sealed class BlockingTransport : IDashScopeTransport
    {
        private int _step;

        public TaskCompletionSource AudioDelivered { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public bool Disposed { get; private set; }

        public Task ConnectAsync(Uri endpoint, string apiKey, CancellationToken token) => Task.CompletedTask;

        public Task SendTextAsync(string message, CancellationToken token) => Task.CompletedTask;

        public async Task<DashScopeFrame> ReceiveAsync(CancellationToken token)
        {
            switch (_step++)
            {
                case 0:
                    return Started();
                case 1:
                    AudioDelivered.TrySetResult();
                    return Audio(16384);
                default:
                    await Task.Delay(Timeout.Infinite, token);
                    return default;
            }
        }

        public ValueTask DisposeAsync()
        {
            Disposed = true;
            return ValueTask.CompletedTask;
        }
    }

    private sealed class FailingTransport : IDashScopeTransport
    {
        public Task ConnectAsync(Uri endpoint, string apiKey, CancellationToken token) =>
            throw new DashScopeTtsException("云端语音网络不可达");

        public Task SendTextAsync(string message, CancellationToken token) => Task.CompletedTask;

        public Task<DashScopeFrame> ReceiveAsync(CancellationToken token) => Task.FromResult(default(DashScopeFrame));

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private sealed class RecordingEdge : IEdgeTtsEngine, IEdgeTtsSynthesizer
    {
        public List<string> Texts { get; } = [];

        public bool IsAvailable() => true;

        public Task<bool> TrySpeakAsync(string text, string voice, CancellationToken cancellationToken) => Task.FromResult(false);

        public Task<byte[]?> SynthesizeMp3Async(string text, string voice, CancellationToken cancellationToken)
        {
            Texts.Add(text);
            return Task.FromResult<byte[]?>(null);
        }

        public void Reset() { }

        public void Stop() { }
    }
}
