using System.Text.Json;
using System.Text.Json.Nodes;

namespace LocalDm.Infrastructure.Voice;

/// <summary>
/// 阿里云百炼 CosyVoice 流式真人语音合成：一次合成一条连接，
/// run-task → task-started → continue-task → 二进制 PCM 帧 → finish-task → task-finished。
/// 只把 float[] 交给 <see cref="IPcmSpeechSynthesizer"/> 的回调，混音与播放仍由
/// <see cref="StreamingPcmTurn"/> + <see cref="MixerPcmSink"/> 负责。
/// </summary>
public sealed class DashScopeCosyVoiceSynthesizer : IPcmSpeechSynthesizer, IStyledPcmSynthesizer
{
    private readonly string _apiKey;
    private readonly DashScopeCosyVoiceOptions _options;
    private readonly Func<IDashScopeTransport> _transportFactory;
    private readonly TimeSpan _startTimeout;
    private readonly TimeSpan _idleTimeout;
    private int _disposed;

    public DashScopeCosyVoiceSynthesizer(
        string apiKey,
        DashScopeCosyVoiceOptions options,
        Func<IDashScopeTransport>? transportFactory = null,
        TimeSpan? startTimeout = null,
        TimeSpan? idleTimeout = null)
    {
        _apiKey = apiKey;
        _options = options;
        _transportFactory = transportFactory ?? (() => new ClientWebSocketDashScopeTransport());
        _startTimeout = startTimeout ?? TimeSpan.FromSeconds(15);
        _idleTimeout = idleTimeout ?? TimeSpan.FromSeconds(20);
    }

    public int SampleRate => DashScopeCosyVoiceOptions.SampleRate;

    public Task SynthesizeAsync(string text, float speed, Action<float[]> output, CancellationToken token) =>
        SynthesizeAsync(text, speed, null, output, token);

    public async Task SynthesizeAsync(
        string text,
        float speed,
        string? instruction,
        Action<float[]> output,
        CancellationToken token)
    {
        ObjectDisposedException.ThrowIf(Volatile.Read(ref _disposed) != 0, this);
        if (string.IsNullOrWhiteSpace(text))
        {
            return;
        }

        if (string.IsNullOrWhiteSpace(_apiKey))
        {
            throw new DashScopeTtsException("未配置阿里云百炼密钥");
        }

        if (_options.DescribeInvalid() is { } invalid)
        {
            throw new DashScopeTtsException(invalid);
        }

        var taskId = Guid.NewGuid().ToString("N");
        var voice = _options.Voice;
        var transport = _transportFactory();
        try
        {
            token.ThrowIfCancellationRequested();
            await transport.ConnectAsync(_options.Endpoint, _apiKey, token).ConfigureAwait(false);
            await transport.SendTextAsync(BuildRunTask(taskId, voice, speed, instruction), token).ConfigureAwait(false);
            await AwaitEventAsync(transport, "task-started", _startTimeout, token).ConfigureAwait(false);
            await transport.SendTextAsync(BuildContinueTask(taskId, text), token).ConfigureAwait(false);
            await transport.SendTextAsync(BuildFinishTask(taskId), token).ConfigureAwait(false);

            var converter = new Pcm16MonoConverter();
            var produced = 0;
            while (true)
            {
                var frame = await ReceiveAsync(transport, token).ConfigureAwait(false);
                switch (frame.Kind)
                {
                    case DashScopeFrameKind.Binary:
                        var samples = converter.Convert(frame.Data);
                        if (samples.Length > 0)
                        {
                            token.ThrowIfCancellationRequested();
                            output(samples);
                            produced += samples.Length;
                        }

                        break;
                    case DashScopeFrameKind.Text:
                        var (eventName, message) = ParseEvent(frame.Text);
                        if (eventName is "task-finished" or "result-finished")
                        {
                            if (produced == 0)
                            {
                                throw new DashScopeTtsException("云端语音未返回音频");
                            }

                            return;
                        }

                        if (eventName is "task-failed" or "task-canceled")
                        {
                            throw new DashScopeTtsException(message ?? "云端语音合成失败");
                        }

                        break;
                    case DashScopeFrameKind.Closed:
                        if (produced == 0)
                        {
                            throw new DashScopeTtsException("云端语音连接提前关闭");
                        }

                        return;
                }
            }
        }
        finally
        {
            await transport.DisposeAsync().ConfigureAwait(false);
        }
    }

