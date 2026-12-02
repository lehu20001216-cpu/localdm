using System.Text.Json.Serialization;

namespace LocalDm.Core.Domain;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum PhaseSubmissionKind
{
    Passcode = 0,
    SecretChoice = 1,
    SecretText = 2,
}

/// <summary>剧本配置的通用私密提交项；AcceptedAnswers 只留在服务端剧本包中。</summary>
public sealed record PhaseSubmissionPrompt
{
    public required string SubmissionId { get; init; }

    public required string Title { get; init; }

    public required PhaseSubmissionKind Kind { get; init; }

    /// <summary>null 表示要求本局全部玩家提交。</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? RequiredCount { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<string>? Options { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<string>? AcceptedAnswers { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<string>? UnlockMaterialIds { get; init; }

    /// <summary>仅 SecretChoice 使用；false 时必须且只能选择一项。</summary>
    public bool AllowMultiple { get; init; }
}
