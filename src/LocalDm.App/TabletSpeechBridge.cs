using System.Windows.Threading;
using LocalDm.App.ViewModels;
using LocalDm.Core.Tablet;

namespace LocalDm.App;

/// <summary>
/// 平板发言与桌面主持界面的桥接类。
/// 
/// 外部平板请求运行在 Kestrel 线程池上；修改主持界面状态必须经由 <see cref="Dispatcher"/> 调度。
/// 开始发言信号先取消后台任务，再异步调度止音，不等待界面线程。
/// </summary>
public sealed class TabletSpeechBridge(HostViewModel host, Dispatcher dispatcher, Func<float>? speechSpeed = null) : ITabletSpeech
{
    public bool IsBusy => host.IsBusy;

    public bool IsSpeaking => host.IsSpeaking;

    public bool MentionOnly => host.TabletMentionOnly;

    public float SpeechSpeed => speechSpeed?.Invoke() ?? 1f;

    public bool NeedsHostReply(string text) => host.NeedsHostReplyForTablet(text);

    public Task<TabletSpeechAck> SubmitAsync(string roleName, string text)
    {
        return dispatcher.InvokeAsync(() => host.SubmitTabletSpeech(roleName, text)).Task;
    }

    public Task<TabletSpeechAck> SubmitAsync(string roleName, string text, Func<string?, bool> isCurrent)
    {
        return dispatcher.InvokeAsync(() =>
        {
            if (!isCurrent(host.Session.Session?.SessionId))
                return TabletSpeechAck.Rejected(TabletSpeechOutcome.StaleSession);
            return host.SubmitTabletSpeech(roleName, text);
        }).Task;
    }

    public Task<TabletSpeechAck> SubmitAsync(
        string roleName,
        string text,
        IReadOnlyList<ClueCardRef>? attachedCards,
        Func<string?, bool> isCurrent)
    {
        return dispatcher.InvokeAsync(() =>
        {
            if (!isCurrent(host.Session.Session?.SessionId))
                return TabletSpeechAck.Rejected(TabletSpeechOutcome.StaleSession);
            return host.SubmitTabletSpeech(roleName, text, attachedCards);
        }).Task;
    }

    public Task<TabletSpeechAck> SubmitAsync(
        string roleName,
        string text,
        IReadOnlyList<ClueCardRef>? attachedCards,
        Func<string?, bool> isCurrent,
        PlayerAudioClip? audio)
    {
        return dispatcher.InvokeAsync(() =>
        {
            if (!isCurrent(host.Session.Session?.SessionId))
                return TabletSpeechAck.Rejected(TabletSpeechOutcome.StaleSession);
            return host.SubmitTabletSpeech(roleName, text, attachedCards, audio);
        }).Task;
    }

    public Task<TabletSpeechAck> RequestHintAsync(string roleName, Func<string?, bool> isCurrent) =>
        RequestHintAsync(roleName, isCurrent, topicLabel: null);

    public Task<TabletSpeechAck> RequestHintAsync(string roleName, Func<string?, bool> isCurrent, string? topicLabel)
    {
        return dispatcher.InvokeAsync(() =>
        {
            if (!isCurrent(host.Session.Session?.SessionId))
                return TabletSpeechAck.Rejected(TabletSpeechOutcome.StaleSession);
            return host.SubmitTabletHint(roleName, topicLabel);
        }).Task;
    }

    public void PlayerStartedSpeaking()
    {
        host.CancelProactiveForTabletSpeech();
        if (!dispatcher.HasShutdownStarted)
            dispatcher.BeginInvoke(DispatcherPriority.Send, new Action(host.InterruptForRecording));
    }

    public bool StopSpeaking()
    {
        return dispatcher.Invoke(host.StopSpeakingForTablet);
    }

    public bool IsPaused => host.IsSpeechPaused;

    public bool PauseSpeaking() => dispatcher.Invoke(host.PauseSpeakingForTablet);

    public bool ResumeSpeaking() => dispatcher.Invoke(host.ResumeSpeakingForTablet);

    public Task<TabletSpeechAck> ReplayAsync(string messageId, Func<string?, bool> isCurrent) =>
        dispatcher.InvokeAsync(() => host.ReplayTabletMessage(messageId, isCurrent)).Task;
}