    private async Task<DashScopeFrame> ReceiveAsync(IDashScopeTransport transport, CancellationToken token)
    {
        using var idle = CancellationTokenSource.CreateLinkedTokenSource(token);
        idle.CancelAfter(_idleTimeout);
        try
        {
            return await transport.ReceiveAsync(idle.Token).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (!token.IsCancellationRequested)
        {
            throw new DashScopeTtsException("云端语音收流超时");
        }
    }

    private async Task AwaitEventAsync(
        IDashScopeTransport transport,
        string expected,
        TimeSpan timeout,
        CancellationToken token)
    {
        using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(token);
        timeoutCts.CancelAfter(timeout);
        try
        {
            while (true)
            {
                var frame = await transport.ReceiveAsync(timeoutCts.Token).ConfigureAwait(false);
                if (frame.Kind == DashScopeFrameKind.Closed)
                {
                    throw new DashScopeTtsException("云端语音连接在开始前关闭");
                }

                if (frame.Kind != DashScopeFrameKind.Text)
                {
                    continue;
                }

                var (eventName, message) = ParseEvent(frame.Text);
                if (eventName == expected)
                {
                    return;
                }

                if (eventName is "task-failed" or "task-canceled")
                {
                    throw new DashScopeTtsException(message ?? "云端语音合成失败");
                }
            }
        }
        catch (OperationCanceledException) when (!token.IsCancellationRequested)
        {
            throw new DashScopeTtsException("云端语音启动超时");
        }
    }

    /// <summary>只取 header.event 与失败原因；事件体不写日志，避免带出剧本原文。</summary>
    internal static (string? Event, string? Message) ParseEvent(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return (null, null);
        }

        try
        {
            using var document = JsonDocument.Parse(json);
            if (!document.RootElement.TryGetProperty("header", out var header))
            {
                return (null, null);
            }

            var eventName = header.TryGetProperty("event", out var eventElement)
                ? eventElement.GetString()
                : null;
            string? message = null;
            if (header.TryGetProperty("error_message", out var errorMessage))
            {
                message = errorMessage.GetString();
            }
            else if (header.TryGetProperty("error_code", out var errorCode) && errorCode.GetString() is { } code)
            {
                message = "云端语音返回错误 " + code;
            }

            return (eventName, message);
        }
        catch (JsonException)
        {
            return (null, null);
        }
    }

    private string BuildRunTask(string taskId, string voice, float speed, string? instruction)
    {
        var parameters = new JsonObject
        {
            ["text_type"] = "PlainText",
            ["voice"] = voice,
            ["format"] = "pcm",
            ["sample_rate"] = DashScopeCosyVoiceOptions.SampleRate,
            ["volume"] = DashScopeCosyVoiceOptions.DefaultVolume,
            ["rate"] = ClampRate(speed),
            ["pitch"] = 1.0,
        };
        if (BuildInstruction(instruction) is { } styled)
        {
            // 情感/语气控制：括号里的舞台提示已从朗读文本剥离，只走 instruction。
            parameters["instruction"] = styled;
        }

        var root = new JsonObject
        {
            ["header"] = new JsonObject
            {
                ["action"] = "run-task",
                ["task_id"] = taskId,
                ["streaming"] = "duplex",
            },
            ["payload"] = new JsonObject
            {
                ["task_group"] = "audio",
                ["task"] = "tts",
                ["function"] = "SpeechSynthesizer",
                ["model"] = _options.ResolvedModel,
                ["parameters"] = parameters,
                ["input"] = new JsonObject(),
            },
        };

        return root.ToJsonString();
    }

