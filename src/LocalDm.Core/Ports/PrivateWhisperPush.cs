using LocalDm.Core.Domain;

namespace LocalDm.Core.Ports;

/// <summary>
/// DM 主动私发：把一条已经落库的私聊消息推给「认领了该角色」的设备。
///
/// 只定向推送，不写公屏、不进电脑 TTS、不改其他角色的私聊历史；
/// 目标设备不在线时由私聊存档兜底，平板重连后照旧能拉到。
/// </summary>
public interface IPrivateWhisperPusher
{
    void Publish(string sessionId, string roleId, PrivateMessage message);
}

/// <summary>没有接入平板服务时的空实现：私聊照样落库，只是当下没人收到实时事件。</summary>
public sealed class NoPrivateWhisperPusher : IPrivateWhisperPusher
{
    public void Publish(string sessionId, string roleId, PrivateMessage message) { }
}
