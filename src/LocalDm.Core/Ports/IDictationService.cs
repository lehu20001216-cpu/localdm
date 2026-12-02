using LocalDm.Core.Domain;

namespace LocalDm.Core.Ports;

public enum DictationState { Idle, Preparing, Listening, Recognizing }

/// <summary>识别结果：Text 为空时 Problem 说明原因，直接给人看。</summary>
public sealed record DictationResult(string Text, string? Problem);

/// <summary>语音听写运行时配置。</summary>
public sealed record DictationOptions
{
    public DictationMode Mode { get; init; } = DictationMode.Vad;

    public int VadSilenceMs { get; init; } = ToolSettings.DefaultDictationVadSilenceMs;

    public string? DeviceName { get; init; }
}

/// <summary>
/// 语音转文字：本机录音、本机识别；支持 VAD 自动分段与手动后备模式。
/// </summary>
public interface IDictationService : IDisposable
{
    DictationState State { get; }

    event Action<DictationState>? StateChanged;

    /// <summary>准备模型时的进度文字（只在首次复制模型时出现）。</summary>
    event Action<string>? Progress;

    /// <summary>VAD 分段识别完成时的增量结果（每一段立即触发一次）。</summary>
    event Action<string>? PartialResult;

    /// <summary>当前录音电平（0.0 到 1.0，用于设置页电平表或状态反馈）。</summary>
    event Action<double>? InputLevelChanged;

    /// <summary>更新听写模式、VAD 静音阈值和目标麦克风。</summary>
    void Configure(DictationOptions options);

    /// <summary>设置本局剧本热词（角色名、地名等），提升人名地名准确率。</summary>
    void SetHotwords(IReadOnlyList<string> hotwords);

    /// <summary>列出本机可用麦克风设备名称。</summary>
    IReadOnlyList<string> ListInputDevices();

    /// <summary>开启临时麦克风电平监听（设置页试音用），Dispose 返回句柄即停止。</summary>
    IDisposable? StartInputMonitor(string? deviceName, Action<double> onLevel);

    /// <summary>准备模型并开始录音。返回 null 表示已经在听；返回文字表示没能开始，原因直接给人看。</summary>
    Task<string?> StartAsync(CancellationToken cancellationToken);

    /// <summary>停止录音并识别（VAD 模式下刷新尾段并返回整轮拼接文本）。</summary>
    Task<DictationResult> StopAsync(CancellationToken cancellationToken);

    /// <summary>放弃本次录音，什么都不识别。</summary>
    void Cancel();

    /// <summary>
    /// 刚结束这一轮的原声（WAV 容器的字节）；没录到、已发送或实现不支持时为 null。
    /// 只在输入栏给人试听用，不落盘、不进消息，也不参与识别。
    /// </summary>
    byte[]? LastUtteranceWav => null;
}
