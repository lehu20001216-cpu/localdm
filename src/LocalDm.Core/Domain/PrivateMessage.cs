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
}
