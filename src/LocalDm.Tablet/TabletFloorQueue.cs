using LocalDm.Core.Tablet;

namespace LocalDm.Tablet;

/// <summary>当前材料版本的发言顺序；队首为当前发言人。</summary>
public sealed class TabletFloorQueue
{
    private readonly object _gate = new();
    private readonly List<TabletRole> _roles = [];
    private int _generation = -1;
    private long _version;

    public event Action? Changed;

    public (long Version, TabletRole[] Roles) Read(int generation)
    {
        bool changed;
        (long Version, TabletRole[] Roles) result;
        lock (_gate)
        {
            changed = ResetIfChanged(generation);
            result = (_version, _roles.ToArray());
        }
        if (changed) Changed?.Invoke();
        return result;
    }

    public void Change(int generation, string action, TabletRole? role = null)
    {
        bool changed;
        lock (_gate)
        {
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
        }
        if (changed) Changed?.Invoke();
    }

    public void RemoveUnclaimed(int generation, IReadOnlyList<string> claimedRoles)
    {
        bool changed;
        lock (_gate)
        {
            changed = ResetIfChanged(generation);
            if (_roles.RemoveAll(role => !claimedRoles.Contains(role.RoleId)) > 0)
            {
                _version++;
                changed = true;
            }
        }
        if (changed) Changed?.Invoke();
    }

    private bool ResetIfChanged(int generation)
    {
        if (_generation == generation) return false;
        _generation = generation;
        _roles.Clear();
        _version++;
        return true;
    }
}
