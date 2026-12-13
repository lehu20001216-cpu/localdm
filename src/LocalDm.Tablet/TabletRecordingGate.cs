namespace LocalDm.Tablet;

/// <summary>Serialize proactive speech against active tablet recording leases.</summary>
public sealed class TabletRecordingGate
{
    private static readonly TimeSpan RecordingLease = TimeSpan.FromSeconds(70);
    private readonly object _gate = new();
    private readonly Dictionary<string, (int Generation, string? RecordingId, long? RecordingSeq, DateTimeOffset ExpiresAt)> _recordings = new(StringComparer.Ordinal);
    private readonly Dictionary<string, long> _recordingSequences = new(StringComparer.Ordinal);
    private readonly TimeProvider _timeProvider;
    public TabletRecordingGate(TimeProvider? timeProvider = null) => _timeProvider = timeProvider ?? TimeProvider.System;

    public bool StartTabletRecording(string device, int generation, string? recordingId = null, long? recordingSeq = null)
    {
        lock (_gate)
        {
            if (recordingSeq is { } sequence)
            {
                if (sequence <= _recordingSequences.GetValueOrDefault(device)) return false;
                _recordingSequences[device] = sequence;
            }
            _recordings[device] = (generation, recordingId, recordingSeq, _timeProvider.GetUtcNow() + RecordingLease);
            return true;
        }
    }

    public void EndTabletRecording(string device, int generation, string? recordingId = null, long? recordingSeq = null)
    {
        lock (_gate)
        {
            if (recordingSeq is { } sequence)
            {
                var latest = _recordingSequences.GetValueOrDefault(device);
                if (sequence < latest) return;
                if (sequence > latest)
                {
                    _recordingSequences[device] = sequence;
                    if (_recordings.TryGetValue(device, out var newerRecording)
                        && newerRecording.Generation == generation
                        && (newerRecording.RecordingSeq is null || newerRecording.RecordingSeq <= sequence))
                    {
                        _recordings.Remove(device);
                    }
                    return;
                }
                if (_recordings.TryGetValue(device, out var sequencedRecording)
                    && sequencedRecording.Generation == generation
                    && sequencedRecording.RecordingSeq == sequence
                    && (recordingId is null || string.Equals(sequencedRecording.RecordingId, recordingId, StringComparison.Ordinal)))
                {
                    _recordings.Remove(device);
                }
                return;
            }

            if (_recordings.TryGetValue(device, out var recording)
                && recording.Generation == generation
                && (recordingId is null || string.Equals(recording.RecordingId, recordingId, StringComparison.Ordinal)))
            {
                _recordings.Remove(device);
            }
        }
    }

    public bool IsTabletRecording(int generation)
    {
        lock (_gate)
        {
            return IsTabletRecordingUnsafe(generation);
        }
    }

    public bool TryRunIfNoTabletRecording(int generation, Action action)
    {
        lock (_gate)
        {
            if (IsTabletRecordingUnsafe(generation)) return false;
            action();
            return true;
        }
    }

    private bool IsTabletRecordingUnsafe(int generation)
    {
        var now = _timeProvider.GetUtcNow();
        foreach (var device in _recordings
            .Where(entry => entry.Value.Generation != generation || entry.Value.ExpiresAt <= now)
            .Select(entry => entry.Key)
            .ToArray())
        {
            _recordings.Remove(device);
        }
        return _recordings.Count > 0;
    }
}
