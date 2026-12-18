using LocalDm.Core.Domain;

namespace LocalDm.Core.Ports;

public enum ShowControlCueKind
{
    Bgm,
    Sfx,
    Fx,
}

public sealed record ShowControlCue(
    ShowControlCueKind Kind,
    string Target,
    IReadOnlyList<string>? PlaylistTargets = null);

/// <summary>非阻塞发布主持词中的演出事件。</summary>
public interface IShowControlBus
{
    bool TryPublish(ShowControlCue cue);

    IDisposable Subscribe(Action<ShowControlCue> subscriber);
}

/// <summary>消费主持词中发布的演出 Cue。</summary>
public interface IShowControlCueConsumer
{
    void HandleShowControlCue(ShowControlCue cue);
}

/// <summary>播放环节音频。一次性音频等到结束；循环 BGM 排入后立即返回。</summary>
public interface IShowControlCuePlayer
{
    Task PlayCueAsync(PhaseAudioCue cue, CancellationToken cancellationToken);
}

/// <summary>PC 对环节背景音乐的静音、播放与音量控制。</summary>
public interface IBackgroundMusicControl
{
    bool IsMuted { get; }

    void SetMuted(bool muted);

    bool IsPaused => false;

    void SetPaused(bool paused) { }

    int Volume => 100;

    void SetVolume(int volume) { }

    void Stop() { }
}
