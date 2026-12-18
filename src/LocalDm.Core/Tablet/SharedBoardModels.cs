namespace LocalDm.Core.Tablet;

/// <summary>共享黑板只增事件类型常量。</summary>
public static class SharedBoardEventKinds
{
    public const string AddStroke = "add_stroke";
    public const string DeleteStroke = "delete_stroke";
    public const string RestoreStroke = "restore_stroke";
    public const string AddElement = "add_element";
    public const string MoveElement = "move_element";
    public const string UpdateElement = "update_element";
    public const string DeleteElement = "delete_element";
    public const string RestoreElement = "restore_element";
    public const string TransformStrokes = "transform_strokes";
    public const string ClearMine = "clear_mine";
    public const string RestoreMine = "restore_mine";
}

/// <summary>共享黑板单条落盘事件（按 sessionId + generation 严格隔离，只增不改）。</summary>
public sealed record SharedBoardEventRecord
{
    public required long Seq { get; init; }

    public required string SessionId { get; init; }

    public required int Generation { get; init; }

    public required string EventId { get; init; }

    public required string ClientOpId { get; init; }

    public required string Kind { get; init; }

    /// <summary>作者身份 = sessionId + generation + roleId，不绑定设备 ID。</summary>
    public required string AuthorRoleId { get; init; }

    /// <summary>事件内容 JSON（笔画以点阵 JSON 存储，绝不存苹果私有二进制）。</summary>
    public required string PayloadJson { get; init; }

    public required DateTimeOffset CreatedAt { get; init; }
}

/// <summary>写入共享黑板事件流的输入载荷。</summary>
public sealed record SharedBoardEventWrite
{
    public required string SessionId { get; init; }

    public required int Generation { get; init; }

    public required string EventId { get; init; }

    public required string ClientOpId { get; init; }

    public required string Kind { get; init; }

    public required string AuthorRoleId { get; init; }

    public required string PayloadJson { get; init; }

    public required DateTimeOffset CreatedAt { get; init; }
}

/// <summary>写入结果：标注本次是否为 clientOpId 幂等重放。</summary>
public sealed record SharedBoardAppendResult(SharedBoardEventRecord Event, bool Deduplicated);

/// <summary>正在查看共享黑板的在线角色状态。</summary>
public sealed record SharedBoardPresenceEntry(string RoleId, bool Writing);
