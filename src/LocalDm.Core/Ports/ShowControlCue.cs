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
}
