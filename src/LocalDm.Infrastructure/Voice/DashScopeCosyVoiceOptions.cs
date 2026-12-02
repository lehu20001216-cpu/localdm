namespace LocalDm.Infrastructure.Voice;

/// <summary>
/// 阿里云百炼 CosyVoice 的模型、音色与端点。
/// 密钥不放进这里：本记录会被写进设置文件，密钥只走环境变量或 DPAPI 密文。
/// </summary>
public sealed record DashScopeCosyVoiceOptions
{
    public const string ApiKeyEnvironmentVariable = "DASHSCOPE_API_KEY";

    public const string EndpointEnvironmentVariable = "DASHSCOPE_COSYVOICE_ENDPOINT";

    public const string DefaultEndpoint = "wss://dashscope.aliyuncs.com/api-ws/v1/inference";

    /// <summary>v3 支持系统预置真人音色，开箱即用。</summary>
    public const string DefaultModel = "cosyvoice-v3-flash";

    public const string DefaultVoice = "longanyang";

    /// <summary>下游混音只接受 22050：这是本软件流式 PCM 通道的统一采样率。</summary>
    public const int SampleRate = 22050;

    /// <summary>模型档位。v3 有预置音色；v3.5 只能用用户自己的复刻/设计音色 ID。</summary>
    public static readonly IReadOnlyList<string> SupportedModels =
    [
        "cosyvoice-v3-flash",
        "cosyvoice-v3-plus",
        "cosyvoice-v3.5-flash",
        "cosyvoice-v3.5-plus",
    ];

    /// <summary>已核实的系统预置真人音色（仅 v3 系列可用）。</summary>
    public static readonly IReadOnlyList<string> PresetVoices =
    [
        "longanyang",
        "longanhuan_v3",
        "longhuhu_v3",
    ];

    public string Model { get; init; } = DefaultModel;

    /// <summary>音色 ID：v3 可填预置音色，v3.5 必须填自己的复刻/设计音色。</summary>
    public string Voice { get; init; } = DefaultVoice;

    public Uri Endpoint { get; init; } = new(DefaultEndpoint);

    /// <summary>v3.5 只有用户自定义音色，预置音色一个都不能用。</summary>
    public static bool RequiresCustomVoice(string model) =>
        model.Contains("v3.5", StringComparison.OrdinalIgnoreCase);

    public static bool IsPresetVoice(string voice) =>
        PresetVoices.Any(preset => string.Equals(preset, voice, StringComparison.OrdinalIgnoreCase));

    /// <summary>配置是否足以发起一次云端合成。</summary>
    public bool IsUsable =>
        !string.IsNullOrWhiteSpace(Model)
        && !string.IsNullOrWhiteSpace(Voice)
        && Endpoint is { IsAbsoluteUri: true, Scheme: "ws" or "wss" };

    /// <summary>可读的不可用原因，用于界面状态；不包含密钥。</summary>
    public string? DescribeInvalid()
    {
        if (string.IsNullOrWhiteSpace(Model)) return "未选择云端语音模型";
        if (string.IsNullOrWhiteSpace(Voice)) return "未填写云端音色 ID";
        if (Endpoint is not { IsAbsoluteUri: true, Scheme: "ws" or "wss" }) return "云端语音端点不是 ws/wss 地址";
        if (RequiresCustomVoice(Model) && IsPresetVoice(Voice)) return $"{Model} 不支持系统预置音色，需要填写复刻音色 ID";
        return null;
    }

    /// <summary>环境变量优先于设置文件；端点可被环境变量覆写以便走内网代理。</summary>
    public DashScopeCosyVoiceOptions WithEndpointOverride()
    {
        var overridden = Environment.GetEnvironmentVariable(EndpointEnvironmentVariable);
        return Uri.TryCreate(overridden, UriKind.Absolute, out var uri) ? this with { Endpoint = uri } : this;
    }
}

/// <summary>
/// 音色标识方案：下拉框里用 <c>dashscope:&lt;voice&gt;</c>，前缀把云端音色与
/// 微软神经音色（<c>zh-CN-*</c>）和本机 SAPI 音色区分开。
/// </summary>
public static class DashScopeVoiceCatalog
{
    public const string Prefix = "dashscope:";

    public static string ForVoice(string voice) => Prefix + voice;

    public static bool TryGetVoiceName(string? voiceId, [System.Diagnostics.CodeAnalysis.NotNullWhen(true)] out string? voice)
    {
        voice = null;
        if (voiceId is null || !voiceId.StartsWith(Prefix, StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        var name = voiceId[Prefix.Length..].Trim();
        if (name.Length == 0)
        {
            return false;
        }

        voice = name;
        return true;
    }

    public static bool IsCloudVoice(string? voiceId) => voiceId?.StartsWith(Prefix, StringComparison.OrdinalIgnoreCase) == true;
}
