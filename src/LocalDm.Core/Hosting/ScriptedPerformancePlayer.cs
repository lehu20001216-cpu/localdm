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

/// <summary>
/// QLab 风格固定演出协调器：支持断点暂停/续播、单步跳过、全部跳过、TTS 报错原地重试、
/// 整幕重播，并通过 <see cref="CuePlaybackCursor.CommittedSpeechIndices"/> 保证台词不重复写入聊天记录。
/// </summary>
public sealed class ScriptedCueRunner
{
    private readonly Func<int, CancellationToken, Task> _pause;
    private readonly object _gate = new();
    private CancellationTokenSource? _activeCts;
    private bool _pauseRequested;
    private bool _skipOneRequested;
    private bool _skipAllRequested;

    public ScriptedCueRunner(Func<int, CancellationToken, Task>? pause = null) =>
        _pause = pause ?? ((durationMs, cancellationToken) =>
            durationMs == 0 ? Task.CompletedTask : Task.Delay(durationMs, cancellationToken));

    public CuePlaybackCursor Cursor { get; private set; } = CuePlaybackCursor.Standby(string.Empty);

    public void LoadCursor(CuePlaybackCursor cursor)
    {
        ArgumentNullException.ThrowIfNull(cursor);
        lock (_gate)
        {
            Cursor = cursor with
            {
                CurrentIndex = Math.Max(0, cursor.CurrentIndex),
                CommittedSpeechIndices = [.. cursor.CommittedSpeechIndices.Distinct().OrderBy(i => i)],
            };
        }
    }

    public void Reset(string phaseId)
    {
        CancellationTokenSource? previous;
        lock (_gate)
        {
            _pauseRequested = false;
            _skipOneRequested = false;
            _skipAllRequested = false;
            previous = _activeCts;
            _activeCts = null;
            Cursor = CuePlaybackCursor.Standby(phaseId);
        }

        CancelQuietly(previous);
    }

    public CuePlaybackCursor Pause(Action<CuePlaybackCursor>? onCursorChanged = null)
    {
        CancelActive(pause: true, skipOne: false, skipAll: false);
        CuePlaybackCursor snapshot;
        lock (_gate)
        {
            if (Cursor.PlayheadStatus is CuePlayheadStatus.Running or CuePlayheadStatus.Standby)
            {
                Cursor = Cursor with { PlayheadStatus = CuePlayheadStatus.Paused, LastError = null };
            }

            snapshot = Cursor;
        }

        onCursorChanged?.Invoke(snapshot);
        return snapshot;
    }

    public CuePlaybackCursor SkipOne(int sequenceLength, Action<CuePlaybackCursor>? onCursorChanged = null)
    {
        CancelActive(pause: false, skipOne: true, skipAll: false);
        CuePlaybackCursor snapshot;
        lock (_gate)
        {
            var nextIndex = Math.Min(Math.Max(0, sequenceLength), Cursor.CurrentIndex + 1);
            var nextStatus = nextIndex >= sequenceLength
                ? CuePlayheadStatus.Completed
                : CuePlayheadStatus.Paused;
            Cursor = Cursor with
            {
                CurrentIndex = nextIndex,
                PlayheadStatus = nextStatus,
                LastError = null,
            };
            snapshot = Cursor;
        }

        onCursorChanged?.Invoke(snapshot);
        return snapshot;
    }

    public CuePlaybackCursor SkipAll(int sequenceLength, Action<CuePlaybackCursor>? onCursorChanged = null)
    {
        CancelActive(pause: false, skipOne: false, skipAll: true);
        CuePlaybackCursor snapshot;
        lock (_gate)
        {
            Cursor = Cursor with
            {
                CurrentIndex = Math.Max(0, sequenceLength),
                PlayheadStatus = CuePlayheadStatus.Skipped,
                LastError = null,
            };
            snapshot = Cursor;
        }

        onCursorChanged?.Invoke(snapshot);
        return snapshot;
    }

    public Task<CuePlaybackCursor> PlayFromCursorAsync(
        string phaseId,
        IReadOnlyList<PerformanceStep> sequence,
        Func<int, SpeakPerformanceStep, Task>? commitSpeech,
        Func<int, SpeakPerformanceStep, bool, CancellationToken, Task> speak,
        Func<int, PlayAudioPerformanceStep, CancellationToken, Task> playAudio,
        Action<CuePlaybackCursor>? onCursorChanged = null,
        CancellationToken cancellationToken = default) =>
        RunCoreAsync(phaseId, sequence, resetIndexToZero: false, commitSpeech, speak, playAudio, onCursorChanged, cancellationToken);

