using System.Text.Json.Serialization;
using LocalDm.Core.Tablet;

namespace LocalDm.Core.Domain;

public enum PrivateMessageRole
{
    User,
    Assistant,
}

public sealed record PrivateMessage
{
    public required long Sequence { get; init; }

    public required PrivateMessageRole Role { get; init; }

    public required string Content { get; init; }

    public required DateTimeOffset CreatedAt { get; init; }

    /// <summary>可选富内容消息块；为空时表示纯文本消息。</summary>
    [JsonPropertyName("blocks")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<ChatMessageBlock>? Blocks { get; init; }
}
