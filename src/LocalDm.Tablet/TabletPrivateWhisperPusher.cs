using LocalDm.Core.Domain;
using LocalDm.Core.Ports;

namespace LocalDm.Tablet;

/// <summary>
/// DM 主动私发的推送出口：只发给认领了该角色、且仍在同一局的设备。
///
/// 推送本身不加锁，也不读盘；身份快照与定向判断在 <see cref="TabletSpikeState"/> 的认领锁内取，
/// 真正写入 SSE 历史时由事件流自己的短锁串行。
/// </summary>
public sealed class TabletPrivateWhisperPusher(TabletSpikeState state, TabletEventStream events) : IPrivateWhisperPusher
{
    public void Publish(string sessionId, string roleId, PrivateMessage message)
    {
        ArgumentNullException.ThrowIfNull(message);
        foreach (var (deviceKey, identity) in state.DevicesForRole(roleId))
        {
            if (!string.Equals(identity.SessionId, sessionId, StringComparison.Ordinal)) continue;
            events.PublishWhisper(deviceKey, identity, message);
        }
    }
}
