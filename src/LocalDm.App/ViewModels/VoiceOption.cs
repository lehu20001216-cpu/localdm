using LocalDm.Core.Ports;

namespace LocalDm.App.ViewModels;

/// <summary>
/// 音色与它面向用户的中文名。
///
/// 展示文案属于界面层：领域侧只保留音色标识（Name/Culture），
/// 新增音色或调整文案都不必改 Core。
/// </summary>
public sealed record VoiceOption(TtsVoice Voice)
{
    /// <summary>音色标识，写进设置与 TTS 调用。</summary>
    public string Name => Voice.Name;

    /// <summary>下拉框里显示的中文名。</summary>
    public string DisplayName => TtsVoiceDisplay.For(Voice.Name);

    /// <summary>完整说明，给悬停提示用。</summary>
    public string Description => TtsVoiceDisplay.Describe(Voice.Name);
}

/// <summary>音色标识 → 面向用户的中文名。</summary>
public static class TtsVoiceDisplay
{
    /// <summary>
    /// 下拉框里显示的名字。要短：下拉框宽度有限，名字太长会被截断成「云希（微软神经 · 悬疑叙事」。
    /// </summary>
    public static string For(string name) => name switch
    {
        "zh-CN-YunxiNeural" => "云希 · 微软神经男声",
        "zh-CN-YunjianNeural" => "云健 · 微软神经男声",
        "zh-CN-XiaoxiaoNeural" => "晓晓 · 微软神经女声",
        "dashscope:longanyang" => "安阳 · 百炼真人男声",
        "dashscope:longanhuan_v3" => "安欢 · 百炼真人女声",
        "dashscope:longhuhu_v3" => "呼呼 · 百炼真人童声",
        "dashscope:cosyvoice-v3.5-plus-userdm2-334d499abdd74356bdddd2797a0ce8a7" => "胡磊 · 专属男声",
        "dashscope:cosyvoice-v3.5-plus-realdm2-8cf5e5fbe538450a9992486e4b5bea69" => "年轻男口语 · 脱口秀风",
        "dashscope:cosyvoice-v3.5-plus-kamiya-f47f9b51f5b2404ab9cc459872001375" => "神谷浩史 · 清亮青年男",
        "dashscope:longyue_v3" => "龙悦 · 温暖磁性女",
        "dashscope:cosyvoice-v3.5-plus-yanzi-7657ae1614194dc5a7e929e15d4545c7" => "孙燕姿 · 清亮女声",
        "dashscope:cosyvoice-v3.5-plus-xufei-0387fdb5969d471f89e6aa3fac5051f7" => "许飞 · 干净女声",
        "Microsoft Kangkang" => "康康 · Windows 离线男声",
        "Microsoft Yaoyao" => "瑶瑶 · Windows 离线女声",
        "Microsoft Huihui Desktop" => "慧慧 · Windows 桌面语音",
        "Microsoft Huihui" => "慧慧 · Windows 内置语音",
        _ => name.StartsWith(DashScopeVoicePrefix, StringComparison.OrdinalIgnoreCase)
            ? "我的百炼复刻音色"
            : name,
    };

    private const string DashScopeVoicePrefix = "dashscope:";

    /// <summary>
    /// 完整说明（含气质描述），给悬停提示用。
    /// 气质描述对主持人选音色有用，但不该占下拉框的宽度。
    /// </summary>
    public static string Describe(string name) => name switch
    {
        "zh-CN-YunxiNeural" => "云希（微软神经 · 悬疑叙事男声）",
        "zh-CN-YunjianNeural" => "云健（微软神经 · 沉稳评书男声）",
        "zh-CN-XiaoxiaoNeural" => "晓晓（微软神经 · 真实自然女声）",
        "Microsoft Kangkang" => "康康（Windows 内置 · 沉稳离线男声）",
        "Microsoft Yaoyao" => "瑶瑶（Windows 内置 · 亲切离线女声）",
        "Microsoft Huihui Desktop" => "慧慧（Windows 桌面 · 经典机械音）",
        "Microsoft Huihui" => "慧慧（Windows 内置 · 经典机械音）",
        "dashscope:longanyang" => "安阳（阿里云百炼 CosyVoice · 系统预置真人男声，需联网）",
        "dashscope:longanhuan_v3" => "安欢（阿里云百炼 CosyVoice · 系统预置真人女声，需联网）",
        "dashscope:longhuhu_v3" => "呼呼（阿里云百炼 CosyVoice · 系统预置真人童声，需联网）",
        "dashscope:cosyvoice-v3.5-plus-userdm2-334d499abdd74356bdddd2797a0ce8a7" => "胡磊（你的专属复刻男声 · cosyvoice-v3.5-plus，需联网）",
        "dashscope:cosyvoice-v3.5-plus-realdm2-8cf5e5fbe538450a9992486e4b5bea69" => "年轻男口语（脱口秀式的松弛口吻 · cosyvoice-v3.5-plus，需联网）",
        "dashscope:cosyvoice-v3.5-plus-kamiya-f47f9b51f5b2404ab9cc459872001375" => "神谷浩史（清亮青年男声 · cosyvoice-v3.5-plus，需联网）",
        "dashscope:longyue_v3" => "龙悦（温暖磁性女声 · cosyvoice-v3-flash 系统预置，需联网）",
        "dashscope:cosyvoice-v3.5-plus-yanzi-7657ae1614194dc5a7e929e15d4545c7" => "孙燕姿（清亮女声 · cosyvoice-v3.5-plus，需联网）",
        "dashscope:cosyvoice-v3.5-plus-xufei-0387fdb5969d471f89e6aa3fac5051f7" => "许飞（干净女声 · cosyvoice-v3.5-plus，需联网）",
        _ => name.StartsWith(DashScopeVoicePrefix, StringComparison.OrdinalIgnoreCase)
            ? "你自建的百炼复刻音色（需联网，失败时自动改用本机音色）"
            : name,
    };
}
