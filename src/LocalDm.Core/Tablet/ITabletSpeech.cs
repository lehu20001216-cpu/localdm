namespace LocalDm.Core.Tablet;

/// <summary>
/// 平板发言提交后的即时处理结果。
/// </summary>
public enum TabletSpeechOutcome
{
    /// <summary>接受并开始处理一轮发言。</summary>
    Accepted,

    /// <summary>平板桌上聊天已记入公开记录与记忆，不触发主持回应。</summary>
    Posted,

    /// <summary>识别为环节或揭秘等推进提议，仅提示主持人确认，不送模型。</summary>
    Proposed,

    /// <summary>当前正在生成或朗读中，无法接受新发言。</summary>
    Busy,

    /// <summary>发言内容为空或仅包含空白字符。</summary>
    Empty,

    /// <summary>当前未加载剧本或未建立对局。</summary>
    NoSession,

    /// <summary>未配置模型 ID。</summary>
    NoModel,

    /// <summary>发言任务的对局或认领已过期，客户端应重新同步。</summary>
    StaleSession,

    /// <summary>指定消息不存在或不允许重播。</summary>
    NotReplayable,
}

/// <summary>
/// 平板发言提交确认：包含同步判定的结果，以及等待整轮处理（回答与朗读）完成的 Task。
/// </summary>
public sealed record TabletSpeechAck(TabletSpeechOutcome Outcome, Task Completion)
{
    /// <summary>构造一个直接被拒绝（Completion 已完成）的确认。</summary>
    public static TabletSpeechAck Rejected(TabletSpeechOutcome outcome) => new(outcome, Task.CompletedTask);
}

/// <summary>
/// 平板玩家发言随附的本机原声：服务端本局临时语音缓存里那一段的引用。
///
/// <see cref="Url"/> 是相对路径，平板与电脑都拿着自己的凭据去取；绝不写本机物理路径。
/// </summary>
public sealed record PlayerAudioClip(string RecordingId, string Url, double DurationSeconds, string Label)
{
    [System.Text.Json.Serialization.JsonIgnore]
    public long AsrEnd { get; init; }

    /// <summary>转成公屏 / 本局记录消息顶部的音频块（玩家原声，不限定角色）。</summary>
    public AudioClipChatBlock ToBlock() => new()
    {
        CueId = RecordingId,
        Label = Label,
        Url = Url,
        DurationSeconds = DurationSeconds > 0 ? DurationSeconds : null,
    };
}

/// <summary>
/// 平板发言端口：供平板服务接入，向对局提交角色发言。
/// </summary>
public interface ITabletSpeech
{
    /// <summary>是否正处于生成回答或朗读中。</summary>
    bool IsBusy { get; }

    /// <summary>是否正在朗读语音。</summary>
    bool IsSpeaking { get; }

    /// <summary>平板对话是否仅在 @主持人 时才回应。</summary>
    bool MentionOnly => false;

    /// <summary>判断一条平板发言是否需要主持介入（回应、提案或等待议题）。</summary>
    bool NeedsHostReply(string text) => true;

    /// <summary>提交平板角色发言。</summary>
    Task<TabletSpeechAck> SubmitAsync(string roleName, string text);

    /// <summary>异步宿主在最终提交的串行边界内调用校验；同步探针直接校验。</summary>
    Task<TabletSpeechAck> SubmitAsync(string roleName, string text, Func<string?, bool> isCurrent) =>
        isCurrent(null) ? SubmitAsync(roleName, text) :
            Task.FromResult(TabletSpeechAck.Rejected(TabletSpeechOutcome.StaleSession));

    /// <summary>带可选玩家附带线索卡的提交入口，兼容未重写该重载的测试替身。</summary>
    Task<TabletSpeechAck> SubmitAsync(
        string roleName,
        string text,
        IReadOnlyList<ClueCardRef>? attachedCards,
        Func<string?, bool> isCurrent) =>
        SubmitAsync(roleName, text, isCurrent);

    /// <summary>带原声片段的提交入口：宿主把片段放在这条消息块的顶部，兼容未重写该重载的替身。</summary>
    Task<TabletSpeechAck> SubmitAsync(
        string roleName,
        string text,
        IReadOnlyList<ClueCardRef>? attachedCards,
        Func<string?, bool> isCurrent,
        PlayerAudioClip? audio) =>
        SubmitAsync(roleName, text, attachedCards, isCurrent);

    /// <summary>向主持人要一条当前环节的渐进提示（与发言同一串行权威边界）。</summary>
    Task<TabletSpeechAck> RequestHintAsync(string roleName, Func<string?, bool> isCurrent, string? topicLabel) =>
        RequestHintAsync(roleName, isCurrent);

    Task<TabletSpeechAck> RequestHintAsync(string roleName, Func<string?, bool> isCurrent) =>
        Task.FromResult(TabletSpeechAck.Rejected(TabletSpeechOutcome.NoSession));

    /// <summary>玩家开始开口时取消后台主动生成。</summary>
    void PlayerStartedSpeaking() { }

    /// <summary>打断当前的朗读。若正在朗读则打断并返回 true；否则返回 false。</summary>
    bool StopSpeaking();

    /// <summary>当前朗读是否处于暂停状态。</summary>
    bool IsPaused => false;

    /// <summary>当前主持朗读语速（默认 1.0）。</summary>
    float SpeechSpeed => 1f;

    /// <summary>暂停当前朗读。若正在朗读则暂停并返回 true；否则返回 false。</summary>
    bool PauseSpeaking() => false;

    /// <summary>继续已暂停的朗读。若处于暂停状态则继续并返回 true；否则返回 false。</summary>
    bool ResumeSpeaking() => false;

    /// <summary>按 messageId 重播一条主持公开消息，不等待播完即返回。</summary>
    Task<TabletSpeechAck> ReplayAsync(string messageId, Func<string?, bool> isCurrent) =>
        Task.FromResult(TabletSpeechAck.Rejected(TabletSpeechOutcome.NotReplayable));
}

/// <summary>平板发言身份常量。</summary>
public static class TabletSpeechIdentity
{
    /// <summary>平板管理员以「全体玩家/桌前发言」身份向主持提问。</summary>
    public const string All = "全体";
}