    /// <summary>
    /// instruction 的协议兼容表：
    /// <list type="bullet">
    /// <item>v3.5 模型：自由自然语言透传（引擎自己理解）。</item>
    /// <item>v3 且音色在 Instruct 白名单里：只发官方固定模板、中文句号结尾（<c>你说话的情感是fearful。</c>）。</item>
    /// <item>其余 v3 预置音色：返回 null，<c>run-task</c> 里整字段省略；带自由文本会被引擎报 428 InvalidParameter。</item>
    /// </list>
    /// </summary>
    public string? BuildInstruction(string? instruction)
    {
        if (string.IsNullOrWhiteSpace(instruction))
        {
            return null;
        }

        var model = _options.ResolvedModel;
        if (DashScopeCosyVoiceOptions.AcceptsFreeInstruction(model))
        {
            return instruction.Trim();
        }

        if (!DashScopeCosyVoiceOptions.SupportsInstructTemplate(model, _options.Voice))
        {
            return null;
        }

        return "你说话的情感是" + MapEmotion(instruction) + "。";
    }

    /// <summary>官方只认这 7 个情感词；把中文语气提示归一到最近的一档。</summary>
    public static string MapEmotion(string instruction)
    {
        foreach (var (emotion, keywords) in EmotionKeywords)
        {
            foreach (var keyword in keywords)
            {
                if (instruction.Contains(keyword, StringComparison.Ordinal))
                {
                    return emotion;
                }
            }
        }

        return "neutral";
    }

    private static readonly (string Emotion, string[] Keywords)[] EmotionKeywords =
    [
        ("fearful", ["恐惧", "惊恐", "惊慌", "恐慌", "害怕", "紧张", "颤抖", "发抖", "慌乱", "急促", "不安", "尖叫"]),
        ("angry", ["愤怒", "怒火", "暴怒", "生气", "恼怒", "严厉", "斥责", "呵斥", "威吓", "威胁", "咆哮", "咬牙"]),
        ("sad", ["悲伤", "悲哀", "哽咽", "哭腔", "哭泣", "低沉", "忧郁", "难过", "哀伤", "沉痛", "沉重", "失望", "沮丧"]),
        ("surprised", ["惊讶", "惊奇", "震惊", "意外", "诧异", "惊呼"]),
        ("happy", ["兴奋", "激动", "高兴", "欢快", "愉快", "笑意", "开怀", "轻快", "开心"]),
        ("disgusted", ["厌恶", "嫌弃", "讥讽", "嘲弄", "冷笑", "鄙视", "不屑"]),
    ];

    private static string BuildContinueTask(string taskId, string text) =>
        new JsonObject
        {
            ["header"] = new JsonObject
            {
                ["action"] = "continue-task",
                ["task_id"] = taskId,
                ["streaming"] = "duplex",
            },
            ["payload"] = new JsonObject
            {
                ["input"] = new JsonObject { ["text"] = text },
            },
        }.ToJsonString();

    private static string BuildFinishTask(string taskId) =>
        new JsonObject
        {
            ["header"] = new JsonObject
            {
                ["action"] = "finish-task",
                ["task_id"] = taskId,
                ["streaming"] = "duplex",
            },
            ["payload"] = new JsonObject
            {
                ["input"] = new JsonObject(),
            },
        }.ToJsonString();

    /// <summary>CosyVoice 的 rate 是 0.5～2.0；语速超出就算越界请求，先夹住。</summary>
    private static float ClampRate(float speed) =>
        float.IsFinite(speed) ? Math.Clamp(speed, 0.5f, 2.0f) : 1f;

    public void Dispose() => Interlocked.Exchange(ref _disposed, 1);
}