    public Task<CuePlaybackCursor> ResumeAsync(
        string phaseId,
        IReadOnlyList<PerformanceStep> sequence,
        Func<int, SpeakPerformanceStep, Task>? commitSpeech,
        Func<int, SpeakPerformanceStep, bool, CancellationToken, Task> speak,
        Func<int, PlayAudioPerformanceStep, CancellationToken, Task> playAudio,
        Action<CuePlaybackCursor>? onCursorChanged = null,
        CancellationToken cancellationToken = default) =>
        RunCoreAsync(phaseId, sequence, resetIndexToZero: false, commitSpeech, speak, playAudio, onCursorChanged, cancellationToken);

    public Task<CuePlaybackCursor> ReplayAllAsync(
        string phaseId,
        IReadOnlyList<PerformanceStep> sequence,
        Func<int, SpeakPerformanceStep, Task>? commitSpeech,
        Func<int, SpeakPerformanceStep, bool, CancellationToken, Task> speak,
        Func<int, PlayAudioPerformanceStep, CancellationToken, Task> playAudio,
        Action<CuePlaybackCursor>? onCursorChanged = null,
        CancellationToken cancellationToken = default) =>
        RunCoreAsync(phaseId, sequence, resetIndexToZero: true, commitSpeech, speak, playAudio, onCursorChanged, cancellationToken);

    public async Task<CuePlaybackCursor> SkipOneAndResumeAsync(
        string phaseId,
        IReadOnlyList<PerformanceStep> sequence,
        Func<int, SpeakPerformanceStep, Task>? commitSpeech,
        Func<int, SpeakPerformanceStep, bool, CancellationToken, Task> speak,
        Func<int, PlayAudioPerformanceStep, CancellationToken, Task> playAudio,
        Action<CuePlaybackCursor>? onCursorChanged = null,
        CancellationToken cancellationToken = default)
    {
        var skipped = SkipOne(sequence.Count, onCursorChanged);
        if (skipped.CurrentIndex >= sequence.Count)
        {
            return skipped;
        }

        return await ResumeAsync(phaseId, sequence, commitSpeech, speak, playAudio, onCursorChanged, cancellationToken);
    }

