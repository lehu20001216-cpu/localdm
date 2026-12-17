using LocalDm.Core.Domain;

namespace LocalDm.Infrastructure.Voice;

/// <summary>
/// 把设置里的云端语音档位与密钥装进 <see cref="TtsService"/>。
/// 密钥只从环境变量 <c>DASHSCOPE_API_KEY</c> 或数据目录下的 DPAPI 密文读，
/// 不经过设置文件，也不出现在日志与界面回显里。
/// </summary>
public static class CloudVoiceConfigurator
{
    public static void Apply(TtsService tts, ToolSettings settings, string? dataRoot, Func<IDashScopeTransport>? transportFactory = null)
    {
        tts.ListeningFeedback = settings.ListeningFeedback;
        tts.Speed = settings.Experience?.Personas.Speed ?? settings.SpeechSpeed;
        var options = new DashScopeCosyVoiceOptions
        {
            Model = string.IsNullOrWhiteSpace(settings.CloudVoiceModel)
                ? DashScopeCosyVoiceOptions.DefaultModel
                : settings.CloudVoiceModel.Trim(),
            Voice = string.IsNullOrWhiteSpace(settings.CloudVoiceId)
                ? DashScopeCosyVoiceOptions.DefaultVoice
                : settings.CloudVoiceId.Trim(),
        };
        tts.ConfigureCloudVoice(options, DashScopeApiKeyStore.Resolve(dataRoot), transportFactory);
    }
}
