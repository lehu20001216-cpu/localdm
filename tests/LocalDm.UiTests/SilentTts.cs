using LocalDm.Core.Domain;
using LocalDm.Core.Ports;

namespace LocalDm.UiTests;

internal sealed class SilentTts : LocalDm.Core.Ports.ITtsService
{
    public bool IsSpeaking => false;
    public int ReplayCount { get; private set; }

    public IReadOnlyList<LocalDm.Core.Ports.TtsVoice> GetChineseVoices() =>
        [new LocalDm.Core.Ports.TtsVoice { Name = "测试音色", Culture = "zh-CN" }];

    public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) =>
        Task.CompletedTask;

    public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken)
    {
        ReplayCount++;
        return Task.CompletedTask;
    }

    public void Stop()
    {
    }
}