    private async Task<CuePlaybackCursor> RunCoreAsync(
        string phaseId,
        IReadOnlyList<PerformanceStep> sequence,
        bool resetIndexToZero,
        Func<int, SpeakPerformanceStep, Task>? commitSpeech,
        Func<int, SpeakPerformanceStep, bool, CancellationToken, Task> speak,
        Func<int, PlayAudioPerformanceStep, CancellationToken, Task> playAudio,
        Action<CuePlaybackCursor>? onCursorChanged,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(sequence);
        ArgumentNullException.ThrowIfNull(speak);
        ArgumentNullException.ThrowIfNull(playAudio);

        using var linked = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        CancellationTokenSource? previous;
        HashSet<int> committed;
        CuePlaybackCursor initial;
        lock (_gate)
        {
            previous = _activeCts;
            _pauseRequested = false;
            _skipOneRequested = false;
            _skipAllRequested = false;

            var samePhase = string.Equals(Cursor.PhaseId, phaseId, StringComparison.Ordinal);
            var startIndex = resetIndexToZero || !samePhase ? 0 : Math.Clamp(Cursor.CurrentIndex, 0, sequence.Count);
            var alreadyCompleted = startIndex >= sequence.Count;
            _activeCts = alreadyCompleted ? null : linked;
            committed = samePhase
                ? new HashSet<int>(Cursor.CommittedSpeechIndices)
                : [];
            Cursor = new CuePlaybackCursor
            {
                PhaseId = phaseId,
                CurrentIndex = startIndex,
                PlayheadStatus = alreadyCompleted ? CuePlayheadStatus.Completed : CuePlayheadStatus.Running,
                CommittedSpeechIndices = [.. committed.OrderBy(i => i)],
                LastError = null,
            };
            initial = Cursor;
        }

        CancelQuietly(previous);
        onCursorChanged?.Invoke(initial);
        if (initial.PlayheadStatus == CuePlayheadStatus.Completed)
        {
            return initial;
        }

        try
        {
            CuePlaybackCursor completed;
            while (true)
            {
                int index;
                lock (_gate)
                {
                    if (!ReferenceEquals(_activeCts, linked))
                    {
                        return Cursor;
                    }

                    index = Cursor.CurrentIndex;
                    if (index >= sequence.Count)
                    {
                        Cursor = Cursor with { PlayheadStatus = CuePlayheadStatus.Completed, LastError = null };
                        completed = Cursor;
                        break;
                    }
                }

                linked.Token.ThrowIfCancellationRequested();
                var step = sequence[index];
                switch (step)
                {
                    case SpeakPerformanceStep speech:
                        var alreadyCommitted = committed.Contains(index);
                        if (!alreadyCommitted)
                        {
                            if (commitSpeech is not null)
                            {
                                await commitSpeech(index, speech);
                            }

                            committed.Add(index);
                            CuePlaybackCursor committedCursor;
                            lock (_gate)
                            {
                                if (!ReferenceEquals(_activeCts, linked))
                                {
                                    return Cursor;
                                }

                                Cursor = Cursor with
                                {
                                    CommittedSpeechIndices = [.. committed.OrderBy(i => i)],
                                };
                                committedCursor = Cursor;
                            }

                            onCursorChanged?.Invoke(committedCursor);
                        }

                        await speak(index, speech, alreadyCommitted, linked.Token);
                        break;

                    case PausePerformanceStep pauseStep:
                        await _pause(pauseStep.DurationMs, linked.Token);
                        break;

                    case PlayAudioPerformanceStep audioStep:
                        await playAudio(index, audioStep, linked.Token);
                        break;

                    default:
                        throw new InvalidOperationException("Unknown scripted performance step.");
                }

                CuePlaybackCursor advanced;
                lock (_gate)
                {
                    if (!ReferenceEquals(_activeCts, linked) || _pauseRequested || _skipOneRequested || _skipAllRequested)
                    {
                        return Cursor;
                    }

                    var nextIndex = index + 1;
                    Cursor = Cursor with
                    {
                        CurrentIndex = nextIndex,
                        PlayheadStatus = nextIndex >= sequence.Count ? CuePlayheadStatus.Completed : CuePlayheadStatus.Running,
                        LastError = null,
                    };
                    advanced = Cursor;
                }

                onCursorChanged?.Invoke(advanced);
                if (advanced.PlayheadStatus == CuePlayheadStatus.Completed)
                {
                    return advanced;
                }
            }

            onCursorChanged?.Invoke(completed);
            return completed;
        }
        catch (OperationCanceledException)
        {
            CuePlaybackCursor cancelledCursor;
            lock (_gate)
            {
                if (!ReferenceEquals(_activeCts, linked))
                {
                    return Cursor;
                }

                if (_skipAllRequested)
                {
                    Cursor = Cursor with { CurrentIndex = sequence.Count, PlayheadStatus = CuePlayheadStatus.Skipped, LastError = null };
                }
                else if (!_skipOneRequested)
                {
                    Cursor = Cursor with { PlayheadStatus = CuePlayheadStatus.Paused, LastError = null };
                }

                cancelledCursor = Cursor;
            }

            onCursorChanged?.Invoke(cancelledCursor);
            return cancelledCursor;
        }
        catch (DomainRuleException ex)
        {
            CuePlaybackCursor faulted;
            lock (_gate)
            {
                if (!ReferenceEquals(_activeCts, linked))
                {
                    return Cursor;
                }

                Cursor = Cursor with { PlayheadStatus = CuePlayheadStatus.Faulted, LastError = ex.PublicReason };
                faulted = Cursor;
            }

            onCursorChanged?.Invoke(faulted);
            return faulted;
        }
        catch (Exception ex)
        {
            CuePlaybackCursor faulted;
            lock (_gate)
            {
                if (!ReferenceEquals(_activeCts, linked))
                {
                    return Cursor;
                }

                Cursor = Cursor with { PlayheadStatus = CuePlayheadStatus.Faulted, LastError = ex.Message };
                faulted = Cursor;
            }

            onCursorChanged?.Invoke(faulted);
            return faulted;
        }
        finally
        {
            lock (_gate)
            {
                if (ReferenceEquals(_activeCts, linked))
                {
                    _activeCts = null;
                }
            }
        }
    }

    private void CancelActive(bool pause, bool skipOne, bool skipAll)
    {
        CancellationTokenSource? active;
        lock (_gate)
        {
            _pauseRequested = pause;
            _skipOneRequested = skipOne;
            _skipAllRequested = skipAll;
            active = _activeCts;
        }

        CancelQuietly(active);
    }

