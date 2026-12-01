using LocalDm.Core.Tablet;

namespace LocalDm.Tablet;

/// <summary>当前材料版本的发言顺序；队首为当前发言人。</summary>
public sealed class TabletFloorQueue
{
    private static readonly TimeSpan RecordingLease = TimeSpan.FromSeconds(45);
    private readonly object _gate = new();
    private readonly List<TabletRole> _roles = [];
    private readonly Dictionary<string, (int Generation, string? RecordingId, DateTimeOffset ExpiresAt)> _recordings = new(StringComparer.Ordinal);
    private readonly TimeProvider _timeProvider;
    private int _generation = -1;
    private long _version;

    public TabletFloorQueue(TimeProvider? timeProvider = null) => _timeProvider = timeProvider ?? TimeProvider.System;

    public event Action? Changed;
    public event Action<TabletRole?>? PrioritySpeakerChanged;

    public void StartTabletRecording(string device, int generation, string? recordingId = null)
    {
        lock (_gate)
        {
            _recordings[device] = (generation, recordingId, _timeProvider.GetUtcNow() + RecordingLease);
        }
    }

    public void EndTabletRecording(string device, int generation, string? recordingId = null)
    {
        lock (_gate)
        {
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

    public (long Version, TabletRole[] Roles) Read(int generation)
    {
        bool changed;
        bool headChanged;
        TabletRole? head;
        (long Version, TabletRole[] Roles) result;
        lock (_gate)
        {
            var previousHead = _roles.FirstOrDefault();
            changed = ResetIfChanged(generation);
            head = _roles.FirstOrDefault();
            headChanged = !SameRole(previousHead, head);
            result = (_version, _roles.ToArray());
        }
        if (changed) Changed?.Invoke();
        if (headChanged) PrioritySpeakerChanged?.Invoke(head);
        return result;
    }

    public void Change(int generation, string action, TabletRole? role = null)
    {
        bool changed;
        bool headChanged;
        TabletRole? head;
        lock (_gate)
        {
            var previousHead = _roles.FirstOrDefault();
            changed = ResetIfChanged(generation);
            switch (action)
            {
                case "raise" when role is not null && !_roles.Any(r => r.RoleId == role.RoleId):
                    _roles.Add(role);
                    changed = true;
                    break;
                case "lower" when role is not null:
                    changed |= _roles.RemoveAll(r => r.RoleId == role.RoleId) > 0;
                    break;
                case "done" when role is not null && _roles.Count > 0 && _roles[0].RoleId == role.RoleId:
                case "skip" when _roles.Count > 0:
                    _roles.RemoveAt(0);
                    changed = true;
                    break;
                case "clear" when _roles.Count > 0:
                    _roles.Clear();
                    changed = true;
                    break;
            }
            if (changed) _version++;
            head = _roles.FirstOrDefault();
            headChanged = !SameRole(previousHead, head);
        }
        if (changed) Changed?.Invoke();
        if (headChanged) PrioritySpeakerChanged?.Invoke(head);
    }

    public void RemoveUnclaimed(int generation, IReadOnlyList<string> claimedRoles)
    {
        bool changed;
        bool headChanged;
        TabletRole? head;
        lock (_gate)
        {
            var previousHead = _roles.FirstOrDefault();
            changed = ResetIfChanged(generation);
            if (_roles.RemoveAll(role => !claimedRoles.Contains(role.RoleId)) > 0)
            {
                _version++;
                changed = true;
            }
            head = _roles.FirstOrDefault();
            headChanged = !SameRole(previousHead, head);
        }
        if (changed) Changed?.Invoke();
        if (headChanged) PrioritySpeakerChanged?.Invoke(head);
    }

    private static bool SameRole(TabletRole? left, TabletRole? right) =>
        left?.RoleId == right?.RoleId;

    private bool ResetIfChanged(int generation)
    {
        if (_generation == generation) return false;
        _generation = generation;
        _roles.Clear();
        _version++;
        return true;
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
