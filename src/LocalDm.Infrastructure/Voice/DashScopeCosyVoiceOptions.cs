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

    public const string DefaultVoice = "cosyvoice-v3.5-plus-realdm2-8cf5e5fbe538450a9992486e4b5bea69";

    /// <summary>下游混音只接受 22050：这是本软件流式 PCM 通道的统一采样率。</summary>
    public const int SampleRate = 22050;

    /// <summary>默认音量。50 偏响，长时间连播刺耳；45 更温和，配乐也不容易压过。</summary>
    public const int DefaultVolume = 45;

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
        "longyue_v3",
        "longsanshu_v3",
        "longwan_v3",
        "longfei_v3",
        "longhuhu_v3",
    ];

    /// <summary>
    /// 支持 <c>Instruct</c> 情感控制的 v3 音色。其余 v3 音色一旦带上 <c>instruction</c>
    /// 就会被引擎按 428 InvalidParameter 拒掉，所以必须整字段省略。
    /// </summary>
    public static readonly IReadOnlyList<string> InstructVoices =
    [
        "longanyang",
        "longanhuan_v3",
    ];

    /// <summary>
    /// 主持人最终选定的内置音色：音色自带所属模型，选中即自动用对的档位，
    /// 不用再手动对齐「这个音色配哪个模型」。
    /// </summary>
    public static readonly IReadOnlyList<DashScopeBuiltInVoice> BuiltInVoices =
    [
        new(
            "cosyvoice-v3.5-plus-userdm2-334d499abdd74356bdddd2797a0ce8a7",
            "胡磊 · 专属男声",
            "胡磊（你的专属复刻男声，需联网）",
            "cosyvoice-v3.5-plus"),
        new(
            "cosyvoice-v3.5-plus-realdm2-8cf5e5fbe538450a9992486e4b5bea69",
            "年轻男口语 · 脱口秀风",
            "年轻男口语（脱口秀式的松弛口吻，需联网）",
            "cosyvoice-v3.5-plus"),
        new(
            "cosyvoice-v3.5-plus-kamiya-f47f9b51f5b2404ab9cc459872001375",
            "神谷浩史 · 清亮青年男",
            "神谷浩史（清亮青年男声，需联网）",
            "cosyvoice-v3.5-plus"),
        new(
            "longyue_v3",
            "龙悦 · 温暖磁性女",
            "龙悦（温暖磁性女声，系统预置，需联网）",
            "cosyvoice-v3-flash"),
        new(
            "cosyvoice-v3.5-plus-yanzi-7657ae1614194dc5a7e929e15d4545c7",
            "孙燕姿 · 清亮女声",
            "孙燕姿（清亮女声，需联网）",
            "cosyvoice-v3.5-plus"),
        new(
            "cosyvoice-v3.5-plus-xufei-0387fdb5969d471f89e6aa3fac5051f7",
            "许飞 · 干净女声",
            "许飞（干净女声，需联网）",
            "cosyvoice-v3.5-plus"),
    ];

    public string Model { get; init; } = DefaultModel;

    /// <summary>音色 ID：v3 可填预置音色，v3.5 必须填自己的复刻/设计音色。</summary>
    public string Voice { get; init; } = DefaultVoice;

    public Uri Endpoint { get; init; } = new(DefaultEndpoint);

    /// <summary>v3.5 只有用户自定义音色，预置音色一个都不能用。</summary>
    public static bool RequiresCustomVoice(string model) =>
        model.Contains("v3.5", StringComparison.OrdinalIgnoreCase);

    /// <summary>只有 v3.5 接受自由自然语言 instruction；v3 系列一律不吃。</summary>
    public static bool AcceptsFreeInstruction(string model) => RequiresCustomVoice(model);

    public static bool IsPresetVoice(string voice) =>
        PresetVoices.Any(preset => string.Equals(preset, voice, StringComparison.OrdinalIgnoreCase));

    /// <summary>内置音色自带的模型；自定义音色返回 null（用设置里的模型）。</summary>
    public static string? BoundModelFor(string? voice) =>
        string.IsNullOrWhiteSpace(voice)
            ? null
            : BuiltInVoices.FirstOrDefault(item =>
                string.Equals(item.Voice, voice.Trim(), StringComparison.OrdinalIgnoreCase))?.Model;

    public static string? DisplayNameFor(string? voice) =>
        string.IsNullOrWhiteSpace(voice)
            ? null
            : BuiltInVoices.FirstOrDefault(item =>
                string.Equals(item.Voice, voice.Trim(), StringComparison.OrdinalIgnoreCase))?.DisplayName;

    /// <summary>
    /// 这次真正要请求的模型：音色自带模型优先，否则用设置里的模型。
    /// 合成器与校验都读这个，保证「选音色即选对模型」。
    /// </summary>
    public string ResolvedModel => BoundModelFor(Voice) ?? Model;

    /// <summary>v3 音色里只有 <see cref="InstructVoices"/> 能吃固定情感模板。</summary>
    public static bool SupportsInstructTemplate(string model, string? voice) =>
        !AcceptsFreeInstruction(model) && IsPresetVoice(voice ?? string.Empty)
        && InstructVoices.Any(item => string.Equals(item, voice, StringComparison.OrdinalIgnoreCase));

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
        var model = ResolvedModel;
        if (RequiresCustomVoice(model) && IsPresetVoice(Voice)) return $"{model} 不支持系统预置音色，需要填写复刻音色 ID";
        return null;
    }

    /// <summary>环境变量优先于设置文件；端点可被环境变量覆写以便走内网代理。</summary>
    public DashScopeCosyVoiceOptions WithEndpointOverride()
    {
        var overridden = Environment.GetEnvironmentVariable(EndpointEnvironmentVariable);
        return Uri.TryCreate(overridden, UriKind.Absolute, out var uri) ? this with { Endpoint = uri } : this;
    }
}

/// <summary>内置可选音色：音色 ID + 中文显示名 + 所属模型。</summary>
public sealed record DashScopeBuiltInVoice(string Voice, string DisplayName, string Description, string Model);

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
