using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace LocalDm.Core.Tablet;

/// <summary>
/// 富内容消息块契约：用 kind 字段区分 text / clue_card / entity_link / action_card。
/// </summary>
[JsonPolymorphic(TypeDiscriminatorPropertyName = "kind")]
[JsonDerivedType(typeof(TextChatBlock), "text")]
[JsonDerivedType(typeof(ClueCardChatBlock), "clue_card")]
[JsonDerivedType(typeof(EntityLinkChatBlock), "entity_link")]
[JsonDerivedType(typeof(ActionCardChatBlock), "action_card")]
[JsonDerivedType(typeof(AudioClipChatBlock), "audio_clip")]
public abstract record ChatMessageBlock
{
    [JsonIgnore]
    public abstract string Kind { get; }
}

public sealed record TextChatBlock : ChatMessageBlock
{
    [JsonIgnore]
    public override string Kind => "text";

    [JsonPropertyName("text")]
    public required string Text { get; init; }
}

public sealed record ClueCardRef
{
    [JsonPropertyName("cardId")]
    public required string CardId { get; init; }

    [JsonPropertyName("label")]
    public required string Label { get; init; }

    [JsonPropertyName("side")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Side { get; init; }

    [JsonPropertyName("hasBack")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? HasBack { get; init; }
}

public sealed record ClueCardChatBlock : ChatMessageBlock
{
    [JsonIgnore]
    public override string Kind => "clue_card";

    [JsonPropertyName("cards")]
    public required IReadOnlyList<ClueCardRef> Cards { get; init; }
}

public sealed record EntityLinkChatBlock : ChatMessageBlock
{
    [JsonIgnore]
    public override string Kind => "entity_link";

    [JsonPropertyName("targetType")]
    public required string TargetType { get; init; }

    [JsonPropertyName("targetId")]
    public required string TargetId { get; init; }

    [JsonPropertyName("label")]
    public required string Label { get; init; }

    [JsonPropertyName("page")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Page { get; init; }
}

/// <summary>
/// 私聊里的专属音频卡片：语音片段只在收到它的那台平板播放。
///
/// <see cref="Url"/> 是相对路径（<c>/tablet/audio/{cueId}</c>），由平板带着设备会话去取；
/// 绝不写本机物理路径，也不进公屏或电脑音箱。
/// </summary>
public sealed record AudioClipChatBlock : ChatMessageBlock
{
    [JsonIgnore]
    public override string Kind => "audio_clip";

    [JsonPropertyName("cueId")]
    public required string CueId { get; init; }

    [JsonPropertyName("label")]
    public required string Label { get; init; }

    [JsonPropertyName("url")]
    public required string Url { get; init; }

    [JsonPropertyName("durationSeconds")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public double? DurationSeconds { get; init; }

    [JsonPropertyName("targetRoleId")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? TargetRoleId { get; init; }
}

public sealed record ActionCardChatBlock : ChatMessageBlock
{
    [JsonIgnore]
    public override string Kind => "action_card";

    [JsonPropertyName("proposalKind")]
    public required string ProposalKind { get; init; }

    [JsonPropertyName("label")]
    public required string Label { get; init; }

    [JsonPropertyName("materialId")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? MaterialId { get; init; }

    [JsonPropertyName("minutes")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Minutes { get; init; }
}

public static class ChatMessageBlockJson
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        AllowOutOfOrderMetadataProperties = true,
    };

    public static string? Serialize(IReadOnlyList<ChatMessageBlock>? blocks)
    {
        if (blocks is null || blocks.Count == 0)
        {
            return null;
        }

        return JsonSerializer.Serialize(blocks, Options);
    }

    public static IReadOnlyList<ChatMessageBlock>? Deserialize(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return null;
        }

        try
        {
            var blocks = JsonSerializer.Deserialize<ChatMessageBlock[]>(json, Options);
            return blocks is { Length: > 0 } ? blocks : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }
}