    private static void CancelQuietly(CancellationTokenSource? cts)
    {
        if (cts is null)
        {
            return;
        }

        try
        {
            cts.Cancel();
        }
        catch (ObjectDisposedException)
        {
        }
    }
}

public sealed class PhaseBgmController(IShowControlBus bus)
{
    private string? _activePath;
    private IReadOnlyList<string> _activePlaylist = [];
    private IReadOnlyList<PhaseAudioCue> _currentPlaylistCues = [];
    private int _activeTrackIndex;

    public string? CurrentCueId { get; private set; }

    public string? CurrentRelativePath => _activePath;

    public PhaseAudioCue? CurrentCue { get; private set; }

    public IReadOnlyList<PhaseAudioCue> CurrentPlaylist => _currentPlaylistCues;

    public int CurrentTrackIndex => _activeTrackIndex;

    public bool EnterPhase(ScriptPhase phase)
    {
        var cues = phase.AudioCues?
            .Where(candidate =>
                string.Equals(candidate.Kind, "bgm", StringComparison.OrdinalIgnoreCase)
                && !candidate.IsSpoilerCue
                && !candidate.IsPrivateCue
                && !string.IsNullOrWhiteSpace(candidate.RelativePath))
            .ToArray() ?? [];

        // 空 BGM 列表时保持当前背景音乐不中断（兼容跨环节连续播放）。
        if (cues.Length == 0)
        {
            return false;
        }

        return SwitchToPlaylist(cues);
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

        return SwitchToPlaylist([cue]);
    }

    public bool SwitchToPlaylist(IReadOnlyList<PhaseAudioCue> cues)
    {
        ArgumentNullException.ThrowIfNull(cues);
        var valid = cues
            .Where(cue =>
                string.Equals(cue.Kind, "bgm", StringComparison.OrdinalIgnoreCase)
                && !cue.IsSpoilerCue
                && !cue.IsPrivateCue
                && !string.IsNullOrWhiteSpace(cue.RelativePath))
            .ToArray();

        if (valid.Length == 0)
        {
            return false;
        }

        var paths = valid.Select(c => c.RelativePath).ToArray();

        // 若新歌单与当前正在循环的歌单完全一致，或当前正在播的曲子就是新环节的单曲/首曲，绝不从头重播。
        if (PlaylistEquals(_activePlaylist, paths))
        {
            _currentPlaylistCues = valid;
            var safeIndex = Math.Clamp(_activeTrackIndex, 0, valid.Length - 1);
            CurrentCue = valid[safeIndex];
            CurrentCueId = CurrentCue.CueId;
            return false;
        }

        if (_activePath is not null
            && paths.Length == 1
            && string.Equals(_activePath, paths[0], StringComparison.OrdinalIgnoreCase))
        {
            _activePlaylist = paths;
            _currentPlaylistCues = valid;
            _activeTrackIndex = 0;
            CurrentCue = valid[0];
            CurrentCueId = valid[0].CueId;
            return false;
        }

        if (!bus.TryPublish(new ShowControlCue(ShowControlCueKind.Bgm, paths[0], paths.Length > 1 ? paths : null)))
        {
            return false;
        }

        _activePlaylist = paths;
        _currentPlaylistCues = valid;
        _activeTrackIndex = 0;
        _activePath = paths[0];
        CurrentCue = valid[0];
        CurrentCueId = valid[0].CueId;
        return true;
    }

    /// <summary>单环节多首 BGM 按歌单顺序切到下一首，播完末首后整组循环回到首曲。</summary>
    public PhaseAudioCue? AdvanceTrack()
    {
        if (_currentPlaylistCues.Count == 0)
        {
            return null;
        }

        _activeTrackIndex = (_activeTrackIndex + 1) % _currentPlaylistCues.Count;
        var next = _currentPlaylistCues[_activeTrackIndex];
        _activePath = next.RelativePath;
        CurrentCue = next;
        CurrentCueId = next.CueId;
        return next;
    }

    public void Reset()
    {
        _activePath = null;
        _activePlaylist = [];
        _currentPlaylistCues = [];
        _activeTrackIndex = 0;
        CurrentCueId = null;
        CurrentCue = null;
    }

    private static bool PlaylistEquals(IReadOnlyList<string> left, IReadOnlyList<string> right)
    {
        if (left.Count != right.Count)
        {
            return false;
        }

        for (var i = 0; i < left.Count; i++)
        {
            if (!string.Equals(left[i], right[i], StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }
        }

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
