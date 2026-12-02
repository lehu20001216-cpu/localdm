using LocalDm.Core.Domain;
using LocalDm.Core.Ports;

namespace LocalDm.Core.Hosting;

/// <summary>逐步执行剧本声明的公开演出；每步完成后才开始下一步。</summary>
public sealed class ScriptedSequencePlayer
{
    private readonly Func<int, CancellationToken, Task> _pause;

    public ScriptedSequencePlayer(Func<int, CancellationToken, Task>? pause = null) =>
        _pause = pause ?? ((durationMs, cancellationToken) =>
            durationMs == 0 ? Task.CompletedTask : Task.Delay(durationMs, cancellationToken));

    public async Task PlayAsync(
        IReadOnlyList<PerformanceStep> sequence,
        Func<string, string?, CancellationToken, Task> speak,
        Func<string, CancellationToken, Task> playAudio,
        CancellationToken cancellationToken)
    {
        foreach (var step in sequence)
        {
            cancellationToken.ThrowIfCancellationRequested();
            switch (step)
            {
                case SpeakPerformanceStep speech:
                    await speak(speech.Text, speech.VoiceRole, cancellationToken);
                    break;
                case PausePerformanceStep pause:
                    await _pause(pause.DurationMs, cancellationToken);
                    break;
                case PlayAudioPerformanceStep audio:
                    await playAudio(audio.CueId, cancellationToken);
                    break;
                default:
                    throw new InvalidOperationException("Unknown scripted performance step.");
            }
        }
    }
}

public sealed class PhaseBgmController(IShowControlBus bus)
{
    private string? _activePath;

    public string? CurrentCueId { get; private set; }

    public string? CurrentRelativePath => _activePath;

    public bool EnterPhase(ScriptPhase phase)
    {
        var cue = phase.AudioCues?.FirstOrDefault(candidate =>
            string.Equals(candidate.Kind, "bgm", StringComparison.OrdinalIgnoreCase)
            && !candidate.IsSpoilerCue
            && !candidate.IsPrivateCue);
        return cue is not null && SwitchTo(cue);
    }

    public bool SwitchTo(PhaseAudioCue cue)
    {
        if (!string.Equals(cue.Kind, "bgm", StringComparison.OrdinalIgnoreCase)
            || cue.IsSpoilerCue
            || cue.IsPrivateCue
            || string.IsNullOrWhiteSpace(cue.RelativePath))
        {
            return false;
        }

        if (string.Equals(_activePath, cue.RelativePath, StringComparison.OrdinalIgnoreCase))
        {
            CurrentCueId = cue.CueId;
            return false;
        }

        if (!bus.TryPublish(new ShowControlCue(ShowControlCueKind.Bgm, cue.RelativePath)))
        {
            return false;
        }

        _activePath = cue.RelativePath;
        CurrentCueId = cue.CueId;
        return true;
    }
}

public static class PerformanceVoiceResolver
{
    public static string? Resolve(string? voiceRole, string? hostVoiceId, IReadOnlyList<string> availableVoiceIds)
    {
        if (string.IsNullOrWhiteSpace(voiceRole)
            || voiceRole.Equals("host", StringComparison.OrdinalIgnoreCase)
            || voiceRole.Equals("主持人", StringComparison.Ordinal))
        {
            return hostVoiceId;
        }

        if (availableVoiceIds.Contains(voiceRole, StringComparer.Ordinal))
        {
            return voiceRole;
        }

        return availableVoiceIds.FirstOrDefault(voiceId => !string.Equals(voiceId, hostVoiceId, StringComparison.Ordinal))
               ?? hostVoiceId;
    }
}
