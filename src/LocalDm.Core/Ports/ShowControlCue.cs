namespace LocalDm.Core.Ports;

public enum ShowControlCueKind
{
    Bgm,
    Sfx,
    Fx,
}

public sealed record ShowControlCue(ShowControlCueKind Kind, string Target);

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
