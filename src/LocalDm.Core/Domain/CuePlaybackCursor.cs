using System.Text.Json.Serialization;

namespace LocalDm.Core.Domain;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum CuePlayheadStatus
{
    Standby = 0,
    Running = 1,
    Paused = 2,
    Faulted = 3,
    Completed = 4,
    Skipped = 5,
}

/// <summary>
/// QLab 风格固定演出播控游标：记录当前环节演出的步进索引、播放头状态与已提交语音索引，
/// 保障暂停、故障重试、跳过与重播时精准续播且绝不重复向聊天记录写入台词。
/// </summary>
public sealed record CuePlaybackCursor
{
    public required string PhaseId { get; init; }

    public int CurrentIndex { get; init; }

    public CuePlayheadStatus PlayheadStatus { get; init; } = CuePlayheadStatus.Standby;

    public IReadOnlyList<int> CommittedSpeechIndices { get; init; } = [];

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? LastError { get; init; }

    public static CuePlaybackCursor Standby(string phaseId) => new()
    {
        PhaseId = phaseId,
        CurrentIndex = 0,
        PlayheadStatus = CuePlayheadStatus.Standby,
        CommittedSpeechIndices = [],
    };
}
